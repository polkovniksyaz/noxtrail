# Publishing Noxtrail updates

The desktop updater reads only this fork's `latest.json` and verifies installer
signatures with Noxtrail's embedded public key. It never replaces Noxtrail with Fury.
The matching private key is kept outside the repository. Do not commit it, put it
inside an installer, or embed a GitHub access token in the application.

The updater signature is separate from Windows Authenticode. Unless the executable
and installer are signed with a trusted Windows code-signing identity, Windows can
display an unknown publisher / SmartScreen warning. A minisign `.sig` does not
establish Windows publisher trust. Even a trusted Authenticode signature does not
guarantee immediate SmartScreen reputation for a new application.

The NSIS installer supports both per-user and all-user installation and requests
administrator privileges. Keep the directory page available: a user-selected path
on another drive must be preserved. Installer hooks test write access before
replacing files, close only the target desktop through Restart Manager, and refuse
to overwrite a busy agent. Run the isolated Windows checks with:

```powershell
python tools/release/test-installer-hooks.py --work-root path/to/isolated-tests
```

1. Change the workspace and desktop package versions together and update the lockfiles.
2. Build and verify the Windows installer with isolated test data.
3. Set `NOXTRAIL_UPDATER_KEY` to the private signing-key path. Set
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key is encrypted.
4. Run `node tools/release/windows-feed.mjs path/to/Noxtrail_<version>_x64-setup.exe`.
5. Review the installer, signature, `latest.json`, `SHA256SUMS` and matching source commit.
6. When publication is authorized, attach those files to a stable `v<version>` release.

The helper only signs and prepares files locally; it does not upload or publish anything.
The stable release directory contains the regular Windows installer, its `.sig`, `latest.json`,
`version.json`, `SHA256SUMS`, `LICENSE` and `NOTICE`. It may additionally contain the
separately signed `Noxtrail_<version>_x64-user-setup.exe` and its `.sig`; the manifest
advertises it as `windows-x86_64-user`. Keep logs, screenshots, test data, source checkouts
and old installers outside that directory. The former local website is not distributed.
Verify the directory and NSIS payload with:

```powershell
python tools/ci/check-publication.py
python tools/release/check-package.py path/to/release
```

The package check uses 7-Zip to inspect the installer without running it.
Public users cannot fetch assets from a private repository. Until releases are publicly
available, the app reports that its update feed is unpublished/unavailable. Opening the
repository and publishing its first release are separate decisions.

Automatic update checks run after unlocking and every six hours while the app stays open.
The user can independently configure checks, downloads, installation and notifications
in Settings → About → Software Update. Checks and notifications are enabled by default;
background download and automatic installation require user selection. If profiles, pending launches
or a core installation are active, installation is refused. A download is verified before
the idle agent is stopped. Unsigned or modified installers cannot be installed by this path.

The user-only installer is built with `desktop/src-tauri/installer/per-user.json` and
declares `asInvoker`. New Update Center clients select it for a registered per-user
installation. The regular installer retains the existing per-user/all-user selector and
normal Windows UAC. The legacy 0.1.1 updater uses the regular installer on its first upgrade.

Stable, Public Beta and Developer Beta have separate fixed manifest sources. Release
`latest.json` only for stable versions; Beta/RC use `beta.json`, Dev uses `dev.json`.
See [Update Center](update-center.md) for the channel contract. Do not publish local
`-preview` test clients or their isolated data as official app updates.

## Browser core

The current compatible core is Fury **0.8.4**, Chromium **158**, distributed as an unchanged mirror through
Noxtrail's own GitHub release. See [core distribution](CORE.md) for provenance. The archive URL, exact length and SHA-256 are pinned
in `agent/src/core_download.rs`. Downloading an arbitrary latest upstream release could
silently break compatibility, so a new pin needs its own checks and source change.

Upstream source and licenses remain linked in the root README and NOTICE. Full Chromium
and proprietary Widevine binaries are not committed to this source repository.
