<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Changelog

## 0.1.4-beta.1 — 2026-12-09 · Public Beta

Rebuilt on 2026-12-09 with a clearer password/encryption settings layout.
Download actions and the encryption switch have separate rows; the current
password field precedes the enable action, with explicit status and guidance.

- Added read-only Donut session discovery, selection and import into new local
  Noxtrail profiles, with groups, supported proxy assignments and safe settings.
- Added supported Donut Windows cookie migration with AES-GCM/host verification;
  unsupported records and passwords are reported rather than silently copied.
- Added optional password-backed continuously encrypted local storage using
  pinned cppcryptfs/Dokany components. Password removal performs a verified restore.
- Added crash-resumable migration, password-change key slots, guarded original
  data locations and a non-forced cleanup worker. New caches remain encrypted.
- Distributed only through Public Beta; Stable remains 0.1.3.

See [scope, setup, limitations and verification](docs/beta-0.1.4.md).

## 0.1.3 — 2026-12-09 · Stable

Rebuilt on 2026-12-09 at the owner's request, retaining version 0.1.3.
The release installers, signatures, manifests and source tag are replaced together.

- Added a Windows agent-file replacement probe before launching the updater/UAC.
  A disappeared IPC endpoint alone is insufficient: suspended processes can still
  hold the EXE. Busy files leave the desktop open with a localized manual retry.
- Serialized update shutdown with already-started agent startup operations and
  rechecked the installation flag before spawning a replacement agent.
- Added real Windows file-lock and suspended-executable regression coverage,
  plus Russian/English preparation and persistent error UI checks.

Already-installed 0.1.3 builds require manual reinstallation to receive this rebuild;
same-version releases are not treated as SemVer upgrades. Older clients checking the
feed receive the rebuilt signed package. Previous files are archived locally.

- Fixed the Update Center installation transition used by both updates and manual
  rollback. The installation barrier no longer causes its own agent availability
  check to fail with a misleading “local agent is not running” message.
- Kept the agent startup barrier active while checking the existing private IPC
  endpoint and shutting down an idle agent. Installation requires confirmed endpoint
  disappearance; unexpected connection errors fail closed.
- Busy profiles, pending launches and core operations still prevent installation.
  A launch racing with shutdown is rejected by the agent without closing profiles.
- Failed preparation/installer attempts clear queued installation intent and pause
  retries. A stale immediate request left by 0.1.2 is disarmed on migration.
- Added a real private-IPC regression test for the production installation transition,
  including busy/racing activity, failure to stop and simulated installer cancellation.

Existing unpatched 0.1.2 clients need a manual installer because their installation
transition contains this bug. A local recovery build can retain version 0.1.2 to test
the signed 0.1.3 update offer. Public 0.1.2 release assets remain unchanged.

See the [0.1.3 verification report](docs/update-center-0.1.3-test-report.md).

## 0.1.2 — 2026-12-09 · Stable

Noxtrail Update Center for Windows x64.

- Added Software Update in Settings → About, with the installed Noxtrail/Chromium
  versions, update status, last check, release notes and observed installation history.
- Separated automatic checks, background downloads, automatic installation and new
  version notifications into independently persisted preferences.
- Added Update now, Update on quit, Remind me later and Skip this version. Skipping
  does not hide later versions or critical security updates; manual installation remains
  available. Offers appear only while Noxtrail is focused and profiles are idle.
- Added Stable, Public Beta and Developer Beta policies using SemVer, explicit beta
  consent, separate preview feed URLs and safe return to Stable without auto-downgrade.
- Added verified installer caching, download metrics, cancellation, persisted install
  intent and a pause after failed/cancelled installation to prevent repeated UAC requests.
- Reused Tauri signature/installer support and the existing agent shutdown barrier.
  Added exact repository/version URL validation, signed channel/version checks and
  repeated signature/SHA-256 verification before installation.
- Added signed manual rollback selection with backup confirmation. Targets before
  0.1.1 are excluded because they predate safe custom-directory installer handling.
- Added a separately signed per-user NSIS installer with `asInvoker` execution level;
  machine installations retain standard Windows UAC.
- Added Russian/English Update Center UI using existing theme, scale and motion settings.
- Prepared a separate local `0.1.1-preview.1` client for viewing the public update offer.

Includes the update-button spacing correction. The preview-only installation restriction
is localized and does not apply to this stable application. Beta/Dev build distribution
will become available when separate preview releases are published.

See [technical documentation](docs/update-center.md) and
[test report](docs/update-center-test-report.md) for validation and remaining manual
installer/UAC scenarios.
