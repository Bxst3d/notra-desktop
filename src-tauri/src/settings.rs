// App settings — one JSON file next to the notes, edited from the settings page.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::ptr::{null, null_mut};
use std::sync::{Mutex, OnceLock};

use windows_sys::Win32::Foundation::ERROR_FILE_NOT_FOUND;
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE,
    REG_SZ,
};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(default)]
pub struct Settings {
    /// "dark" (chocolate), "light" (cream) or "system"
    pub theme: String,
    /// ask before the window is closed with the close button or Alt+F4; Ctrl+W always closes at once
    pub confirm_close: bool,
    /// start together with Windows
    pub autostart: bool,
    /// proxy for Telegram, e.g. socks5://127.0.0.1:10808; empty = picked automatically
    pub proxy: String,
    /// the close button hides the window instead of quitting
    pub close_to_tray: bool,
    /// action -> key combination, e.g. "delete" -> "Ctrl+Delete"
    #[serde(default = "default_keys")]
    pub keys: std::collections::BTreeMap<String, String>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            theme: "dark".into(),
            confirm_close: true,
            autostart: false,
            proxy: String::new(),
            close_to_tray: false,
            keys: default_keys(),
        }
    }
}

pub fn default_keys() -> std::collections::BTreeMap<String, String> {
    [
        ("new", "Ctrl+N"),
        ("search", "Ctrl+F"),
        ("pin", "Ctrl+P"),
        ("delete", "Ctrl+Delete"),
        ("capture", "Ctrl+Alt+N"),
        ("settings", "Ctrl+,"),
    ]
    .into_iter()
    .map(|(a, k)| (a.to_string(), k.to_string()))
    .collect()
}

const RUN_KEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE: &str = "notra";

static PATH: OnceLock<PathBuf> = OnceLock::new();
static CURRENT: OnceLock<Mutex<Settings>> = OnceLock::new();

pub fn init(dir: PathBuf) {
    let mut settings: Settings = std::fs::read(dir.join("settings.json"))
        .ok()
        .and_then(|d| serde_json::from_slice(&d).ok())
        .unwrap_or_default();
    if settings.keys.is_empty() {
        settings.keys = default_keys();
    }
    // keep the Run entry pointing at the exe that is actually used
    if settings.autostart {
        let _ = set_autostart(true);
    }
    let _ = PATH.set(dir.join("settings.json"));
    let _ = CURRENT.set(Mutex::new(settings));
}

pub fn get() -> Settings {
    CURRENT.get().map(|m| m.lock().unwrap().clone()).unwrap_or_default()
}

#[tauri::command]
pub fn get_settings() -> Settings {
    get()
}

#[tauri::command]
pub fn set_settings(app: tauri::AppHandle, mut s: Settings) -> Result<Settings, String> {
    if !matches!(s.theme.as_str(), "dark" | "light" | "system") {
        return Err("Неизвестная тема".into());
    }
    s.proxy = s.proxy.trim().to_string();
    set_autostart(s.autostart)?;
    let data = serde_json::to_vec_pretty(&s).map_err(|e| e.to_string())?;
    crate::fsutil::write_atomic(PATH.get().unwrap(), &data).map_err(|e| e.to_string())?;
    *CURRENT.get().unwrap().lock().unwrap() = s.clone();
    crate::apply_shortcuts(&app);
    Ok(s)
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

/// Add or remove the per-user Run entry. A value that is already gone counts as removed.
fn set_autostart(on: bool) -> Result<(), String> {
    let subkey = wide(RUN_KEY);
    let name = wide(RUN_VALUE);
    let exe = wide(&std::env::current_exe().map_err(|e| e.to_string())?.to_string_lossy());
    let mut key: HKEY = std::ptr::null_mut();
    // SAFETY: null-terminated wide strings and out-pointers to live locals; the key is closed
    // on every path and nothing is retained by the caller.
    let result = unsafe {
        if RegCreateKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, null(), 0, KEY_SET_VALUE, null(), &mut key, null_mut()) != 0 {
            return Err("Не удалось открыть раздел автозапуска".into());
        }
        let r = if on {
            RegSetValueExW(key, name.as_ptr(), 0, REG_SZ, exe.as_ptr() as *const u8, (exe.len() * 2) as u32)
        } else {
            RegDeleteValueW(key, name.as_ptr())
        };
        RegCloseKey(key);
        r
    };
    if result != 0 && !(result == ERROR_FILE_NOT_FOUND && !on) {
        return Err("Не удалось изменить автозапуск".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_settings_without_keys_get_default_shortcuts() {
        let s: Settings = serde_json::from_str(r#"{"theme":"dark","confirm_close":true}"#).unwrap();
        assert_eq!(s.keys.get("capture").map(String::as_str), Some("Ctrl+Alt+N"));
        assert_eq!(s.keys.len(), 6);
    }

    #[test]
    fn missing_fields_fall_back_to_defaults() {
        assert_eq!(serde_json::from_str::<Settings>("{}").unwrap(), Settings::default());
        let s: Settings = serde_json::from_str(r#"{"theme":"light","future_field":1}"#).unwrap();
        assert_eq!((s.theme.as_str(), s.confirm_close, s.autostart), ("light", true, false));
    }
}
