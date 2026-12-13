// Telegram Saved Messages sync via MTProto (grammers 0.12).
// Session lives in telegram.session (SQLite) while the app runs and is locked with DPAPI
// (telegram.session.enc) in between; notes cache in telegram.json; connection settings
// (working proxy) in telegram_settings.json.

use crate::{fsutil, secret, settings};
use grammers_client::client::{LoginToken, PasswordToken};
use grammers_client::sender::ConnectionParams;
use grammers_client::{Client, SenderPool, SignInError, tl};
use grammers_session::storages::SqliteSession;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

const FETCH_LIMIT: usize = 300;
const KEEP_NOTES: usize = 1000;
const FETCH_COOLDOWN: Duration = Duration::from_secs(15);
const CONNECT_PROBE_TIMEOUT: Duration = Duration::from_secs(12);
const FETCH_TIMEOUT: Duration = Duration::from_secs(45);
// tried in order when the direct connection is dropped by DPI
const PROXY_CANDIDATES: [&str; 3] = [
    "socks5://127.0.0.1:10808",
    "socks5://127.0.0.1:7890",
    "socks5://127.0.0.1:10809",
];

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
}

static TG: OnceLock<Mutex<TgState>> = OnceLock::new();
static DIR: OnceLock<PathBuf> = OnceLock::new();

pub fn init(dir: PathBuf) {
    let _ = DIR.set(dir);
    unlock_secrets();
    let notes = load_notes();
    let _ = TG.set(Mutex::new(TgState { notes, ..Default::default() }));
}

fn dir() -> PathBuf {
    DIR.get().cloned().unwrap_or_default()
}

fn session_path() -> PathBuf {
    dir().join("telegram.session")
}

fn session_lock_path() -> PathBuf {
    dir().join("telegram.session.enc")
}

/// Older versions kept the API credentials as plaintext json: lock them once and drop the
/// plaintext. The session is unlocked for this run; lock_secrets puts it away on exit.
fn unlock_secrets() {
    if !api_path().exists() {
        if let Ok(data) = std::fs::read(dir().join("telegram_api.json")) {
            if secret::write(api_path(), &data).is_ok() {
                let _ = std::fs::remove_file(dir().join("telegram_api.json"));
            }
        }
    }
    let (plain, locked) = (session_path(), session_lock_path());
    // a leftover plaintext session is newer than the locked copy (the previous run was killed)
    if plain.exists() || !locked.exists() {
        return;
    }
    if let Ok(data) = secret::read(&locked) {
        let _ = fsutil::write_atomic(&plain, &data);
    }
}

/// Put the session away on exit: locked to this Windows user, plaintext removed.
pub fn lock_secrets() {
    let plain = session_path();
    // a SQLite side file means a write was cut short: leave everything in place
    if dir().join("telegram.session-journal").exists() || dir().join("telegram.session-wal").exists() {
        return;
    }
    let Ok(data) = std::fs::read(&plain) else {
        return;
    };
    if secret::write(session_lock_path(), &data).is_ok() {
        let _ = std::fs::remove_file(&plain);
    }
}

fn notes_path() -> PathBuf {
    dir().join("telegram.json")
}

fn api_path() -> PathBuf {
    dir().join("telegram_api.enc")
}

fn settings_path() -> PathBuf {
    dir().join("telegram_settings.json")
}

#[derive(Serialize, Deserialize)]
struct ApiCreds {
    api_id: i32,
    api_hash: String,
}

fn creds() -> Option<ApiCreds> {
    let data = secret::read(api_path()).ok()?;
    serde_json::from_slice(&data).ok()
}

#[derive(Serialize, Deserialize, Default)]
struct TgSettings {
    #[serde(default)]
    proxy: String,
}

fn load_proxy() -> Option<String> {
    std::fs::read(settings_path())
        .ok()
        .and_then(|d| serde_json::from_slice::<TgSettings>(&d).ok())
        .map(|s| s.proxy)
        .filter(|p| !p.trim().is_empty())
}

fn save_proxy(proxy: &str) {
    let s = TgSettings { proxy: proxy.trim().to_string() };
    if let Ok(d) = serde_json::to_vec_pretty(&s) {
        let _ = std::fs::write(settings_path(), d);
    }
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
        let _ = fsutil::write_atomic(&notes_path(), &d);
    }
}

async fn build_client(proxy: Option<&str>) -> Result<Client, String> {
    let creds = creds().ok_or("Сначала укажите API ID и API Hash")?;
    let session = Arc::new(
        SqliteSession::open(session_path())
            .await
            .map_err(|e| e.to_string())?,
    );
    let mut params = ConnectionParams::default();
    if let Some(p) = proxy {
        params.proxy_url = Some(p.to_string());
    }
    let SenderPool { runner, handle, .. } =
        SenderPool::with_configuration(session, creds.api_id, params);
    tauri::async_runtime::spawn(runner.run());
    Ok(Client::new(handle))
}

/// Connect and verify the transport actually passes (bounded probe).
async fn connect_client(proxy: Option<&str>) -> Result<Client, String> {
    let client = build_client(proxy).await?;
    match tokio::time::timeout(CONNECT_PROBE_TIMEOUT, client.is_authorized()).await {
        Ok(_) => Ok(client),
        Err(_) => Err("таймаут подключения".into()),
    }
}

