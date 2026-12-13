# Security

## Reporting a vulnerability

Please do not open a public issue. Use GitHub's private reporting: **Security** tab → **Report a vulnerability**. That opens a draft advisory only the maintainer can see.

Useful in a report:

- what an attacker gains (read local files, run code, leak the Telegram session, crash the app);
- the version from the settings page and your Windows build;
- steps to reproduce, and whether it needs a local user account or only a crafted note/message.

Expect an answer within a week. If the issue is real, a fix goes out in the next release and the advisory is published with credit unless you prefer otherwise.

## Scope

In scope:

- the Rust backend: file handling, the notes store, DPAPI encryption of the Telegram session and API keys;
- the IPC surface (`src-tauri/src/main.rs`) and the Tauri capabilities;
- the renderer: injection through note text, Telegram messages or links;
- the installer and the update path.

Out of scope:

- anything that already requires code execution as the same Windows user — the app's data folder is not a security boundary against its own user;
- the unsigned installer triggering SmartScreen (known, documented, needs a paid certificate);
- Telegram's own protocol and servers.

## Known trade-offs

The Telegram session sits unencrypted in `telegram.session` while the app is running, because the MTProto library needs a real file. It is encrypted on a clean exit. See the privacy section of the README for details.
