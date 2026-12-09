// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors
// Copyright 2026 polkovniksyaz
//! Shared installation barrier and retained SDK signature integration tests.
use crate::commands::ApiErr;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(test)]
use tauri_plugin_updater::UpdaterExt;
static INSTALLING: AtomicBool = AtomicBool::new(false);
pub fn installing() -> bool {
    INSTALLING.load(Ordering::SeqCst)
}
pub(crate) fn set_installing(value: bool) {
    INSTALLING.store(value, Ordering::SeqCst);
}
pub fn allowed_while_installing(command: &str) -> bool {
    command == "update_center"
}
fn error(message: impl Into<String>) -> ApiErr {
    ApiErr::local(message)
}
pub(crate) async fn require_idle() -> Result<(), ApiErr> {
    crate::agent::ensure_running().await.map_err(ApiErr::from)?;
    require_existing_idle(&crate::agent::ipc_endpoint()).await
}
async fn require_existing_idle(endpoint: &noxtrail_platform::Endpoint) -> Result<(), ApiErr> {
    let status: serde_json::Value =
        crate::agent::call_at(endpoint, "status", serde_json::json!({}))
            .await
            .map_err(ApiErr::from)?;
    if !idle(&status) {
        let mut e = error("Close running profiles and wait for pending launches or core installation before updating Noxtrail");
        e.code = Some("profiles_open".into());
        return Err(e);
    }
    Ok(())
}

struct InstallationBarrier;
impl InstallationBarrier {
    fn enter() -> Result<Self, ApiErr> {
        INSTALLING
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| error("An installation is already in progress"))?;
        Ok(Self)
    }
}
impl Drop for InstallationBarrier {
    fn drop(&mut self) {
        set_installing(false);
    }
}

/// Production installation transition, also exercised with a private fixture pipe.
/// Once startup is blocked, inspect the EXISTING agent directly. Calling
/// ensure_running here would reject our own barrier and prevent every installation.
pub(crate) async fn with_stopped_idle_agent<F>(
    endpoint: &noxtrail_platform::Endpoint,
    agent_file: Option<&std::path::Path>,
    allow_elevation: bool,
    install: F,
) -> Result<(), ApiErr>
where
    F: FnOnce() -> Result<(), ApiErr>,
{
    let _barrier = InstallationBarrier::enter()?;
    let _startup = crate::agent::startup_barrier().await;
    require_existing_idle(endpoint).await?;
    if let Err(original) = crate::agent::call_at::<serde_json::Value>(
        endpoint,
        "agent.shutdown",
        serde_json::json!({}),
    )
    .await
    {
        // A launch can race with the first status read. The agent's shutdown
        // operation is authoritative and refuses without closing active profiles.
        if let Err(busy) = require_existing_idle(endpoint).await {
            if busy.code.as_deref() == Some("profiles_open") {
                return Err(busy);
            }
        }
        return Err(ApiErr::from(original));
    }
    for _ in 0..50 {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        match noxtrail_platform::Stream::connect(endpoint).await {
            Ok(_) => {}
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::NotFound | std::io::ErrorKind::ConnectionRefused
                ) =>
            {
                if let Some(path) = agent_file {
                    wait_for_agent_file(path, allow_elevation).await?;
                }
                return install();
            }
            Err(e) => return Err(error(format!("Cannot confirm local agent shutdown: {e}"))),
        }
    }
    Err(error(
        "The local agent did not stop; installation was cancelled",
    ))
}

const FILE_BUSY: &str = "A Noxtrail file is still in use. Close other Noxtrail copies and MCP clients, then retry. The installer has not been started.";
const FILE_UNAVAILABLE: &str = "A Noxtrail file cannot be replaced. Check the installation folder permissions and retry. The installer has not been started.";

