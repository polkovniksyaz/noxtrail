# Contributing to Noxtrail

Noxtrail is maintained by [polkovniksyaz](https://github.com/polkovniksyaz) and is an
independent fork of Fury Browser. Report Noxtrail bugs and feature requests in this
repository rather than asking the original author to support the fork.

Describe the behavior you want to change, include reproduction steps, and state your
Noxtrail version and operating system. Screenshots are welcome after removing account
names, profile data, URLs and proxy credentials.

For a pull request, explain the resulting behavior and what you actually checked.
Use an isolated `NOXTRAIL_HOME` for app/browser tests. A build passing does not prove a
browser setting takes effect; changes to fingerprint settings need verification in the
running patched core. Do not claim unmeasured detection scores or anonymity guarantees.

Keep the original copyright and SPDX headers. Application contributions use the existing
AGPL-3.0-or-later license; Chromium patches and schemas retain their marked licenses.
Add new third-party dependencies and assets to NOTICE when their license requires it.

See [DEVELOPMENT.md](docs/DEVELOPMENT.md), [UPSTREAM.md](docs/UPSTREAM.md) and
[SECURITY.md](SECURITY.md). Never attach personal profiles, authentication tokens or
production keys to an issue or pull request.
