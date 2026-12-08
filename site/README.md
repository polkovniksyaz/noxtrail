# Noxtrail static website

This directory is source for a small Russian/English landing page. It does not start a
local service, configure a domain, deploy hosting or enable GitHub Pages.

From the repository root:

```powershell
python site/build.py
python site/build.py --check
```

The default output is `site/dist/` (ignored by Git). Without an installer the pages say
that a download is not published. To include a locally built Windows installer:

```powershell
python site/build.py --installer path/to/Noxtrail_0.1.0_x64-setup.exe --output path/to/site-output
```

Use the current workspace version in the filename. The generator copies the installer,
two HTML pages, stylesheet, icon and license into the output directory. Review that
output before choosing any hosting provider. Generated installers and the output folder
belong outside source control. The local release workflow may collect it in `release/site`.
