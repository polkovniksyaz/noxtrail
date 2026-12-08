// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! A foreground launch is ready when its browser window exists, not just its PID.
//! Enumerating is passive: no focus or input, including while the display sleeps.

pub async fn wait_for_window(result: &serde_json::Value) -> bool {
    #[cfg(windows)]
    {
        use std::time::{Duration, Instant};
        let Some(pid) = result.get("pid").and_then(|v| v.as_u64()).and_then(|v| u32::try_from(v).ok()) else { return false; };
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            if visible_window(pid) { return true; }
            if Instant::now() >= deadline { return false; }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }
    #[cfg(not(windows))]
    { let _ = result; true }
}

#[cfg(windows)]
fn visible_window(pid: u32) -> bool {
    use windows_sys::Win32::{Foundation::{HWND, LPARAM}, UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, IsWindowVisible}};
    struct Search { pid: u32, found: bool }
    unsafe extern "system" fn visit(window: HWND, context: LPARAM) -> i32 {
        // EnumWindows calls synchronously, so the stack Search outlives every callback.
        let search = unsafe { &mut *(context as *mut Search) };
        let mut owner = 0;
        unsafe { GetWindowThreadProcessId(window, &mut owner); }
        if owner == search.pid && unsafe { IsWindowVisible(window) } != 0 {
            search.found = true;
            return 0;
        }
        1
    }
    let mut search = Search { pid, found: false };
    unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM); }
    search.found
}
