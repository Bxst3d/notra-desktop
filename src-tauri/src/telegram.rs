// Telegram Saved Messages sync via MTProto (grammers 0.12).
// Session lives in telegram.session (SQLite); notes cache in telegram.json.

use grammers_client::client::{LoginToken, PasswordToken};
use grammers_client::sender::SenderPool;
use grammers_client::{Client, SignInError, tl};
use grammers_session::storages::SqliteSession;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const FETCH_LIMIT: usize = 300;
const KEEP_NOTES: usize = 1000;
const FETCH_COOLDOWN: Duration = Duration::from_secs(15);

#[derive(Serialize, Deserialize, Clone)]
pub struct TgNote {
    pub id: i64,
    pub date: i64,
    pub text: String,
    pub media: bool,
    #[serde(default)]
    pub hidden: bool,
}

#[derive(Serialize)]
pub struct TgStatus {
    pub connected: bool,
    pub api_configured: bool,
    pub count: usize,
}

#[derive(Serialize)]
pub struct TgVerify {
    pub ok: bool,
    pub need_password: bool,
    pub hint: Option<String>,
}

#[derive(Default)]
struct TgState {
    client: Option<Client>,
    login_token: Option<LoginToken>,
    password_token: Option<PasswordToken>,
    notes: Vec<TgNote>,
    last_fetch: Option<Instant>,
    connecting: bool,
}

static TG: OnceLock<Mutex<TgState>> = OnceLock::new();
static DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn init(dir: PathBuf) {
    let _ = DIR.set(dir);
    let notes = load_notes();
    let _ = TG.set(Mutex::new(TgState { notes, ..Default::default() }));
    ensure_reconnect();
}

// If a saved session exists but no client is live yet, reconnect in the background.
fn ensure_reconnect() {
    let should = {
        let mut st = TG.get().unwrap().lock().unwrap();
        let should = st.client.is_none()
            && !st.connecting
            && creds().is_some()
            && session_path().exists();
        if should {
            st.connecting = true;
        }
        should
    };
    if !should {
        return;
    }
    tauri::async_runtime::spawn(async move {
        if let Ok(c) = build_client().await {
            if c.is_authorized().await.unwrap_or(false) {
                let fetched = fetch_saved(&c).await.unwrap_or_default();
                let mut st = TG.get().unwrap().lock().unwrap();
                st.client = Some(c);
                st.notes = merge(st.notes.clone(), fetched);
                st.last_fetch = Some(Instant::now());
                st.connecting = false;
                save_notes(&st.notes);
                return;
            }
        }
        if let Some(st) = TG.get() {
            st.lock().unwrap().connecting = false;
        }
    });
}

fn dir() -> PathBuf {
    DIR.get().cloned().unwrap_or_default()
}

fn session_path() -> PathBuf {
    dir().join("telegram.session")
}

fn notes_path() -> PathBuf {
    dir().join("telegram.json")
}

fn api_path() -> PathBuf {
    dir().join("telegram_api.json")
}

#[derive(Serialize, Deserialize)]
struct ApiCreds {
    api_id: i32,
    api_hash: String,
}

fn creds() -> Option<ApiCreds> {
    let data = std::fs::read(api_path()).ok()?;
    serde_json::from_slice(&data).ok()
}

fn load_notes() -> Vec<TgNote> {
    std::fs::read(notes_path())
        .ok()
        .and_then(|d| serde_json::from_slice::<Vec<TgNote>>(&d).ok())
        .map(|notes| {
            // drop legacy "[медиа]" placeholders from older versions
            notes.into_iter().filter(|n| n.text != "[медиа]").collect()
        })
        .unwrap_or_default()
}

fn save_notes(notes: &[TgNote]) {
    if let Ok(d) = serde_json::to_vec_pretty(notes) {
        let _ = std::fs::write(notes_path(), d);
    }
}

async fn build_client() -> Result<Client, String> {
    let creds = creds().ok_or("Сначала укажите API ID и API Hash")?;
    let session = Arc::new(
        SqliteSession::open(session_path())
            .await
            .map_err(|e| e.to_string())?,
    );
    let SenderPool { runner, handle, .. } = SenderPool::new(session, creds.api_id);
    tauri::async_runtime::spawn(runner.run());
    Ok(Client::new(handle))
}

