<p align="center">
  <img src="assets/readme/cover.svg" alt="Noxtrail — separate sessions, one workspace" width="1120">
</p>

<p align="center">
  <strong>A free, open-source antidetect browser for Windows.</strong><br>
  Separate Chromium profiles. A workspace you control.
</p>

<p align="center">
  <a href="https://github.com/polkovniksyaz/noxtrail/releases/latest"><strong>Download for Windows</strong></a> ·
  <a href="README.ru.md">Русский</a> ·
  <a href="#inside-the-workspace">Screenshots</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#credits-and-licensing">Credits</a>
</p>

---

## Your sessions, in one place

Noxtrail keeps browser profiles together without mixing their cookies, sessions or settings. Give each profile its own proxy, device configuration and extensions. Organize sessions in folders, then launch the one you need.

Use it locally without a team account, or connect a server you host yourself when you need to share projects. Noxtrail is an independent fork of [Fury Browser](https://github.com/furyteamtop/fury-antidetect-browser), maintained by [polkovniksyaz](https://github.com/polkovniksyaz).

<p align="center">
  <img src="assets/screenshots/workspace.png" alt="Empty Noxtrail workspace in the dark theme; zero saved profiles" width="1120">
  <br><sub>A fresh workspace. Every screenshot below uses empty, isolated storage.</sub>
</p>

| Keep sessions separate | Set up a profile | Make it yours |
| --- | --- | --- |
| Separate browser data, per-profile proxies, folders and session controls. | Search local CPU/GPU catalogs, device presets and 75 language presets. | Light, dark and custom palettes, editable colors, saved local themes and animation controls. |

## Inside the workspace

### A profile, configured in one place

The profile editor is one continuous page. Section buttons jump to the right settings; sections can collapse when you do not need them. Preview the resulting configuration alongside the form.

<p align="center"><img src="assets/screenshots/profile-editor.png" alt="Unsaved profile editor showing the built-in device catalog and configuration preview" width="1120"></p>

| Find a language | Manage extensions |
| --- | --- |
| Search by language name or code. Choose a preset or follow the proxy exit. | Add a Web Store link, CRX/ZIP or folder. Choose selected profiles, all current profiles, or current and future profiles. |
| <img src="assets/screenshots/languages.png" alt="Searching built-in French language presets in an unsaved profile" width="550"> | <img src="assets/screenshots/extensions.png" alt="Empty extension library with link and file installation controls" width="550"> |

### A workspace that fits your setup

Pick a palette, adjust the interface scale, edit theme colors or save your own local theme. Settings stay on one scrolling page, with navigation that follows the section you are reading.

<p align="center"><img src="assets/screenshots/appearance.png" alt="Noxtrail appearance settings and built-in theme gallery" width="1120"></p>

| Light | Nord Frost |
| --- | --- |
| <img src="assets/screenshots/workspace-light.png" alt="Empty workspace with the light theme" width="550"> | <img src="assets/screenshots/workspace-nord.png" alt="Empty workspace with the Nord Frost palette" width="550"> |

<details>
<summary><strong>Startup preferences and application lock</strong></summary>

Start with Windows, optionally minimized. Add an entry password when you want to lock access to the workspace.

| Startup | Entry password |
| --- | --- |
| <img src="assets/screenshots/startup.png" alt="Startup settings on a clean configuration" width="550"> | <img src="assets/screenshots/app-lock.png" alt="Isolated application lock-screen preview with an empty password field" width="550"> |

The entry password locks access to the application; it does not encrypt browser profile files. The lock-screen screenshot is a test preview, with no real password or user configuration.

</details>

## Built for everyday use

| Feature | How it works |
| --- | --- |
| **Folders and context menus** | Group profiles by project, collapse or hide folders, reorder them by dragging, and manage profiles from their context menus. |
| **Bulk proxy actions** | Select matching or all proxies, copy addresses or full JSON settings, export and reimport credentials, check connections and delete entries with confirmation. |
| **Links from other apps** | Set Noxtrail as the Windows default browser. Incoming links offer a profile chooser: running profiles receive a new tab; closed profiles start with the link. |
| **Chromium core download** | Download the compatible core with percentage, Mbit/s, transferred size and estimated time remaining. Its pinned SHA-256 is verified before installation. Local import is available too. |
| **Update Center** | Independent checks, background downloads, installation and notifications. Signed packages, download metrics, update on quit, version reminders and rollback. |
| **Local API and Codex MCP** | Automate sessions through the local API and connect the Noxtrail MCP server to Codex. Import preserves existing configuration and creates a backup. |
| **Self-hosted teams** | Export a server kit from the Account screen and run your own server. Profile browsers continue running on participants’ computers. |

## How it fits together

<p align="center"><img src="assets/readme/architecture.svg" alt="Desktop workspace, local agent and separate Chromium profiles, with an optional self-hosted team server" width="1120"></p>

The desktop interface is built with **React, TypeScript and Tauri**. The local agent, server and shared components are written in **Rust**. Device catalogs ship with the source in [`shared/hardware/catalogue.json`](shared/hardware/catalogue.json).

The optional team server uses PostgreSQL and stores encrypted profile bundles. See the [self-hosting guide](docs/13-self-hosting.md).

## Get started

1. Download the **Windows x64** installer from [Noxtrail Releases](https://github.com/polkovniksyaz/noxtrail/releases/latest).
   Choose the user-only installer for your account, or the regular installer for a per-user/all-user choice. Select a destination folder, including another drive; Windows may request administrator permission for the regular installer or a protected folder.
2. Install the compatible Chromium core from the app, or import a local core archive.
3. Create a profile, review its settings, assign a proxy if needed, and launch it.

**Current application version: 0.1.3.** Noxtrail has its own version series, independent of Fury. The current desktop release targets Windows x64.

<details>
<summary><strong>Core downloads, updates and release availability</strong></summary>

The compatible core is an [unchanged mirror of Fury’s Windows core](docs/CORE.md), distributed through Noxtrail Releases with its source and notices. This source repository contains Chromium patches and build tools, not a full Chromium checkout. Available profile settings depend on support in the compatible core.

The application uses Noxtrail’s public signed update channel. Software Update in Settings → About provides download progress, history and independent automatic-update preferences. Stable is the default; preview channels are opt-in and await separate Beta/Dev releases. See [Update Center](docs/update-center.md) and [release preparation](docs/RELEASING.md).

Profile settings do not guarantee anonymity or undetectability. Measurements in inherited Fury documentation describe the original project, not new results for this fork.

</details>

## Build from source

Install **Node.js 22 LTS**, **Rust stable with the MSVC toolchain**, **Visual Studio Build Tools with C++ and Windows SDK**, and **WebView2 Runtime**. Run from the repository root:

```powershell
npm --prefix desktop ci
npm --prefix desktop run app:build -- --bundles nsis
```

The Tauri build hook builds the Rust agent, prepares its sidecar and builds the interface. The Windows installer is written to `target/release/bundle/nsis/`. Install the Chromium core separately.

<details>
<summary><strong>Interface development and publication checks</strong></summary>

```powershell
npm --prefix desktop run build
npm --prefix desktop run dev
python tools/ci/check-publication.py
```

[Development guide](docs/DEVELOPMENT.md) · [Release guide](docs/RELEASING.md) · [Security reports](SECURITY.md)

Screenshots are documented in [the asset guide](assets/README.md). Their hashes and empty-state provenance are recorded in [the screenshot manifest](assets/screenshots/manifest.json).

</details>

## Credits and licensing

**Fork by / Форк сделан: [polkovniksyaz](https://github.com/polkovniksyaz).**

**Original project: [Fury Browser](https://github.com/furyteamtop/fury-antidetect-browser). Original author: [Bogdan Shapovalov / Богдан Шаповалов](https://github.com/furyteamtop) and the Fury authors.** Original copyright notices and licenses are preserved.

| Component | License |
| --- | --- |
| Application, agent, server and most project code | [AGPL-3.0-or-later](LICENSE) |
| Chromium patch series | [BSD-3-Clause](core/patches/LICENSE) |
| Shared schemas | Apache-2.0, as marked in source |
| Third-party dependencies and assets | Their respective licenses — [NOTICE](NOTICE) |

See [NOTICE](NOTICE) and [upstream provenance](docs/UPSTREAM.md). Chromium and proprietary Widevine binaries are not included in this source repository.

<p align="center"><sub>Maintained by <a href="https://github.com/polkovniksyaz">polkovniksyaz</a> · <a href="https://github.com/polkovniksyaz/noxtrail/issues">Report an issue</a></sub></p>
