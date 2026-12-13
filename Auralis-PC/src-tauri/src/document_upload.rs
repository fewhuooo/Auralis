use crate::document_cache::{CacheScope, DecryptedCacheReader, MAX_LOCAL_DERIVED_BYTES};
use crate::document_packager::DocumentPackagerState;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_LENGTH, HOST};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    future::Future,
    io::{self, Read},
    pin::pin,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
    task::{Poll, Waker},
    time::Duration,
};
use tauri::State;

const MAX_UPLOAD_HEADERS: usize = 32;
const MAX_UPLOAD_HEADER_NAME_BYTES: usize = 128;
const MAX_UPLOAD_HEADER_VALUE_BYTES: usize = 8 * 1024;
const MAX_UPLOAD_HEADER_BYTES: usize = 32 * 1024;
const MAX_UPLOAD_ERROR_SUMMARY_BYTES: usize = 256;
const MAX_UPLOAD_ERROR_DIAGNOSTICS_BYTES: usize = 256;
const MAX_UPLOAD_ERROR_CAUSES: usize = 3;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentUploadPutRequest {
    pub upload_url: String,
    pub cache_id: String,
    pub user_id: String,
    pub server_device_id: String,
    pub source_id: String,
    pub job_id: String,
    pub ingestion_revision: String,
    pub headers: HashMap<String, String>,
    pub expected_size: u64,
    pub expected_payload_sha256: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentUploadPutReceipt {
    pub status: u16,
    pub bytes_sent: u64,
    pub payload_sha256: String,
}

pub(crate) struct CancelSignal {
    cancelled: Arc<AtomicBool>,
    waker: Mutex<Option<Waker>>,
}

impl CancelSignal {
    pub(crate) fn new() -> Self {
        Self {
            cancelled: Arc::new(AtomicBool::new(false)),
            waker: Mutex::new(None),
        }
    }

    #[cfg(test)]
    pub(crate) fn from_flag(cancelled: Arc<AtomicBool>) -> Self {
        Self {
            cancelled,
            waker: Mutex::new(None),
        }
    }

    pub(crate) fn flag(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }

    pub(crate) fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    pub(crate) fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Ok(mut waker) = self.waker.lock() {
            if let Some(waker) = waker.take() {
                waker.wake();
            }
        }
    }
}

pub(crate) async fn await_or_cancel<F, T>(
    signal: &Arc<CancelSignal>,
    cancel_error: &'static str,
    future: F,
) -> Result<T, String>
where
    F: Future<Output = Result<T, String>>,
{
    let mut future = pin!(future);
    std::future::poll_fn(|cx| {
        if signal.is_cancelled() {
            return Poll::Ready(Err(cancel_error.to_string()));
        }
        if let Ok(mut waker) = signal.waker.lock() {
            *waker = Some(cx.waker().clone());
        }
        // Re-check after registering the waker to close lost-wakeup races.
        if signal.is_cancelled() {
            return Poll::Ready(Err(cancel_error.to_string()));
        }
        match future.as_mut().poll(cx) {
            Poll::Ready(result) => {
                if let Ok(mut waker) = signal.waker.lock() {
                    waker.take();
                }
                Poll::Ready(result)
            }
            Poll::Pending => Poll::Pending,
        }
    })
    .await
}

struct ActiveDocumentUpload {
    attempt_id: u64,
    signal: Arc<CancelSignal>,
}

#[derive(Default)]
pub struct DocumentUploadState {
    next_attempt_id: AtomicU64,
    active: Mutex<HashMap<String, ActiveDocumentUpload>>,
    client: Mutex<Option<Client>>,
}