fn merge(old: Vec<TgNote>, new: Vec<TgNote>) -> Vec<TgNote> {
    let mut map: std::collections::HashMap<i64, TgNote> =
        old.into_iter().map(|n| (n.id, n)).collect();
    for n in new {
        // local hides survive re-fetches: the message stays in Telegram, out of the list here
        let hidden = map.get(&n.id).map(|o| o.hidden).unwrap_or(false);
        map.insert(n.id, TgNote { hidden, ..n });
    }
    let mut v: Vec<TgNote> = map.into_values().collect();
    v.sort_by(|a, b| b.date.cmp(&a.date));
    v.truncate(KEEP_NOTES);
    v
}

fn visible(notes: &[TgNote]) -> Vec<TgNote> {
    notes.iter().filter(|n| !n.hidden).cloned().collect()
}

/// Telegram keeps inline links as TextUrl entities over the plain text.
/// Convert them into markdown-style [label](url) so the UI can render them.
fn text_with_inline_links(raw: &str, entities: Option<&Vec<tl::enums::MessageEntity>>) -> String {
    let Some(entities) = entities else {
        return raw.to_string();
    };
    // map: utf16 offset (telegram units) -> char index
    let mut u16_at_char: Vec<(usize, usize)> = Vec::with_capacity(raw.len() + 1);
    let mut u: usize = 0;
    for (ci, c) in raw.char_indices() {
        u16_at_char.push((u, ci));
        u += c.len_utf16();
    }
    u16_at_char.push((u, raw.len()));
    let u16_to_char = |off: usize| -> usize {
        let mut res = raw.len();
        for &(uu, ci) in &u16_at_char {
            if uu <= off {
                res = ci;
            } else {
                break;
            }
        }
        res
    };
    let mut spans: Vec<(usize, usize, String)> = Vec::new();
    for e in entities {
        if let tl::enums::MessageEntity::TextUrl(t) = e {
            let start = u16_to_char(t.offset as usize);
            let end = u16_to_char((t.offset + t.length) as usize);
            if start < end && end <= raw.len() {
                spans.push((start, end, t.url.clone()));
            }
        }
        // Url entities (auto-detected links) are left as-is: the url is in the text
    }
    if spans.is_empty() {
        return raw.to_string();
    }
    spans.sort_by(|a, b| b.0.cmp(&a.0)); // replace from the end
    let mut s = raw.to_string();
    for (start, end, url) in spans {
        let label = s[start..end].to_string();
        s.replace_range(start..end, &format!("[{}]({})", label, url));
    }
    s
}

async fn fetch_saved(client: &Client) -> Result<Vec<TgNote>, String> {
    let mut iter = client
        .iter_messages(tl::types::InputPeerSelf {})
        .limit(FETCH_LIMIT);
    let mut out = Vec::new();
    while let Some(m) = iter.next().await.map_err(|e| e.to_string())? {
        let text = text_with_inline_links(m.text(), m.fmt_entities())
            .trim()
            .to_string();
        if text.is_empty() {
            continue; // media-only messages (photos, videos, stickers) are not imported
        }
        out.push(TgNote {
            id: m.id() as i64,
            date: m.date().as_second(),
            text,
            media: m.media().is_some(),
            hidden: false,
        });
    }
    Ok(out)
}

#[tauri::command]
pub async fn tg_status() -> TgStatus {
    if TG.get().is_some() {
        ensure_reconnect();
    }
    let Some(st) = TG.get().map(|m| m.lock().unwrap()) else {
        return TgStatus { connected: false, api_configured: false, count: 0 };
    };
    TgStatus {
        connected: st.client.is_some(),
        api_configured: creds().is_some(),
        count: st.notes.len(),
    }
}

