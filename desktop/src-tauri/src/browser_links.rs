// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Links passed by the system are queued until a person chooses a profile.

use std::collections::VecDeque;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

use crate::commands::{ApiErr, AppState};

#[derive(Clone, Serialize)]
pub struct IncomingLink {
    id: Uuid,
    url: String,
}

#[derive(Default)]
pub struct BrowserLinks {
    pending: Mutex<VecDeque<IncomingLink>>,
    opening: tokio::sync::Mutex<()>,
}

impl BrowserLinks {
    fn add(&self, arguments: &[String]) -> bool {
        let Some(url) = arguments.windows(2)
            .find(|pair| pair[0] == "--open-link")
            .and_then(|pair| noxtrail_shared::browser_link::parse(&pair[1]))
        else {
            return false;
        };
        let mut pending = self.pending.lock().unwrap();
        if pending.len() >= 32 {
            return false;
        }
        pending.push_back(IncomingLink { id: Uuid::now_v7(), url: url.to_string() });
        true
    }

    fn front(&self) -> Option<IncomingLink> {
        self.pending.lock().unwrap().front().cloned()
    }

    fn remove(&self, id: Uuid) -> bool {
        let mut pending = self.pending.lock().unwrap();
        if pending.front().is_some_and(|link| link.id == id) {
            pending.pop_front();
            return true;
        }
        false
    }
}

pub fn receive(app: &AppHandle, arguments: &[String]) {
    if app.state::<BrowserLinks>().add(arguments) {
        notify(app);
    }
}

fn notify(app: &AppHandle) {
    let _ = app.emit("browser-links-changed", ());
}

#[tauri::command]
pub fn pending_browser_link(links: State<'_, BrowserLinks>) -> Option<IncomingLink> {
    links.front()
}

#[tauri::command]
pub fn dismiss_browser_link(app: AppHandle, links: State<'_, BrowserLinks>, id: Uuid) {
    if let Ok(_opening) = links.opening.try_lock() {
        if links.remove(id) {
            notify(&app);
        }
    }
}

#[tauri::command]
pub async fn open_browser_link(
    app: AppHandle,
    links: State<'_, BrowserLinks>,
    state: State<'_, AppState>,
    id: Uuid,
    profile_id: String,
    origin: String,
) -> Result<(), ApiErr> {
    let _opening = links.opening.lock().await;
    let pending = links.front().filter(|link| link.id == id)
        .ok_or_else(|| ApiErr::local("This link has already been handled."))?;
    crate::commands::open_link_in_profile(&state, &profile_id, &origin, &pending.url).await?;
    links.remove(id);
    notify(&app);
    Ok(())
}

#[derive(Serialize)]
pub struct DefaultBrowserState {
    supported: bool,
    is_default: bool,
}

#[tauri::command]
pub fn default_browser_state() -> DefaultBrowserState {
    #[cfg(windows)]
    let is_default = windows::is_default();
    #[cfg(not(windows))]
    let is_default = false;
    DefaultBrowserState { supported: cfg!(windows), is_default }
}

#[tauri::command]
pub fn configure_default_browser() -> Result<DefaultBrowserState, ApiErr> {
    #[cfg(windows)]
    {
        if windows::is_default() {
            return Ok(default_browser_state());
        }
        windows::register().map_err(|error| ApiErr::local(error.to_string()))?;
        windows::open_default_apps().map_err(|error| ApiErr::local(error.to_string()))?;
        Ok(default_browser_state())
    }
    #[cfg(not(windows))]
    Err(ApiErr::local("Default browser integration is available on Windows."))
}

pub fn installer_command(arguments: &[String]) -> bool {
    #[cfg(windows)]
    if let [argument] = arguments {
        let result = match argument.as_str() {
            "--register-browser" => windows::register(),
            "--unregister-browser" => windows::unregister(),
            _ => return false,
        };
        if let Err(error) = result {
            eprintln!("default browser registration: {error}");
            std::process::exit(1);
        }
        return true;
    }
    let _ = arguments;
    false
}

