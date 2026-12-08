// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

#[tauri::command]
pub async fn open_url(url: String) -> Result<(), crate::commands::ApiErr> {
    // mailto: as well, for "send the invitation by email" (Users): it opens a
    // draft in the mail client and runs nothing, which is the property the
    // check is for.
    if !url.starts_with("https://") && !url.starts_with("mailto:") {
        return Err(crate::commands::ApiErr::local(format!(
            "refusing to open {url}: only https and mailto links"
        )));
    }

    #[cfg(target_os = "macos")]
    let spawned = std::process::Command::new("open").arg(&url).spawn();

    #[cfg(windows)]
    let spawned = {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
    };

    #[cfg(all(unix, not(target_os = "macos")))]
    let spawned = std::process::Command::new("xdg-open").arg(&url).spawn();

    spawned
        .map(|_| ())
        .map_err(|e| crate::commands::ApiErr::local(format!("could not open a browser: {e}")))
}
