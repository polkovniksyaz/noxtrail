// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Password-gated, continuously encrypted local data. Bootstrap runs before
//! Tauri/WebView/SQLite and never opens the ordinary data paths on mount failure.
use crate::storage_core::{self, FileSystem, Locations, Phase, Result};
use crate::storage_runtime::{self, CppCryptFs};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};
use tauri::Manager;
use zeroize::Zeroizing;
static BUSY: AtomicBool = AtomicBool::new(false);
struct Operation;
impl Operation {
    fn begin() -> Result<Self> {
        BUSY.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| "Storage operation already running")?;
        Ok(Self)
    }
}
impl Drop for Operation {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst);
    }
}
pub fn busy() -> bool {
    BUSY.load(Ordering::SeqCst)
}

pub struct Storage {
    pub locations: Locations,
    pub active: bool,
    pending_password: Mutex<Option<Zeroizing<String>>>,
}
#[derive(serde::Serialize)]
pub struct Status {
    enabled: bool,
    active: bool,
    phase: Option<Phase>,
    driver_installed: bool,
    runtime_ready: bool,
    restart_required: bool,
}
impl Storage {
    fn runtime(&self) -> CppCryptFs {
        CppCryptFs {
            runtime: self.locations.control.join("runtime"),
        }
    }
    fn status(&self) -> Result<Status> {
        let r = storage_core::load(&self.locations)?;
        Ok(Status {
            enabled: r.is_some(),
            active: self.active,
            phase: r.as_ref().map(|r| r.phase),
            driver_installed: storage_runtime::driver_installed(),
            runtime_ready: storage_runtime::FILES.iter().all(|(name, _, _)| {
                storage_runtime::verified(&self.locations.control.join("runtime"), name).is_ok()
            }),
            restart_required: r.is_some_and(|r| r.phase != Phase::Active),
        })
    }
    pub fn unlock_loaded_config(&self, lock: &crate::app_lock::AppLock) -> Result<()> {
        if let Some(password) = self.pending_password.lock().unwrap().take() {
            lock.unlock_for_storage(&password)?;
            storage_core::finish_password_change(&self.locations, &password)?;
        }
        Ok(())
    }
}
pub fn locations() -> Result<Locations> {
    let roaming = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .ok_or("APPDATA is unavailable")?;
    let local = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .ok_or("LOCALAPPDATA is unavailable")?;
    let data = std::env::var_os("NOXTRAIL_STORAGE_ORIGINAL_HOME")
        .or_else(|| std::env::var_os("NOXTRAIL_HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|| roaming.join("Noxtrail"));
    // Isolated homes have sibling config/WebView directories, not nested ones,
    // so moving the data directory cannot move a live source twice.
    let isolated = std::env::var_os("NOXTRAIL_HOME").is_some()
        && std::env::var_os("NOXTRAIL_STORAGE_ORIGINAL_HOME").is_none();
    let config = if isolated {
        data.with_extension("desktop-config")
    } else {
        std::env::var_os("NOXTRAIL_STORAGE_ORIGINAL_CONFIG")
            .map(PathBuf::from)
            .unwrap_or_else(|| roaming.join("dev.noxtrail.desktop"))
    };
    let webview = if isolated {
        data.with_extension("webview")
    } else {
        std::env::var_os("NOXTRAIL_STORAGE_ORIGINAL_WEBVIEW")
            .map(PathBuf::from)
            .unwrap_or_else(|| local.join("dev.noxtrail.desktop"))
    };
    let control = data.with_file_name(format!(
        "{}.encrypted-storage",
        data.file_name()
            .ok_or("Invalid home path")?
            .to_string_lossy()
    ));
    let l = Locations {
        control,
        data,
        config,
        webview,
    };
    l.validate()?;
    Ok(l)
}
#[cfg(windows)]
fn prompt_password() -> Result<Zeroizing<String>> {
    use windows_sys::Win32::Security::Credentials::*;
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
    let caption = wide("Noxtrail — encrypted storage / зашифрованное хранилище");
    let message=wide("Enter your Noxtrail password to unlock local sessions. Введите пароль Noxtrail, чтобы открыть локальные сессии.");
    let target = wide("Noxtrail encrypted storage");
    let mut user = Zeroizing::new(vec![0u16; 256]);
    for (i, c) in "Noxtrail".encode_utf16().enumerate() {
        user[i] = c;
    }
    let mut password = Zeroizing::new(vec![0u16; 256]);
    let mut save = 0;
    let info = CREDUI_INFOW {
        cbSize: std::mem::size_of::<CREDUI_INFOW>() as u32,
        hwndParent: std::ptr::null_mut(),
        pszMessageText: message.as_ptr(),
        pszCaptionText: caption.as_ptr(),
        hbmBanner: std::ptr::null_mut(),
    };
    let result = unsafe {
        CredUIPromptForCredentialsW(
            &info,
            target.as_ptr(),
            std::ptr::null(),
            0,
            user.as_mut_ptr(),
            user.len() as u32,
            password.as_mut_ptr(),
            password.len() as u32,
            &mut save,
            CREDUI_FLAGS_GENERIC_CREDENTIALS
                | CREDUI_FLAGS_ALWAYS_SHOW_UI
                | CREDUI_FLAGS_DO_NOT_PERSIST
                | CREDUI_FLAGS_KEEP_USERNAME,
        )
    };
    if result != 0 {
        return Err("Encrypted-storage unlock was cancelled".into());
    }
    let len = password
        .iter()
        .position(|v| *v == 0)
        .unwrap_or(password.len());
    Ok(Zeroizing::new(
        String::from_utf16(&password[..len]).map_err(|_| "Invalid password encoding")?,
    ))
}
#[cfg(not(windows))]
fn prompt_password() -> Result<Zeroizing<String>> {
    Err("Encrypted local storage is supported on Windows only".into())
}

fn stop_idle_agent(data: &std::path::Path) -> Result<()> {
    let endpoint = noxtrail_platform::ipc::endpoint(&noxtrail_platform::short_tag(data));
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "Cannot inspect running profiles")?;
    rt.block_on(async {
        let shell = noxtrail_platform::ipc::shell_endpoint(&noxtrail_platform::short_tag(data));
        match noxtrail_platform::Stream::connect(&shell).await {
            Ok(_) => {
                return Err(
                    "Close the other Noxtrail window before migrating encrypted storage".into(),
                )
            }
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::NotFound | std::io::ErrorKind::ConnectionRefused
                ) => {}
            Err(_) => return Err("Cannot verify that other Noxtrail windows are closed".into()),
        }
        let status = match crate::agent::call_at::<serde_json::Value>(
            &endpoint,
            "status",
            serde_json::json!({}),
        )
        .await
        {
            Ok(s) => s,
            Err(crate::agent::AgentError::NotRunning) => return Ok(()),
            Err(_) => return Err("Cannot verify that Noxtrail profiles are closed".into()),
        };
        if !status["running"].as_array().is_some_and(|a| a.is_empty())
            || status["opening"].as_u64().unwrap_or(1) > 0
            || status["core_install"]["running"] != false
        {
            return Err(
                "Close all Noxtrail profiles and wait for core operations before storage migration"
                    .into(),
            );
        }
        crate::agent::call_at::<serde_json::Value>(
            &endpoint,
            "agent.shutdown",
            serde_json::json!({}),
        )
        .await
        .map_err(|_| "Cannot stop idle agent")?;
        for _ in 0..50 {
            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            match noxtrail_platform::Stream::connect(&endpoint).await {
                Ok(_) => {}
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::NotFound | std::io::ErrorKind::ConnectionRefused
                    ) =>
                {
                    return Ok(())
                }
                Err(_) => return Err("Cannot confirm agent shutdown".into()),
            }
        }
        Err("The agent did not stop; data migration was not started".into())
    })
}
/// No client/profile is launched by bootstrap. Mount failure is fatal and has
/// no path that falls back to the old plaintext data directory.
pub fn bootstrap() -> Result<Storage> {
    let l = locations()?;
    let state = storage_core::load(&l)?;
    let Some(record) = state else {
        return Ok(Storage {
            locations: l,
            active: false,
            pending_password: Mutex::new(None),
        });
    };
    std::fs::create_dir_all(&l.control).map_err(|_| "Cannot create storage control directory")?;
    let mut lock = std::fs::OpenOptions::new();
    lock.read(true).write(true).create(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        lock.share_mode(0);
    }
    let _migration_lock = lock
        .open(l.control.join("migration.lock"))
        .map_err(|_| "Another Noxtrail copy is preparing encrypted storage")?;
    let password = prompt_password()?;
    let engine = CppCryptFs {
        runtime: l.control.join("runtime"),
    };
    // Check the outer password before touching any source directories.
    let _secret = record.secret(&password)?;
    if record.phase != Phase::Active {
        stop_idle_agent(&l.data)?;
        stop_idle_agent(&l.view("data"))?;
    }
    let phase = storage_core::activate(&l, &password, &engine)?;
    let verification = crate::app_lock::AppLock::load(l.view("config").join("app-lock.json"));
    if let Err(e) = verification.unlock_for_storage(&password) {
        let _ = engine.unmount(&l);
        return Err(e);
    }
    if matches!(phase, Phase::Disable | Phase::Restoring) {
        storage_core::restore_plaintext(&l, &password, &engine)?;
        return Ok(Storage {
            locations: l,
            active: false,
            pending_password: Mutex::new(None),
        });
    }
    // APPDATA/LOCALAPPDATA are not changed: only our own data and WebView paths
    // are redirected. Shell commands, credentials and Windows retain real paths.
    std::env::set_var("NOXTRAIL_STORAGE_ORIGINAL_HOME", &l.data);
    std::env::set_var("NOXTRAIL_STORAGE_ORIGINAL_CONFIG", &l.config);
    std::env::set_var("NOXTRAIL_STORAGE_ORIGINAL_WEBVIEW", &l.webview);
    std::env::set_var("NOXTRAIL_HOME", l.view("data"));
    std::env::set_var("NOXTRAIL_STORAGE_CONFIG", l.view("config"));
    std::env::set_var("NOXTRAIL_ENCRYPTED_ACTIVE", "1");
    std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", l.view("webview"));
    Ok(Storage {
        locations: l,
        active: true,
        pending_password: Mutex::new(Some(password)),
    })
}

