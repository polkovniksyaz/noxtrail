<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Changelog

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
