# Developing Noxtrail

Start with the build commands and platform status in the root README.

| Directory | Responsibility |
| --- | --- |
| `desktop/src` | React/TypeScript interface, profile workspace, settings and themes |
| `desktop/src-tauri` | Native desktop shell, Windows integration and entry lock |
| `agent/src` | Local storage, proxy handling, extensions and browser processes |
| `shared-rs/src`, `shared/` | Shared types, schemas, device presets and hardware catalog |
| `platform-rs/src` | Platform paths, IPC, permissions and process helpers |
| `server/`, `deploy/` | Optional self-hosted team server and deployment resources |
| `core/patches`, `core/build`, `core/verify` | Chromium patches, build and verification tools |
| `site/` | Static Russian/English landing page generator |

The full Chromium checkout and generated engine packages are intentionally excluded.
Core build instructions inherited from Fury are under `core/` and the numbered documents;
see UPSTREAM.md for provenance. A desktop build is not a Chromium build.

## Development and checks

```powershell
npm --prefix desktop ci
npm --prefix desktop run build
python site/build.py --check
python tools/ci/check-publication.py
```

Use the stable Rust toolchain for checks relevant to the code you changed, for example
`cargo test -p noxtrail-shared`. Desktop native checks need the platform dependencies
and an agent sidecar; `node desktop/scripts/sidecar.mjs` prepares that sidecar.

Run application tests with a separate `NOXTRAIL_HOME` directory. Never use your personal
profiles, cookies, proxy credentials or application-entry password as fixtures. Explain
whether a scenario was checked against a real agent/browser or mocked API responses.

The checked-in HTTPS proxy key in `agent/testdata/proxy-tls` is an intentionally public,
untrusted test fixture; its README explains its purpose. It is not a deployment key.

## GitHub automation

The active CI only checks the desktop frontend, static site and publication invariants.
It does not build Chromium, sign an installer, upload releases or deploy a server.
Inherited Fury workflow examples are retained under `docs/upstream-workflows/` as
inactive `.example` files. Configure and validate infrastructure before enabling them.
