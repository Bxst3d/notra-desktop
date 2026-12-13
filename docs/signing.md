# Code signing

The installer is currently **unsigned**. This file records what that costs and how to fix it, so the decision does not have to be rediscovered later.

## What happens without a certificate

- Every download from a browser gets the Mark of the Web, so SmartScreen shows **"Windows protected your PC"** on first run. The user has to click *More info* → *Run anyway*.
- The file properties show no publisher, and UAC shows "Unknown publisher" for anything that needs elevation.
- SmartScreen reputation **never accumulates** for unsigned files. It does not get better with downloads; it stays at "unrecognised" forever.
- Some corporate environments and antivirus heuristics block unsigned executables outright, without an override.
- Future auto-updates would deliver the same unsigned binaries and hit the same wall.

Signing does not make the app trusted by default either: an OV certificate starts at zero reputation and builds it over downloads, while EV and Trusted Signing start clean.

## Options, cheapest first

**SignPath.io Foundation** — free for open source projects. You apply, they verify the project is genuinely open and maintained, then signing happens in their CI step. No certificate to buy, no monthly fee. Slowest to set up, best price.

**Azure Trusted Signing** — around $10/month. Needs an Azure subscription and an identity verification (individual accounts are accepted in a limited set of countries). Signing is a CI step against their service; no certificate file to protect.

**Certum Open Source Code Signing** — a few dozen euro per year, aimed at open source developers. You get a certificate file; the private key has to live in a GitHub secret or a hardware token.

**Commercial OV/EV certificate** — hundreds of euro per year, needs a registered company in most cases. Overkill for this project.

## What changes in the repository

Signing happens between `cargo build` and `tauri build --bundles nsis`, because the installer embeds the already-signed executable. Tauri calls a command for that:

```json
"bundle": {
  "windows": {
    "signCommand": { "cmd": "tools/sign.cmd", "args": ["%1"] }
  }
}
```

`tools/sign.cmd` receives the path to the binary and calls `signtool sign /fd SHA256 /tr <timestamp-url> /td SHA256 ...`. The certificate and its password come from repository secrets, never from the working tree.

Until a certificate exists, this block stays out of `tauri.conf.json` — an empty `signCommand` breaks the build.

## What is in place instead

The release notes list SHA-256 checksums of both assets. That proves the download was not altered in transit, but it does not tell a first-time user who built it. It is a substitute for integrity, not for trust.