impl DocumentUploadState {
    fn register(&self, job_id: &str) -> Result<(u64, Arc<CancelSignal>), String> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "DOCUMENT_UPLOAD_STATE_LOCK_FAILED".to_string())?;
        if let Some(previous) = active.remove(job_id) {
            previous.signal.cancel();
        }
        let attempt_id = self.next_attempt_id.fetch_add(1, Ordering::SeqCst) + 1;
        let signal = Arc::new(CancelSignal::new());
        active.insert(
            job_id.to_string(),
            ActiveDocumentUpload {
                attempt_id,
                signal: signal.clone(),
            },
        );
        Ok((attempt_id, signal))
    }

    pub fn cancel(&self, job_id: &str) -> Result<(), String> {
        let active = self
            .active
            .lock()
            .map_err(|_| "DOCUMENT_UPLOAD_STATE_LOCK_FAILED".to_string())?;
        if let Some(entry) = active.get(job_id) {
            entry.signal.cancel();
        }
        Ok(())
    }

    pub fn cancel_all(&self) {
        if let Ok(active) = self.active.lock() {
            for entry in active.values() {
                entry.signal.cancel();
            }
        }
    }

    fn upload_client(&self) -> Result<Client, String> {
        let mut guard = self
            .client
            .lock()
            .map_err(|_| "DOCUMENT_UPLOAD_STATE_LOCK_FAILED".to_string())?;
        if let Some(client) = guard.as_ref() {
            return Ok(client.clone());
        }
        let client = build_upload_client()?;
        *guard = Some(client.clone());
        Ok(client)
    }

    fn finish(&self, job_id: &str, attempt_id: u64) {
        if let Ok(mut active) = self.active.lock() {
            if active
                .get(job_id)
                .is_some_and(|entry| entry.attempt_id == attempt_id)
            {
                active.remove(job_id);
            }
        }
    }
}

fn build_upload_client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(300))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| {
            let code = upload_client_error_code();
            eprintln!("[Document Upload] HTTP client setup failed: {code} ({error})");
            code.to_string()
        })
}

struct ActiveUploadGuard<'a> {
    state: &'a DocumentUploadState,
    job_id: String,
    attempt_id: u64,
}

impl Drop for ActiveUploadGuard<'_> {
    fn drop(&mut self) {
        self.state.finish(&self.job_id, self.attempt_id);
    }
}

#[derive(Default)]
struct UploadMetrics {
    bytes: u64,
    hash: Sha256,
    error: Option<String>,
}

struct HashingReader<R> {
    inner: R,
    metrics: Arc<Mutex<UploadMetrics>>,
    cancelled: Arc<AtomicBool>,
}

impl<R: Read> Read for HashingReader<R> {
    fn read(&mut self, output: &mut [u8]) -> io::Result<usize> {
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                "DOCUMENT_UPLOAD_CANCELLED",
            ));
        }
        let count = match self.inner.read(output) {
            Ok(count) => count,
            Err(error) => {
                if let Ok(mut metrics) = self.metrics.lock() {
                    metrics.error = Some(error.to_string());
                }
                return Err(error);
            }
        };
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(io::Error::new(
                io::ErrorKind::Interrupted,
                "DOCUMENT_UPLOAD_CANCELLED",
            ));
        }
        if count > 0 {
            let mut metrics = self
                .metrics
                .lock()
                .map_err(|_| io::Error::other("UPLOAD_METRICS_LOCK_FAILED"))?;
            metrics.bytes = metrics.bytes.saturating_add(count as u64);
            metrics.hash.update(&output[..count]);
        }
        Ok(count)
    }
}

fn validate_request(request: &DocumentUploadPutRequest) -> Result<(), String> {
    for value in [
        &request.upload_url,
        &request.cache_id,
        &request.user_id,
        &request.server_device_id,
        &request.source_id,
        &request.job_id,
        &request.ingestion_revision,
    ] {
        if value.trim().is_empty() {
            return Err("DOCUMENT_UPLOAD_REQUEST_INVALID".to_string());
        }
    }
    let url = reqwest::Url::parse(&request.upload_url)
        .map_err(|_| "DOCUMENT_UPLOAD_URL_INVALID".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("DOCUMENT_UPLOAD_URL_INVALID".to_string());
    }
    if request.expected_size == 0
        || request.expected_size > MAX_LOCAL_DERIVED_BYTES
        || request.expected_payload_sha256.len() != 64
        || !request
            .expected_payload_sha256
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit())
        || request.headers.len() > MAX_UPLOAD_HEADERS
    {
        return Err("DOCUMENT_UPLOAD_REQUEST_INVALID".to_string());
    }
    let _ = build_headers(request)?;
    Ok(())
}