#[tauri::command]
pub fn storage_status(storage: tauri::State<'_, Storage>) -> Result<Status> {
    storage.status()
}
#[tauri::command]
pub async fn storage_prepare_runtime(app: tauri::AppHandle) -> Result<Status> {
    let _operation = Operation::begin()?;
    let storage = app.state::<Storage>();
    let destination = storage.locations.control.join("runtime");
    std::fs::create_dir_all(&destination)
        .map_err(|_| "Cannot create encryption runtime directory")?;
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(std::time::Duration::from_secs(180))
        .build()
        .map_err(|_| "Cannot prepare secure download")?;
    for (name, hash, size) in storage_runtime::FILES {
        if storage_runtime::verified(&destination, name).is_ok() {
            continue;
        }
        let response = client
            .get(format!("{}/{name}", storage_runtime::ASSET_BASE))
            .send()
            .await
            .map_err(|_| "Encryption component download failed")?
            .error_for_status()
            .map_err(|_| "Encryption component is unavailable")?;
        if response.content_length().is_some_and(|n| n != size) {
            return Err("Encryption component size mismatch".into());
        }
        let bytes = response
            .bytes()
            .await
            .map_err(|_| "Encryption component download interrupted")?;
        use sha2::Digest;
        if bytes.len() as u64 != size || format!("{:x}", sha2::Sha256::digest(&bytes)) != hash {
            return Err("Encryption component hash mismatch".into());
        }
        use std::io::Write;
        let mut file = tempfile::NamedTempFile::new_in(&destination)
            .map_err(|_| "Cannot write encryption component")?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| "Cannot save encryption component")?;
        file.persist(destination.join(name))
            .map_err(|_| "Cannot finalize encryption component")?;
    }
    storage.status()
}
#[tauri::command]
pub async fn storage_install_driver(app: tauri::AppHandle) -> Result<Status> {
    let _operation = Operation::begin()?;
    let storage = app.state::<Storage>();
    let runtime = storage.locations.control.join("runtime");
    let msi = storage_runtime::verified(&runtime, "Dokan_x64.msi")?;
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || -> Result<()> {
            use std::os::windows::ffi::OsStrExt;
            use windows_sys::Win32::Foundation::CloseHandle;
            use windows_sys::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
            use windows_sys::Win32::UI::Shell::{
                ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
            };
            let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(Some(0)).collect::<Vec<_>>();
            let verb = wide("runas".as_ref());
            let binary =
                PathBuf::from(std::env::var_os("SystemRoot").ok_or("SystemRoot is unavailable")?)
                    .join("System32/msiexec.exe");
            let file = wide(binary.as_os_str());
            let arguments = wide(format!("/i \"{}\" /passive /norestart", msi.display()).as_ref());
            let mut info: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
            info.cbSize = std::mem::size_of_val(&info) as u32;
            info.fMask = SEE_MASK_NOCLOSEPROCESS;
            info.lpVerb = verb.as_ptr();
            info.lpFile = file.as_ptr();
            info.lpParameters = arguments.as_ptr();
            info.nShow = 0;
            if unsafe { ShellExecuteExW(&mut info) } == 0 {
                return Err("Driver installation was cancelled or could not start".into());
            }
            let handle = info.hProcess;
            let wait = unsafe { WaitForSingleObject(handle, 300000) };
            let mut code = 0;
            let ok = unsafe { GetExitCodeProcess(handle, &mut code) };
            unsafe { CloseHandle(handle) };
            if wait != 0 || ok == 0 || !matches!(code, 0 | 3010) {
                return Err("Driver installation failed or requires attention".into());
            }
            Ok(())
        })
        .await
        .map_err(|_| "Cannot wait for driver installation")??;
    }
    #[cfg(not(windows))]
    {
        let _ = msi;
        return Err("Dokany installation is available on Windows only".into());
    }
    storage.status()
}
#[tauri::command]
pub async fn storage_enable(app: tauri::AppHandle, password: String) -> Result<Status> {
    let _operation = Operation::begin()?;
    if app.state::<crate::commands::AppState>().config_dir != app.state::<Storage>().locations.config {
        return Err("Encrypted storage currently supports the standard Windows data location; custom NOXTRAIL_HOME keeps its existing password/config layout".into());
    }
    crate::update::require_idle()
        .await
        .map_err(|_| "Close profiles and wait for core operations before enabling encryption")?;
    let password = Zeroizing::new(password);
    let app2 = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let storage = app2.state::<Storage>();
        app2.state::<crate::app_lock::AppLock>()
            .verify_for_storage(&password)?;
        storage_core::prepare_enable(&storage.locations, &password, &storage.runtime())?;
        storage.status()
    })
    .await
    .map_err(|_| "Cannot enable encrypted storage")?
}
pub fn pending(storage: &Storage) -> bool {
    match storage_core::load(&storage.locations) {
        Ok(r) => r.is_some_and(|r| r.phase != Phase::Active),
        Err(_) => true,
    }
}
pub fn show_boot_error(error: &str) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
        let message=format!("Noxtrail не открыл данные, чтобы сохранить их целостность.\n\n{error}\n\nNoxtrail did not open your data. Close other app copies and retry; encrypted data has not been bypassed.");
        let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<_>>();
        unsafe {
            MessageBoxW(
                std::ptr::null_mut(),
                wide(&message).as_ptr(),
                wide("Noxtrail — encrypted storage").as_ptr(),
                MB_OK | MB_ICONERROR,
            );
        }
    }
    #[cfg(not(windows))]
    eprintln!("{error}");
}

