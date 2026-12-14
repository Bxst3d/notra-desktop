#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::fs;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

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

/// Puts a deleted note back where it was: the id is kept, so nothing else changes.
#[tauri::command]
fn restore_note(store: State<'_, Mutex<Store>>, note: Note) -> Vec<Note> {
    let mut st = store.lock().unwrap();
    if !st.notes.iter().any(|n| n.id == note.id) {
        st.notes.push(note);
        st.save();
    }
    st.notes.clone()
}

/// A note from the quick capture window: no title, always plain text.
fn push_quick_note(notes: &mut Vec<Note>, body: &str) -> Option<Note> {
    let body = body.trim().to_string();
    if body.is_empty() {
        return None;
    }
    let now = Store::now();
    let note = Note {
        id: Store::new_id(),
        title: String::new(),
        body,
        created: now,
        updated: now,
        pinned: false,
    };
    notes.insert(0, note.clone());
    Some(note)
}

#[tauri::command]
fn quick_note(app: AppHandle, store: State<'_, Mutex<Store>>, body: String) -> Option<Note> {
    let mut st = store.lock().unwrap();
    let note = push_quick_note(&mut st.notes, &body)?;
    st.save();
    let _ = app.emit("notes:changed", ());
    Some(note)
}

#[tauri::command]
fn open_backups(app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("backups");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::process::Command::new("explorer")
        .arg(dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Tray actions call the page directly: an event can be missed while the window is hidden,
/// an eval always lands in the loaded page.
fn call_page(app: &AppHandle, js: &str) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval(js);
    }
}

fn hide_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
}

/// The quick capture window: one small always-on-top field, built on the same page.
fn open_capture(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("capture") {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let built = tauri::WebviewWindowBuilder::new(
        app,
        "capture",
        tauri::WebviewUrl::App("capture.html".into()),
    )
    .title("notra")
    .inner_size(520.0, 186.0)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(true)
    .min_inner_size(360.0, 120.0)
    .center()
    .build();
    match built {
        Ok(w) => {
            let _ = w.set_focus();
        }
        Err(e) => log_line(app, &format!("capture window: {e}")),
    }
}

/// Errors that would otherwise vanish: the release build has no console.
fn log_line(app: &AppHandle, msg: &str) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let _ = fs::create_dir_all(&dir);
    if let Ok(mut f) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("notra.log"))
    {
        use std::io::Write;
        let _ = writeln!(f, "{}", msg);
    }
}

/// Registers the capture hotkey from the settings.
pub fn apply_shortcuts(app: &AppHandle) {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();
    let Some(combo) = settings::get().keys.get("capture").cloned() else {
        log_line(app, "shortcut: no capture combination in settings");
        return;
    };
    if let Err(e) = gs.register(combo.as_str()) {
        log_line(app, &format!("shortcut: cannot register {combo}: {e}"));
    }
}

fn make_backup(dir: &Path) -> std::io::Result<()> {
    let src = dir.join("notes.json");
    let Ok(data) = fs::read(&src) else {
        return Ok(());
    };
    let bdir = dir.join("backups");
    fs::create_dir_all(&bdir)?;
    let dst = bdir.join(format!("notes-{}.json", fsutil::today()));
    if fs::read(&dst).map(|old| old == data).unwrap_or(false) {
        return Ok(());
    }
    fsutil::write_atomic(&dst, &data)?;
    // keep the newest thirty
    let mut files: Vec<PathBuf> = fs::read_dir(&bdir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .map(|n| n.starts_with("notes-") && n.ends_with(".json"))
                .unwrap_or(false)
        })
        .collect();
    files.sort();
    while files.len() > 30 {
        let old = files.remove(0);
        let _ = fs::remove_file(old);
    }
    Ok(())
}

// Env-gated UI-state hooks for headless visual checks: TASKS_UITEST=menu|dialog
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        open_capture(app);
                    }
                })
                .build(),
        )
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
                    eprintln!("notra: data folder is unavailable or already in use ({e})");
                    std::process::exit(1);
                }
            };
            app.manage(lock);
            app.manage(Mutex::new(Store::load(dir.join("notes.json"))));
            settings::init(dir.clone());
            telegram::init(dir.clone());

            let handle = app.handle().clone();
            let backup_dir = dir.clone();
            std::thread::spawn(move || loop {
                let _ = make_backup(&backup_dir);
                std::thread::sleep(std::time::Duration::from_secs(24 * 60 * 60));
            });

            let new_i = MenuItem::with_id(app, "new", "New note", true, None::<&str>)?;
            let toggle_i = MenuItem::with_id(app, "toggle", "Hide", true, None::<&str>)?;
            let capture_i = MenuItem::with_id(app, "capture", "Quick capture", true, None::<&str>)?;
            let settings_i = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(
                app,
                &[&new_i, &toggle_i, &capture_i, &settings_i, &sep, &quit_i],
            )?;
            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("notra")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "new" => {
                        show_main(app);
                        call_page(app, "window.__tray && window.__tray('new')");
                    }
                    "toggle" => {
                        if app.get_webview_window("main").map(|w| w.is_visible().unwrap_or(false)).unwrap_or(false) {
                            hide_main(app);
                        } else {
                            show_main(app);
                        }
                    }
                    "capture" => open_capture(app),
                    "settings" => {
                        show_main(app);
                        call_page(app, "window.__tray && window.__tray('settings')");
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        let visible = app
                            .get_webview_window("main")
                            .map(|w| w.is_visible().unwrap_or(false))
                            .unwrap_or(false);
                        if visible {
                            hide_main(app);
                        } else {
                            show_main(app);
                        }
                    }
                })
                .build(app)?;
            apply_shortcuts(&handle);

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
            restore_note,
            quick_note,
            open_backups,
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
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && settings::get().close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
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

    #[test]
    fn quick_note_trims_and_goes_first() {
        let mut notes = vec![serde_json::from_str::<Note>(NOTE).unwrap()];
        let made = push_quick_note(&mut notes, "  купить кофе  ").unwrap();
        assert_eq!(made.body, "купить кофе");
        assert_eq!(made.title, "");
        assert_eq!(notes.len(), 2);
        assert_eq!(notes[0].id, made.id);
    }

    #[test]
    fn quick_note_ignores_empty_text() {
        let mut notes = Vec::new();
        assert!(push_quick_note(&mut notes, "   ").is_none());
        assert!(push_quick_note(&mut notes, "").is_none());
        assert!(notes.is_empty());
    }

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
