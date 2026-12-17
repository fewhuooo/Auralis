import errno
import json
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from protocol import ProtocolError, validate_request, validate_response
import main


class ProtocolValidationTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="auralis-ocr-images-"))
        self.image = self.root / "page-001.png"

    def test_rejects_unknown_protocol_version(self):
        request = {
            "protocolVersion": 99,
            "taskId": "task-1",
            "pageNumber": 1,
            "imagePath": str(self.image),
            "timeoutMs": 30_000,
        }

        with self.assertRaisesRegex(ProtocolError, "OCR_PROTOCOL_INVALID"):
            validate_request(request, self.root)

    def test_rejects_relative_or_external_image_path(self):
        base = {
            "protocolVersion": 1,
            "taskId": "task-1",
            "pageNumber": 1,
            "timeoutMs": 30_000,
        }

        with self.subTest(path="relative"):
            with self.assertRaisesRegex(ProtocolError, "OCR_PROTOCOL_INVALID"):
                validate_request({**base, "imagePath": "page-001.png"}, self.root)

        with self.subTest(path="external"):
            external = Path(tempfile.mkdtemp(prefix="auralis-ocr-external-")) / "page.png"
            with self.assertRaisesRegex(ProtocolError, "OCR_PROTOCOL_INVALID"):
                validate_request({**base, "imagePath": str(external)}, self.root)

    def test_caps_response_lines_and_bytes(self):
        too_many_lines = {
            "protocolVersion": 1,
            "ok": True,
            "taskId": "task-1",
            "pageNumber": 1,
            "lines": [{"text": "x", "score": 0.99}] * 2049,
            "timingMs": {"det": 1, "rec": 1, "total": 2},
        }
        with self.assertRaisesRegex(ProtocolError, "OCR_RESPONSE_TOO_LARGE"):
            validate_response(too_many_lines)

        too_many_bytes = {
            "protocolVersion": 1,
            "ok": True,
            "taskId": "task-1",
            "pageNumber": 1,
            "lines": [{"text": "汉" * 200_000, "score": 0.99}],
            "timingMs": {"det": 1, "rec": 1, "total": 2},
        }
        with self.assertRaisesRegex(ProtocolError, "OCR_RESPONSE_TOO_LARGE"):
            validate_response(too_many_bytes)

    def test_accepts_canonical_request_and_response(self):
        request = {
            "protocolVersion": 1,
            "taskId": "task-1",
            "pageNumber": 1,
            "imagePath": str(self.image),
            "timeoutMs": 30_000,
        }
        normalized_request = validate_request(request, self.root)
        self.assertEqual(normalized_request["imagePath"], str(self.image.resolve()))

        response = {
            "protocolVersion": 1,
            "ok": True,
            "taskId": "task-1",
            "pageNumber": 1,
            "lines": [{"text": "第一章", "score": 0.98}],
            "timingMs": {"det": 5, "rec": 7, "total": 12},
        }
        self.assertEqual(validate_response(response), response)

    def test_sidecar_stdout_is_utf8_jsonl_only_and_empty_ocr_is_valid(self):
        request = {
            "protocolVersion": 1,
            "taskId": "task-empty",
            "pageNumber": 1,
            "imagePath": str(self.image),
            "timeoutMs": 30_000,
        }

        class NoisyEngine:
            def process_request(self, _request):
                print("third-party diagnostic")
                return {
                    "protocolVersion": 1,
                    "ok": True,
                    "taskId": "task-empty",
                    "pageNumber": 1,
                    "lines": [{"text": "中文识别结果", "score": 0.98}],
                    "timingMs": {"det": 0, "rec": 0, "total": 0},
                }

        stdout_bytes = io.BytesIO()
        stdout = io.TextIOWrapper(stdout_bytes, encoding="cp1252", write_through=True)
        stderr = io.StringIO()
        with patch.object(main.sys, "stdin", io.StringIO(json.dumps(request) + "\n")):
            with patch.object(main.sys, "stdout", stdout):
                with patch.object(main.sys, "stderr", stderr):
                    with patch.object(main, "OcrEngine", lambda **_kwargs: NoisyEngine()):
                        self.assertEqual(main.run(self.root, self.root / "manifest.json", self.root), 0)

        stdout.flush()
        payload = stdout_bytes.getvalue()
        decoded = json.loads(payload.decode("utf-8"))
        self.assertEqual(decoded["lines"][0]["text"], "中文识别结果")
        self.assertEqual(payload, payload.decode("utf-8").encode("utf-8"))
        self.assertEqual(payload.count(b"\n"), 1)
        self.assertIn("third-party diagnostic", stderr.getvalue())

    def test_wire_response_enforces_ascii_encoded_byte_limit(self):
        # 60,000 CJK chars is ~180 KiB in UTF-8 (<256 KiB), but expands to ~360 KiB in ensure_ascii=True JSON (>256 KiB).
        dense_cjk = {
            "protocolVersion": 1,
            "ok": True,
            "taskId": "task-cjk",
            "pageNumber": 1,
            "lines": [{"text": "汉" * 5000, "score": 0.99}] * 12,
            "timingMs": {"det": 1, "rec": 1, "total": 2},
        }
        with self.assertRaisesRegex(ProtocolError, "OCR_RESPONSE_TOO_LARGE"):
            validate_response(dense_cjk)

    def test_rejects_whitespace_padded_task_id_lone_surrogates_and_non_finite_numbers(self):
        base_request = {
            "protocolVersion": 1,
            "taskId": " task-1 ",
            "pageNumber": 1,
            "imagePath": str(self.image),
            "timeoutMs": 30_000,
        }
        with self.assertRaisesRegex(ProtocolError, "OCR_PROTOCOL_INVALID"):
            validate_request(base_request, self.root)

        bad_timing = {
            "protocolVersion": 1,
            "ok": True,
            "taskId": "task-1",
            "pageNumber": 1,
            "lines": [],
            "timingMs": {"det": float("nan"), "rec": 1, "total": 2},
        }
        with self.assertRaisesRegex(ProtocolError, "OCR_PROTOCOL_INVALID"):
            validate_response(bad_timing)

        surrogate_response = {
            "protocolVersion": 1,
            "ok": True,
            "taskId": "task-1",
            "pageNumber": 1,
            "lines": [{"text": "\udca0", "score": 0.9}],
            "timingMs": {"det": 1, "rec": 1, "total": 2},
        }
        with self.assertRaisesRegex(ProtocolError, "OCR_PROTOCOL_INVALID"):
            validate_response(surrogate_response)

    def test_run_reads_raw_utf8_bytes_from_cp1252_stdin_and_preserves_error_identity(self):
        non_ascii_dir = self.root / "ocr_测试_"
        non_ascii_dir.mkdir(parents=True, exist_ok=True)
        non_ascii_image = non_ascii_dir / "测试页.png"
        valid_req = {
            "protocolVersion": 1,
            "taskId": "task-中文",
            "pageNumber": 2,
            "imagePath": str(non_ascii_image),
            "timeoutMs": 30_000,
        }
        disallowed_req = {
            "protocolVersion": 1,
            "taskId": "task-bad-path",
            "pageNumber": 3,
            "imagePath": str(Path(tempfile.mkdtemp(prefix="auralis-ocr-outside-")) / "x.png"),
            "timeoutMs": 30_000,
        }
        crash_req = {
            "protocolVersion": 1,
            "taskId": "task-crash",
            "pageNumber": 4,
            "imagePath": str(non_ascii_image),
            "timeoutMs": 30_000,
        }
        raw_stdin_bytes = (
            json.dumps(valid_req, ensure_ascii=False).encode("utf-8")
            + b"\n"
            + b'{"protocolVersion":1,"taskId":"\xff\xfe","pageNumber":1}\n'
            + json.dumps(disallowed_req, ensure_ascii=False).encode("utf-8")
            + b"\n"
            + json.dumps(crash_req, ensure_ascii=False).encode("utf-8")
            + b"\n"
        )

        class StubEngine:
            def process_request(self, req):
                if req["taskId"] == "task-crash":
                    raise RuntimeError("boom")
                return {
                    "protocolVersion": 1,
                    "ok": True,
                    "taskId": req["taskId"],
                    "pageNumber": req["pageNumber"],
                    "lines": [{"text": Path(req["imagePath"]).name, "score": 0.99}],
                    "timingMs": {"det": 1, "rec": 0, "total": 1},
                }

        stdin_text = io.TextIOWrapper(io.BytesIO(raw_stdin_bytes), encoding="cp1252")
        stdout_bytes = io.BytesIO()
        stdout = io.TextIOWrapper(stdout_bytes, encoding="cp1252", write_through=True)
        stderr = io.StringIO()

        with patch.object(main.sys, "stdin", stdin_text):
            with patch.object(main.sys, "stdout", stdout):
                with patch.object(main.sys, "stderr", stderr):
                    with patch.object(main, "OcrEngine", lambda **_kwargs: StubEngine()):
                        rc = main.run(self.root, self.root / "manifest.json", self.root)

        self.assertEqual(rc, 0)
        frames = [json.loads(line) for line in stdout_bytes.getvalue().decode("ascii").splitlines()]
        self.assertEqual(len(frames), 4)
        self.assertEqual(frames[0]["ok"], True)
        self.assertEqual(frames[0]["taskId"], "task-中文")
        self.assertEqual(frames[0]["pageNumber"], 2)
        self.assertEqual(frames[0]["lines"][0]["text"], "测试页.png")
        self.assertEqual(frames[1]["ok"], False)
        self.assertEqual(frames[1]["errorCode"], "OCR_PROTOCOL_INVALID")
        self.assertEqual(frames[2]["ok"], False)
        self.assertEqual(frames[2]["taskId"], "task-bad-path")
        self.assertEqual(frames[2]["pageNumber"], 3)
        self.assertEqual(frames[2]["errorCode"], "OCR_PROTOCOL_INVALID")
        self.assertEqual(frames[3]["ok"], False)
        self.assertEqual(frames[3]["taskId"], "task-crash")
        self.assertEqual(frames[3]["pageNumber"], 4)
        self.assertEqual(frames[3]["errorCode"], "OCR_MODEL_FAILED")

    def test_run_exits_zero_cleanly_when_stdout_pipe_raises_windows_einval(self):
        request = {
            "protocolVersion": 1,
            "taskId": "task-pipe",
            "pageNumber": 1,
            "imagePath": str(self.image),
            "timeoutMs": 30_000,
        }

        class StubEngine:
            def process_request(self, req):
                return {
                    "protocolVersion": 1,
                    "ok": True,
                    "taskId": req["taskId"],
                    "pageNumber": req["pageNumber"],
                    "lines": [],
                    "timingMs": {"det": 0, "rec": 0, "total": 0},
                }

        class ClosedPipeStdout:
            def write(self, _data):
                raise OSError(errno.EINVAL, "Invalid argument")

            def flush(self):
                pass

        with patch.object(main.sys, "stdin", io.StringIO(json.dumps(request) + "\n")):
            with patch.object(main.sys, "stdout", ClosedPipeStdout()):
                with patch.object(main.sys, "stderr", io.StringIO()):
                    with patch.object(main, "OcrEngine", lambda **_kwargs: StubEngine()):
                        rc = main.run(self.root, self.root / "manifest.json", self.root)

        self.assertEqual(rc, 0)


if __name__ == "__main__":
    unittest.main()
