<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Noxtrail Update Center (0.1.3)

## Runtime and data

`desktop/src-tauri/src/update_center.rs` owns policy and persistent state. The existing
Tauri updater still downloads, verifies the embedded minisign public key and launches
NSIS through the normal Windows mechanism. No GitHub token is required or included.
`update.rs` retains the agent installation barrier and SDK integration tests.

Preferences, last check, ignored `(version, channel)`, next reminder, queued install,
pending installation and observed history are stored in the application's configuration
directory under `updates/state.json`, atomically replaced. The verified package is
`updates/installer.exe`. With `NOXTRAIL_HOME`, both are under `desktop-config/updates`.
This does not move or rewrite profile databases, cookies, proxies, themes or extensions.
The first history entry means “build observed”, not a historical installation date.
Successful installer launch is only marked pending; the next matching app start records
the installed version. UAC failure does not record a successful installation.
An installer cancellation/failure pauses automatic installation of the same artifact
across restarts and cancels its queued-on-quit action. Retry requires an explicit user
action or a new signed artifact; editing release notes alone does not reset this pause.

Defaults: automatic checks and notifications enabled; background downloads and automatic
installation disabled. The previous explicit `noxtrail.autoUpdates=off` disables checks
on migration. An old enabled/absent combined preference does not silently opt the user
into unattended installation. The four settings are independent thereafter.

The workspace controller starts after application unlock; settings only subscribe.
Checks occur after 5 seconds and when the previous check is at least 6 hours old.
Downloads and installation use one native operation guard. Installation additionally
blocks native commands and requires no running sessions, pending launches or core work.
The agent's existing shutdown transaction rechecks these conditions under its locks,
closing the race between the initial check and shutdown. Profiles are never killed.

Since 0.1.3 the final status/shutdown transaction addresses the existing private IPC
endpoint directly while the installation barrier is held. It must not call
`ensure_running`, which intentionally rejects startup under this barrier. The barrier
is RAII-managed and released before recovery after installer failure. Only a confirmed
missing/refused endpoint permits installation; connection errors fail closed.
State schema 1 disarms stale immediate install requests left by the 0.1.2 defect.
Unpatched public 0.1.2 needs the manual installer; its published assets are immutable.

The owner-requested 0.1.3 rebuild additionally holds the agent-startup mutex during
shutdown and probes write access to the stopped agent EXE before invoking NSIS.
The probe never creates/truncates/writes files. Windows sharing/lock violations are
waited for up to five seconds; a persistent lock leaves the client open, clears queued
intent, pauses retries and shows a localized error. The desktop EXE is still owned by
the current process, so NSIS checks it after exit and repeats the agent-file check.
For an all-users installation, a plain ACL access denial can be deferred to normal
installer UAC; sharing violations and read-only files are not exempted. No process is
force-closed by this path, and the installer remains the final file-access authority.

The 0.1.3 release files and source tag are replaced only under the owner's explicit
instruction. Clients already on 0.1.3 do not auto-upgrade to the same SemVer version;
they must reinstall the rebuilt installer manually. Signature/hash changes invalidate
older cached packages in clients that are eligible for the 0.1.3 update.

Update-on-quit is persisted and handled by native `ExitRequested`, including Alt+F4.
When sessions are busy, the application quits normally, leaves sessions intact, and
keeps the queued update. While app lock is engaged no scheduled installer is launched.
Notification UI requires visible/focused app, native focus and an idle agent. It does
not focus windows. “Later” defers 24 hours; skipping suppresses only that release and
channel. Critical updates bypass a version skip; they do not override the user's global
notification preference or steal focus.

## Channels and release contract

| Channel | Fixed source | Accepted signed versions |
| --- | --- | --- |
| Stable | `https://github.com/polkovniksyaz/noxtrail/releases/latest/download/latest.json` | SemVer without prerelease |
| Public Beta | `https://github.com/polkovniksyaz/noxtrail/releases/download/updates-beta/beta.json` | `beta.*`, `rc.*` |
| Developer Beta | `https://github.com/polkovniksyaz/noxtrail/releases/download/updates-dev/dev.json` | `dev.*` |

Beta/Dev also inspect Stable and offer the highest eligible version. No other preview
channel is mixed in. Switching back to Stable never automatically downgrades: if the
stable feed is older, the UI waits for a stable release newer than the installed preview.
The Rust `semver` crate handles comparisons, including numeric identifiers and stable
precedence over the same base prerelease. Chromium/core tags are not app versions and
are rejected by channel/version/exact artifact-path validation.
Precedence comparison explicitly ignores `+build` metadata; signed version equality
remains strict, including that metadata, to prevent relabelling a signed installer.

The fixed `updates-beta` and `updates-dev` releases must be marked **prerelease** and
**not latest** when the owner later authorizes publication. Update their respective
manifest assets independently. Do not use GitHub's `/latest` selector for prereleases.
No such release/feed is created by the local build or signing helpers.

Each app release should carry `version.json` plus its channel manifest, with:

```json
{
  "version": "0.1.2",
  "channel": "stable",
  "critical": false,
  "notes": "Release notes as text, with line breaks",
  "pub_date": "2026-12-08T12:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "url": "https://github.com/polkovniksyaz/noxtrail/releases/download/v0.1.2/Noxtrail_0.1.2_x64-setup.exe",
      "signature": "BASE64_MINISIGN_SIGNATURE_WITH_SIGNED_VERSION",
      "size": 15000000,
      "sha256": "64_HEXADECIMAL_CHARACTERS"
    }
  }
}
```