/// Return a client whose transport passes plus whether the session is authorized.
/// Order: the proxy chosen in settings, the transport that worked last time (the direct
/// connection if none is remembered), the common local SOCKS ports, the direct connection.
async fn ensure_client() -> Result<(Client, bool), String> {
    let cached = TG.get().unwrap().lock().unwrap().client.clone();
    if let Some(c) = cached {
        let authorized = client_authorized(&c).await;
        return Ok((c, authorized));
    }
    let mut candidates: Vec<Option<String>> = Vec::new();
    let chosen = settings::get().proxy;
    if !chosen.is_empty() {
        candidates.push(Some(chosen));
    }
    let remembered = load_proxy();
    candidates.push(remembered.clone());
    candidates.extend(PROXY_CANDIDATES.iter().map(|p| Some(p.to_string())));
    if remembered.is_some() {
        candidates.push(None);
    }
    let mut tried: Vec<String> = Vec::new();
    for cand in candidates {
        let key = cand.clone().unwrap_or_default();
        if tried.contains(&key) {
            continue;
        }
        tried.push(key.clone());
        match connect_client(cand.as_deref()).await {
            Ok(c) => {
                let authorized = client_authorized(&c).await;
                save_proxy(cand.as_deref().unwrap_or(""));
                TG.get().unwrap().lock().unwrap().client = Some(c.clone());
                return Ok((c, authorized));
            }
            Err(e) => {
                println!("[tg] transport failed ({}): {}", key, e);
            }
        }
    }
    Err("Не удалось подключиться к Telegram — проверь сеть или включи прокси/VPN".into())
}

async fn client_authorized(client: &Client) -> bool {
    client.is_authorized().await.unwrap_or(false)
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
    let Some(st) = TG.get().map(|m| m.lock().unwrap()) else {
        return TgStatus { connected: false, api_configured: false, count: 0 };
    };
    TgStatus {
        connected: is_set_up(),
        api_configured: creds().is_some(),
        count: visible(&st.notes).len(),
    }
}

/// Credentials and a session are present: the list and the menus treat Telegram as connected.
fn is_set_up() -> bool {
    creds().is_some() && session_path().exists()
}

fn visible(notes: &[TgNote]) -> Vec<TgNote> {
    notes.iter().filter(|n| !n.hidden).cloned().collect()
}

#[derive(Serialize)]
pub struct TgCache {
    pub notes: Vec<TgNote>,
    /// set up, but an empty cache: it simply has not been fetched yet
    pub set_up: bool,
}

/// Cached messages straight from memory — no network, so the list can render at startup.
#[tauri::command]
pub async fn tg_cached() -> TgCache {
    let Some(st) = TG.get().map(|m| m.lock().unwrap()) else {
        return TgCache { notes: Vec::new(), set_up: false };
    };
    TgCache {
        notes: visible(&st.notes),
        set_up: is_set_up(),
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
    secret::write(api_path(), &serde_json::to_vec_pretty(&c).unwrap())
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn tg_request_code(phone: String) -> Result<(), String> {
    let phone = phone.trim().to_string();
    if phone.is_empty() {
        return Err("Укажите номер телефона в международном формате".into());
    }
    let (client, _) = ensure_client().await?;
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
    let (client, authorized) = ensure_client().await?;
    if !authorized {
        return Ok(visible(&TG.get().unwrap().lock().unwrap().notes));
    }
    let should_fetch = {
        let mut st = TG.get().unwrap().lock().unwrap();
        let elapsed = st
            .last_fetch
            .map(|t| t.elapsed())
            .unwrap_or(FETCH_COOLDOWN + Duration::from_secs(1));
        let do_it = force.unwrap_or(false) || elapsed >= FETCH_COOLDOWN;
        if do_it {
            st.last_fetch = Some(Instant::now());
        }
        do_it
    };
    if should_fetch {
        let fetched = tokio::time::timeout(FETCH_TIMEOUT, fetch_saved(&client))
            .await
            .map_err(|_| "таймаут синхронизации — сеть до Telegram недоступна")??;
        let mut st = TG.get().unwrap().lock().unwrap();
        st.notes = merge(st.notes.clone(), fetched);
        save_notes(&st.notes);
    }
    Ok(visible(&TG.get().unwrap().lock().unwrap().notes))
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
    let _ = std::fs::remove_file(session_lock_path());
    let _ = std::fs::remove_file(session_path());
    let _ = std::fs::remove_file(notes_path());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(id: i64, date: i64, text: &str) -> TgNote {
        TgNote { id, date, text: text.into(), media: false, hidden: false }
    }

    #[test]
    fn merge_keeps_the_new_text_and_the_local_hidden_flag() {
        let mut old = note(1, 100, "old");
        old.hidden = true;
        let merged = merge(vec![old], vec![note(1, 100, "new")]);
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].text, "new");
        assert!(merged[0].hidden);
    }

    #[test]
    fn merge_sorts_newest_first_and_drops_older_than_the_cap() {
        let old = vec![note(1, 10, "a")];
        let new = vec![note(2, 30, "b"), note(3, 20, "c")];
        let merged = merge(old, new);
        assert_eq!(merged.iter().map(|n| n.id).collect::<Vec<_>>(), vec![2, 3, 1]);

        let many: Vec<TgNote> = (0..KEEP_NOTES as i64 + 5).map(|i| note(i, i, "x")).collect();
        assert_eq!(merge(Vec::new(), many).len(), KEEP_NOTES);
    }

    #[test]
    fn visible_hides_locally_removed_messages() {
        let mut hidden = note(1, 10, "a");
        hidden.hidden = true;
        let list = vec![hidden, note(2, 20, "b")];
        assert_eq!(visible(&list).iter().map(|n| n.id).collect::<Vec<_>>(), vec![2]);
    }

    #[test]
    fn inline_links_fall_back_to_raw_text_without_entities() {
        assert_eq!(text_with_inline_links("привет", None), "привет");
        assert_eq!(text_with_inline_links("", None), "");
    }
}
