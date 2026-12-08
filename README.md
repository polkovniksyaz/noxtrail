<p align="center">
  <img src="assets/social-preview.png" alt="Noxtrail — your browser workspace" width="880">
</p>

<p align="center"><strong>Separate sessions. One workspace. Your rules.</strong></p>
<p align="center">
  <a href="README.ru.md">Русский</a> ·
  <a href="#what-is-noxtrail">About</a> ·
  <a href="#build-from-source">Build</a> ·
  <a href="https://github.com/polkovniksyaz/noxtrail/issues">Issues</a> ·
  <a href="#credits-and-licensing">Credits &amp; licensing</a>
</p>

## What is Noxtrail?

Noxtrail is a free, open-source desktop workspace for separate Chromium browser profiles. Keep cookies, sessions, proxy settings and extensions with each profile, organize profiles in folders, and open the session you need from one place.

This is an independent fork of [Fury Browser](https://github.com/furyteamtop/fury-antidetect-browser), maintained by [polkovniksyaz](https://github.com/polkovniksyaz). Noxtrail adds its own interface, branding and Windows workflows on top of Fury's browser and agent architecture.

<p align="center">
  <img src="assets/screenshots/workspace.png" alt="Noxtrail workspace with profile folders, session controls and proxy columns" width="1120">
  <br><sub>Dark theme · demonstration profiles, not personal account data</sub>
</p>

## A workspace built around profiles

| Feature | What you can do |
| --- | --- |
| **Profile folders** | Group sessions by project, collapse or hide folders, reorder them by dragging, and use context menus. |
| **Separate sessions** | Keep profile data separate and assign a proxy, device preset, language and time zone. |
| **Extension management** | Add a Web Store link, CRX/ZIP or folder. Apply it to selected profiles, all current local profiles, or current and future local profiles. |
| **Links from other apps** | Set Noxtrail as the Windows default browser and choose the profile for an incoming link. Closed profiles start with that link. |
| **Your appearance** | Use light, dark or custom palettes; edit colors, save local themes, adjust scale and disable animations. |
| **Local catalogs** | Search built-in CPU/GPU lists and choose Linux distribution presets. Available settings depend on the browser core. |
| **Language search** | Choose from 75 language presets, search by language name or code, and search the browser UI languages. |
| **Startup settings** | Start Noxtrail when signing in to Windows and optionally start minimized. Incoming links still show the profile chooser. |
| **Codex MCP** | Import the Noxtrail MCP server into Codex while preserving other configuration entries and keeping a backup. |
| **Optional entry password** | Lock entry to the desktop workspace. This does not encrypt browser profile files. |

The project also includes a local API, automation tools and a self-hosted team server. Export a standalone server kit from the Account screen, or follow [the self-hosting guide](docs/13-self-hosting.md). The server uses PostgreSQL and stores encrypted profile bundles; Chromium runs on each participant's computer.

## Project status

Noxtrail **0.1.0 is for Windows x64**. The Windows application and installer have been built locally. The current release channel provides Windows installers.

Noxtrail starts its own version series at **0.1.0**, independently of the original Fury version.

The Chromium core is a separate component: this repository contains patches and build tools, not a full Chromium checkout. On first use, the app downloads our [unchanged mirror of the compatible Fury core](docs/CORE.md) from Noxtrail Releases, verifies its pinned SHA-256, and shows the percentage, speed in Mbit/s, transferred bytes and estimated time remaining. Local archive/folder import is also available. Do not substitute an arbitrary Chrome build and expect Noxtrail-specific settings to work.

The application includes signed Noxtrail updates, with an automatic-update switch in Settings → About. Installation waits for profiles and pending launches to close. Update availability requires a published release in this fork; it does not use Fury application updates. See [release preparation](docs/RELEASING.md).

Profile settings are not a promise of anonymity or undetectability. Historical measurements in the inherited Fury documents describe the original project's experiments, not new measurements of this fork.

## Build from source

For a Windows desktop build, install **Node.js 22 LTS**, **Rust stable with the MSVC toolchain**, **Visual Studio Build Tools with C++ and Windows SDK**, and **WebView2 Runtime**. Run from the repository root:

```powershell
npm --prefix desktop ci
npm --prefix desktop run app:build -- --bundles nsis
```

The Tauri build hook builds the local Rust agent, places the sidecar where the bundler expects it, and builds the interface. The installer is written under `target/release/bundle/nsis/`. The Chromium core is installed separately.

To check or develop the interface:

```powershell
npm --prefix desktop run build
npm --prefix desktop run dev
```

[Development guide](docs/DEVELOPMENT.md) · [Security reports](SECURITY.md)

The main repository is maintained by polkovniksyaz. Publishing the source does not grant write access to this repository.


## Credits and licensing

**Fork by / Форк сделан: [polkovniksyaz](https://github.com/polkovniksyaz).**

**Original project: [Fury Browser](https://github.com/furyteamtop/fury-antidetect-browser). Original author: [Bogdan Shapovalov / Богдан Шаповалов](https://github.com/furyteamtop) and the Fury authors.** Thank you for making the source available.

Noxtrail preserves the original copyright notices and licenses:

| Component | License |
| --- | --- |
| Application, agent, server and most project code | [AGPL-3.0-or-later](LICENSE) |
| Chromium patch series | [BSD-3-Clause](core/patches/LICENSE) |
| Shared schemas | Apache-2.0, as marked in their source files |
| Third-party dependencies and assets | Their respective licenses; see [NOTICE](NOTICE) |

See [NOTICE](NOTICE) and [upstream provenance](docs/UPSTREAM.md) for details. Chromium and proprietary Widevine binaries are not included in this source repository.
