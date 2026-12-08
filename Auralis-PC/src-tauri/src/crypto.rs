use aes_gcm::aead::OsRng;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use rand::RngCore;
use std::sync::Mutex;

const KEYRING_SERVICE: &str = "auralis";
const KEYRING_USER: &str = "master_key";
const MASTER_KEY_NOT_FOUND: &str = "Master key not found. Please initialize encryption first.";
static MASTER_KEY_INIT_LOCK: Mutex<()> = Mutex::new(());

pub(crate) fn get_master_key_bytes() -> Result<Vec<u8>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Keyring access failed: {e}"))?;
    let encoded = match entry.get_password() {
        Ok(encoded) => encoded,
        Err(keyring::Error::NoEntry) => return Err(MASTER_KEY_NOT_FOUND.to_string()),
        Err(error) => return Err(format!("Keyring read failed: {error}")),
    };
    B64.decode(encoded)
        .map_err(|e| format!("Invalid master key encoding: {e}"))
}

/// Establishes the first-use key at the native package boundary. Existing
/// encrypted caches continue to use `get_master_key_bytes` so a missing key
/// cannot be silently replaced while attempting recovery.
pub(crate) fn ensure_master_key_bytes() -> Result<Vec<u8>, String> {
    match get_master_key_bytes() {
        Ok(key_bytes) => Ok(key_bytes),
        Err(error) if error == MASTER_KEY_NOT_FOUND => {
            crypto_generate_master_key_sync()?;
            get_master_key_bytes()
        }
        Err(error) => Err(error),
    }
}

fn generate_key_if_missing_with_lock<FGet, FSet>(
    lock: &Mutex<()>,
    get_existing: FGet,
    store_new: FSet,
) -> Result<bool, String>
where
    FGet: FnOnce() -> Result<Option<String>, String>,
    FSet: FnOnce(&str) -> Result<(), String>,
{
    let _guard = lock
        .lock()
        .map_err(|_| "Keyring initialization lock poisoned".to_string())?;
    if get_existing()?.is_some() {
        return Ok(false);
    }
    let mut key_bytes = [0u8; 32];
    OsRng.fill_bytes(&mut key_bytes);
    let encoded = B64.encode(key_bytes);
    store_new(&encoded)?;
    Ok(true)
}

fn crypto_generate_master_key_sync() -> Result<bool, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Keyring access failed: {e}"))?;
    generate_key_if_missing_with_lock(
        &MASTER_KEY_INIT_LOCK,
        || match entry.get_password() {
            Ok(existing) => Ok(Some(existing)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(format!("Keyring read failed: {error}")),
        },
        |encoded| {
            entry
                .set_password(encoded)
                .map_err(|e| format!("Failed to store master key: {e}"))
        },
    )
}

#[tauri::command]
pub async fn crypto_generate_master_key() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(crypto_generate_master_key_sync)
        .await
        .map_err(|_| "CRYPTO_MASTER_KEY_GENERATE_TASK_JOIN_FAILED".to_string())?
}

fn crypto_has_master_key_sync() -> Result<bool, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER)
        .map_err(|e| format!("Keyring access failed: {e}"))?;
    match entry.get_password() {
        Ok(_) => Ok(true),
        Err(keyring::Error::NoEntry) => Ok(false),
        Err(error) => Err(format!("Keyring read failed: {error}")),
    }
}

#[tauri::command]
pub async fn crypto_has_master_key() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(crypto_has_master_key_sync)
        .await
        .map_err(|_| "CRYPTO_MASTER_KEY_CHECK_TASK_JOIN_FAILED".to_string())?
}

#[cfg(test)]
mod tests {
    #[cfg(windows)]
    struct TestCredentialCleanup {
        service: String,
        user: String,
    }

    #[cfg(windows)]
    impl Drop for TestCredentialCleanup {
        fn drop(&mut self) {
            if let Ok(entry) = keyring::Entry::new(&self.service, &self.user) {
                let _ = entry.delete_credential();
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn keyring_persists_across_fresh_entries() {
        use std::time::{SystemTime, UNIX_EPOCH};

        let suffix = format!(
            "{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("system clock must be after UNIX_EPOCH")
                .as_nanos()
        );
        let service = format!("auralis-runtime-test-{suffix}");
        let user = format!("entry-{suffix}");
        let cleanup = TestCredentialCleanup {
            service: service.clone(),
            user: user.clone(),
        };
        let secret = format!("secret-{suffix}");

        let first = keyring::Entry::new(&service, &user).expect("first keyring entry must open");
        let _ = first.delete_credential();
        first
            .set_password(&secret)
            .expect("first keyring entry must write");

        let second = keyring::Entry::new(&service, &user).expect("second keyring entry must open");
        assert_eq!(
            second
                .get_password()
                .expect("second keyring entry must read"),
            secret
        );

        drop(cleanup);
    }

    #[test]
    fn generate_key_if_missing_serializes_concurrent_initialization() {
        use std::sync::{Arc, Barrier, Mutex};
        use std::thread;
        use std::time::Duration;

        let init_lock = Arc::new(Mutex::new(()));
        let store: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let writes = Arc::new(Mutex::new(0_usize));
        let barrier = Arc::new(Barrier::new(8));
        let mut handles = Vec::new();

        for _ in 0..8 {
            let init_lock = Arc::clone(&init_lock);
            let store = Arc::clone(&store);
            let writes = Arc::clone(&writes);
            let barrier = Arc::clone(&barrier);
            handles.push(thread::spawn(move || {
                barrier.wait();
                super::generate_key_if_missing_with_lock(
                    &init_lock,
                    || {
                        let existing = store.lock().unwrap().clone();
                        thread::sleep(Duration::from_millis(5));
                        Ok(existing)
                    },
                    |encoded| {
                        *writes.lock().unwrap() += 1;
                        *store.lock().unwrap() = Some(encoded.to_string());
                        Ok(())
                    },
                )
                .unwrap()
            }));
        }

        let results: Vec<bool> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        assert_eq!(results.iter().filter(|created| **created).count(), 1);
        assert_eq!(*writes.lock().unwrap(), 1);
        assert!(store.lock().unwrap().is_some());
    }
}
