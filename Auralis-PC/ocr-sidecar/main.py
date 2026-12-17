"""Long-lived stdin/stdout entry point for the offline OCR sidecar."""

from __future__ import annotations

import argparse
import errno
import io
import json
import os
import sys
from pathlib import Path
from typing import Any

from engine import OcrEngine
from protocol import (
    MAX_REQUEST_BYTES,
    ProtocolError,
    encode_wire_response,
    extract_request_identity,
    validate_request,
)


class _HostPipeClosed(Exception):
    """Raised when the Rust host closed the protocol pipe."""


def _is_closed_pipe_error(exc: BaseException) -> bool:
    if isinstance(exc, BrokenPipeError):
        return True
    return isinstance(exc, OSError) and exc.errno in (errno.EPIPE, errno.EINVAL)


class _OversizedRequestLine:
    """Sentinel yielded when an inbound NDJSON request exceeds MAX_REQUEST_BYTES."""


_OVERSIZED_REQUEST = _OversizedRequestLine()


class _RawProtocolWriter:
    """Write protocol frames without passing through a locale-aware text stream."""

    def __init__(self, stdout: Any):
        self._stdout = stdout
        self._fd: int | None = None
        try:
            self._fd = os.dup(stdout.fileno())
        except (AttributeError, OSError, io.UnsupportedOperation):
            self._fd = None

    def write(self, payload: dict[str, Any]) -> None:
        encoded = encode_wire_response(payload)
        if self._fd is not None:
            view = memoryview(encoded)
            while view:
                try:
                    written = os.write(self._fd, view)
                except OSError as exc:
                    if _is_closed_pipe_error(exc):
                        raise _HostPipeClosed() from exc
                    raise
                if written <= 0:
                    raise OSError("short write to protocol stdout")
                view = view[written:]
            return

        buffer = getattr(self._stdout, "buffer", self._stdout)
        try:
            buffer.write(encoded)
        except TypeError:
            # Test doubles and unusual embedded hosts may expose only a text writer.
            # The frame is ASCII, so this fallback cannot consult a local code page.
            try:
                buffer.write(encoded.decode("ascii"))
            except OSError as exc:
                if _is_closed_pipe_error(exc):
                    raise _HostPipeClosed() from exc
                raise
        except OSError as exc:
            if _is_closed_pipe_error(exc):
                raise _HostPipeClosed() from exc
            raise
        try:
            buffer.flush()
        except OSError as exc:
            if _is_closed_pipe_error(exc):
                raise _HostPipeClosed() from exc
            raise

    def close(self) -> None:
        if self._fd is not None:
            try:
                os.close(self._fd)
            except OSError:
                pass
            self._fd = None


def _configure_stdio() -> _RawProtocolWriter:
    """Keep protocol bytes on the original stdout and route incidental output to stderr."""
    stdout = sys.stdout
    stderr = sys.stderr
    stdin = sys.stdin
    for stream in (stdout, stderr, stdin):
        flush = getattr(stream, "flush", None)
        if flush is not None:
            try:
                flush()
            except (OSError, ValueError):
                pass
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", errors="strict", newline="\n", write_through=True)
    protocol_stdout = _RawProtocolWriter(stdout)
    try:
        stdout_fd = stdout.fileno()
        stderr_fd = stderr.fileno()
        if stdout_fd != stderr_fd:
            os.dup2(stderr_fd, stdout_fd)
    except (AttributeError, OSError, io.UnsupportedOperation):
        pass
    sys.stdout = stderr
    return protocol_stdout


def _safe_write_protocol_response(
    protocol_stdout: _RawProtocolWriter,
    payload: dict[str, Any],
    task_id: str,
    page_number: int,
    fallback_code: str = "OCR_MODEL_FAILED",
) -> None:
    try:
        protocol_stdout.write(payload)
    except (ProtocolError, UnicodeEncodeError, ValueError) as exc:
        code = exc.code if isinstance(exc, ProtocolError) else fallback_code
        protocol_stdout.write(_error_response(task_id=task_id, page_number=page_number, code=code))


