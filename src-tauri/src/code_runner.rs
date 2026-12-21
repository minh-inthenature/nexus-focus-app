use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;
use uuid::Uuid;

const DEFAULT_TIMEOUT_MS: u64 = 10_000;
const MIN_TIMEOUT_MS: u64 = 1_000;
const MAX_TIMEOUT_MS: u64 = 60_000;
const MAX_STREAM_BYTES: usize = 256 * 1024; // 256 KB per stream
const MAX_SOURCE_BYTES: usize = 1024 * 1024; // 1 MB source cap
const MAX_STDIN_BYTES: usize = 1024 * 1024; // 1 MB stdin cap

#[derive(Default)]
pub struct CodeRunManager {
    active: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl CodeRunManager {
    fn register(&self, run_id: String, flag: Arc<AtomicBool>) {
        if let Ok(mut guard) = self.active.lock() {
            guard.insert(run_id, flag);
        }
    }

    fn cancel(&self, run_id: &str) {
        if let Ok(guard) = self.active.lock() {
            if let Some(flag) = guard.get(run_id) {
                flag.store(true, Ordering::SeqCst);
            }
        }
    }

    fn remove(&self, run_id: &str) {
        if let Ok(mut guard) = self.active.lock() {
            guard.remove(run_id);
        }
    }
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LocalCodeLanguage {
    C,
    Cpp,
    Python,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ToolchainOverrides {
    pub c_compiler: Option<String>,
    pub cpp_compiler: Option<String>,
    pub python_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolchainInfo {
    pub language: LocalCodeLanguage,
    pub available: bool,
    pub executable: Option<String>,
    pub version: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCodeRunRequest {
    pub run_id: String,
    pub language: LocalCodeLanguage,
    pub code: String,
    pub stdin: Option<String>,
    pub timeout_ms: Option<u64>,
    pub overrides: Option<ToolchainOverrides>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCodeRunResult {
    pub ok: bool,
    pub stage: String,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub signal: Option<String>,
    pub duration_ms: u64,
    pub language_version: Option<String>,
    pub error: Option<String>,
}

pub struct TempRunDir {
    path: PathBuf,
}

impl TempRunDir {
    pub fn create(prefix: &str) -> Result<Self, String> {
        let token = Uuid::new_v4().simple();
        let path = std::env::temp_dir().join(format!("{prefix}-{token}"));
        fs::create_dir_all(&path).map_err(|e| format!("Failed to create sandbox temp dir: {e}"))?;
        Ok(Self { path })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempRunDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

pub fn clamp_timeout_ms(raw: Option<u64>) -> u64 {
    raw.unwrap_or(DEFAULT_TIMEOUT_MS)
        .clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS)
}

pub fn truncate_utf8_stream(bytes: &[u8], limit: usize) -> String {
    if bytes.len() <= limit {
        return String::from_utf8_lossy(bytes).into_owned();
    }
    let mut s = String::from_utf8_lossy(&bytes[..limit]).into_owned();
    s.push_str("\n...[output truncated]");
    s
}

fn probe_executable_version(executable: &str) -> Option<String> {
    let trimmed = executable.trim();
    if trimmed.is_empty() {
        return None;
    }
    let output = Command::new(trimmed)
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let fallback = String::from_utf8_lossy(&output.stderr);
    let line = text
        .lines()
        .next()
        .or_else(|| fallback.lines().next())
        .unwrap_or("available")
        .trim()
        .to_string();
    Some(line)
}

pub fn is_allowed_toolchain_executable(language: LocalCodeLanguage, executable: &str) -> bool {
    let trimmed = executable.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return false;
    }
    let file_name = trimmed
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let stem = file_name.strip_suffix(".exe").unwrap_or(&file_name);
    match language {
        LocalCodeLanguage::C => {
            matches!(stem, "gcc" | "clang" | "cc")
                || stem.starts_with("gcc-")
                || stem.starts_with("clang-")
        }
        LocalCodeLanguage::Cpp => {
            matches!(stem, "g++" | "clang++" | "c++")
                || stem.starts_with("g++-")
                || stem.starts_with("clang++-")
        }
        LocalCodeLanguage::Python => {
            matches!(stem, "python" | "python3" | "py") || stem.starts_with("python3.")
        }
    }
}

fn resolve_executable(
    language: LocalCodeLanguage,
    overrides: Option<&ToolchainOverrides>,
) -> Option<(String, String)> {
    let custom = match (language, overrides) {
        (LocalCodeLanguage::C, Some(o)) => o.c_compiler.as_deref(),
        (LocalCodeLanguage::Cpp, Some(o)) => o.cpp_compiler.as_deref(),
        (LocalCodeLanguage::Python, Some(o)) => o.python_path.as_deref(),
        _ => None,
    };

    if let Some(path) = custom.map(str::trim).filter(|s| !s.is_empty()) {
        if !is_allowed_toolchain_executable(language, path) {
            return None;
        }
        if let Some(ver) = probe_executable_version(path) {
            return Some((path.to_string(), ver));
        }
        return None;
    }

    let defaults: &[&str] = match language {
        LocalCodeLanguage::C => &["gcc", "clang"],
        LocalCodeLanguage::Cpp => &["g++", "clang++"],
        LocalCodeLanguage::Python => {
            if cfg!(windows) {
                &["python", "python3"]
            } else {
                &["python3", "python"]
            }
        }
    };

    for candidate in defaults {
        if let Some(ver) = probe_executable_version(candidate) {
            return Some(((*candidate).to_string(), ver));
        }
    }
    None
}

struct ProcessWaitOutput {
    exit_code: Option<i32>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    stop_reason: Option<&'static str>,
}

fn wait_with_timeout_and_cancel(
    mut child: Child,
    timeout: Duration,
    cancelled: &AtomicBool,
) -> Result<ProcessWaitOutput, String> {
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let out_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(r) = stdout_pipe {
            let mut limited = r.take((MAX_STREAM_BYTES + 1) as u64);
            let _ = limited.read_to_end(&mut buf);
        }
        buf
    });
    let err_handle = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(r) = stderr_pipe {
            let mut limited = r.take((MAX_STREAM_BYTES + 1) as u64);
            let _ = limited.read_to_end(&mut buf);
        }
        buf
    });

    let deadline = Instant::now() + timeout;
    let mut reason: Option<&'static str> = None;
    let exit_code = loop {
        if cancelled.load(Ordering::SeqCst) {
            reason = Some("cancelled");
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        if Instant::now() >= deadline {
            reason = Some("timeout");
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(err) => {
                let _ = child.kill();
                return Err(format!("Process wait error: {err}"));
            }
        }
    };

    let stdout_bytes = out_handle.join().unwrap_or_default();
    let stderr_bytes = err_handle.join().unwrap_or_default();
    Ok(ProcessWaitOutput {
        exit_code,
        stdout: stdout_bytes,
        stderr: stderr_bytes,
        stop_reason: reason,
    })
}

#[tauri::command]
pub async fn desktop_detect_toolchains(
    overrides: Option<ToolchainOverrides>,
) -> Vec<ToolchainInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        [
            LocalCodeLanguage::C,
            LocalCodeLanguage::Cpp,
            LocalCodeLanguage::Python,
        ]
        .into_iter()
        .map(
            |language| match resolve_executable(language, overrides.as_ref()) {
                Some((exe, version)) => ToolchainInfo {
                    language,
                    available: true,
                    executable: Some(exe),
                    version: Some(version),
                },
                None => ToolchainInfo {
                    language,
                    available: false,
                    executable: None,
                    version: None,
                },
            },
        )
        .collect()
    })
    .await
    .unwrap_or_default()
}

