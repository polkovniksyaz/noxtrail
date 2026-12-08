# Installing Noxtrail

[Русская версия](15-install.ru.md)

## Windows

1. Run `Noxtrail_<version>_x64-setup.exe` from the Noxtrail release directory.
2. On a fresh machine, open Noxtrail and select a compatible local Chromium bundle in the browser setup dialog. The Windows installer contains the desktop app and agent. The Chromium bundle is installed separately.
3. To open links from other apps, go to **Settings → System → Default browser** in Noxtrail. Choose Noxtrail in Windows Default apps. When you open a link, select a profile.

To build the Chromium bundle from the source checkout, see the [Chromium build guide](03-chromium-fork.md). Open the local static site with `python site/build.py --installer <path-to-setup.exe>`, which puts the pages and download in `site/dist`.

See the [self-hosting guide](13-self-hosting.md) for a team server.
