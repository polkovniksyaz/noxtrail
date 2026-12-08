// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Small native window corners, including the undecorated Windows 10 frame.
use std::sync::{Arc, Mutex};
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT},
    Graphics::{
        Dwm::{DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUNDSMALL},
        Gdi::{ClientToScreen, CreateRoundRectRgn, DeleteObject, GetMonitorInfoW, MonitorFromWindow,
              SetWindowRgn, HRGN, MONITORINFO, MONITOR_DEFAULTTONEAREST},
    },
    UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::{GetClientRect, GetWindowRect, IsZoomed}},
};

#[derive(Clone, Copy, PartialEq, Eq)]
struct Geometry { left: i32, top: i32, width: i32, height: i32, dpi: u32, square: bool }

fn rounded_region(left: i32, top: i32, width: i32, height: i32, dpi: u32) -> HRGN {
    let diameter = ((12 * dpi.max(96) + 48) / 96) as i32;
    // GDI's rounded rectangle excludes its bottom/right coordinate minus one.
    unsafe { CreateRoundRectRgn(left, top, left + width + 1, top + height + 1, diameter, diameter) }
}

fn geometry(hwnd: HWND) -> Option<Geometry> {
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 { return None }
    // Windows 10 retains an 8px non-client resize frame even with decorations
    // disabled. A region covering that frame makes it opaque white. Only expose
    // the client surface; the title-bar component supplies inner resize grips.
    let mut client = RECT::default();
    let mut origin = POINT::default();
    if unsafe { GetClientRect(hwnd, &mut client) } == 0
        || unsafe { ClientToScreen(hwnd, &mut origin) } == 0 { return None }
    let (width, height) = (client.right, client.bottom);
    if width <= 0 || height <= 0 { return None }
    let mut monitor = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
    let full_screen = unsafe {
        GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mut monitor) != 0
            && rect.left == monitor.rcMonitor.left && rect.top == monitor.rcMonitor.top
            && rect.right == monitor.rcMonitor.right && rect.bottom == monitor.rcMonitor.bottom
    };
    Some(Geometry { left: origin.x - rect.left, top: origin.y - rect.top,
        width, height, dpi: unsafe { GetDpiForWindow(hwnd) },
        square: full_screen || unsafe { IsZoomed(hwnd) } != 0 })
}

fn update_region(handle: usize, previous: &Mutex<Option<Geometry>>) {
    let hwnd = handle as HWND;
    let Some(next) = geometry(hwnd) else { return };
    {
        let mut previous = previous.lock().unwrap_or_else(|e| e.into_inner());
        if previous.as_ref() == Some(&next) { return }
        // SetWindowRgn sends window-position messages synchronously. Cache first
        // and release the mutex before that call so reentrant events are harmless.
        *previous = Some(next);
    }
    let region = if next.square { std::ptr::null_mut() }
        else { rounded_region(next.left, next.top, next.width, next.height, next.dpi) };
    if !next.square && region.is_null() {
        *previous.lock().unwrap_or_else(|e| e.into_inner()) = None;
        return;
    }
    if unsafe { SetWindowRgn(hwnd, region, 1) } == 0 {
        // Successful SetWindowRgn transfers ownership to Windows; only delete
        // the region on failure. A cosmetic failure must not block the app.
        if !region.is_null() { unsafe { DeleteObject(region) }; }
        *previous.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

pub fn install(window: &tauri::WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    let handle = hwnd.0 as usize;
    let preference = DWMWCP_ROUNDSMALL;
    let native = unsafe {
        DwmSetWindowAttribute(hwnd.0 as HWND, DWMWA_WINDOW_CORNER_PREFERENCE as u32,
            (&preference as *const i32).cast(), std::mem::size_of_val(&preference) as u32)
    };
    if native >= 0 { return } // Windows 11 manages resize, snapping and maximize.

    let previous = Arc::new(Mutex::new(None));
    update_region(handle, &previous);
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }) {
            update_region(handle, &previous);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Graphics::Gdi::{GetRgnBox, PtInRegion};
    #[test]
    fn corners_are_cut_without_cropping_the_window_edges() {
        for dpi in [96, 144, 192] {
            let region = rounded_region(0, 0, 1280, 800, dpi);
            assert!(!region.is_null());
            let mut bounds = RECT::default();
            unsafe {
                GetRgnBox(region, &mut bounds);
                assert_eq!((bounds.left, bounds.top, bounds.right, bounds.bottom), (0, 0, 1280, 800));
                assert_eq!(PtInRegion(region, 0, 0), 0);
                assert_eq!(PtInRegion(region, 1279, 799), 0);
                for (x, y) in [(640, 0), (1279, 400), (640, 799), (0, 400), (640, 400)] {
                    assert_ne!(PtInRegion(region, x, y), 0);
                }
                DeleteObject(region);
            }
        }
    }
    #[test]
    fn windows_ten_resize_frame_is_outside_the_visible_region() {
        let region = rounded_region(8, 0, 1287, 807, 96);
        let mut bounds = RECT::default();
        unsafe {
            GetRgnBox(region, &mut bounds);
            assert_eq!((bounds.left, bounds.top, bounds.right, bounds.bottom), (8, 0, 1295, 807));
            assert_eq!(PtInRegion(region, 0, 400), 0);
            assert_eq!(PtInRegion(region, 1302, 400), 0);
            assert_eq!(PtInRegion(region, 650, 814), 0);
            assert_ne!(PtInRegion(region, 8, 400), 0);
            assert_ne!(PtInRegion(region, 1294, 400), 0);
            DeleteObject(region);
        }
    }
}
