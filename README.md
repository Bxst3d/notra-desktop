# notra

**English** · [По-русски](README.ru.md)

<p align="center">
  <img src="docs/screenshots/demo.gif" width="760" alt="notra: typing a note, the create menu, search, a Telegram message in the same window">
</p>

**[Download the latest release](../../releases/latest)** · Windows 10/11 x64 · about 15 MB

**notra** is a notes app for Windows that keeps your own writing and your Telegram Saved Messages in one list. A thought sent to yourself in the messenger ends up next to the ones typed here, so you never have to remember where you put it. The backend is Rust (Tauri 2), the UI runs on the system WebView2, the binary is about 15 MB and starts instantly. Everything stays on disk: no accounts, no cloud, no analytics.

## Features

- **Checklists.** A line becomes a task: the circle fills from the bottom, the text is struck through left to right. Enter ends the task and starts a plain line below it.
- **Formatting on a selection:** bold, italic, underline, links. Links open on click; Ctrl+click keeps the caret for editing.
- **Delete with undo.** `Ctrl+Delete` removes the note at once, a toast at the bottom brings it back within six seconds. No confirmation dialog.
- **Quick capture.** `Ctrl+Alt+N` from anywhere opens a small field: Enter saves a plain note, Esc closes.
- **Tray.** The icon shows or hides the window and has a menu: new note, hide, quick capture, settings, quit. "Close to tray" is a setting, off by default.
- **Shortcuts you can change.** Every action sits in one list in the settings; click a key, press the new combination, a taken one is refused with the name of its owner.
- **Autosave** as you type, into a temp file and renamed in place: a crash never leaves half a note. Daily backups go to `backups/`, thirty days are kept.
- **Search** across titles and text; pinned notes sit in their own section.
- **Telegram Saved Messages** in the same list: cached messages show at once, the network catches up. A message can be hidden and stays in Telegram.
- **Themes** "Chocolate" and "Cream", or follow the system. Glass menus over Mica.
- **Indent** with Tab and Shift+Tab; a selection spanning several lines shifts as a whole.

## Screenshots

<p align="center">
  <img src="docs/screenshots/light.png" width="330" alt="Light theme">
  &nbsp;&nbsp;
  <img src="docs/screenshots/settings.png" width="330" alt="Settings">
</p>
<p align="center">
  <img src="docs/screenshots/telegram.png" width="330" alt="A Telegram message with a link">
  &nbsp;&nbsp;
  <img src="docs/screenshots/menu.png" width="330" alt="Create menu on right click">
</p>
<p align="center">
  <img src="docs/screenshots/toast.png" width="420" alt="Delete with an undo toast">
</p>

## Shortcuts

Every key below is changed in Settings → Shortcuts. Defaults:

| Keys | Action |
|---|---|
| `Ctrl+N` | New note |
| `Ctrl+F` | Focus the search |
| `Ctrl+P` | Pin the note |
| `Ctrl+Delete` | Delete the note, undo from the toast |
| `Ctrl+,` | Settings |
| `Ctrl+Alt+N` | Quick capture, works in any app |
| `Ctrl+B` / `I` / `U` | Bold, italic, underline |
| `Ctrl+K` | Link on the selection |
| `Ctrl+W` | Close the app, saving first |
| `Tab` / `Shift+Tab` | Indent / unindent |
| `↑` / `↓` | Move through the list |
| `Esc` | Close a menu, dialog or settings, clear the search |

## Install

Download `notra_<version>_x64-setup.exe` from [Releases](../../releases). The setup needs no administrator rights: it adds a Start Menu shortcut and an entry in "Installed apps", and installs the WebView2 Runtime for you if it is missing.

The setup is not code-signed, so SmartScreen may show a warning. Click "More info" and then "Run anyway". The [release notes](../../releases/latest) list SHA-256 checksums so you can confirm the file was not altered. Why the build is unsigned and what it would take to sign it is in [docs/signing.md](docs/signing.md).

Portable: unpack `notra-<version>-portable.zip` anywhere and run `notra.exe`. It keeps its data in `%APPDATA%` as well.

notra targets Windows 11 x64, where the glass background is built on the Mica effect. Windows 10 has not been tested.

## Telegram

1. Open [my.telegram.org](https://my.telegram.org) and create an app under API development tools. You get an `api_id` and an `api_hash`.
2. In notra, click an empty spot in the list and choose "Подключить Telegram".
3. Paste the `api_id` and `api_hash`, then enter your phone number, the code from Telegram and the cloud password if you have one.

Every user connects with their own `api_id`. The app ships without any keys.

## Privacy

Notes, settings and the message cache live in `%APPDATA%\app.notra.desktop` as plain JSON. The Telegram session and API keys are stored in the same folder and encrypted with Windows DPAPI: they can only be read from your Windows account on this computer.

One caveat, because it is easy to misread the table below: the Telegram library needs a real file to keep the session in, so while the app is running the session sits in `telegram.session` unencrypted. On a normal exit it is encrypted into `telegram.session.enc` and the plaintext is deleted. If the process is killed or the machine loses power, the plaintext stays until the next successful exit.

The app talks only to Telegram servers during a sync, directly or through the proxy you set. There is no analytics and no cloud sync.

| File | Contents |
|---|---|
| `notes.json`, `notes.json.bak` | Notes and a copy one save behind |
| `settings.json` | Settings |
| `telegram.json` | Cache of Saved Messages |
| `telegram_settings.json` | The proxy that worked last time |
| `telegram.session` | Live session while the app runs, removed on a clean exit |
| `telegram.session.enc`, `telegram_api.enc` | Session and keys at rest, encrypted with DPAPI |

If `notes.json` is damaged, the app falls back to `notes.json.bak` and keeps the damaged file next to it as `notes.corrupt.json`.

## Build from source

You need Rust stable (MSVC) and the WebView2 Runtime.

```bash
cd src-tauri
cargo build --release              # binary: target/release/notra.exe
cargo test --release               # store, encryption and Telegram parsing tests
cargo tauri build --bundles nsis   # installer, needs tauri-cli
```

The interface is tested separately in plain Chromium: a stateful stub stands in for Tauri, so the suite runs without building the app.

```bash
node tests/ui.test.js              # 43 checks: list, search, editor, tasks, capture, shortcuts
```

Requires `playwright` (`npm i -g playwright && npx playwright install chromium`).

Install the CLI with `cargo install tauri-cli --version "^2" --locked`. The app icon is regenerated by a dependency-free tool:

```bash
cargo run --manifest-path tools/icongen/Cargo.toml -- src-tauri/icons
```

## Tech

- [Tauri 2](https://v2.tauri.app/): window, IPC, storage. Plugins clipboard-manager and opener.
- [grammers](https://github.com/Lonami/grammers) for MTProto.
- Vanilla HTML/CSS/JS, no bundler and no npm dependencies.
- [Golos Text](https://fonts.google.com/specimen/Golos+Text) font (SIL OFL). The app icon comes from a PNG/ICO encoder written on std (`tools/icongen`).

## Changelog

[CHANGELOG.md](CHANGELOG.md) — what changed between versions.

## License

[MIT](LICENSE). The Golos Text font is [SIL OFL](ui/fonts/OFL.txt).