/// Match the NSIS write-access probe without creating, truncating or writing.
/// The running desktop owns its own EXE, so only the stopped agent is checked
/// here; NSIS repeats checks for both files once the desktop has exited.
#[cfg(windows)]
fn probe_agent_file(path: &std::path::Path, allow_elevation: bool) -> std::io::Result<()> {
    use std::os::windows::fs::OpenOptionsExt;
    let metadata = std::fs::metadata(path)?;
    if !metadata.is_file() || metadata.permissions().readonly() {
        return Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied));
    }
    match std::fs::OpenOptions::new()
        .write(true)
        .share_mode(7)
        .open(path)
    {
        Ok(file) => {
            drop(file);
            Ok(())
        }
        // An all-users installation may require UAC to obtain write permission.
        // Do not mistake that for a sharing violation or bypass the NSIS check.
        Err(e) if e.raw_os_error() == Some(5) && allow_elevation => Ok(()),
        Err(e) => Err(e),
    }
}

#[cfg(not(windows))]
fn probe_agent_file(_path: &std::path::Path, _allow_elevation: bool) -> std::io::Result<()> {
    Ok(())
}

async fn wait_for_agent_file(path: &std::path::Path, allow_elevation: bool) -> Result<(), ApiErr> {
    for attempt in 0..50 {
        match probe_agent_file(path, allow_elevation) {
            Ok(()) => return Ok(()),
            Err(e) if matches!(e.raw_os_error(), Some(32 | 33)) => {
                if attempt == 49 {
                    return Err(ApiErr::coded("update_files_busy", FILE_BUSY));
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            Err(_) => return Err(ApiErr::coded("update_files_unavailable", FILE_UNAVAILABLE)),
        }
    }
    unreachable!()
}
fn idle(status: &serde_json::Value) -> bool {
    status["running"]
        .as_array()
        .is_some_and(|running| running.is_empty())
        && status["opening"].as_u64().unwrap_or(0) == 0
        && status["core_install"]["running"].as_bool() == Some(false)
}
#[cfg(test)]
fn own_release(url: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(url) else {
        return false;
    };
    url.scheme() == "https"
        && url.host_str() == Some("github.com")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url
            .path()
            .starts_with("/polkovniksyaz/noxtrail/releases/download/")
}
#[cfg(test)]
fn unavailable_release(error: &tauri_plugin_updater::Error) -> bool {
    matches!(error, tauri_plugin_updater::Error::ReleaseNotFound)
        || error.to_string().contains("404")
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Real private IPC transport + production installation barrier. The final
    /// callback substitutes only the OS installer; no user agent/profile is used.
    #[tokio::test]
    async fn installation_transition_reaches_installer_without_unblocking_agent_startup() {
        use std::sync::{Arc, Mutex};
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        {
            let _barrier = InstallationBarrier::enter().unwrap();
            assert!(matches!(
                crate::agent::ensure_running().await,
                Err(crate::agent::AgentError::NotRunning)
            ));
        }
        let idle_status = json!({"running":[],"opening":0,"core_install":{"running":false}});
        for case in [
            "idle",
            "running",
            "opening",
            "core",
            "race",
            "cancelled",
            "still_running",
            "startup_in_flight",
            "locked_file",
        ] {
            #[cfg(not(windows))]
            if case == "locked_file" {
                continue;
            }
            let fixture = tempfile::tempdir().unwrap();
            let agent_file = fixture.path().join("noxtrail-agent.exe");
            std::fs::write(&agent_file, b"unchanged fixture bytes").unwrap();
            #[cfg(windows)]
            let _file_lock = if case == "locked_file" {
                use std::os::windows::fs::OpenOptionsExt;
                Some(
                    std::fs::OpenOptions::new()
                        .read(true)
                        .share_mode(0)
                        .open(&agent_file)
                        .unwrap(),
                )
            } else {
                None
            };
            let startup_finished = Arc::new(AtomicBool::new(case != "startup_in_flight"));
            if case == "startup_in_flight" {
                let guard = crate::agent::startup_barrier().await;
                let finished = startup_finished.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                    finished.store(true, Ordering::SeqCst);
                    drop(guard);
                });
            }
            let endpoint = noxtrail_platform::ipc::endpoint(&format!(
                "update-regression-{}",
                uuid::Uuid::now_v7()
            ));
            assert_ne!(
                endpoint,
                crate::agent::ipc_endpoint(),
                "fixture must not use the user's agent"
            );
            let mut listener = noxtrail_platform::Listener::bind(&endpoint).unwrap();
            let mut status = idle_status.clone();
            match case {
                "running" => status["running"] = json!(["fixture-profile"]),
                "opening" => status["opening"] = json!(1),
                "core" => status["core_install"]["running"] = json!(true),
                _ => {}
            }
            let mut replies = vec![("status", json!({"id":1,"ok":status}))];
            if matches!(
                case,
                "idle" | "cancelled" | "still_running" | "startup_in_flight" | "locked_file"
            ) {
                replies.push(("agent.shutdown", json!({"id":1,"ok":{"stopping":true}})));
            }
            if case == "race" {
                replies.push((
                    "agent.shutdown",
                    json!({"id":1,"err":"fixture became busy"}),
                ));
                replies.push(("status",json!({"id":1,"ok":{"running":["fixture-launch"],"opening":0,"core_install":{"running":false}}})));
            }
            let calls = Arc::new(Mutex::new(Vec::new()));
            let server_calls = calls.clone();
            let server = tokio::spawn(async move {
                for (expected, response) in replies {
                    let stream = listener.accept().await.unwrap();
                    let (read, mut write) = stream.into_split();
                    let mut line = String::new();
                    BufReader::new(read).read_line(&mut line).await.unwrap();
                    let request: serde_json::Value = serde_json::from_str(&line).unwrap();
                    assert!(
                        startup_finished.load(Ordering::SeqCst),
                        "shutdown must wait for an earlier startup"
                    );
                    assert_eq!(request["method"], expected);
                    server_calls.lock().unwrap().push(expected);
                    let mut bytes = serde_json::to_vec(&response).unwrap();
                    bytes.push(b'\n');
                    write.write_all(&bytes).await.unwrap();
                    write.flush().await.unwrap();
                }
                if case == "still_running" {
                    // Acknowledging shutdown is insufficient: the endpoint must
                    // actually disappear before the installer can be invoked.
                    let _ = tokio::time::timeout(std::time::Duration::from_secs(6), async {
                        loop {
                            drop(listener.accept().await.unwrap());
                        }
                    })
                    .await;
                    drop(listener);
                }
            });
            let reached = AtomicBool::new(false);
            let result = tokio::time::timeout(
                std::time::Duration::from_secs(8),
                with_stopped_idle_agent(
                    &endpoint,
                    (case == "locked_file").then_some(agent_file.as_path()),
                    false,
                    || {
                        assert!(
                            installing(),
                            "new starts must remain blocked until the OS installer launches"
                        );
                        reached.store(true, Ordering::SeqCst);
                        if case == "cancelled" {
                            Err(error("fixture UAC cancellation"))
                        } else {
                            Ok(())
                        }
                    },
                ),
            )
            .await
            .expect("installation transition timed out");
            tokio::time::timeout(std::time::Duration::from_secs(2), server)
                .await
                .unwrap()
                .unwrap();
            assert!(
                !installing(),
                "barrier must be released after success or failure"
            );
            assert_eq!(
                reached.load(Ordering::SeqCst),
                matches!(case, "idle" | "cancelled" | "startup_in_flight"),
                "{case}"
            );
            match case {
                "idle" | "startup_in_flight" => assert!(result.is_ok()),
                "locked_file" => assert_eq!(
                    result.unwrap_err().code.as_deref(),
                    Some("update_files_busy")
                ),
                "cancelled" => assert!(result.unwrap_err().message.contains("UAC cancellation")),
                "still_running" => assert!(result.unwrap_err().message.contains("did not stop")),
                _ => assert_eq!(result.unwrap_err().code.as_deref(), Some("profiles_open")),
            }
            if matches!(case, "running" | "opening" | "core") {
                assert_eq!(
                    *calls.lock().unwrap(),
                    vec!["status"],
                    "busy sessions must not be shut down"
                );
            }
            #[cfg(windows)]
            drop(_file_lock);
            assert_eq!(
                std::fs::read(&agent_file).unwrap(),
                b"unchanged fixture bytes"
            );
        }
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn update_file_probe_detects_a_real_suspended_executable() {
        use std::os::windows::process::CommandExt;
        struct FixtureProcess(std::process::Child);
        impl Drop for FixtureProcess {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let temp = tempfile::tempdir().unwrap();
        let binary = temp.path().join("fixture-agent.exe");
        let system = std::path::PathBuf::from(std::env::var_os("SystemRoot").unwrap());
        std::fs::copy(system.join("System32/cmd.exe"), &binary).unwrap();
        let before = std::fs::read(&binary).unwrap();
        // Test-only private process. Its main thread never runs and it cannot
        // open browser/user data. The RAII guard always kills only this child.
        let mut child = FixtureProcess(
            std::process::Command::new(&binary)
                .args(["/c", "exit", "0"])
                .creation_flags(0x0800_0004)
                .spawn()
                .unwrap(),
        );
        assert!(child.0.try_wait().unwrap().is_none());
        for allow_elevation in [false, true] {
            let e = probe_agent_file(&binary, allow_elevation).unwrap_err();
            assert!(matches!(e.raw_os_error(), Some(32 | 33)), "{e}");
        }
        drop(child);
        wait_for_agent_file(&binary, false).await.unwrap();
        assert_eq!(std::fs::read(&binary).unwrap(), before);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn update_file_probe_does_not_create_or_modify_files() {
        let temp = tempfile::tempdir().unwrap();
        let binary = temp.path().join("agent.exe");
        let e = wait_for_agent_file(&binary, true).await.unwrap_err();
        assert_eq!(e.code.as_deref(), Some("update_files_unavailable"));
        assert!(!binary.exists());
        std::fs::write(&binary, b"original").unwrap();
        wait_for_agent_file(&binary, false).await.unwrap();
        let mut permissions = std::fs::metadata(&binary).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&binary, permissions.clone()).unwrap();
        let e = wait_for_agent_file(&binary, true).await.unwrap_err();
        assert_eq!(e.code.as_deref(), Some("update_files_unavailable"));
        permissions.set_readonly(false);
        std::fs::set_permissions(&binary, permissions).unwrap();
        assert_eq!(std::fs::read(&binary).unwrap(), b"original");
    }

    #[test]
    fn update_requires_idle_profiles_and_no_core_installation() {
        assert!(idle(
            &json!({"running":[],"core_install":{"running":false}})
        ));
        for status in [
            json!({}),
            json!({"running":["profile"],"core_install":{"running":false}}),
            json!({"running":[],"core_install":{"running":true}}),
            json!({"running":[],"opening":1,"core_install":{"running":false}}),
        ] {
            assert!(!idle(&status));
        }
        assert!(allowed_while_installing("update_center"));
        for command in [
            "launch",
            "shell_state",
            "install_core",
            "open_browser_link",
            "profiles",
            "install_update",
        ] {
            assert!(!allowed_while_installing(command));
        }
    }

    #[test]
    fn installer_must_be_a_release_from_our_repository() {
        assert!(own_release("https://github.com/polkovniksyaz/noxtrail/releases/download/v0.1.0/Noxtrail_0.1.0_x64-setup.exe"));
        for url in [
            "http://github.com/polkovniksyaz/noxtrail/releases/download/v0.1.0/a",
            "https://github.com/other/noxtrail/releases/download/a",
            "https://github.com.evil.test/polkovniksyaz/noxtrail/releases/download/a",
            "https://github.com/polkovniksyaz/noxtrail/releases/tag/v0.1.0",
            "https://user:pass@github.com/polkovniksyaz/noxtrail/releases/download/a",
        ] {
            assert!(!own_release(url), "{url}");
        }
    }

    #[test]
    fn missing_or_private_release_is_not_reported_as_latest() {
        assert!(unavailable_release(
            &tauri_plugin_updater::Error::ReleaseNotFound
        ));
    }

    /// Exercises the production HTTPS feed and signature with no GitHub token.
    /// Downloads an update for an older client, but never runs the installer.
    #[tokio::test]
    #[ignore = "requires public GitHub releases and NOXTRAIL_TEST_UPDATER_DIR"]
    async fn public_github_release_download_and_version_guards() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let directory =
            std::env::var("NOXTRAIL_TEST_UPDATER_DIR").expect("signed release directory");
        let channel = std::env::var("NOXTRAIL_TEST_UPDATER_CHANNEL").unwrap_or_else(|_| "stable".into());
        assert!(matches!(channel.as_str(), "stable" | "beta"));
        let feed_name = if channel == "beta" { "beta.json" } else { "latest.json" };
        let feed: serde_json::Value = serde_json::from_slice(
            &std::fs::read(std::path::Path::new(&directory).join(feed_name)).unwrap(),
        )
        .unwrap();
        assert_eq!(feed["channel"].as_str().unwrap_or("stable"), channel);
        let published = feed["version"].as_str().unwrap();
        let expected = std::fs::read(
            std::path::Path::new(&directory).join(format!("Noxtrail_{published}_x64-setup.exe")),
        )
        .unwrap();
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(
            config["plugins"]["updater"]["endpoints"],
            json!([
                "https://github.com/polkovniksyaz/noxtrail/releases/latest/download/latest.json"
            ])
        );
        let mut clients = vec![
            env!("CARGO_PKG_VERSION"),
            "0.0.9",
            "9.0.0",
            "0.1.2",
            "0.1.3",
            "0.1.4",
            "0.1.1",
            "0.1.1-preview.1",
        ];
        if env!("CARGO_PKG_VERSION") != "0.1.0" {
            clients.push("0.1.0");
        }
        for current in clients {
            let mut context = mock_context(noop_assets());
            context.package_info_mut().version = current.parse().unwrap();
            let mut updater_config = config["plugins"]["updater"].clone();
            if channel == "beta" {
                updater_config["endpoints"] = json!(["https://github.com/polkovniksyaz/noxtrail/releases/download/updates-beta/beta.json"]);
            }
            context
                .config_mut()
                .plugins
                .0
                .insert("updater".into(), updater_config);
            let app = mock_builder()
                .plugin(tauri_plugin_updater::Builder::new().build())
                .build(context)
                .unwrap();
            let updater = app
                .updater_builder()
                .target("windows-x86_64")
                .executable_path("test/noxtrail-desktop.exe")
                .timeout(std::time::Duration::from_secs(120))
                .build()
                .unwrap();
            let update = updater
                .check()
                .await
                .expect("anonymous production feed must be reachable");
            if semver::Version::parse(current).unwrap() < semver::Version::parse(published).unwrap()
            {
                let update = update.expect("older client must receive an update");
                assert!(
                    own_release(update.download_url.as_str()),
                    "installer must come from our repository"
                );
                assert_eq!(update.version, published);
                let bytes = update
                    .download(|_, _| {}, || {})
                    .await
                    .expect("public installer signature must verify");
                assert_eq!(
                    bytes, expected,
                    "public installer must match the verified release"
                );
            } else {
                assert!(
                    update.is_none(),
                    "current clients and newer clients must not update"
                );
            }
        }
    }

    /// Uses the actual installer and signature generated by windows-feed.mjs.
    /// No window, user profile, installation or real update endpoint is touched.
    #[tokio::test]
    #[ignore = "set NOXTRAIL_TEST_UPDATER_DIR to the signed release directory"]
    async fn signed_release_download_and_version_guards() {
        use std::{
            io::{Read, Write},
            net::TcpListener,
            path::Path,
        };
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let directory =
            std::env::var("NOXTRAIL_TEST_UPDATER_DIR").expect("NOXTRAIL_TEST_UPDATER_DIR");
        let feed_name = if std::env::var("NOXTRAIL_TEST_UPDATER_CHANNEL").as_deref() == Ok("beta") { "beta.json" } else { "latest.json" };
        let original: serde_json::Value = serde_json::from_slice(
            &std::fs::read(Path::new(&directory).join(feed_name)).unwrap(),
        )
        .unwrap();
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let version = original["version"].as_str().unwrap();
        let artifact =
            std::fs::read(Path::new(&directory).join(format!("Noxtrail_{version}_x64-setup.exe")))
                .unwrap();
        for (current, bad_bytes, bad_version) in [
            (version, false, false),
            ("0.0.9", false, false),
            ("0.1.2", false, false),
            ("0.1.3", false, false),
            ("0.1.1", false, false),
            ("0.1.1-preview.1", false, false),
            ("0.0.9", true, false),
            ("0.0.9", false, true),
            ("9.0.0", false, false),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let mut manifest = original.clone();
            manifest["platforms"]["windows-x86_64"]["url"] = json!(format!("{base}/installer"));
            if bad_version {
                let mut invalid = semver::Version::parse(version).unwrap();
                invalid.patch += 1;
                invalid.pre = semver::Prerelease::EMPTY;
                manifest["version"] = json!(invalid.to_string());
            }
            let mut bytes = artifact.clone();
            if bad_bytes {
                bytes[0] ^= 1;
            }
            let expects_update = semver::Version::parse(current)
                .unwrap()
                .cmp_precedence(&semver::Version::parse(version).unwrap())
                .is_lt();
            let requests = if expects_update { 2 } else { 1 };
            let thread = std::thread::spawn(move || {
                for _ in 0..requests {
                    let (mut stream, _) = listener.accept().unwrap();
                    let mut request = [0; 4096];
                    let count = stream.read(&mut request).unwrap();
                    let request = String::from_utf8_lossy(&request[..count]);
                    let payload = if request.starts_with("GET /installer ") {
                        bytes.clone()
                    } else {
                        serde_json::to_vec(&manifest).unwrap()
                    };
                    write!(
                        stream,
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        payload.len()
                    )
                    .unwrap();
                    let _ = stream.write_all(&payload);
                }
            });
            let mut context = mock_context(noop_assets());
            context.package_info_mut().version = current.parse().unwrap();
            let mut updater_config = config["plugins"]["updater"].clone();
            updater_config["dangerousInsecureTransportProtocol"] = json!(true);
            updater_config["endpoints"] = json!([format!("{base}/latest.json")]);
            context
                .config_mut()
                .plugins
                .0
                .insert("updater".into(), updater_config);
            let app = mock_builder()
                .plugin(tauri_plugin_updater::Builder::new().build())
                .build(context)
                .unwrap();
            let updater = app
                .updater_builder()
                .target("windows-x86_64")
                .executable_path("test/noxtrail-desktop.exe")
                .no_proxy()
                .build()
                .unwrap();
            let result = updater.check().await.unwrap();
            if !expects_update {
                assert!(
                    result.is_none(),
                    "same version and downgrade must not update"
                );
            } else {
                let update = result.expect("newer release should be offered");
                let downloaded = update.download(|_, _| {}, || {}).await;
                if bad_bytes || bad_version {
                    assert!(
                        downloaded.is_err(),
                        "invalid artifact or signed version must be rejected"
                    );
                } else {
                    assert_eq!(downloaded.unwrap(), artifact);
                }
            }
            thread.join().unwrap();
        }
    }
}
