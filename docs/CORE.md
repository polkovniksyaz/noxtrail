# Chromium core distribution

Noxtrail downloads its compatible Windows x64 core from its own GitHub Releases:

`https://github.com/polkovniksyaz/noxtrail/releases/download/core-v0.8.4/noxtrail-core-0.8.4-windows-x64.tar.xz`

The file is an unchanged mirror of the Fury Browser 0.8.4 Windows core. The archive filename is renamed; the browser binaries, archive contents and original notices are not modified. This is separate from the Noxtrail application's 0.1.x version series.

- Expected size: **154431580 bytes**.
- Expected SHA-256: **6eab662151715475508bf3f1f2287aa1d0d7cafaa6bee2cd2b6efde9beb95652**.
- Chromium base: **158.0.8127.89**.
- Original binary: [Fury release 0.8.4](https://github.com/furyteamtop/fury-antidetect-browser/releases/tag/v0.8.4).
- Original source and core build instructions: [Fury source v0.8.4](https://github.com/furyteamtop/fury-antidetect-browser/tree/v0.8.4).
- Original author: Bogdan Shapovalov and the Fury authors.
- Fork and distribution: polkovniksyaz — https://github.com/polkovniksyaz.

The core release includes the upstream source snapshot, provenance, Chromium license, project license and notices, and SHA-256 checksums. Keep these materials alongside the binary when mirroring it elsewhere.

The `core-v0.8.4` release is marked as a prerelease and never as the latest application release. The application updater uses the stable `v0.1.x` release and its signed `latest.json` instead. Do not put a core-only release into that channel.

## Private repository

The application intentionally contains no GitHub credential. Normal download URLs for both the core and the app update feed are unavailable while this repository is private. Release preparation can upload and verify files using the maintainer's GitHub access; anonymous download must be checked again after making the repository public. A local core import remains available during private testing.

## Signed application updates

`tools/release/windows-feed.mjs` signs the Windows installer using a private key kept outside the repository. The signature binds the installer to its app version. The updater requires that signed version, rejects modified files and downgrades, and accepts installer URLs only under this repository's HTTPS release path. The application refuses installation while profiles or core installation are active; ordinary commands are blocked during the final installation stage.

Before publishing, run the ignored integration test `update::tests::signed_release_download_and_version_guards` with `NOXTRAIL_TEST_UPDATER_DIR` pointing to the signed release directory. It exercises the real updater plugin against the actual installer through a local test endpoint, without installing over the user's application.

After the repository is public, run `update::tests::public_github_release_download_and_version_guards` with the same variable. This uses the production HTTPS feed and downloads the installer without GitHub authorization. It verifies the signature and exact release bytes, offers an update to an older test client, and refuses same-version updates and downgrades. It never executes the installer or changes the installed application.
