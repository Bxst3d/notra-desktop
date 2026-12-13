# Changelog

Notable changes, newest first. Versions follow the app version in `src-tauri/tauri.conf.json`.

## 1.6.0 — 2026-12-13

- Interface is in English. The Russian dictionary is still in `ui/i18n.js`, waiting for a language switch.
- Repository went public: English README with a Russian translation, contributing guide, security policy, issue template.
- Icon gestures read as their meaning: the pin jabs in, the trash lid lifts off, the magnifier shudders on click.
- Strict Content Security Policy; the boot script moved out of the markup so nothing depends on inline execution.
- Bundle identifier is `app.notra.desktop` — the old one carried the author's Windows account name.
- `serde_json` and `cookie` updated past three published advisories; `cargo audit` is clean.

## 1.5.0

- The app is called notra. New icon, outlined wordmark in the settings footer.
- Installer: per-user NSIS build, shortcut in the Start menu, uninstaller in Apps & features.
- Context menus lost their keyboard hints; the create menu is four rows.

## 1.4.0

- Telegram Saved Messages as a section of the list: cached messages render at once, the network catches up.
- Inline links inside messages are recognised and open in the browser.
- The Telegram session and API keys are encrypted with DPAPI when the app exits.

## 1.3.0

- Themes «Chocolate» and «Cream», or follow the system.
- Settings page: theme, confirm on close, start with Windows, proxy.
- Notes store keeps a backup one save behind and recovers from a damaged file.
