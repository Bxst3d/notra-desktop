#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};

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
}

impl Store {
    fn load(path: PathBuf) -> Self {
        let notes = fs::read(&path)
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();
        Self { path, notes }
    }

    fn save(&self) {
        if let Ok(data) = serde_json::to_vec_pretty(&self.notes) {
            // keep the previous state one save behind, as insurance
            if self.path.exists() {
                let _ = fs::copy(&self.path, self.path.with_extension("json.bak"));
            }
            let _ = fs::write(&self.path, data);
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
fn save_note(store: State<'_, Mutex<Store>>, id: String, title: String, body: String) -> Option<Note> {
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
            let dir = app.path().app_data_dir()?;
            fs::create_dir_all(&dir)?;
            app.manage(Mutex::new(Store::load(dir.join("notes.json"))));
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
        .run(tauri::generate_context!())
        .expect("failed to run notes app");
}
