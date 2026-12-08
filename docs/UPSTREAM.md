# Noxtrail and its upstream

Noxtrail is an independent derivative of **Fury Browser**.

- Fork by: [polkovniksyaz](https://github.com/polkovniksyaz).
- Original project: <https://github.com/furyteamtop/fury-antidetect-browser>.
- Original author: **Bogdan Shapovalov / Богдан Шаповалов** and the Fury authors.
- Imported baseline: Fury **0.8.4**, commit `92cd06794cd571b87c29e9e2a3335d6c1a11c78d`.
- Noxtrail fork modifications documented here: **8 December 2026**.

The fork changes product branding, the desktop workspace, folders and profile menus,
appearance settings and custom themes, application-entry locking, Windows default-browser
handling, hardware catalogs and extension management. Existing license and copyright
notices remain attached to the original code.

Most numbered documents in this directory, reference captures, core verification scripts
and experimental measurements originated in Fury. They remain useful technical history;
their dates, benchmarks and platform results are not assertions that Noxtrail has repeated
the same experiments. Start with the root README and DEVELOPMENT.md for this fork.

Noxtrail's product version starts at 0.1.0. The inherited automation manifest's
`fury` requirement is checked against upstream compatibility baseline 0.8.4;
it is independent of the Noxtrail version. The automation API version still
controls protocol compatibility.

The license split is preserved: AGPL-3.0-or-later for application code, BSD-3-Clause for
the Chromium patch series, Apache-2.0 for marked schemas, and the respective third-party
licenses described in ../NOTICE. No proprietary Widevine binaries are distributed here.

An upstream request for a star, sponsorship or donation is voluntary. It does not replace
the obligations in the actual licenses. This fork is not an official Fury release and
the upstream author is not responsible for its support.