Optional `windows-x86_64-user` has a separately signed
`Noxtrail_VERSION_x64-user-setup.exe` built with NSIS `currentUser` and a user execution
level. It is selected only when the running executable's parent matches the HKCU
installation registration. Other installations use the normal `both` installer.
Scope and the current installation directory are passed explicitly, with NSIS `/D=`
last. A `both` installer such as published 0.1.1 may still request elevation, including
for per-user installations. The new user variant does not bypass UAC: it can only write
where the current user already has permission. Machine installs still use normal UAC.

`tools/release/windows-feed.mjs` signs and creates local manifests/checksums only.
Pass the private key **path** through `NOXTRAIL_UPDATER_KEY`; never put its contents into
source or client. `NOXTRAIL_RELEASE_NOTES_FILE` supplies notes. `NOXTRAIL_CRITICAL_UPDATE=1`
sets the security designation. Preview versions outside beta/rc/dev cannot accidentally
produce a publishable feed. Stable 0.1.1's legacy release-note link is resolved through
the public GitHub API where available; API failures don't prevent signed downloads.

## Trust and rollback

Artifact URLs must exactly match this repository, the announced `vVERSION` tag and
an allowed Windows installer filename. HTTPS is required for the updater HTTP client,
including redirects. Metadata comes from these fixed GitHub HTTPS sources, not a
client-supplied arbitrary URL. Release notes render as text, never HTML.

The Tauri download verifies minisign with `requireSignedVersion=true`. Before caching
and **again before installation**, native code verifies the signature and its trusted
version, derives its channel from that signed version, and compares size/SHA-256 when
published. Cache integrity is also checked against the locally stored digest. An invalid
cache is invalidated and reported; retry downloads again. Maximum accepted package size
is 512 MiB. No unsigned or mismatched package is installed. Downloading never requests
administrator permission. Interrupted or cancelled downloads don't become ready caches.

Manifest notes/date/critical/size are HTTPS metadata, not an independently signed
manifest; the installer/version/channel are cryptographically bound by the signature.
The updater cannot defend against a compromised signing key or a privileged local
attacker controlling the running application itself.

Rollback is exclusively manual: load the public app-release list, select an older
SemVer and confirm a completed backup. Fetch its immutable per-version `version.json`
(legacy stable releases may use that tag's `latest.json`). Check the version and signed
artifact exactly as for upgrades. Rollback selections are never installed by automatic
ticks. Profiles are preserved, but data-format backwards compatibility is **not**
promised: use a backup when returning to an older application. No automatic downgrade
occurs after leaving Beta.
Rollback requires version 0.1.1 or later: earlier NSIS installers predate the verified
custom-directory update protocol. They are excluded instead of risking another install
location or registration. From 0.1.2, signed 0.1.1 is an eligible rollback target.

On a new process, a persisted cached installer needs a matching manifest check before
the SDK installation context is reconstructed. Without internet it stays cached and
reports an error; no unverified fallback installation is attempted.

## Local test and release workflow

1. Rust tests in `update_center::tests` and retained `update::tests`. Signature/cache
   integration uses `NOXTRAIL_TEST_UPDATER_DIR` pointing at a **signed test release** and
   never executes the installer. SDK transport fixtures use a loopback-only test server;
   this insecure transport option is present only in test contexts, never production.
2. `tools/release/test-update-center.cjs`: headless isolated Edge/Playwright component
   tests, mocked native APIs, RU/EN, dark/light/custom themes, 125% scale, opt-in, modal,
   rollback confirmation and download metrics. Set `NOXTRAIL_PLAYWRIGHT_MODULE` to an
   installed Playwright module if it is not on Node's module path.
3. `tools/release/test-installer-hooks.py`: isolated NSIS fixture tests, no app launch.
4. Build the Windows application using `npm --prefix desktop run app:build -- --bundles nsis`.
   To create the additional user-only variant, run the Tauri bundle command from `desktop`
   with `--config src-tauri/installer/per-user.json`. In the maintainer's local workspace,
   the parent `build.ps1 -Offline -UserInstaller -OutputDirectory <local-staging>` automates
   both variants. Building does not install or upload them.
5. Sign locally, run `tools/release/check-package.py`, and review the test report.

Stable 0.1.2 publication was approved by the project owner on 2026-12-09. A separate
local-only `0.1.1-preview.1` client was prepared for checking the update interface. The
preview is lower than public stable 0.1.1, so it can display a real update offer. It
contains the new Update Center code, not old 0.1.1 UI. Launch only with an isolated
`NOXTRAIL_HOME` using the provided launcher, after owner approval. Installing public
0.1.1 replaces this preview with the public 0.1.1 application; it does not test an
new 0.1.2 release. No finished desktop client is launched during release preparation.
The preview source snapshot additionally requires `NOXTRAIL_PREVIEW_ALLOW_INSTALL=1`
for installer execution (`Start-Preview.ps1 -AllowInstall`). The default launcher permits
real HTTPS checks and signed downloads, while protecting production Windows shortcuts
and registration from the public NSIS installer. This guard exists only in the preview
snapshot, not in the production 0.1.2 source. The preview has its own Tauri identifier.
Its executable also sets its isolated data directory before startup, so a direct launch
cannot fall back to production data if the launcher is omitted.

Publication and changing the Stable feed require the project owner's instruction.
Actual client launches and real installer/UAC tests are separate from release publication;
see the [test report](update-center-test-report.md) for the completed and remaining checks.