#[tauri::command]
pub async fn desktop_run_local_code(
    manager: State<'_, CodeRunManager>,
    request: LocalCodeRunRequest,
) -> Result<LocalCodeRunResult, String> {
    if request.code.trim().is_empty() {
        return Ok(LocalCodeRunResult {
            ok: false,
            stage: "compile".to_string(),
            stdout: String::new(),
            stderr: String::new(),
            exit_code: None,
            signal: None,
            duration_ms: 0,
            language_version: None,
            error: Some("No source code to execute.".to_string()),
        });
    }

    if request.code.len() > MAX_SOURCE_BYTES {
        return Err("Source file exceeds the 1 MB execution limit.".to_string());
    }

    if request.stdin.as_deref().is_some_and(|s| s.len() > MAX_STDIN_BYTES) {
        return Err("Standard input exceeds the 1 MB execution limit.".to_string());
    }

    let run_id = request.run_id.clone();
    let cancel_flag = Arc::new(AtomicBool::new(false));
    manager.register(run_id.clone(), Arc::clone(&cancel_flag));

    let worker_cancel = Arc::clone(&cancel_flag);
    let join_result = tauri::async_runtime::spawn_blocking(move || -> Result<LocalCodeRunResult, String> {
        let Some((exe, version)) = resolve_executable(request.language, request.overrides.as_ref())
        else {
            let label = match request.language {
                LocalCodeLanguage::C => "C compiler (gcc/clang)",
                LocalCodeLanguage::Cpp => "C++ compiler (g++/clang++)",
                LocalCodeLanguage::Python => "Python interpreter (python3/python)",
            };
            return Ok(LocalCodeRunResult {
                ok: false,
                stage: "compile".to_string(),
                stdout: String::new(),
                stderr: String::new(),
                exit_code: None,
                signal: None,
                duration_ms: 0,
                language_version: None,
                error: Some(format!(
                    "No local {label} detected. Configure its path in Settings → Desktop."
                )),
            });
        };

        let temp_dir = TempRunDir::create("nexus-code-run")?;
        let timeout = Duration::from_millis(clamp_timeout_ms(request.timeout_ms));
        let started = Instant::now();

        let (run_exe, run_args): (PathBuf, Vec<String>) = match request.language {
            LocalCodeLanguage::C | LocalCodeLanguage::Cpp => {
                let is_cpp = request.language == LocalCodeLanguage::Cpp;
                let src_path = temp_dir
                    .path()
                    .join(if is_cpp { "main.cpp" } else { "main.c" });
                let bin_path =
                    temp_dir
                        .path()
                        .join(if cfg!(windows) { "main.exe" } else { "main" });

                fs::write(&src_path, request.code.as_bytes())
                    .map_err(|e| format!("Failed to write temporary source file: {e}"))?;

                let std_flag = if is_cpp { "-std=c++20" } else { "-std=c17" };
                let compile_child = Command::new(&exe)
                    .args([std_flag, "-Wall", "-Wextra"])
                    .arg(&src_path)
                    .arg("-o")
                    .arg(&bin_path)
                    .current_dir(temp_dir.path())
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                    .map_err(|e| format!("Failed to start compiler `{exe}`: {e}"))?;

                let compile_wait =
                    wait_with_timeout_and_cancel(compile_child, timeout, &worker_cancel)?;
                let duration_ms = started.elapsed().as_millis() as u64;

                if let Some(r) = compile_wait.stop_reason {
                    return Ok(LocalCodeRunResult {
                        ok: false,
                        stage: "compile".to_string(),
                        stdout: truncate_utf8_stream(&compile_wait.stdout, MAX_STREAM_BYTES),
                        stderr: truncate_utf8_stream(&compile_wait.stderr, MAX_STREAM_BYTES),
                        exit_code: None,
                        signal: Some(r.to_string()),
                        duration_ms,
                        language_version: Some(version.clone()),
                        error: Some(if r == "cancelled" {
                            "Compilation cancelled.".to_string()
                        } else {
                            "Compilation timed out.".to_string()
                        }),
                    });
                }

                if compile_wait.exit_code != Some(0) {
                    let stderr = truncate_utf8_stream(&compile_wait.stderr, MAX_STREAM_BYTES);
                    return Ok(LocalCodeRunResult {
                        ok: false,
                        stage: "compile".to_string(),
                        stdout: truncate_utf8_stream(&compile_wait.stdout, MAX_STREAM_BYTES),
                        stderr: stderr.clone(),
                        exit_code: compile_wait.exit_code,
                        signal: None,
                        duration_ms,
                        language_version: Some(version.clone()),
                        error: Some(if stderr.trim().is_empty() {
                            format!(
                                "Compilation failed with exit code {}.",
                                compile_wait.exit_code.unwrap_or(1)
                            )
                        } else {
                            stderr
                        }),
                    });
                }

                (bin_path, Vec::new())
            }
            LocalCodeLanguage::Python => {
                let src_path = temp_dir.path().join("main.py");
                fs::write(&src_path, request.code.as_bytes())
                    .map_err(|e| format!("Failed to write temporary Python file: {e}"))?;
                (
                    PathBuf::from(&exe),
                    vec!["-I".to_string(), src_path.to_string_lossy().into_owned()],
                )
            }
        };

        let mut child = Command::new(&run_exe)
            .args(&run_args)
            .current_dir(temp_dir.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Failed to launch process: {e}"))?;

        if let Some(mut stdin_pipe) = child.stdin.take() {
            if let Some(input) = request.stdin {
                let bytes = input.into_bytes();
                let limit = bytes.len().min(MAX_STDIN_BYTES);
                std::thread::spawn(move || {
                    let _ = stdin_pipe.write_all(&bytes[..limit]);
                });
            }
        }

        let run_wait = wait_with_timeout_and_cancel(child, timeout, &worker_cancel)?;
        let duration_ms = started.elapsed().as_millis() as u64;
        let stdout = truncate_utf8_stream(&run_wait.stdout, MAX_STREAM_BYTES);
        let stderr = truncate_utf8_stream(&run_wait.stderr, MAX_STREAM_BYTES);

        if let Some(r) = run_wait.stop_reason {
            return Ok(LocalCodeRunResult {
                ok: false,
                stage: "run".to_string(),
                stdout,
                stderr,
                exit_code: None,
                signal: Some(r.to_string()),
                duration_ms,
                language_version: Some(version.clone()),
                error: Some(if r == "cancelled" {
                    "Execution cancelled by user.".to_string()
                } else {
                    format!("Execution timed out after {} ms.", timeout.as_millis())
                }),
            });
        }

        let exit_code = run_wait.exit_code;
        let ok = exit_code == Some(0);
        Ok(LocalCodeRunResult {
            ok,
            stage: "run".to_string(),
            stdout,
            stderr: stderr.clone(),
            exit_code,
            signal: None,
            duration_ms,
            language_version: Some(version.clone()),
            error: if ok {
                None
            } else if !stderr.trim().is_empty() {
                Some(stderr)
            } else {
                Some(format!(
                    "Process exited with code {}.",
                    exit_code.unwrap_or(-1)
                ))
            },
        })
    })
    .await;

    manager.remove(&run_id);
    join_result.map_err(|e| format!("Code runner task failed: {e}"))?
}

#[tauri::command]
pub fn desktop_cancel_code_run(
    manager: State<'_, CodeRunManager>,
    run_id: String,
) -> Result<(), String> {
    manager.cancel(&run_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_execution_timeout_safely() {
        assert_eq!(clamp_timeout_ms(None), 10_000);
        assert_eq!(clamp_timeout_ms(Some(100)), 1_000);
        assert_eq!(clamp_timeout_ms(Some(999_999)), 60_000);
    }

    #[test]
    fn truncates_large_output_streams_cleanly() {
        let payload = vec![b'a'; 128];
        let truncated = truncate_utf8_stream(&payload, 16);
        assert!(truncated.starts_with(&"a".repeat(16)));
        assert!(truncated.contains("[output truncated]"));
    }

    #[test]
    fn temp_run_dir_cleans_up_on_drop() {
        let path_copy: PathBuf;
        {
            let dir = TempRunDir::create("nexus-test-drop").unwrap();
            path_copy = dir.path().to_path_buf();
            assert!(path_copy.exists());
            fs::write(path_copy.join("main.py"), b"print(1)").unwrap();
        }
        assert!(!path_copy.exists());
    }

    #[test]
    fn rejects_non_toolchain_executable_overrides() {
        assert!(is_allowed_toolchain_executable(LocalCodeLanguage::C, "gcc"));
        assert!(is_allowed_toolchain_executable(LocalCodeLanguage::Cpp, "C:\\msys64\\bin\\g++.exe"));
        assert!(is_allowed_toolchain_executable(LocalCodeLanguage::Python, "/usr/bin/python3.12"));
        assert!(!is_allowed_toolchain_executable(LocalCodeLanguage::C, "cmd.exe"));
        assert!(!is_allowed_toolchain_executable(LocalCodeLanguage::Cpp, "powershell.exe"));
        assert!(!is_allowed_toolchain_executable(LocalCodeLanguage::Python, "/bin/sh"));
    }
}
