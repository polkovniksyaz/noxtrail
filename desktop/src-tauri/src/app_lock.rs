// SPDX-License-Identifier: AGPL-3.0-or-later
//! Local application-entry lock. This gates the desktop UI and its commands;
//! it does not encrypt browser profiles or replace the local agent's API token.
use std::{path::PathBuf, sync::Mutex, time::{Duration, Instant}};
use noxtrail_shared::keys;
use serde::{Deserialize, Serialize};
use tauri::Manager;

const MARKER: &[u8] = b"noxtrail-app-lock-v1";
#[derive(Serialize, Deserialize)]
struct Verifier { version: u8, salt: [u8; keys::SALT_LEN], sealed: Vec<u8> }
struct Inner { verifier: Option<Verifier>, unlocked: bool, error: Option<String>, failures: u32, retry: Option<Instant> }
pub struct AppLock { path: PathBuf, inner: Mutex<Inner> }
#[derive(Serialize)]
pub struct Status { enabled: bool, locked: bool }

impl AppLock {
    pub fn load(path: PathBuf) -> Self {
        let record = match std::fs::read(&path) {
            Ok(bytes) => serde_json::from_slice::<Verifier>(&bytes).map_err(|_| "Файл защиты входа повреждён.".to_string())
                .and_then(|v| if v.version == 1 && v.sealed.len() == MARKER.len() + 40 { Ok(Some(v)) } else { Err("Неизвестный формат защиты входа.".into()) }),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(_) => Err("Не удалось прочитать настройки защиты входа.".into()),
        };
        let (verifier, error) = match record { Ok(v) => (v, None), Err(e) => (None, Some(e)) };
        let unlocked = verifier.is_none() && error.is_none();
        Self { path, inner: Mutex::new(Inner { verifier, unlocked, error, failures: 0, retry: None }) }
    }
    pub fn is_locked(&self) -> bool { !self.inner.lock().unwrap().unlocked }
    fn status(&self) -> Result<Status, String> {
        let state = self.inner.lock().unwrap();
        if let Some(e) = &state.error { return Err(e.clone()); }
        Ok(Status { enabled: state.verifier.is_some(), locked: !state.unlocked })
    }
    fn verify(state: &mut Inner, password: &str) -> Result<(), String> {
        if let Some(error) = &state.error { return Err(error.clone()); }
        if state.retry.is_some_and(|at| at > Instant::now()) { return Err("Слишком много попыток. Подождите немного и повторите.".into()); }
        if password.len() > 1024 { return Err("Пароль слишком длинный.".into()); }
        let Some(verifier) = &state.verifier else { return Ok(()); };
        let key = keys::user_key(password, &verifier.salt).map_err(|_| "Не удалось проверить пароль.".to_string())?;
        if keys::unwrap(&key, &verifier.sealed).is_ok_and(|plain| plain == MARKER) {
            state.failures = 0; state.retry = None; Ok(())
        } else {
            state.failures = state.failures.saturating_add(1);
            if state.failures >= 3 { state.retry = Some(Instant::now() + Duration::from_secs(1u64 << (state.failures - 3).min(5))); }
            Err("Неверный пароль.".into())
        }
    }
    fn unlock(&self, password: &str) -> Result<Status, String> {
        let mut state = self.inner.lock().unwrap();
        Self::verify(&mut state, password)?;
        state.unlocked = true;
        Ok(Status { enabled: state.verifier.is_some(), locked: false })
    }
    fn change(&self, current: &str, next: Option<&str>) -> Result<Status, String> {
        let mut state = self.inner.lock().unwrap();
        if !state.unlocked { return Err("Сначала разблокируйте Noxtrail.".into()); }
        if let Some(next) = next {
            if next.chars().count() < 8 || next.len() > 1024 { return Err("Новый пароль должен содержать от 8 до 1024 символов.".into()); }
        }
        Self::verify(&mut state, current)?;
        let verifier = match next {
            Some(password) => {
                let salt = keys::new_salt();
                let key = keys::user_key(password, &salt).map_err(|_| "Не удалось сохранить пароль.".to_string())?;
                Some(Verifier { version: 1, salt, sealed: keys::wrap(&key, MARKER) })
            }
            None => None,
        };
        if let Some(verifier) = &verifier {
            use std::io::Write;
            let parent = self.path.parent().ok_or("Нет каталога настроек.")?;
            std::fs::create_dir_all(parent).map_err(|_| "Не удалось создать каталог настроек.")?;
            let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|_| "Не удалось сохранить пароль.")?;
            let bytes = serde_json::to_vec(verifier).map_err(|_| "Не удалось сохранить пароль.")?;
            file.write_all(&bytes).map_err(|_| "Не удалось сохранить пароль.")?;
            file.as_file().sync_all().map_err(|_| "Не удалось сохранить пароль.")?;
            file.persist(&self.path).map_err(|_| "Не удалось сохранить пароль.")?;
        } else {
            match std::fs::remove_file(&self.path) { Ok(()) => {}, Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}, Err(_) => return Err("Не удалось отключить пароль.".into()) }
        }
        state.verifier = verifier;
        Ok(Status { enabled: state.verifier.is_some(), locked: false })
    }
    fn lock(&self) -> Status {
        let mut state = self.inner.lock().unwrap();
        if state.verifier.is_some() { state.unlocked = false; }
        Status { enabled: state.verifier.is_some(), locked: !state.unlocked }
    }
}
pub fn allowed_while_locked(command: &str) -> bool { matches!(command, "app_lock_status" | "app_unlock") }

