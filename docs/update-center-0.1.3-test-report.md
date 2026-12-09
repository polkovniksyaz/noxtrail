<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Update Center 0.1.3 — regression and release verification

Date: 2026-12-09. The owner authorized publication of Stable 0.1.3 and a local
repair of their 0.1.2 client so they can exercise the update offer themselves.

## Owner-authorized 0.1.3 rebuild

After testing, two unstarted suspended agent processes were found holding the EXE
despite the normal IPC agent having exited. The owner explicitly requested fixing
the preparation path and replacing files in the existing 0.1.3 release. The original
files are archived locally; the updated source tag identifies the rebuild commit.

The new pre-install gate serializes pending agent startup and checks Windows agent
file write access after IPC shutdown. Persistent sharing violations stop before the
installer callback; no client exit, UAC request or user-process termination occurs.
The existing NSIS check still protects both executables against late races. ACL-only
denial for an all-users install is left to standard UAC rather than blocking a valid
machine installation. Files marked read-only remain blocked.

Regression coverage now includes real exclusive file handles after a successful
fixture IPC shutdown, an in-flight startup mutex, a private copied Windows executable
created suspended, release after that test child exits, a missing file and read-only
files. Only the private test child is terminated by test cleanup. No real agent,
client, installer or browser profile is executed or stopped by these regression tests.
The UI adds preparation status and localized persisted busy/access errors in RU/EN.
The rebuild validation passes 20 native update tests (plus a separate anonymous
public-feed SDK test after replacement), 11 headless UI scenarios and the four
unchanged isolated installer-hook fixtures. Actual user installation/UAC remains
an owner-controlled check.

The rebuilt installers retain 0.1.3. An existing 0.1.3 client must reinstall manually
to obtain these changes; no SemVer or signature bypass is introduced. The local
recovery client remains 0.1.2 so the owner can exercise the real rebuilt update offer.

## Confirmed defect

In 0.1.2, installation set the global installation barrier and then called
`require_idle`, which called `agent::ensure_running`. Agent startup correctly refuses
under that barrier, so installation failed before shutdown or installer launch.
The resulting “agent not running” message was false even with a healthy agent.
The earlier signature/download/policy tests did not cover this production transition.

## Correction

After the initial normal availability/idle check, an RAII installation barrier is
acquired. Status and shutdown use the existing OS-protected endpoint directly,
without attempting to start another agent. The agent atomically refuses shutdown
if sessions, launches or core operations are active. Only a missing/refused endpoint
permits the installer callback. Other connection errors and shutdown timeout abort.
The barrier is released on every returned result. Installer failure can then restore
the idle agent; preparation failure clears queued intent and pauses automatic retry.
State schema migration disarms a stale immediate request from unpatched 0.1.2.

## Verification scope

- 18 native update tests pass against signed release fixtures. The added transition
  test uses actual private Windows named pipes and the production barrier/IPC path.
  Its seven cases cover idle success, running profiles, pending launches, core work,
  a launch racing shutdown, simulated installer/UAC cancellation and an agent that
  acknowledges shutdown but keeps listening. Only the final installer is a callback
  fixture. It never contacts the user's agent or launches an OS installer.
- A new persistence test verifies stale 0.1.2 install intent is not retried on startup.
- Nine isolated headless UI scenarios cover both localizations, themes, scaling,
  notifications, preference controls, rollback consent and download metrics. Native
  UI responses are fixtures, not the installed application.
- Four isolated NSIS hook fixtures pass: custom Unicode/spaces directory with an
  unrelated process retained, unwritable destination, busy agent and read-only binary.
- Windows agent/desktop and both NSIS variants are built from the 0.1.3 sources.
  Signed package validation checks version binding, signatures, hashes, exact source
  URLs, file set, payload and per-user/all-user execution levels. Source publication
  checks exclude user data, generated binaries and signing material.
- Public verification downloads the published files anonymously, compares their
  hashes to the checked local packages and exercises the SDK update offer/signature
  with an older client version. No installer is executed by these checks.
  Version 0.1.2 is explicitly included in both signed-fixture and public-feed clients.

## Local recovery and remaining manual checks

The owner's local recovery desktop retains version 0.1.2 and contains the native
fix, allowing the genuine Stable 0.1.3 offer to be observed. The previous executable
is retained as a backup in its original installation directory. It is not restarted
by the release preparation; the owner must restart it to load the repair.

The installed client, its profiles, databases, cookies, proxies, password and themes
are not test fixtures. No actual rollback, live installer run or UAC dialog is driven.
Actual Windows installation/cancellation and post-install data preservation remain
owner-controlled checks. Unpatched public 0.1.2 requires a manual installer; existing
0.1.1 uses its previous updater. Public 0.1.2 assets are not replaced.
