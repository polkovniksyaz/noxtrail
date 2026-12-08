// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz

use std::path::Path;
use serde::{Deserialize, Serialize};
use tauri::Manager;
use crate::commands::{ApiErr, AppState};

#[derive(Default, Deserialize, Serialize)]
struct Preferences {
    #[serde(default)]
    start_minimized: bool,
}

#[derive(Serialize)]
pub struct StartupState {
    supported: bool,
    enabled: bool,
    start_minimized: bool,
}

fn load(dir: &Path) -> Result<Preferences, ApiErr> {
    match std::fs::read(dir.join("startup.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| ApiErr::local(format!("Could not read startup settings: {e}"))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Preferences::default()),
        Err(e) => Err(ApiErr::local(format!("Could not read startup settings: {e}"))),
    }
}

fn save(dir: &Path, preferences: &Preferences) -> Result<(), ApiErr> {
    let fail = |e| ApiErr::local(format!("Could not save startup settings: {e}"));
    std::fs::create_dir_all(dir).map_err(fail)?;
    let tmp = dir.join("startup.json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(preferences).unwrap()).map_err(fail)?;
    std::fs::rename(tmp, dir.join("startup.json")).map_err(fail)
}

fn command(executable: &Path) -> String {
    format!("\"{}\" --autostart", executable.display())
}

#[cfg(windows)]
mod windows {
    use super::*;
    use winreg::{RegKey, enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE}};
    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    pub fn enabled() -> Result<bool, ApiErr> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let key = match hkcu.open_subkey_with_flags(RUN, KEY_READ) {
            Ok(key) => key,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(ApiErr::local(format!("Could not read Windows startup: {e}"))),
        };
        match key.get_value::<String, _>("Noxtrail") {
            Ok(value) => Ok(value == command(&std::env::current_exe().map_err(|e| ApiErr::local(e.to_string()))?)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(e) => Err(ApiErr::local(format!("Could not read Windows startup: {e}"))),
        }
    }
    pub fn set(enabled: bool) -> Result<(), ApiErr> {
        let fail = |e| ApiErr::local(format!("Could not change Windows startup: {e}"));
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if enabled {
            let (key, _) = hkcu.create_subkey(RUN).map_err(fail)?;
            let executable = std::env::current_exe().map_err(fail)?;
            key.set_value("Noxtrail", &command(&executable)).map_err(fail)
        } else {
            let key = match hkcu.open_subkey_with_flags(RUN, KEY_WRITE) {
                Ok(key) => key,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(e) => return Err(fail(e)),
            };
            match key.delete_value("Noxtrail") {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(fail(e)),
            }
        }
    }
}

fn state(dir: &Path) -> Result<StartupState, ApiErr> {
    let preferences = load(dir)?;
    Ok(StartupState {
        supported: cfg!(windows),
        #[cfg(windows)] enabled: windows::enabled()?,
        #[cfg(not(windows))] enabled: false,
        start_minimized: preferences.start_minimized,
    })
}

#[tauri::command]
pub fn startup_state(state: tauri::State<'_, AppState>) -> Result<StartupState, ApiErr> {
    self::state(&state.config_dir)
}

#[tauri::command]
pub fn set_startup(state: tauri::State<'_, AppState>, enabled: bool, start_minimized: bool) -> Result<StartupState, ApiErr> {
    let previous = load(&state.config_dir)?;
    save(&state.config_dir, &Preferences { start_minimized })?;
    #[cfg(windows)]
    if let Err(error) = windows::set(enabled) {
        save(&state.config_dir, &previous)?;
        return Err(error);
    }
    #[cfg(not(windows))]
    if enabled { save(&state.config_dir, &previous)?; return Err(ApiErr::local("Startup registration is available on Windows.")); }
    self::state(&state.config_dir)
}

pub fn automatic(arguments: &[String]) -> bool {
    arguments.iter().any(|arg| arg == "--autostart") && !arguments.iter().any(|arg| arg == "--open-link")
}

pub fn unregister() -> Result<(), ApiErr> {
    #[cfg(windows)] windows::set(false)?;
    Ok(())
}

pub fn apply(app: &tauri::AppHandle, dir: &Path, arguments: &[String]) {
    let minimize = load(dir).map(|preferences| preferences.start_minimized).unwrap_or(false);
    if minimize && !arguments.iter().any(|arg| arg == "--open-link") {
        if let Some(window) = app.get_webview_window("main") { let _ = window.minimize(); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quotes_startup_path_and_preserves_incoming_link_behavior() {
        assert_eq!(command(Path::new(r"C:\Program Files\Noxtrail\noxtrail-desktop.exe")), r#""C:\Program Files\Noxtrail\noxtrail-desktop.exe" --autostart"#);
        assert!(automatic(&["--autostart".into()]));
        assert!(!automatic(&["--autostart".into(), "--open-link".into(), "https://example.test".into()]));
        assert!(!automatic(&[]));
    }
    #[test]
    fn startup_preferences_survive_save_and_reject_corrupt_files() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!load(dir.path()).unwrap().start_minimized);
        save(dir.path(), &Preferences {start_minimized:true}).unwrap();
        assert!(load(dir.path()).unwrap().start_minimized);
        std::fs::write(dir.path().join("startup.json"), b"broken").unwrap();
        assert!(load(dir.path()).is_err());
    }
}
