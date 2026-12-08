# Noxtrail documentation and brand assets

## Brand

- `icon.png` is the 1024 × 1024 source for application icons.
- `icon-browser.png` is the Chromium window and taskbar icon.
- `logo.png` and `logo-dark.png` are wordmarks for light and dark backgrounds.
- `social-preview.png` is the 1280 × 640 repository preview.
- `readme/cover.svg` and `readme/architecture.svg` are editable, self-contained documentation illustrations.

`assets/generate.sh` regenerates application icons and the social preview. It requires the tools listed in that script.

## Screenshots

The nine images in `screenshots/` were captured from the built production interface using an isolated headless browser and a separate, empty agent data directory. Every capture has **zero saved profiles and zero saved proxies**. No connected accounts, cookies, credentials, user storage, personal proxy endpoints or names were used.

Native shell status is represented by test fixtures. The device catalog and configuration preview come from the isolated local agent. The profile editor is an unsaved form; the lock screen is a fixture with no actual password. These images document the interface, not an end-to-end test of native Windows features.

`screenshots/manifest.json` records each capture's purpose and SHA-256. The publication check verifies that all screenshots are registered and unchanged. There is no screenshot of a user's live workspace.

For future replacements, use a new isolated data directory and browser storage. Never capture the installed user's window. Review the whole image visually before recording its new hash; a checksum does not prove that an image is safe to publish.