#[cfg(windows)]
mod windows {
    use std::{io, path::Path, ptr::null};
    use windows_sys::Win32::UI::{
        Shell::{ShellExecuteW, SHChangeNotify, SHCNE_ASSOCCHANGED, SHCNF_IDLIST},
        WindowsAndMessaging::SW_SHOWNORMAL,
    };
    use winreg::{enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE}, RegKey};

    const APP: &str = r"Software\Clients\StartMenuInternet\Noxtrail";
    const CAPABILITIES: &str = r"Software\Clients\StartMenuInternet\Noxtrail\Capabilities";
    const REGISTERED: &str = r"Software\RegisteredApplications";
    const URL_CLASS: &str = r"Software\Classes\Noxtrail.Url";
    const PROG_ID: &str = "Noxtrail.Url";
    const DEFAULT_APPS: &str = "ms-settings:defaultapps";
    const DEFAULT_APPS_NOXTRAIL: &str = "ms-settings:defaultapps?registeredAppUser=Noxtrail";

    fn open_settings_uri(uri: &str) -> io::Result<()> {
        let target: Vec<u16> = uri.encode_utf16().chain([0]).collect();
        // Let the shell dispatch the protocol directly, with no executable or arguments.
        let result = unsafe {
            ShellExecuteW(std::ptr::null_mut(), null(), target.as_ptr(), null(), null(), SW_SHOWNORMAL)
        } as isize;
        if result > 32 {
            Ok(())
        } else {
            Err(io::Error::other(format!("Could not open Windows Default Apps (ShellExecute: {result}).")))
        }
    }

    pub fn open_default_apps() -> io::Result<()> {
        let build = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
            .and_then(|key| key.get_value::<String, _>("CurrentBuildNumber"))
            .ok().and_then(|build| build.parse::<u32>().ok());
        if build.is_some_and(|build| build >= 22000) && open_settings_uri(DEFAULT_APPS_NOXTRAIL).is_ok() {
            return Ok(());
        }
        open_settings_uri(DEFAULT_APPS)
    }

    fn refresh_associations() {
        // Make new registrations and their icons visible to the Windows shell.
        unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED as i32, SHCNF_IDLIST, null(), null()); }
    }

    fn icon(executable: &Path) -> String {
        format!("\"{}\",0", executable.display())
    }

    fn link_command(executable: &Path) -> String {
        format!("\"{}\" --open-link \"%1\"", executable.display())
    }

    pub fn register() -> io::Result<()> {
        let executable = std::env::current_exe()?;
        let session = RegKey::predef(HKEY_CURRENT_USER);
        let put = |path: &str, name: &str, value: &str| {
            session.create_subkey(path)?.0.set_value(name, &value)
        };

        put(APP, "", "Noxtrail")?;
        put(&format!(r"{APP}\DefaultIcon"), "", &icon(&executable))?;
        put(&format!(r"{APP}\shell\open\command"), "", &format!("\"{}\"", executable.display()))?;
        put(CAPABILITIES, "ApplicationName", "Noxtrail")?;
        put(CAPABILITIES, "ApplicationDescription", "Open web links in a Noxtrail browser profile.")?;
        put(CAPABILITIES, "ApplicationIcon", &icon(&executable))?;
        put(&format!(r"{CAPABILITIES}\URLAssociations"), "http", PROG_ID)?;
        put(&format!(r"{CAPABILITIES}\URLAssociations"), "https", PROG_ID)?;
        put(URL_CLASS, "", "Noxtrail web link")?;
        put(URL_CLASS, "URL Protocol", "")?;
        put(&format!(r"{URL_CLASS}\DefaultIcon"), "", &icon(&executable))?;
        put(&format!(r"{URL_CLASS}\shell\open\command"), "", &link_command(&executable))?;
        put(REGISTERED, "Noxtrail", CAPABILITIES)?;
        refresh_associations();
        Ok(())
    }

    pub fn unregister() -> io::Result<()> {
        let session = RegKey::predef(HKEY_CURRENT_USER);
        let expected = link_command(&std::env::current_exe()?);
        let actual: Option<String> = session.open_subkey(format!(r"{URL_CLASS}\shell\open\command"))
            .and_then(|key| key.get_value("")).ok();
        if actual.as_deref() == Some(expected.as_str()) {
            if let Ok(registered) = session.open_subkey_with_flags(
                REGISTERED, winreg::enums::KEY_READ | winreg::enums::KEY_SET_VALUE
            ) {
                if registered.get_value::<String, _>("Noxtrail").ok().as_deref() == Some(CAPABILITIES) {
                    registered.delete_value("Noxtrail")?;
                }
            }
            session.delete_subkey_all(APP)?;
            session.delete_subkey_all(URL_CLASS)?;
            refresh_associations();
        }
        Ok(())
    }

    pub fn is_default() -> bool {
        let session = RegKey::predef(HKEY_CURRENT_USER);
        ["http", "https"].into_iter().all(|scheme| {
            let key = format!(r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\{scheme}\UserChoice");
            session.open_subkey(key).and_then(|key| key.get_value::<String, _>("ProgId"))
                .is_ok_and(|value| value.eq_ignore_ascii_case(PROG_ID))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_wait_in_order_until_dismissed() {
        let state = BrowserLinks::default();
        assert!(!state.add(&["https://example.test/ignored".into()]));
        assert!(!state.add(&["--open-link".into(), "file:///test".into()]));
        assert!(state.add(&["--open-link".into(), "https://example.test/one".into()]));
        assert!(state.add(&["--open-link".into(), "http://example.test/two".into()]));
        let first = state.front().unwrap();
        assert_eq!(first.url, "https://example.test/one");
        assert!(!state.remove(Uuid::now_v7()));
        assert!(state.remove(first.id));
        assert_eq!(state.front().unwrap().url, "http://example.test/two");
    }
}
