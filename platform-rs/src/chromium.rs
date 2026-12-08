// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Send a navigation to a Chromium browser already owned by the agent.

use std::io;
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::ptr::null_mut;
use windows_sys::Win32::System::DataExchange::COPYDATASTRUCT;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, FindWindowExW, GetWindowThreadProcessId, SendMessageTimeoutW,
    HWND_MESSAGE, SMTO_ABORTIFHUNG, WM_COPYDATA,
};

/// Chromium names its singleton window after its user-data directory. The PID
/// check ensures the link goes only to the browser the agent is tracking.
pub fn open_in_running_browser(profile: &Path, pid: u32, url: &str) -> io::Result<()> {
    let title: Vec<u16> = profile.as_os_str().encode_wide().chain([0]).collect();
    let window = unsafe {
        FindWindowExW(HWND_MESSAGE, null_mut(), windows_sys::w!("Chrome_MessageWindow"), title.as_ptr())
    };
    if window.is_null() {
        return Err(io::Error::other("the profile window isn't ready for links yet"));
    }
    let mut owner = 0;
    unsafe { GetWindowThreadProcessId(window, &mut owner) };
    if owner != pid {
        return Err(io::Error::other("the browser window doesn't belong to this profile"));
    }

    // Use Chromium's normal second-instance notification. It opens the URL
    // with the active profile's existing network and policy settings.
    let mut message: Vec<u16> = "START\0".encode_utf16()
        .chain(title)
        .chain("chrome.exe -- ".encode_utf16())
        .chain(url.encode_utf16())
        .chain([0, 0])
        .collect();
    let mut reply = 0;
    let data = COPYDATASTRUCT {
        dwData: 0,
        cbData: (message.len() * size_of::<u16>()) as u32,
        lpData: message.as_mut_ptr().cast(),
    };
    unsafe { AllowSetForegroundWindow(pid) };
    let sent = unsafe {
        SendMessageTimeoutW(window, WM_COPYDATA, 0, (&data as *const COPYDATASTRUCT) as isize,
                            SMTO_ABORTIFHUNG, 3500, &mut reply)
    };
    if sent == 0 || reply == 0 {
        return Err(io::Error::other("the profile window did not accept the link"));
    }
    Ok(())
}