def _iter_stdin_lines():
    """Read raw UTF-8 NDJSON lines from binary stdin when available, falling back to text streams in tests."""
    stdin = sys.stdin
    binary_stdin = getattr(stdin, "buffer", None)
    stream = binary_stdin if binary_stdin is not None else stdin
    newline: bytes | str = b"\n" if binary_stdin is not None else "\n"
    while True:
        chunk = stream.readline(MAX_REQUEST_BYTES + 1)
        if not chunk:
            return
        if len(chunk) > MAX_REQUEST_BYTES and not chunk.endswith(newline):
            while True:
                extra = stream.readline(MAX_REQUEST_BYTES + 1)
                if not extra or extra.endswith(newline):
                    break
            yield _OVERSIZED_REQUEST
            continue
        yield chunk


def _error_response(task_id: str = "unknown", page_number: int = 1, code: str = "OCR_PROTOCOL_INVALID") -> dict[str, Any]:
    return {
        "protocolVersion": 1,
        "ok": False,
        "taskId": task_id or "unknown",
        "pageNumber": page_number if isinstance(page_number, int) and not isinstance(page_number, bool) and 1 <= page_number <= 0xFFFF_FFFF else 1,
        "lines": [],
        "timingMs": {"det": 0, "rec": 0, "total": 0},
        "errorCode": code,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Auralis offline OCR sidecar")
    parser.add_argument("--resources", type=Path, required=True)
    parser.add_argument("--manifest", type=Path, required=True)
    parser.add_argument("--allowed-image-root", type=Path, required=True)
    return parser


def run(resources: Path, manifest: Path, allowed_image_root: Path) -> int:
    protocol_stdout = _configure_stdio()
    try:
        engine = OcrEngine(resources_root=resources, manifest_path=manifest)
        for raw_line in _iter_stdin_lines():
            if raw_line is not _OVERSIZED_REQUEST and not raw_line.strip():
                continue
            task_id = "unknown"
            page_number = 1
            try:
                if raw_line is _OVERSIZED_REQUEST:
                    raise ProtocolError("OCR_PROTOCOL_INVALID", "request exceeds byte limit")
                if isinstance(raw_line, (bytes, bytearray)):
                    try:
                        line_text = bytes(raw_line).decode("utf-8", errors="strict")
                    except UnicodeDecodeError as exc:
                        raise ProtocolError("OCR_PROTOCOL_INVALID", "request is not valid UTF-8") from exc
                else:
                    line_text = raw_line
                try:
                    raw_payload = json.loads(line_text)
                except (TypeError, json.JSONDecodeError) as exc:
                    raise ProtocolError("OCR_PROTOCOL_INVALID", "request is not valid JSON") from exc
                task_id, page_number = extract_request_identity(raw_payload)
                request = validate_request(raw_payload, allowed_image_root)
                response = engine.process_request(request)
                _safe_write_protocol_response(protocol_stdout, response, task_id, page_number)
            except _HostPipeClosed:
                return 0
            except ProtocolError as exc:
                try:
                    _safe_write_protocol_response(
                        protocol_stdout,
                        _error_response(task_id=task_id, page_number=page_number, code=exc.code),
                        task_id,
                        page_number,
                        fallback_code=exc.code,
                    )
                except _HostPipeClosed:
                    return 0
            except Exception as exc:
                if os.environ.get("AURALIS_OCR_DEBUG") == "1":
                    print(f"OCR sidecar error: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
                try:
                    _safe_write_protocol_response(
                        protocol_stdout,
                        _error_response(task_id=task_id, page_number=page_number, code="OCR_MODEL_FAILED"),
                        task_id,
                        page_number,
                    )
                except _HostPipeClosed:
                    return 0
        return 0
    finally:
        protocol_stdout.close()


def main() -> int:
    args = build_parser().parse_args()
    return run(args.resources, args.manifest, args.allowed_image_root)


if __name__ == "__main__":
    raise SystemExit(main())