fn build_headers(request: &DocumentUploadPutRequest) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    let mut total_bytes = 0_usize;
    for (name, value) in &request.headers {
        let name = HeaderName::from_bytes(name.as_bytes())
            .map_err(|_| "DOCUMENT_UPLOAD_HEADER_INVALID".to_string())?;
        if name.as_str().len() > MAX_UPLOAD_HEADER_NAME_BYTES
            || value.len() > MAX_UPLOAD_HEADER_VALUE_BYTES
        {
            return Err("DOCUMENT_UPLOAD_HEADER_INVALID".to_string());
        }
        if name == CONTENT_LENGTH {
            continue;
        }
        total_bytes = total_bytes
            .saturating_add(name.as_str().len())
            .saturating_add(value.len());
        if total_bytes > MAX_UPLOAD_HEADER_BYTES {
            return Err("DOCUMENT_UPLOAD_HEADER_INVALID".to_string());
        }
        if name == HOST
            || matches!(
                name.as_str(),
                "connection"
                    | "proxy-connection"
                    | "keep-alive"
                    | "transfer-encoding"
                    | "te"
                    | "trailer"
                    | "upgrade"
            )
        {
            return Err("DOCUMENT_UPLOAD_HEADER_FORBIDDEN".to_string());
        }
        let value = HeaderValue::from_str(value)
            .map_err(|_| "DOCUMENT_UPLOAD_HEADER_INVALID".to_string())?;
        headers.insert(name, value);
    }
    headers.insert(
        CONTENT_LENGTH,
        HeaderValue::from_str(&request.expected_size.to_string())
            .map_err(|_| "DOCUMENT_UPLOAD_REQUEST_INVALID".to_string())?,
    );
    Ok(headers)
}

fn upload_transport_error_code(
    cache_read_failed: bool,
    timed_out: bool,
    connect_failed: bool,
    body_failed: bool,
) -> &'static str {
    if cache_read_failed {
        "CACHE_READ_FAILED"
    } else if timed_out {
        "NETWORK_OFFLINE:timeout"
    } else if connect_failed {
        "NETWORK_OFFLINE:connect"
    } else if body_failed {
        "NETWORK_OFFLINE:body"
    } else {
        "NETWORK_OFFLINE:request"
    }
}

fn upload_client_error_code() -> &'static str {
    "NETWORK_OFFLINE:client"
}

fn upload_error_flags(error: &reqwest::Error) -> String {
    let mut flags = Vec::new();
    if error.is_timeout() {
        flags.push("timeout");
    }
    if error.is_connect() {
        flags.push("connect");
    }
    if error.is_body() {
        flags.push("body");
    }
    if error.is_request() {
        flags.push("request");
    }
    if error.is_builder() {
        flags.push("builder");
    }
    if error.is_redirect() {
        flags.push("redirect");
    }
    if error.is_status() {
        flags.push("status");
    }
    if error.is_decode() {
        flags.push("decode");
    }
    if flags.is_empty() {
        flags.push("none");
    }
    flags.join(",")
}

fn sanitize_upload_error_summary(raw: &str) -> String {
    let normalized: String = raw
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect();
    let mut output = String::new();
    let mut redact_next = false;

    for token in normalized.split_whitespace() {
        let lower = token.to_ascii_lowercase();
        let sanitized = if redact_next {
            redact_next = lower == "bearer";
            "<redacted>"
        } else if lower.contains("authorization")
            || lower == "bearer"
            || lower.contains("x-amz-")
            || lower.starts_with("content-type:")
            || lower.starts_with("content-length:")
            || lower.starts_with("host:")
            || lower.starts_with("user-agent:")
            || lower.starts_with("cookie:")
        {
            redact_next = lower.ends_with(':') || lower == "bearer";
            "<redacted>"
        } else if lower.contains("://") || lower.starts_with("www.") {
            "<url-redacted>"
        } else if lower.starts_with('/')
            || (token.len() >= 3
                && token.as_bytes()[1] == b':'
                && (token.as_bytes()[2] == b'\\' || token.as_bytes()[2] == b'/'))
            || token.contains("\\")
        {
            "<path-redacted>"
        } else if lower.starts_with("path=") || lower.starts_with("file=") {
            "<path-redacted>"
        } else if let Some(index) = token.find(|character| matches!(character, '?' | '&' | '=')) {
            if index == 0 {
                "<redacted>"
            } else {
                &token[..index]
            }
        } else {
            token
        };

        if sanitized.is_empty() {
            continue;
        }
        let separator = if output.is_empty() { 0 } else { 1 };
        if output.len() + separator + sanitized.len() > MAX_UPLOAD_ERROR_SUMMARY_BYTES {
            break;
        }
        if separator != 0 {
            output.push(' ');
        }
        output.push_str(sanitized);
    }

    if output.is_empty() {
        "<empty>".to_string()
    } else {
        output
    }
}

