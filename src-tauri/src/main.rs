#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};

mod fsutil;
mod secret;
mod settings;
mod telegram;

#[derive(Serialize, Deserialize, Clone)]
struct Note {
    id: String,
    title: String,
    body: String,
    created: u64,
    updated: u64,
    pinned: bool,
}

struct Store {
    path: PathBuf,
    notes: Vec<Note>,
    /// the main file holds a state that can be read back; the backup is only rotated from one
    main_ok: bool,
}

impl Store {
    fn load(path: PathBuf) -> Self {
        let parse = |p: &Path| {
            fs::read(p)
                .ok()
                .and_then(|data| serde_json::from_slice::<Vec<Note>>(&data).ok())
        };
        // a damaged file must not wipe the notes: fall back to the backup and keep the damaged copy aside
        let (notes, main_ok) = match parse(&path) {
            Some(notes) => (notes, true),
            None if path.exists() => {
                let _ = fs::copy(&path, path.with_extension("corrupt.json"));
                (
                    parse(&path.with_extension("json.bak")).unwrap_or_default(),
                    false,
                )
            }
            None => (Vec::new(), true),
        };
        Self {
            path,
            notes,
            main_ok,
        }
    }

    fn save(&mut self) {
        let Ok(data) = serde_json::to_vec_pretty(&self.notes) else {
            return;
        };
        // the backup only ever holds a state that could be read back
        if self.main_ok {
            let _ = fs::copy(&self.path, self.path.with_extension("json.bak"));
        }
        if fsutil::write_atomic(&self.path, &data).is_ok() {
            self.main_ok = true;
        }
    }

    fn now() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64
    }

    fn new_id() -> String {
        let n = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        format!("{:x}", n)
    }
}

#[tauri::command]
fn list_notes(store: State<'_, Mutex<Store>>) -> Vec<Note> {
    let mut notes = store.lock().unwrap().notes.clone();
    notes.sort_by(|a, b| b.updated.cmp(&a.updated));
    notes
}

#[tauri::command]
fn create_note(store: State<'_, Mutex<Store>>) -> Note {
    let mut st = store.lock().unwrap();
    let now = Store::now();
    let note = Note {
        id: Store::new_id(),
        title: String::new(),
        body: String::new(),
        created: now,
        updated: now,
        pinned: false,
    };
    st.notes.push(note.clone());
    st.save();
    note
}

#[tauri::command]
fn save_note(
    store: State<'_, Mutex<Store>>,
    id: String,
    title: String,
    body: String,
) -> Option<Note> {
    let mut st = store.lock().unwrap();
    let note = st.notes.iter_mut().find(|n| n.id == id)?;
    note.title = title;
    note.body = body;
    note.updated = Store::now();
    let note = note.clone();
    st.save();
    Some(note)
}

#[tauri::command]
fn toggle_pin(store: State<'_, Mutex<Store>>, id: String) -> Option<Note> {
    let mut st = store.lock().unwrap();
    let note = st.notes.iter_mut().find(|n| n.id == id)?;
    note.pinned = !note.pinned;
    note.updated = Store::now();
    let note = note.clone();
    st.save();
    Some(note)
}

#[tauri::command]
fn delete_note(store: State<'_, Mutex<Store>>, id: String) {
    let mut st = store.lock().unwrap();
    st.notes.retain(|n| n.id != id);
    st.save();
}

// Env-gated UI-state hooks for headless visual checks: TASKS_UITEST=menu|dialog
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // TASKS_DATA_DIR points the app at another data folder (demo screenshots, support)
            let dir = match std::env::var_os("TASKS_DATA_DIR") {
                Some(d) => PathBuf::from(d),
                None => app.path().app_data_dir()?,
            };
            fs::create_dir_all(&dir)?;
            // one writer for the data files: a second launch exits instead of racing the first
            let lock = match fs::OpenOptions::new()
                .write(true)
                .create(true)
                .share_mode(0)
                .open(dir.join(".lock"))
            {
                Ok(lock) => lock,
                Err(e) => {
                    eprintln!("Tasks: data folder is unavailable or already in use ({e})");
                    std::process::exit(1);
                }
            };
            app.manage(lock);
            app.manage(Mutex::new(Store::load(dir.join("notes.json"))));
            settings::init(dir.clone());
            telegram::init(dir.clone());

            if let Ok(mode) = std::env::var("TASKS_UITEST") {
                let window = app.get_webview_window("main").unwrap();
                std::thread::spawn(move || {
                    // page readiness varies; the JS side dedupes repeated calls
                    for _ in 0..45 {
                        std::thread::sleep(std::time::Duration::from_millis(700));
                        let _ = window.eval(&format!(
                            "window.__uitest && window.__uitest({:?})",
                            mode
                        ));
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            list_notes,
            create_note,
            save_note,
            toggle_pin,
            delete_note,
            settings::get_settings,
            settings::set_settings,
            telegram::tg_status,
            telegram::tg_setup,
            telegram::tg_request_code,
            telegram::tg_verify,
            telegram::tg_verify_password,
            telegram::tg_notes,
            telegram::tg_cached,
            telegram::tg_hide,
            telegram::tg_disconnect
        ])
        .build(tauri::generate_context!())
        .expect("failed to build notes app")
        .run(|_, event| {
            // the Telegram session is plaintext only while the app is open
            if let tauri::RunEvent::Exit = event {
                telegram::lock_secrets();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTE: &str =
        r#"{"id":"1","title":"a","body":"","created":0,"updated":0,"pinned":false}"#;

    fn scratch() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("tasks-store-{}", Store::new_id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn add(st: &mut Store, id: &str) {
        st.notes.push(Note {
            id: id.into(),
            title: id.into(),
            body: String::new(),
            created: 0,
            updated: 0,
            pinned: false,
        });
    }

    fn read(path: &Path) -> Vec<Note> {
        serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
    }

    #[test]
    fn damaged_file_falls_back_to_the_backup_and_keeps_it() {
        let dir = scratch();
        let path = dir.join("notes.json");
        let bak = dir.join("notes.json.bak");
        fs::write(&path, format!("[{NOTE}]")).unwrap();

        let mut st = Store::load(path.clone());
        add(&mut st, "2");
        st.save(); // the good state rotates into the backup
        assert_eq!(read(&bak).len(), 1);

        fs::write(&path, "{\"oops\": tru").unwrap();
        let mut st = Store::load(path.clone());
        assert_eq!(st.notes.len(), 1); // the backup is one save behind: the last save is gone, the rest survives
        assert_eq!(
            fs::read_to_string(dir.join("notes.corrupt.json")).unwrap(),
            "{\"oops\": tru"
        );

        add(&mut st, "3");
        st.save();
        assert_eq!(read(&bak).len(), 1); // the damaged file never reached the backup
        assert_eq!(read(&path).len(), 2);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn fresh_install_starts_empty() {
        let dir = scratch();
        let mut st = Store::load(dir.join("notes.json"));
        assert!(st.notes.is_empty());
        add(&mut st, "1");
        st.save();
        assert_eq!(read(&dir.join("notes.json")).len(), 1);
        assert!(!dir.join("notes.tmp").exists()); // the temp file is renamed away
        fs::remove_dir_all(&dir).unwrap();
    }
}
