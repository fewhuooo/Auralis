use std::fs::{self, File, OpenOptions, TryLockError};
use std::io;
use std::path::{Path, PathBuf};

const LOCK_FILE_NAME: &str = "auralis.instance.lock";
const META_FILE_NAME: &str = "auralis.instance.meta";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunningInstanceMeta {
    pub pid: u32,
    pub hwnd: Option<isize>,
}

#[derive(Debug)]
pub enum SingleInstanceAcquireError {
    AlreadyRunning(Option<RunningInstanceMeta>),
    Io(io::Error),
}

#[derive(Debug)]
pub struct SingleInstanceGuard {
    _lock_file: File,
    meta_path: PathBuf,
}

impl SingleInstanceGuard {
    pub fn record_main_window(&self, hwnd: Option<isize>) {
        let meta = RunningInstanceMeta {
            pid: std::process::id(),
            hwnd,
        };
        if let Err(error) = write_meta_best_effort(&self.meta_path, &meta) {
            eprintln!(
                "[Single Instance] warning: failed to update instance metadata {}: {error}",
                self.meta_path.display()
            );
        }
    }
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.meta_path);
    }
}

pub fn try_acquire(app_data_dir: &Path) -> Result<SingleInstanceGuard, SingleInstanceAcquireError> {
    fs::create_dir_all(app_data_dir).map_err(SingleInstanceAcquireError::Io)?;
    let lock_path = app_data_dir.join(LOCK_FILE_NAME);
    let meta_path = app_data_dir.join(META_FILE_NAME);
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(SingleInstanceAcquireError::Io)?;

    match file.try_lock() {
        Ok(()) => {
            let guard = SingleInstanceGuard {
                _lock_file: file,
                meta_path,
            };
            guard.record_main_window(None);
            Ok(guard)
        }
        Err(TryLockError::WouldBlock) => {
            let existing = read_meta(&meta_path);
            Err(SingleInstanceAcquireError::AlreadyRunning(existing))
        }
        Err(TryLockError::Error(error)) => Err(SingleInstanceAcquireError::Io(error)),
    }
}

fn format_meta(meta: &RunningInstanceMeta) -> String {
    match meta.hwnd {
        Some(hwnd) if hwnd != 0 => format!("pid={}\nhwnd={hwnd}\n", meta.pid),
        _ => format!("pid={}\n", meta.pid),
    }
}

fn parse_meta(content: &str) -> Option<RunningInstanceMeta> {
    let mut pid: Option<u32> = None;
    let mut hwnd: Option<isize> = None;
    for line in content.lines() {
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let value = value.trim();
        match key.trim() {
            "pid" => pid = value.parse::<u32>().ok().filter(|&id| id > 0),
            "hwnd" => hwnd = value.parse::<isize>().ok().filter(|&handle| handle != 0),
            _ => {}
        }
    }
    Some(RunningInstanceMeta { pid: pid?, hwnd })
}

fn read_meta(path: &Path) -> Option<RunningInstanceMeta> {
    let content = fs::read_to_string(path).ok()?;
    parse_meta(&content)
}

fn write_meta_best_effort(path: &Path, meta: &RunningInstanceMeta) -> io::Result<()> {
    let content = format_meta(meta);
    let temp_path = path.with_extension("meta.tmp");
    fs::write(&temp_path, content.as_bytes())?;
    match fs::rename(&temp_path, path) {
        Ok(()) => Ok(()),
        Err(error) => {
            // Windows rename may fail when destination already exists; fall back to direct replace.
            let _ = fs::remove_file(path);
            match fs::rename(&temp_path, path) {
                Ok(()) => Ok(()),
                Err(_) => {
                    let _ = fs::remove_file(&temp_path);
                    Err(error)
                }
            }
        }
    }
}

#[cfg(windows)]
pub fn focus_existing_window(meta: Option<&RunningInstanceMeta>) -> bool {
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowThreadProcessId, IsIconic, IsWindow, SetForegroundWindow, ShowWindow, SW_RESTORE,
        SW_SHOW,
    };

    let Some(meta) = meta else {
        return false;
    };
    let Some(raw_hwnd) = meta.hwnd else {
        return false;
    };
    if raw_hwnd == 0 {
        return false;
    }
    let hwnd = raw_hwnd as HWND;
    unsafe {
        if IsWindow(hwnd) == 0 {
            return false;
        }
        let mut owner_pid: u32 = 0;
        let _ = GetWindowThreadProcessId(hwnd, &mut owner_pid);
        if owner_pid != meta.pid {
            return false;
        }
        let command = if IsIconic(hwnd) != 0 {
            SW_RESTORE
        } else {
            SW_SHOW
        };
        let _ = ShowWindow(hwnd, command);
        SetForegroundWindow(hwnd) != 0
    }
}

#[cfg(not(windows))]
pub fn focus_existing_window(_meta: Option<&RunningInstanceMeta>) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static TEST_COUNTER: AtomicUsize = AtomicUsize::new(0);

    fn temp_dir(label: &str) -> PathBuf {
        let id = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "auralis-single-instance-{label}-{}-{id}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn second_acquire_in_same_dir_fails_until_first_guard_drops() {
        let dir = temp_dir("same");
        let first = try_acquire(&dir).expect("first instance should acquire lock");
        first.record_main_window(Some(12345));

        match try_acquire(&dir) {
            Err(SingleInstanceAcquireError::AlreadyRunning(Some(meta))) => {
                assert_eq!(meta.pid, std::process::id());
                assert_eq!(meta.hwnd, Some(12345));
            }
            other => panic!("expected AlreadyRunning with metadata, got {other:?}"),
        }

        drop(first);
        assert!(
            !dir.join(META_FILE_NAME).exists(),
            "dropping guard should clean up meta file"
        );

        let reacquired = try_acquire(&dir).expect("lock should be available after drop");
        drop(reacquired);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn different_data_dirs_can_hold_locks_concurrently() {
        let dir_a = temp_dir("concurrent-a");
        let dir_b = temp_dir("concurrent-b");
        let guard_a = try_acquire(&dir_a).expect("dir_a lock");
        let guard_b = try_acquire(&dir_b).expect("dir_b lock");
        drop(guard_a);
        drop(guard_b);
        let _ = fs::remove_dir_all(&dir_a);
        let _ = fs::remove_dir_all(&dir_b);
    }

    #[test]
    fn meta_parser_handles_valid_partial_and_invalid_content() {
        assert_eq!(
            parse_meta("pid=42\nhwnd=99\n"),
            Some(RunningInstanceMeta {
                pid: 42,
                hwnd: Some(99)
            })
        );
        assert_eq!(
            parse_meta("pid=42\n"),
            Some(RunningInstanceMeta {
                pid: 42,
                hwnd: None
            })
        );
        assert_eq!(parse_meta("pid=0\nhwnd=99\n"), None);
        assert_eq!(parse_meta("corrupt payload"), None);
    }

    #[test]
    fn focus_existing_window_returns_false_for_missing_or_zero_hwnd() {
        assert!(!focus_existing_window(None));
        assert!(!focus_existing_window(Some(&RunningInstanceMeta {
            pid: std::process::id(),
            hwnd: None,
        })));
        assert!(!focus_existing_window(Some(&RunningInstanceMeta {
            pid: std::process::id(),
            hwnd: Some(0),
        })));
    }
}