/// Run in a detached helper only after the desktop exits. It never closes a
/// profile or forces an unmount. A new shell takes over cleanup ownership.
pub fn cleanup_worker(parent: u32) -> Result<()> {
    let l = locations()?;
    let engine = CppCryptFs {
        runtime: l.control.join("runtime"),
    };
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
        };
        let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE, 0, parent) };
        if !handle.is_null() {
            let result = unsafe { WaitForSingleObject(handle, 86400000) };
            unsafe { CloseHandle(handle) };
            if result != 0 {
                return Ok(());
            }
        }
    }
    #[cfg(not(windows))]
    let _ = parent;
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| "Cannot wait for idle storage")?;
    rt.block_on(async {
        for _ in 0..8640 {
            if noxtrail_platform::Stream::connect(&noxtrail_platform::dirs::shell_endpoint())
                .await
                .is_ok()
            {
                return Ok(());
            }
            match crate::agent::call::<serde_json::Value>("status", serde_json::json!({})).await {
                Ok(status) => {
                    if status["running"].as_array().is_some_and(|a| a.is_empty())
                        && status["opening"].as_u64() == Some(0)
                        && status["core_install"]["running"] == false
                    {
                        let _ = crate::agent::call::<serde_json::Value>(
                            "agent.shutdown",
                            serde_json::json!({"when_idle":true}),
                        )
                        .await;
                    }
                }
                Err(crate::agent::AgentError::NotRunning) => {
                    // WebView child processes can take a moment to release files.
                    for _ in 0..30 {
                        if engine.unmount(&l).is_ok() {
                            return Ok(());
                        }
                        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    }
                    return Err("Encrypted storage is still in use".into());
                }
                Err(_) => {
                    return Err(
                        "Cannot verify idle storage; left mounted to preserve active data".into(),
                    )
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        }
        Ok(())
    })
}
pub fn spawn_cleanup() {
    if std::env::var_os("NOXTRAIL_ENCRYPTED_ACTIVE").is_none() {
        return;
    }
    if let Ok(binary) = std::env::current_exe() {
        let Ok(locations) = locations() else {
            return;
        };
        let helper = locations
            .control
            .join("runtime")
            .join(format!("storage-cleanup-{}.exe", env!("CARGO_PKG_VERSION")));
        // A waiting cleanup helper must not hold the installed desktop EXE
        // open during the next application update.
        if !helper.exists() {
            let Some(parent) = helper.parent() else {
                return;
            };
            if std::fs::create_dir_all(parent).is_err() {
                return;
            }
            let Ok(mut temp) = tempfile::NamedTempFile::new_in(parent) else {
                return;
            };
            let Ok(mut source) = std::fs::File::open(&binary) else {
                return;
            };
            if std::io::copy(&mut source, temp.as_file_mut()).is_err()
                || temp.as_file().sync_all().is_err()
            {
                return;
            }
            if temp.persist_noclobber(&helper).is_err() && !helper.exists() {
                return;
            }
        }
        use sha2::Digest;
        let (Ok(expected), Ok(actual)) = (std::fs::read(&binary), std::fs::read(&helper)) else {
            return;
        };
        if sha2::Sha256::digest(expected) != sha2::Sha256::digest(actual) {
            return;
        }
        let mut command = std::process::Command::new(helper);
        command
            .args(["--storage-cleanup", &std::process::id().to_string()])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        let _ = command.spawn();
    }
}
