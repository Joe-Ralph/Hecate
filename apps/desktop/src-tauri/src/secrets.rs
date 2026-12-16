//! AI key storage in the OS keychain. There is deliberately no command that
//! returns a stored secret: the webview can set, test for and delete a key,
//! but only Rust code (see `ai.rs`) can read it.

use keyring::Entry;

const SERVICE_NAME: &str = "com.hecate.pkm";

fn entry(key: &str) -> Result<Entry, String> {
    Entry::new(SERVICE_NAME, key).map_err(|e| e.to_string())
}

pub fn read(key: &str) -> Result<Option<String>, String> {
    match entry(key)?.get_password() {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command(async)]
pub fn store_secret(key: String, secret: String) -> Result<(), String> {
    entry(&key)?.set_password(&secret).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn has_secret(key: String) -> Result<bool, String> {
    read(&key).map(|s| s.is_some())
}

#[tauri::command(async)]
pub fn delete_secret(key: String) -> Result<(), String> {
    match entry(&key)?.delete_password() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}