#[tauri::command]
pub async fn tg_setup(api_id: String, api_hash: String) -> Result<(), String> {
    let id: i32 = api_id
        .trim()
        .parse()
        .map_err(|_| "API ID — число из my.telegram.org")?;
    if api_hash.trim().is_empty() {
        return Err("Укажите API Hash".into());
    }
    let c = ApiCreds { api_id: id, api_hash: api_hash.trim().to_string() };
    std::fs::write(api_path(), serde_json::to_vec_pretty(&c).unwrap())
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn tg_request_code(phone: String) -> Result<(), String> {
    let phone = phone.trim().to_string();
    if phone.is_empty() {
        return Err("Укажите номер телефона в международном формате".into());
    }
    let existing = TG.get().unwrap().lock().unwrap().client.clone();
    let client = match existing {
        Some(c) => c,
        None => {
            let c = build_client().await?;
            TG.get().unwrap().lock().unwrap().client = Some(c.clone());
            c
        }
    };
    let creds = creds().ok_or("Сначала укажите API ID и API Hash")?;
    let token = client
        .request_login_code(&phone, &creds.api_hash)
        .await
        .map_err(|e| e.to_string())?;
    TG.get().unwrap().lock().unwrap().login_token = Some(token);
    Ok(())
}

#[tauri::command]
pub async fn tg_verify(code: String) -> Result<TgVerify, String> {
    let (client, token) = {
        let mut st = TG.get().unwrap().lock().unwrap();
        let c = st
            .client
            .clone()
            .ok_or("Нет подключения — запросите код заново")?;
        let t = st.login_token.take().ok_or("Сначала запросите код")?;
        (c, t)
    };
    match client.sign_in(&token, code.trim()).await {
        Ok(_) => {
            let fetched = fetch_saved(&client).await?;
            let mut st = TG.get().unwrap().lock().unwrap();
            st.notes = merge(st.notes.clone(), fetched);
            st.last_fetch = Some(Instant::now());
            save_notes(&st.notes);
            Ok(TgVerify { ok: true, need_password: false, hint: None })
        }
        Err(SignInError::PasswordRequired(pt)) => {
            let hint = pt.hint().map(|s| s.to_string());
            TG.get().unwrap().lock().unwrap().password_token = Some(pt);
            Ok(TgVerify { ok: false, need_password: true, hint })
        }
        Err(SignInError::SignUpRequired) => {
            Err("Сначала создайте аккаунт через официальный Telegram".into())
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn tg_verify_password(password: String) -> Result<TgVerify, String> {
    let client = TG
        .get()
        .unwrap()
        .lock()
        .unwrap()
        .client
        .clone()
        .ok_or("Нет подключения — запросите код заново")?;
    let pt = TG
        .get()
        .unwrap()
        .lock()
        .unwrap()
        .password_token
        .take()
        .ok_or("Сессия авторизации истекла — запросите код заново")?;
    match client.check_password(pt, password).await {
        Ok(_) => {
            let fetched = fetch_saved(&client).await?;
            let mut st = TG.get().unwrap().lock().unwrap();
            st.notes = merge(st.notes.clone(), fetched);
            st.last_fetch = Some(Instant::now());
            save_notes(&st.notes);
            Ok(TgVerify { ok: true, need_password: false, hint: None })
        }
        Err(SignInError::InvalidPassword(pt)) => {
            TG.get().unwrap().lock().unwrap().password_token = Some(pt);
            Ok(TgVerify { ok: false, need_password: true, hint: None })
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub async fn tg_notes(force: Option<bool>) -> Result<Vec<TgNote>, String> {
    let client = {
        let mut st = TG.get().unwrap().lock().unwrap();
        let Some(c) = st.client.clone() else {
            return Ok(visible(&st.notes));
        };
        if !force.unwrap_or(false)
            && st.last_fetch.map(|t| t.elapsed() < FETCH_COOLDOWN).unwrap_or(false)
        {
            return Ok(visible(&st.notes));
        }
        st.last_fetch = Some(Instant::now());
        c
    };
    let fetched = fetch_saved(&client).await?;
    let mut st = TG.get().unwrap().lock().unwrap();
    st.notes = merge(st.notes.clone(), fetched);
    save_notes(&st.notes);
    Ok(visible(&st.notes))
}

#[tauri::command]
pub async fn tg_hide(id: i64) -> Vec<TgNote> {
    let mut st = TG.get().unwrap().lock().unwrap();
    if let Some(n) = st.notes.iter_mut().find(|n| n.id == id) {
        n.hidden = true;
    }
    save_notes(&st.notes);
    visible(&st.notes)
}

#[tauri::command]
pub async fn tg_disconnect() -> Result<(), String> {
    let client = TG.get().unwrap().lock().unwrap().client.take();
    if let Some(c) = client {
        let _ = c.sign_out().await;
    }
    {
        let mut st = TG.get().unwrap().lock().unwrap();
        st.notes.clear();
        st.login_token = None;
        st.password_token = None;
        st.last_fetch = None;
    }
    let _ = std::fs::remove_file(session_path());
    let _ = std::fs::remove_file(notes_path());
    Ok(())
}
