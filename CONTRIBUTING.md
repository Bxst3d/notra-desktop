# Contributing

Thanks for looking. This is a small app with a deliberately small stack, so the rules are short.

## Stack

- **Rust + Tauri 2** for the window, storage, settings and Telegram (MTProto via `grammers`).
- **Vanilla HTML, CSS and JavaScript** in `ui/`. No bundler, no npm dependencies, no framework. `ui/index.html` is loaded as is.
- The only build artefacts are the binary and the installer.

## Build and test

```bash
cd src-tauri
cargo test --release                # 11 unit tests: storage, encryption, Telegram merge
cargo build --release               # binary at target/release/notra.exe
cargo tauri build --bundles nsis    # installer, needs tauri-cli
```

The interface has its own suite that runs in plain Chromium with a stateful stub in place of Tauri:

```bash
node tests/ui.test.js               # needs playwright
```

Both suites must be green before a pull request. CI runs them on every push.

## What a good change looks like

- One topic per pull request. A fix and a refactor in the same diff are hard to review.
- New dependency? Say in the description what it buys and what the alternative was. The project currently has very few on purpose.
- Strings visible to the user go through `ui/i18n.js` with `data-i18n` attributes, not inline in the markup.
- Match the surrounding style: two-space indent, single quotes in JS, no semicolon-free code, no emoji anywhere.

## Language

Code comments are in Russian, user-facing text is English. That is a historical split, not a rule; if you send a pull request with English comments, it will be merged as is.

## Reporting bugs

Open an issue with the template. Include the app version from the settings page, your Windows build, and what you expected to happen.
