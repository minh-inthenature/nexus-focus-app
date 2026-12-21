use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use url::Url;

const ALLOWED_CALLBACK_PATHS: &[&str] = &[
    "/auth/callback",
    "/auth/google-drive/callback",
    "/auth/google-calendar/callback",
];

const DEFAULT_TIMEOUT_SECS: u64 = 300;
const MIN_TIMEOUT_SECS: u64 = 30;
const MAX_TIMEOUT_SECS: u64 = 600;

static SESSION_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Default)]
pub struct LoopbackManager {
    sessions: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl LoopbackManager {
    fn register(&self, session_id: String, cancelled: Arc<AtomicBool>) {
        if let Ok(mut guard) = self.sessions.lock() {
            guard.insert(session_id, cancelled);
        }
    }

    fn cancel(&self, session_id: &str) {
        if let Ok(mut guard) = self.sessions.lock() {
            if let Some(flag) = guard.remove(session_id) {
                flag.store(true, Ordering::SeqCst);
            }
        }
    }

    fn remove(&self, session_id: &str) {
        if let Ok(mut guard) = self.sessions.lock() {
            guard.remove(session_id);
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopbackStartInfo {
    pub session_id: String,
    pub port: u16,
    pub redirect_uri: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LoopbackCallbackPayload {
    pub session_id: String,
    pub path: String,
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

pub fn is_allowed_callback_path(path: &str) -> bool {
    ALLOWED_CALLBACK_PATHS.contains(&path)
}

fn generate_session_id() -> String {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("oauth-{nanos}-{seq}")
}

pub fn parse_http_request_target(raw_request: &str) -> Option<(String, String)> {
    let first_line = raw_request.lines().next()?.trim();
    let mut parts = first_line.split_whitespace();
    let method = parts.next()?.to_ascii_uppercase();
    let target = parts.next()?;
    if method != "GET" {
        return None;
    }
    Some((method, target.to_string()))
}

pub fn parse_callback_target(
    session_id: &str,
    expected_path: &str,
    target: &str,
) -> Option<LoopbackCallbackPayload> {
    let full = format!("http://127.0.0.1{target}");
    let parsed = Url::parse(&full).ok()?;
    if parsed.path() != expected_path {
        return None;
    }

    let mut code: Option<String> = None;
    let mut state: Option<String> = None;
    let mut error: Option<String> = None;
    let mut error_description: Option<String> = None;

    for (k, v) in parsed.query_pairs() {
        match k.as_ref() {
            "code" if !v.is_empty() => code = Some(v.into_owned()),
            "state" if !v.is_empty() => state = Some(v.into_owned()),
            "error" if !v.is_empty() => error = Some(v.into_owned()),
            "error_description" if !v.is_empty() => error_description = Some(v.into_owned()),
            _ => {}
        }
    }

    Some(LoopbackCallbackPayload {
        session_id: session_id.to_string(),
        path: expected_path.to_string(),
        code,
        state,
        error,
        error_description,
    })
}

fn write_http_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn callback_html(success: bool) -> &'static str {
    if success {
        r#"<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Nexus — Authorization Complete</title></head>
<body style="margin:0;background:#0A0E0C;color:#ECEAE4;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;">
  <main style="max-width:420px;padding:32px;border:1px solid #262A27;border-radius:12px;background:#121714;text-align:center;">
    <h1 style="margin:0 0 10px;font-size:18px;font-weight:600;">Authorization received</h1>
    <p style="margin:0;font-size:14px;line-height:1.5;color:#A8A69E;">You can close this browser tab and return to Nexus Desktop.</p>
  </main>
</body>
</html>"#
    } else {
        r#"<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Nexus — Authorization Error</title></head>
<body style="margin:0;background:#0A0E0C;color:#ECEAE4;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;">
  <main style="max-width:420px;padding:32px;border:1px solid #3D2222;border-radius:12px;background:#171212;text-align:center;">
    <h1 style="margin:0 0 10px;font-size:18px;font-weight:600;">Authorization incomplete</h1>
    <p style="margin:0;font-size:14px;line-height:1.5;color:#A8A69E;">Return to Nexus Desktop to review the error message or try again.</p>
  </main>
</body>
</html>"#
    }
}

fn read_request_from_stream(stream: &mut TcpStream) -> Option<String> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let mut buf = [0u8; 8192];
    let n = stream.read(&mut buf).ok()?;
    if n == 0 {
        return None;
    }
    Some(String::from_utf8_lossy(&buf[..n]).into_owned())
}

fn run_loopback_listener<F>(
    listener: TcpListener,
    session_id: String,
    expected_path: String,
    cancelled: Arc<AtomicBool>,
    timeout: Duration,
    on_result: F,
) where
    F: FnOnce(LoopbackCallbackPayload),
{
    let deadline = Instant::now() + timeout;

    loop {
        if cancelled.load(Ordering::SeqCst) {
            on_result(LoopbackCallbackPayload {
                session_id,
                path: expected_path,
                code: None,
                state: None,
                error: Some("cancelled".to_string()),
                error_description: Some("OAuth sign-in was cancelled.".to_string()),
            });
            return;
        }

        if Instant::now() >= deadline {
            on_result(LoopbackCallbackPayload {
                session_id,
                path: expected_path,
                code: None,
                state: None,
                error: Some("timeout".to_string()),
                error_description: Some(
                    "Timed out waiting for browser authorization callback.".to_string(),
                ),
            });
            return;
        }

        match listener.accept() {
            Ok((mut stream, _addr)) => {
                let raw = match read_request_from_stream(&mut stream) {
                    Some(req) => req,
                    None => continue,
                };
                let Some((_method, target)) = parse_http_request_target(&raw) else {
                    write_http_response(
                        &mut stream,
                        "405 Method Not Allowed",
                        "text/plain; charset=utf-8",
                        "Method Not Allowed",
                    );
                    continue;
                };

                if let Some(payload) = parse_callback_target(&session_id, &expected_path, &target) {
                    // AUD-033: Ignore empty probe/prefetch requests without code or error.
                    if payload.code.is_none() && payload.error.is_none() {
                        write_http_response(
                            &mut stream,
                            "204 No Content",
                            "text/plain; charset=utf-8",
                            "",
                        );
                        continue;
                    }
                    let is_ok = payload.error.is_none();
                    write_http_response(
                        &mut stream,
                        "200 OK",
                        "text/html; charset=utf-8",
                        callback_html(is_ok),
                    );
                    on_result(payload);
                    return;
                }

                write_http_response(
                    &mut stream,
                    "404 Not Found",
                    "text/plain; charset=utf-8",
                    "Not Found",
                );
            }
            Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(err) => {
                on_result(LoopbackCallbackPayload {
                    session_id,
                    path: expected_path,
                    code: None,
                    state: None,
                    error: Some("listener_error".to_string()),
                    error_description: Some(err.to_string()),
                });
                return;
            }
        }
    }
}

#[tauri::command]
pub fn oauth_start_loopback(
    app: AppHandle,
    manager: State<'_, LoopbackManager>,
    expected_path: String,
    timeout_secs: Option<u64>,
) -> Result<LoopbackStartInfo, String> {
    if !is_allowed_callback_path(&expected_path) {
        return Err(format!("Unsupported OAuth callback path: {expected_path}"));
    }

    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("Failed to bind local OAuth callback port: {e}"))?;
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure OAuth callback listener: {e}"))?;

    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read bound OAuth port: {e}"))?
        .port();

    let session_id = generate_session_id();
    let redirect_uri = format!("http://127.0.0.1:{port}{expected_path}");
    let cancelled = Arc::new(AtomicBool::new(false));
    manager.register(session_id.clone(), Arc::clone(&cancelled));

    let clamped_secs = timeout_secs
        .unwrap_or(DEFAULT_TIMEOUT_SECS)
        .clamp(MIN_TIMEOUT_SECS, MAX_TIMEOUT_SECS);
    let session_id_clone = session_id.clone();

    std::thread::spawn(move || {
        run_loopback_listener(
            listener,
            session_id_clone.clone(),
            expected_path,
            cancelled,
            Duration::from_secs(clamped_secs),
            move |payload| {
                if let Some(mgr) = app.try_state::<LoopbackManager>() {
                    mgr.remove(&session_id_clone);
                }
                let _ = app.emit("oauth-loopback-callback", payload);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            },
        );
    });

    Ok(LoopbackStartInfo {
        session_id,
        port,
        redirect_uri,
    })
}

#[tauri::command]
pub fn oauth_cancel_loopback(
    manager: State<'_, LoopbackManager>,
    session_id: String,
) -> Result<(), String> {
    manager.cancel(&session_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn validates_callback_paths_strictly() {
        assert!(is_allowed_callback_path("/auth/callback"));
        assert!(is_allowed_callback_path("/auth/google-drive/callback"));
        assert!(is_allowed_callback_path("/auth/google-calendar/callback"));
        assert!(!is_allowed_callback_path("/evil"));
        assert!(!is_allowed_callback_path("/auth/callback/extra"));
        assert!(!is_allowed_callback_path("/../auth/callback"));
    }

    #[test]
    fn parses_callback_query_parameters_and_url_decoding() {
        let parsed = parse_callback_target(
            "sess-1",
            "/auth/google-drive/callback",
            "/auth/google-drive/callback?code=4%2F0AfJoh&state=st-123",
        )
        .expect("should parse valid callback");

        assert_eq!(parsed.session_id, "sess-1");
        assert_eq!(parsed.code.as_deref(), Some("4/0AfJoh"));
        assert_eq!(parsed.state.as_deref(), Some("st-123"));
        assert_eq!(parsed.error, None);

        assert!(parse_callback_target("sess-1", "/auth/callback", "/favicon.ico").is_none());
    }

    #[test]
    fn handles_single_use_loopback_http_round_trip() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let port = listener.local_addr().unwrap().port();
        let cancelled = Arc::new(AtomicBool::new(false));
        let (tx, rx) = mpsc::channel();

        std::thread::spawn(move || {
            run_loopback_listener(
                listener,
                "sess-loop".to_string(),
                "/auth/callback".to_string(),
                cancelled,
                Duration::from_secs(5),
                move |payload| {
                    let _ = tx.send(payload);
                },
            );
        });

        let mut favicon = TcpStream::connect(("127.0.0.1", port)).unwrap();
        favicon
            .write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let mut fav_resp = String::new();
        let _ = favicon.read_to_string(&mut fav_resp);
        assert!(fav_resp.starts_with("HTTP/1.1 404 Not Found"));

        let mut client = TcpStream::connect(("127.0.0.1", port)).unwrap();
        client
            .write_all(
                b"GET /auth/callback?code=pkce-xyz&state=abc HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .unwrap();
        let mut ok_resp = String::new();
        let _ = client.read_to_string(&mut ok_resp);
        assert!(ok_resp.starts_with("HTTP/1.1 200 OK"));

        let payload = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(payload.code.as_deref(), Some("pkce-xyz"));
        assert_eq!(payload.state.as_deref(), Some("abc"));
        assert_eq!(payload.error, None);
    }
}
