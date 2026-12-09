<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Noxtrail 0.1.4-beta.1

Stable remains 0.1.3. This preview is offered only after choosing Public Beta;
its `beta.json` lives under the separate prerelease `updates-beta` tag. The
application package and signed version are `0.1.4-beta.1`, not an aliased
non-SemVer string. Returning to Stable does not downgrade the installation.

## Donut migration

Open **Add many → From Donut Browser** or **Settings → Data → Import from Donut**.
The default source is `%LOCALAPPDATA%/DonutBrowser`; a different data root may be
selected. The preview reads metadata only. Choose individual sessions and whether
to create folders from groups, copy browser data and apply supported appearance/
language settings. Import always creates new local sessions, with new Noxtrail
fingerprints and supported devices. Wayfern fingerprint blobs, executable hooks,
raw launch arguments, cloud credentials, remote MCP keys and API tokens are not
executed or imported. Source data is never modified or deleted.

The first beta copies Chromium history, bookmarks, tabs, extensions and site
storage from closed, unencrypted Donut profiles. The Windows raw 32-byte
`os_crypt_key` format permits authenticated AES-256-GCM cookie migration. It checks
the host hash, writes only a private database copy and leaves the foreign key
behind. Unsupported/invalid encrypted records and partitioned cookies are counted
as skipped. Cookies may still expire or be rejected by a site. Saved passwords,
other cookie ciphers, Donut password-protected data and VPN configuration are not
silently treated as compatible. Profiles protected inside Donut must be decrypted
there first, or imported with settings only. An unreadable source reports an error.

Proxy assignments are imported through Noxtrail's existing parser for supported
HTTP/HTTPS/SOCKS5 and share-link protocols. Unsupported assignments remain unset;
the ordinary no-proxy launch gate is not disabled. Groups become local folders.
Supported theme/language/scale preferences are allowlisted. Import does not change
Noxtrail's password, updater channel, account/server or security settings.

Compatibility was determined from the public AGPL Donut source schemas:
[Donut Browser](https://github.com/zhom/donutbrowser). This does not redistribute its
Wayfern engine or claim its fingerprint configuration is portable to Noxtrail.

## Continuously encrypted local storage

This optional feature encrypts Noxtrail's local data directory, native settings and
WebView settings at rest using cppcryptfs over Dokany. The application and Chromium
access a mounted plaintext **view**; the backing files and filenames remain
encrypted during use. There is no ordinary decrypted working copy on disk.
The OS can still page memory, and applications running as the unlocked user can
access an unlocked view. This is not protection from an already compromised OS,
an administrator, or another process reading the unlocked user's memory.
The first beta enables migration for the standard Windows installation paths.
Custom `NOXTRAIL_HOME` installations retain the existing `desktop-config` layout;
their encryption migration is refused rather than guessing a new configuration
location. Isolated storage tests provide explicit, separate temporary locations.

Components are downloaded on an explicit action from Noxtrail's pinned
`storage-runtime-v1` release and verified with embedded SHA-256 digests. Dokany
installation is another explicit action using ordinary Windows UAC. Upstream
Authenticode signatures are retained. No driver is silently installed by the app.

Set or verify the application password, enable encryption and restart with all
profiles closed. A native Windows password prompt unlocks the filesystem before
Tauri/WebView/SQLite open files. The prompt does not save a Windows credential.
An independent random filesystem secret is wrapped with the password-derived
Argon2id key using the existing authenticated XChaCha20-Poly1305 implementation.
The filesystem secret is passed to its controller through stdin, never through
arguments, environment or logs. The password is not sent to a server.

Migration copies each tree into the mounted encrypted view, verifies file names,
byte counts and SHA-256, then displaces and removes ordinary originals. A durable
state machine retains receipts so interrupted sealing/restoration can be resumed.
Mount/verification errors fail closed without a plaintext fallback. The former
ordinary data path is guarded to prevent an older client recreating an empty DB.
Do not downgrade with encrypted storage enabled; decrypt in the compatible beta
first. Password changes use two wrapped-key slots to bridge the verifier update.

Removing the password schedules a verified restore on the next launch using the
current password. The app password is removed only after all trees are restored.
An encrypted recovery copy is retained separately; it does not become an active
plaintext copy. Old backups, exported files, downloads, previously external caches
and other paths outside the migrated app directories are not retroactively erased
or encrypted. New profile caches stay inside encrypted storage while it is active.
Removing original files is not a secure erase of historical SSD blocks.

Lock-and-close refuses while profiles are active. Normal exit allows active
profiles to finish, then a detached cleanup worker attempts a non-forced unmount.
It never kills browsers or forcibly unmounts files still in use. On Windows restart
the filesystem is unmounted. Keep a separate backup and remember the password:
there is no password recovery or server-held decryption key.

## Dependencies and licenses

- [cppcryptfs 1.4.5.2](https://github.com/bailey27/cppcryptfs/tree/v1.4.5.2),
  Copyright Bailey Brown, MIT; original signed binaries and notices retained.
- [Dokany 2.3.1.1000](https://github.com/dokan-dev/dokany/tree/v2.3.1.1000),
  LGPL components and signed driver; original installer retained. Source and
  corresponding license material are included with the separate runtime release.
- Noxtrail retains Fury attribution and AGPL licensing. No user data, test secrets,
  runtime binaries or private signing keys are committed to the source repository.

## Verification boundaries

Tests use temporary data only: Donut metadata/group/settings allowlisting, copying
into a new profile, cookie authentication/tamper rejection, wrapped-key tamper and
wrong-password rejection, migration roundtrip, interrupted sealing, occupied restore
paths, password changes and a real cppcryptfs/Dokany mount. A separate real Windows
test exercises SQLite WAL, ciphertext/name scans, unmount and reopen. UI checks use
mocked native APIs in isolated headless Edge, in Russian and English. The maintainer's
actual sessions, cookies, proxies and app password are not test fixtures.

Finished desktop clients and real Noxtrail installers are not launched by release
preparation. The real driver was installed with owner approval solely to exercise
isolated storage fixtures. A full interactive first-run/UAC/unlock flow remains an
owner-controlled check; automated results do not claim that manual flow was run.

### Release-candidate results (2026-12-09)

- Agent import: 3 Rust tests passed, including authenticated cookie migration,
  tampered-cookie rejection and unchanged source files.
- Storage: 7 Rust tests passed, including the actual Dokany/cppcryptfs migration,
  verified restoration and Windows mount-point check used by the MCP redirect.
- Application password: 4 Rust tests passed.
- Updater: 20 Rust tests passed, including signed-installer download, modified
  bytes/version rejection, channel isolation, persistence and SemVer transitions.
- Interface: 16 beta-specific scenarios passed in Russian and English, including
  encryption activation and layout at 100%/150% in dark/light/custom themes; 11 existing
  Update Center scenarios passed across dark, light and custom themes.
- Installer hooks: 4 isolated scenarios passed (custom paths, unwritable target,
  busy agent and read-only executable). These exercise hooks, not a real app install.
- Real headless Noxtrail Chromium opened a new temporary profile on the encrypted
  filesystem twice, across an unmount/remount. Local storage persisted, cookies
  were written, and the backing ciphertext did not contain the tested values.
- Frontend compilation and source publication checks passed. Release preparation
  additionally verifies signed packages and anonymous GitHub channel downloads.

The optional driver was installed with explicit approval. None of these tests
encrypted the maintainer's data or launched the finished desktop application.
