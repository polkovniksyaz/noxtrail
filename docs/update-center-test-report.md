<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Update Center 0.1.2 — verification report

**Correction after owner testing:** 0.1.2 has a confirmed installation-transition
bug despite the successful download/signature tests below. These tests did not prove
that the live installer could be reached. See the [0.1.3 regression report](update-center-0.1.3-test-report.md)
for the root cause, correction and expanded private-IPC coverage.

Date: 2026-12-09. Stable publication approved by the project owner.

This report distinguishes native tests, isolated UI fixtures and steps reserved for the
owner. Neither the installed desktop application nor the delivered desktop clients were
launched. No real profiles, cookies, proxies, passwords or databases were used as fixtures.
The initial verification was local-only; the subsequent Stable release publishes the
verified packages and manifests after the owner's explicit instruction.

## Automated results

- **17 Rust update tests passed**, including the retained Tauri SDK integration tests
  and build-metadata precedence (`+build` does not produce a newer SemVer release).
  The anonymous public HTTPS feed returned the signed Noxtrail 0.1.1 installer from
  `polkovniksyaz/noxtrail`; downloaded bytes matched the local verified release fixture.
  Older simulated clients receive it; current/newer clients do not downgrade.
- **9 headless UI scenarios passed**, with mocked native APIs and no JavaScript errors.
  Tested Russian/dark, English/light and Russian/custom palettes, 125% scale at 900px,
  four independent preferences, beta consent, four offer actions, manual install after
  ignoring a version, renewed notification in the same session, rollback confirmation
  and download percentage/bytes/Mbit/s/ETA.
  The preview-only installation restriction is also checked as localized information,
  with installation controls disabled and check/download actions still available.
- **4 isolated NSIS hook fixtures passed**: custom spaces/Unicode path with an unrelated
  process left running; unwritable directory stops before extraction; busy agent preserves
  the old desktop file; a read-only executable is preserved.
- TypeScript checking, production frontend build, native Windows agent and desktop builds
  completed. Both NSIS installer variants were generated and signed locally.
- Package checks cover exact file set, signed version comment, metadata, size, SHA-256,
  notices and payload list. The installer contains only the desktop, agent and uninstaller.
  PE resources are inspected as data, without executing the installer: the regular
  installer declares `highestAvailable`; the per-user variant declares `asInvoker`.
- Publication-source checks passed: required attribution/notices, source-only paths,
  credential patterns and previously reviewed empty-data README screenshots.

## Requested scenario matrix

| Scenario | Evidence | Remaining real-client check |
| --- | --- | --- |
| Stable → Stable | SemVer policy + SDK download/signature, anonymous public release | Install 0.1.2 over an isolated old installation |
| Stable → Beta | Accepted-channel/SemVer policy, voluntary consent UI | Real signed beta feed and installer, after publication approval |
| Beta → Beta | Numeric prerelease ordering policy | Real beta installer transition |
| Leave Beta / Beta → Stable | No older stable offered; same-base stable outranks beta/RC | Run actual beta and then compatible stable client |
| Skip one version | Native ignored-version/channel policy; manual UI action remains | None for policy; optional owner UI exercise |
| Next/critical update after a skip | Native next-version/critical policy; renewed UI offer | Published critical metadata only after owner approval |
| Reminder expiration | Native deadline test + same-session UI notification reset | Optional real-time wait |
| No internet | SDK connection failure fixture | Optional physical disconnect |
| Interrupted download | Real loopback HTTP response closes before declared length | Optional external network interruption |
| Damaged installer / invalid signature | Real signed fixture tamper rejected by SDK and cache verifier | None required to prove signature rejection |
| Signed version/channel mismatch | Signed version mismatch and cross-channel rejection | Real preview release end-to-end remains unpublished |
| Cached file altered | Signature/hash verification test; install rechecks in native code | Optional owner filesystem test in isolated home |
| UAC cancellation | Failure policy pause persists; same-artifact metadata edits do not reset it | Actual Windows UAC cancellation was not invoked |
| Running/launching profiles / core work | Native idle-policy fixtures; existing agent shutdown barrier inspected | Close real isolated sessions and observe waiting/installation |
| Update on quit | Persisted queue + UI action; native ExitRequested integration compiled | Close an actual preview/client window |
| Current-user / all-user install | Both packages built; real PE execution levels and isolated hook tests | Non-admin user install and machine UAC on a test account/VM |
| Preserve user data | No schema/profile changes; local preparation does not install or touch user data | Compare isolated databases/cookies/themes before and after a real update |
| No channel mixing / core releases excluded | Independent fixed feeds, version/channel tests, exact artifact URL policy | Live preview feeds intentionally absent |
| RU/EN and custom themes | Headless component tests/screenshots; scaling checked | Optional actual WebView2 visual review |

## Deliverables and limitations

The source version is 0.1.2. The release directory contains regular and per-user
Windows installers, their detached signatures, `latest.json`, `version.json`, checksums
and licenses. Stable publication changes the app feed to 0.1.2; prior 0.1.1 assets
remain available. Build outputs are kept separately from older release files.

The separate `0.1.1-preview.1` client contains the new center and is lower than public
0.1.1. It uses a different Tauri identifier and an isolated `NOXTRAIL_HOME` launcher.
Default preview mode permits real checks/downloads but requires an explicit launcher
option before running a public installer, since that installer may replace production
Windows registration/shortcuts. The full 0.1.2 application has no preview restriction.

Returning to versions before 0.1.1 is excluded because of their older custom-directory
installer protocol. Manual rollback preserves files but cannot guarantee data-format
compatibility with old code; a backup remains necessary.

After restarting the application, restoring a cached SDK installation context requires
a matching online manifest check. Offline it retains the cache and reports an error.
There is no unsigned/offline fallback installer path. First-history timestamps mean
“version observed”, not a reconstructed historical installation date.

Beta/Dev feeds have not been created or updated remotely. Their first releases require
separate publication and testing. Actual installer/UAC tests remain manual scenarios.
**These checks are not a claim that the full live installer matrix has run.**

See [implementation and release contract](update-center.md) and
[changelog](../CHANGELOG.md). Local artifact logs include `update-center-final-tests.log`,
`update-center-final-build.log`, `update-installer-fixtures.log`, UI `results.json` and
`package-check.json`; artifact `SHA256SUMS` identifies the final signed packages.

## Subsequent preview UI correction

The refresh icon now has spacing and vertical alignment in update action buttons.
The preview-only restriction is exposed explicitly to the UI and no longer presents
an intentional blocked install as an English update failure. The installed preview
executable was replaced with a backup of the running file; it was not restarted.
Its data and local preferences were preserved. Stable 0.1.2 packages are rebuilt from
current sources including the button correction. The test-only restriction is absent
from production code; its optional UI flag is used only by the local preview variant.