#[tauri::command]
pub fn app_lock_status(lock: tauri::State<'_, AppLock>) -> Result<Status, String> { lock.status() }
#[tauri::command]
pub async fn app_unlock(app: tauri::AppHandle, password: String) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppLock>().unlock(&password)).await.map_err(|_| "Ошибка проверки пароля.".to_string())?
}
#[tauri::command]
pub async fn app_password_set(app: tauri::AppHandle, current: String, next: Option<String>) -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(move || app.state::<AppLock>().change(&current, next.as_deref())).await.map_err(|_| "Ошибка сохранения пароля.".to_string())?
}
#[tauri::command]
pub fn app_lock_now(lock: tauri::State<'_, AppLock>) -> Status { lock.lock() }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn password_survives_restart_changes_and_removal() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("lock.json");
        let lock = AppLock::load(path.clone());
        assert!(!lock.is_locked());
        assert!(lock.change("", Some("short")).is_err());
        lock.change("", Some("test-password-one")).unwrap();
        let data = std::fs::read_to_string(&path).unwrap();
        assert!(!data.contains("test-password-one"));
        let lock = AppLock::load(path.clone());
        assert!(lock.is_locked());
        assert!(lock.change("", None).is_err());
        assert!(lock.unlock("wrong").is_err()); assert!(lock.is_locked());
        lock.unlock("test-password-one").unwrap();
        assert!(lock.change("wrong", None).is_err());
        lock.change("test-password-one", Some("test-password-two")).unwrap();
        let lock = AppLock::load(path.clone());
        assert!(lock.unlock("test-password-one").is_err());
        lock.unlock("test-password-two").unwrap();
        lock.lock(); assert!(lock.is_locked());
        lock.unlock("test-password-two").unwrap();
        lock.change("test-password-two", None).unwrap();
        assert!(!AppLock::load(path).is_locked());
    }
    #[test]
    fn damaged_record_is_not_an_unlocked_app() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("lock.json");
        std::fs::write(&path, "{}").unwrap();
        let lock = AppLock::load(path); assert!(lock.is_locked()); assert!(lock.status().is_err()); assert!(lock.unlock("").is_err());
    }
    #[test]
    fn only_unlock_and_status_are_public() {
        assert!(allowed_while_locked("app_unlock"));
        for command in ["shell_state", "app_password_set", "open_browser_link", "browser_link_profiles", "profiles", "delete_proxy", "save_proxy_export", ""] { assert!(!allowed_while_locked(command)); }
    }
    #[test]
    fn repeated_failures_have_a_cooldown() {
        let dir = tempfile::tempdir().unwrap(); let lock = AppLock::load(dir.path().join("lock.json"));
        lock.change("", Some("test-password-one")).unwrap(); lock.lock();
        for _ in 0..3 { assert!(lock.unlock("wrong").is_err()); }
        assert!(lock.unlock("test-password-one").err().unwrap().contains("Подождите"));
        assert!(lock.is_locked());
    }
}