fn classify_upload_error_cause(raw: &str) -> &'static str {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("connection") || lower.contains("connect") {
        "connection"
    } else if lower.contains("cancel") {
        "canceled"
    } else if lower.contains("channel") {
        "channel"
    } else if lower.contains("timeout") {
        "timeout"
    } else if lower.contains("redirect") {
        "redirect"
    } else if lower.contains("status") {
        "status"
    } else if lower.contains("decode") {
        "decode"
    } else if lower.contains("body") {
        "body"
    } else {
        "cause"
    }
}

fn sanitize_upload_error_source_chain(error: &(dyn std::error::Error + 'static)) -> String {
    let mut output = String::new();
    let mut current = error.source();
    let mut seen = Vec::new();
    let mut depth = 0;

    while let Some(cause) = current {
        if depth >= MAX_UPLOAD_ERROR_CAUSES {
            break;
        }
        let address = cause as *const (dyn std::error::Error + 'static) as *const () as usize;
        if seen.contains(&address) {
            break;
        }
        seen.push(address);

        let raw = cause.to_string();
        let class = classify_upload_error_cause(&raw);
        let summary = sanitize_upload_error_summary(&raw);
        let item = format!("cause{depth}={class}:{summary}");
        let separator = if output.is_empty() { 0 } else { 1 };
        if output.len() + separator + item.len() > MAX_UPLOAD_ERROR_DIAGNOSTICS_BYTES {
            break;
        }
        if separator != 0 {
            output.push('|');
        }
        output.push_str(&item);
        depth += 1;
        current = cause.source();
    }

    output
}

fn truncate_upload_diagnostic(value: &str, max_bytes: usize) -> String {
    let mut output = String::new();
    for character in value.chars() {
        if output.len() + character.len_utf8() > max_bytes {
            break;
        }
        output.push(character);
    }
    output
}

fn format_upload_error_diagnostics(flags: &str, summary: &str, causes: &str) -> String {
    let prefix = format!("flags={flags} summary=");
    if causes.is_empty() {
        return truncate_upload_diagnostic(
            &format!("{prefix}{summary}"),
            MAX_UPLOAD_ERROR_DIAGNOSTICS_BYTES,
        );
    }

    let causes_marker = " causes=";
    let field_budget = MAX_UPLOAD_ERROR_DIAGNOSTICS_BYTES
        .saturating_sub(prefix.len())
        .saturating_sub(causes_marker.len());
    let summary_budget = field_budget.min(96);
    let causes_budget = field_budget.saturating_sub(summary_budget);
    format!(
        "{}{}{}{}",
        prefix,
        truncate_upload_diagnostic(summary, summary_budget),
        causes_marker,
        truncate_upload_diagnostic(causes, causes_budget),
    )
}

#[tauri::command]
pub async fn document_upload_put(
    request: DocumentUploadPutRequest,
    state: State<'_, DocumentPackagerState>,
    upload_state: State<'_, DocumentUploadState>,
) -> Result<DocumentUploadPutReceipt, String> {
    validate_request(&request)?;
    let headers = build_headers(&request)?;
    let client = upload_state.upload_client()?;
    let (attempt_id, signal) = upload_state.register(&request.job_id)?;
    let _guard = ActiveUploadGuard {
        state: upload_state.inner(),
        job_id: request.job_id.clone(),
        attempt_id,
    };
    if signal.is_cancelled() {
        return Err("DOCUMENT_UPLOAD_CANCELLED".to_string());
    }
    let scope = CacheScope {
        user_id: request.user_id.clone(),
        server_device_id: request.server_device_id.clone(),
        source_id: request.source_id.clone(),
        job_id: request.job_id.clone(),
        ingestion_revision: request.ingestion_revision.clone(),
    };
    let state_for_open = state.inner().clone();
    let cache_id = request.cache_id.clone();
    let reader = tauri::async_runtime::spawn_blocking(move || {
        state_for_open.open_decrypted_reader(&cache_id, &scope)
    })
    .await
    .map_err(|_| "DOCUMENT_UPLOAD_CACHE_OPEN_TASK_JOIN_FAILED".to_string())??;
    execute_document_upload_put_with_signal(request, headers, reader, signal, client).await
}

#[tauri::command]
pub fn document_upload_cancel(
    job_id: String,
    upload_state: State<'_, DocumentUploadState>,
) -> Result<(), String> {
    upload_state.cancel(&job_id)
}

fn read_verified_cache_payload(
    reader: DecryptedCacheReader,
    expected_size: u64,
    expected_payload_sha256: &str,
    cancelled: Arc<AtomicBool>,
) -> Result<(Vec<u8>, u64, String), String> {
    if cancelled.load(Ordering::SeqCst) {
        return Err("DOCUMENT_UPLOAD_CANCELLED".to_string());
    }
    let metrics = Arc::new(Mutex::new(UploadMetrics::default()));
    let mut hashing_reader = HashingReader {
        inner: reader,
        metrics: metrics.clone(),
        cancelled: cancelled.clone(),
    };
    let mut payload = Vec::with_capacity(expected_size.min(4 * 1024 * 1024) as usize);
    let read_result = (&mut hashing_reader)
        .take(expected_size.saturating_add(1))
        .read_to_end(&mut payload);
    // Explicitly close DecryptedCacheReader before returning so Windows delete calls
    // never race an open cache handle during cancellation or post-upload cleanup.
    drop(hashing_reader);
    if let Err(error) = read_result {
        if cancelled.load(Ordering::SeqCst) || error.to_string() == "DOCUMENT_UPLOAD_CANCELLED" {
            return Err("DOCUMENT_UPLOAD_CANCELLED".to_string());
        }
        eprintln!("[Document Upload] Cache read failed: {error}");
        return Err("CACHE_READ_FAILED".to_string());
    }
    if cancelled.load(Ordering::SeqCst) {
        return Err("DOCUMENT_UPLOAD_CANCELLED".to_string());
    }
    let metrics = metrics
        .lock()
        .map_err(|_| "UPLOAD_METRICS_LOCK_FAILED".to_string())?;
    let payload_sha256 = hex::encode(metrics.hash.clone().finalize());
    if metrics.bytes != expected_size || !payload_sha256.eq_ignore_ascii_case(expected_payload_sha256)
    {
        return Err("DOCUMENT_UPLOAD_PAYLOAD_MISMATCH".to_string());
    }
    Ok((payload, metrics.bytes, payload_sha256))
}

async fn execute_document_upload_put_with_signal(
    request: DocumentUploadPutRequest,
    headers: HeaderMap,
    reader: DecryptedCacheReader,
    signal: Arc<CancelSignal>,
    client: Client,
) -> Result<DocumentUploadPutReceipt, String> {
    let expected_size = request.expected_size;
    let expected_sha256 = request.expected_payload_sha256.clone();
    let reader_cancelled = signal.flag();
    let (payload, bytes_sent, payload_sha256) = tauri::async_runtime::spawn_blocking(move || {
        read_verified_cache_payload(reader, expected_size, &expected_sha256, reader_cancelled)
    })
    .await
    .map_err(|_| "DOCUMENT_UPLOAD_TASK_JOIN_FAILED".to_string())??;
    if signal.is_cancelled() {
        return Err("DOCUMENT_UPLOAD_CANCELLED".to_string());
    }
    let upload_url = request.upload_url;
    let response = await_or_cancel(&signal, "DOCUMENT_UPLOAD_CANCELLED", async move {
        client
            .put(&upload_url)
            .headers(headers)
            .body(payload)
            .send()
            .await
            .map_err(|error| {
                let code = upload_transport_error_code(
                    false,
                    error.is_timeout(),
                    error.is_connect(),
                    error.is_body(),
                );
                let flags = upload_error_flags(&error);
                let without_url = error.without_url();
                let summary = sanitize_upload_error_summary(&without_url.to_string());
                let causes = sanitize_upload_error_source_chain(&without_url);
                let diagnostics = format_upload_error_diagnostics(&flags, &summary, &causes);
                eprintln!("[Document Upload] PUT failed: {code} {diagnostics}");
                code.to_string()
            })
    })
    .await?;
    let status = response.status().as_u16();
    if response.status().is_redirection() {
        return Err("DOCUMENT_UPLOAD_REDIRECT_REJECTED".to_string());
    }
    if status == 401 || status == 403 {
        return Err("DOCUMENT_UPLOAD_INTENT_EXPIRED".to_string());
    }
    if status == 408 || status == 425 || status == 429 || status >= 500 {
        return Err("DOCUMENT_UPLOAD_RETRYABLE".to_string());
    }
    if !response.status().is_success() {
        return Err(format!("DOCUMENT_UPLOAD_FAILED:{status}"));
    }
    Ok(DocumentUploadPutReceipt {
        status,
        bytes_sent,
        payload_sha256,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn request() -> DocumentUploadPutRequest {
        DocumentUploadPutRequest {
            upload_url: "https://storage.example/upload".to_string(),
            cache_id: "cache-1".to_string(),
            user_id: "user-1".to_string(),
            server_device_id: "device-1".to_string(),
            source_id: "source-1".to_string(),
            job_id: "job-1".to_string(),
            ingestion_revision: "revision-1".to_string(),
            headers: HashMap::from([(
                String::from("Content-Type"),
                String::from("application/gzip"),
            )]),
            expected_size: 4,
            expected_payload_sha256: "a".repeat(64),
        }
    }

    #[test]
    fn upload_request_rejects_non_http_urls_and_bad_hashes() {
        let mut invalid = request();
        invalid.upload_url = "file:///tmp/payload".to_string();
        assert_eq!(
            validate_request(&invalid),
            Err("DOCUMENT_UPLOAD_URL_INVALID".to_string())
        );
        let mut invalid = request();
        invalid.expected_payload_sha256 = "not-a-hash".to_string();
        assert_eq!(
            validate_request(&invalid),
            Err("DOCUMENT_UPLOAD_REQUEST_INVALID".to_string())
        );
    }

    #[test]
    fn hashing_reader_reports_exact_payload_size_and_sha256() {
        let metrics = Arc::new(Mutex::new(UploadMetrics::default()));
        let mut reader = HashingReader {
            inner: Cursor::new(b"test".to_vec()),
            metrics: metrics.clone(),
            cancelled: Arc::new(AtomicBool::new(false)),
        };
        let mut output = Vec::new();
        reader.read_to_end(&mut output).unwrap();
        let metrics = metrics.lock().unwrap();
        assert_eq!(metrics.bytes, 4);
        assert_eq!(
            hex::encode(metrics.hash.clone().finalize()),
            hex::encode(Sha256::digest(b"test"))
        );
    }

    #[test]
    fn upload_transport_diagnostics_keep_a_stable_public_error_prefix() {
        assert_eq!(
            upload_transport_error_code(false, false, true, false),
            "NETWORK_OFFLINE:connect"
        );
        assert_eq!(
            upload_transport_error_code(false, true, false, false),
            "NETWORK_OFFLINE:timeout"
        );
        assert_eq!(
            upload_transport_error_code(false, false, false, true),
            "NETWORK_OFFLINE:body"
        );
        assert_eq!(
            upload_transport_error_code(false, false, false, false),
            "NETWORK_OFFLINE:request"
        );
        assert_eq!(
            upload_transport_error_code(true, false, true, false),
            "CACHE_READ_FAILED"
        );
    }

    #[test]
    fn upload_client_setup_failure_keeps_a_network_diagnostic_suffix() {
        assert_eq!(upload_client_error_code(), "NETWORK_OFFLINE:client");
    }

    #[test]
    fn upload_error_summary_redacts_urls_credentials_paths_and_controls() {
        let raw = "builder failed https://storage.example/bucket/object?X-Amz-Signature=secret \
            Authorization: Bearer secret-token Content-Type: application/octet-stream \
            path=/var/tmp/payload C:\\Users\\alice\\payload.cache /var/tmp/payload\\n\r\nnext";
        let summary = sanitize_upload_error_summary(raw);

        assert!(!summary.contains("https://"));
        assert!(!summary.contains("storage.example"));
        assert!(!summary.contains("X-Amz-Signature"));
        assert!(!summary.contains("secret-token"));
        assert!(!summary.contains("application/octet-stream"));
        assert!(!summary.contains("path=/var/tmp"));
        assert!(!summary.contains("C:\\"));
        assert!(!summary.contains("/var/tmp"));
        assert!(!summary.contains('\n'));
        assert!(!summary.contains('\r'));
        assert!(summary.contains("builder failed"));
    }

    #[test]
    fn upload_error_summary_is_bounded_and_removes_sensitive_query_tokens() {
        let raw = format!(
            "request failed?signature=secret&token=secret {}",
            "safe-word ".repeat(200)
        );
        let summary = sanitize_upload_error_summary(&raw);

        assert!(summary.len() <= MAX_UPLOAD_ERROR_SUMMARY_BYTES);
        assert!(!summary.contains("signature"));
        assert!(!summary.contains("secret"));
        assert!(summary.contains("request failed"));
    }

    #[derive(Debug)]
    struct TestCause {
        message: &'static str,
        source: Option<Box<TestCause>>,
    }

    impl std::fmt::Display for TestCause {
        fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
            formatter.write_str(self.message)
        }
    }

    impl std::error::Error for TestCause {
        fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
            self.source
                .as_deref()
                .map(|source| source as &(dyn std::error::Error + 'static))
        }
    }

    #[test]
    fn upload_error_source_chain_keeps_safe_bottom_causes_and_redacts_sensitive_values() {
        let error = TestCause {
            message: "error sending request",
            source: Some(Box::new(TestCause {
                message: "connection closed before message completed https://storage.example/a?sig=secret Authorization: Bearer token",
                source: Some(Box::new(TestCause {
                    message: "operation was canceled C:\\Users\\alice\\payload /var/tmp/cache",
                    source: Some(Box::new(TestCause {
                        message: "channel closed",
                        source: None,
                    })),
                })),
            })),
        };

        let diagnostics = sanitize_upload_error_source_chain(&error);

        assert!(diagnostics.len() <= MAX_UPLOAD_ERROR_DIAGNOSTICS_BYTES);
        assert!(diagnostics.contains("connection closed before message completed"));
        assert!(diagnostics.contains("operation was canceled"));
        assert!(diagnostics.contains("channel closed"));
        assert!(!diagnostics.contains("https://"));
        assert!(!diagnostics.contains("storage.example"));
        assert!(!diagnostics.contains("sig=secret"));
        assert!(!diagnostics.contains("Authorization"));
        assert!(!diagnostics.contains("token"));
        assert!(!diagnostics.contains("C:\\Users"));
        assert!(!diagnostics.contains("/var/tmp"));
        assert!(!diagnostics.contains('\n'));
        assert!(!diagnostics.contains('\r'));
    }

    #[test]
    fn upload_error_diagnostics_keep_the_combined_log_fields_bounded() {
        let diagnostics = format_upload_error_diagnostics(
            "request,builder",
            &"top ".repeat(100),
            &"cause0=connection:bottom ".repeat(100),
        );

        assert!(diagnostics.len() <= MAX_UPLOAD_ERROR_DIAGNOSTICS_BYTES);
        assert!(diagnostics.starts_with("flags=request,builder summary="));
    }

    #[test]
    fn hashing_reader_aborts_immediately_when_cancelled() {
        let metrics = Arc::new(Mutex::new(UploadMetrics::default()));
        let cancelled = Arc::new(AtomicBool::new(true));
        let mut reader = HashingReader {
            inner: io::Cursor::new(b"hello world".to_vec()),
            metrics,
            cancelled,
        };
        let mut buf = [0u8; 8];
        let err = reader.read(&mut buf).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::Interrupted);
        assert_eq!(err.to_string(), "DOCUMENT_UPLOAD_CANCELLED");
    }

    #[test]
    fn document_upload_state_cancel_aborts_hung_transfer_and_allows_immediate_cache_delete() {
        use crate::document_cache::{CacheHeader, DocumentCacheStore, CACHE_SCHEMA_VERSION};
        use flate2::{write::GzEncoder, Compression};
        use std::io::Write;
        use std::net::TcpListener;
        use std::sync::mpsc;
        use std::thread;
        use std::time::Instant;

        let root = std::env::temp_dir().join(format!("auralis-doc-cancel-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let gzip_path = root.join("payload.gz");
        {
            let file = std::fs::File::create(&gzip_path).unwrap();
            let mut encoder = GzEncoder::new(file, Compression::default());
            encoder.write_all(b"parsed document cancel body").unwrap();
            encoder.finish().unwrap();
        }
        let store = DocumentCacheStore::new(root.join("cache"), [11u8; 32]).unwrap();
        let receipt = store
            .encrypt_gzip_file(
                "cache-hung-1",
                &CacheHeader {
                    schema_version: CACHE_SCHEMA_VERSION,
                    user_id: "user-1".to_string(),
                    server_device_id: "device-1".to_string(),
                    source_id: "source-1".to_string(),
                    job_id: "job-hung-1".to_string(),
                    ingestion_revision: "rev-1".to_string(),
                    parser_version: "parser-v1".to_string(),
                    payload_format: Some("parsed-document-v1".to_string()),
                    source_asset_sha256: Some("a".repeat(64)),
                    parser_id: Some("parser".to_string()),
                    normalization_version: Some("n1".to_string()),
                    ocr_model_version: None,
                    plain_text_sha256: None,
                },
                &gzip_path,
                [12u8; 32],
            )
            .unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let (request_seen_tx, request_seen_rx) = mpsc::channel();
        let (release_server_tx, release_server_rx) = mpsc::channel();
        let server_thread = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let _ = request_seen_tx.send(());
            let _ = release_server_rx.recv_timeout(Duration::from_secs(5));
        });

        let upload_state = Arc::new(DocumentUploadState::default());
        let (attempt_id, signal) = upload_state.register("job-hung-1").unwrap();
        let cancel_state = upload_state.clone();
        let cancel_thread = thread::spawn(move || {
            request_seen_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            cancel_state.cancel("job-hung-1").unwrap();
        });

        let scope = CacheScope {
            user_id: "user-1".to_string(),
            server_device_id: "device-1".to_string(),
            source_id: "source-1".to_string(),
            job_id: "job-hung-1".to_string(),
            ingestion_revision: "rev-1".to_string(),
        };
        let reader = store.open_decrypted_reader("cache-hung-1", &scope).unwrap();
        let mut req = request();
        req.upload_url = format!("http://{addr}/upload");
        req.cache_id = "cache-hung-1".to_string();
        req.job_id = "job-hung-1".to_string();
        req.expected_size = receipt.payload_bytes;
        req.expected_payload_sha256 = receipt.payload_sha256;
        let headers = build_headers(&req).unwrap();

        let started = Instant::now();
        let client = upload_state.upload_client().unwrap();
        let err = tauri::async_runtime::block_on(execute_document_upload_put_with_signal(
            req, headers, reader, signal, client,
        ))
        .unwrap_err();
        assert_eq!(err, "DOCUMENT_UPLOAD_CANCELLED");
        assert!(started.elapsed() < Duration::from_secs(2));
        assert_eq!(store.delete("cache-hung-1"), Ok(true));
        assert!(!store.cache_path("cache-hung-1").unwrap().exists());

        upload_state.finish("job-hung-1", attempt_id);
        assert!(upload_state.active.lock().unwrap().is_empty());
        let _ = release_server_tx.send(());
        let _ = cancel_thread.join();
        let _ = server_thread.join();
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn upload_headers_reject_forbidden_hop_by_hop_and_oversized_headers() {
        for forbidden in ["Host", "Connection", "Transfer-Encoding", "Upgrade"] {
            let mut req = request();
            req.headers
                .insert(forbidden.to_string(), "evil-value".to_string());
            assert_eq!(
                validate_request(&req),
                Err("DOCUMENT_UPLOAD_HEADER_FORBIDDEN".to_string())
            );
        }

        let mut oversized = request();
        oversized.headers = HashMap::from([
            ("x-meta-1".to_string(), "a".repeat(8 * 1024)),
            ("x-meta-2".to_string(), "b".repeat(8 * 1024)),
            ("x-meta-3".to_string(), "c".repeat(8 * 1024)),
            ("x-meta-4".to_string(), "d".repeat(8 * 1024)),
            ("x-meta-5".to_string(), "e".repeat(128)),
        ]);
        assert_eq!(
            validate_request(&oversized),
            Err("DOCUMENT_UPLOAD_HEADER_INVALID".to_string())
        );
    }

    #[test]
    fn upload_request_rejects_expected_size_over_max_local_derived_bytes() {
        let mut oversized = request();
        oversized.expected_size = MAX_LOCAL_DERIVED_BYTES + 1;
        assert_eq!(
            validate_request(&oversized),
            Err("DOCUMENT_UPLOAD_REQUEST_INVALID".to_string())
        );
    }
}
