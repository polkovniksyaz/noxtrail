// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors
// Copyright 2026 polkovniksyaz
//! Noxtrail's signed updater. Never installs the upstream Fury application.
use serde::Serialize;
use std::{sync::{Mutex, atomic::{AtomicBool, Ordering}}, time::Instant};
use tauri_plugin_updater::UpdaterExt;
use crate::commands::ApiErr;

static BUSY: AtomicBool = AtomicBool::new(false);
static INSTALLING: AtomicBool = AtomicBool::new(false);
static PROGRESS: Mutex<Progress> = Mutex::new(Progress {
    stage: "idle", received: 0, total: None, mbps: 0.0, eta_seconds: None, error: None,
});

#[derive(Clone, Serialize)]
pub struct Progress {
    pub stage: &'static str,
    pub received: u64,
    pub total: Option<u64>,
    pub mbps: f64,
    pub eta_seconds: Option<u64>,
    pub error: Option<String>,
}
pub fn installing() -> bool { INSTALLING.load(Ordering::SeqCst) }
pub fn allowed_while_installing(command: &str) -> bool { command == "update_progress" }
fn stage(value: &'static str) { if let Ok(mut p) = PROGRESS.lock() { p.stage = value; } }
fn error(message: impl Into<String>) -> ApiErr { ApiErr::local(message) }
fn unavailable_release(error: &tauri_plugin_updater::Error) -> bool {
    matches!(error, tauri_plugin_updater::Error::ReleaseNotFound) || error.to_string().contains("404")
}

#[derive(Serialize)]
pub struct Check {
    current: &'static str,
    latest: Option<String>,
    status: &'static str,
    message: Option<String>,
}

#[tauri::command]
pub fn update_progress() -> Progress { PROGRESS.lock().unwrap().clone() }

#[tauri::command]
pub async fn check_update(app: tauri::AppHandle) -> Result<Check, ApiErr> {
    let response = app.updater_builder().timeout(std::time::Duration::from_secs(20))
        .build().map_err(|e| error(e.to_string()))?.check().await;
    let mut result = Check { current: env!("CARGO_PKG_VERSION"), latest: None, status: "current", message: None };
    match response {
        Ok(Some(update)) => { result.status = "available"; result.latest = Some(update.version); }
        Ok(None) => {}
        Err(e) => {
            // A private repository and one without a published manifest both answer 404.
            result.status = if unavailable_release(&e) { "unpublished" } else { "unreachable" };
            result.message = Some(e.to_string());
        }
    }
    Ok(result)
}

async fn require_idle() -> Result<(), ApiErr> {
    crate::agent::ensure_running().await.map_err(ApiErr::from)?;
    let status: serde_json::Value = crate::agent::call("status", serde_json::json!({})).await.map_err(ApiErr::from)?;
    if !idle(&status) {
        let mut e = error("Close running profiles and wait for the core installation before updating Noxtrail");
        e.code = Some("profiles_open".into()); return Err(e)
    }
    Ok(())
}

fn idle(status: &serde_json::Value) -> bool {
    status["running"].as_array().is_some_and(|running| running.is_empty())
        && status["core_install"]["running"].as_bool() == Some(false)
}

fn own_release(url: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(url) else { return false; };
    url.scheme() == "https" && url.host_str() == Some("github.com")
        && url.username().is_empty() && url.password().is_none() && url.port().is_none()
        && url.path().starts_with("/polkovniksyaz/noxtrail/releases/download/")
}

struct Transaction;
impl Drop for Transaction {
    fn drop(&mut self) { BUSY.store(false, Ordering::SeqCst); INSTALLING.store(false, Ordering::SeqCst); }
}

#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> Result<(), ApiErr> {
    if BUSY.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_err() {
        return Err(error("An application update is already in progress"))
    }
    let transaction = Transaction;
    { let mut p = PROGRESS.lock().unwrap(); *p = Progress { stage: "checking", received: 0, total: None, mbps: 0.0, eta_seconds: None, error: None }; }
    let result = install(&app).await;
    if let Err(e) = &result {
        let mut p = PROGRESS.lock().unwrap(); p.stage = "failed"; p.error = Some(e.message.clone());
    }
    if result.is_ok() { std::mem::forget(transaction); }
    result
}

async fn install(app: &tauri::AppHandle) -> Result<(), ApiErr> {
    require_idle().await?;
    let update = app.updater_builder().timeout(std::time::Duration::from_secs(1800)).build()
        .map_err(|e| error(e.to_string()))?.check().await.map_err(|e| error(e.to_string()))?
        .ok_or_else(|| error("No signed Noxtrail update is published for this system"))?;
    if !own_release(update.download_url.as_str()) {
        return Err(error("The installer must come from Noxtrail's HTTPS GitHub releases"))
    }
    stage("downloading");
    let mut measured_at = Instant::now();
    let mut measured_bytes = 0;
    // The plugin verifies the minisign signature against our embedded public key
    // before returning these bytes. A bad signature leaves the app and agent intact.
    let bytes = update.download(|chunk, total| {
        let mut p = PROGRESS.lock().unwrap();
        p.received += chunk as u64; p.total = total;
        let elapsed = measured_at.elapsed().as_secs_f64();
        if elapsed >= 0.4 {
            let rate = (p.received - measured_bytes) as f64 / elapsed;
            p.mbps = rate * 8.0 / 1_000_000.0;
            p.eta_seconds = total.filter(|_| rate > 0.0).map(|total| (total.saturating_sub(p.received) as f64 / rate).ceil() as u64);
            measured_at = Instant::now(); measured_bytes = p.received;
        }
    }, || stage("verifying")).await.map_err(|e| error(e.to_string()))?;
    // Sessions may have opened during the download. Never stop their agent.
    require_idle().await?;
    INSTALLING.store(true, Ordering::SeqCst);
    stage("stopping");
    crate::agent::call::<serde_json::Value>("agent.shutdown", serde_json::json!({})).await.map_err(ApiErr::from)?;
    let mut stopped = false;
    for _ in 0..50 {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        if noxtrail_platform::Stream::connect(&crate::agent::ipc_endpoint()).await.is_err() { stopped = true; break }
    }
    if !stopped { return Err(error("The local agent did not stop; the update was not installed")) }
    stage("installing");
    if let Err(e) = update.install(bytes) {
        INSTALLING.store(false, Ordering::SeqCst);
        let _ = crate::agent::ensure_running().await;
        return Err(error(e.to_string()))
    }
    stage("restarting");
    app.request_restart();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn update_requires_idle_profiles_and_no_core_installation() {
        assert!(idle(&json!({"running":[],"core_install":{"running":false}})));
        for status in [json!({}), json!({"running":["profile"],"core_install":{"running":false}}), json!({"running":[],"core_install":{"running":true}})] { assert!(!idle(&status)); }
        assert!(allowed_while_installing("update_progress"));
        for command in ["launch", "shell_state", "install_core", "open_browser_link", "profiles", "install_update"] { assert!(!allowed_while_installing(command)); }
    }

    #[test]
    fn installer_must_be_a_release_from_our_repository() {
        assert!(own_release("https://github.com/polkovniksyaz/noxtrail/releases/download/v0.1.0/Noxtrail_0.1.0_x64-setup.exe"));
        for url in ["http://github.com/polkovniksyaz/noxtrail/releases/download/v0.1.0/a", "https://github.com/other/noxtrail/releases/download/a", "https://github.com.evil.test/polkovniksyaz/noxtrail/releases/download/a", "https://github.com/polkovniksyaz/noxtrail/releases/tag/v0.1.0", "https://user:pass@github.com/polkovniksyaz/noxtrail/releases/download/a"] { assert!(!own_release(url), "{url}"); }
    }

    #[test]
    fn missing_or_private_release_is_not_reported_as_latest() {
        assert!(unavailable_release(&tauri_plugin_updater::Error::ReleaseNotFound));
    }

    /// Exercises the production HTTPS feed and signature with no GitHub token.
    /// Downloads an update for an older client, but never runs the installer.
    #[tokio::test]
    #[ignore = "requires public GitHub releases and NOXTRAIL_TEST_UPDATER_DIR"]
    async fn public_github_release_download_and_version_guards() {
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let directory = std::env::var("NOXTRAIL_TEST_UPDATER_DIR").expect("signed release directory");
        let expected = std::fs::read(std::path::Path::new(&directory)
            .join(format!("Noxtrail_{}_x64-setup.exe", env!("CARGO_PKG_VERSION")))).unwrap();
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(config["plugins"]["updater"]["endpoints"],
            json!(["https://github.com/polkovniksyaz/noxtrail/releases/latest/download/latest.json"]));
        let mut clients = vec![env!("CARGO_PKG_VERSION"), "0.0.9", "9.0.0"];
        if env!("CARGO_PKG_VERSION") != "0.1.0" { clients.push("0.1.0"); }
        for current in clients {
            let mut context = mock_context(noop_assets());
            context.package_info_mut().version = current.parse().unwrap();
            context.config_mut().plugins.0.insert("updater".into(), config["plugins"]["updater"].clone());
            let app = mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(context).unwrap();
            let updater = app.updater_builder().target("windows-x86_64")
                .executable_path("test/noxtrail-desktop.exe")
                .timeout(std::time::Duration::from_secs(120)).build().unwrap();
            let update = updater.check().await.expect("anonymous production feed must be reachable");
            if current == "0.0.9" || (current == "0.1.0" && current != env!("CARGO_PKG_VERSION")) {
                let update = update.expect("older client must receive an update");
                assert!(own_release(update.download_url.as_str()), "installer must come from our repository");
                assert_eq!(update.version, env!("CARGO_PKG_VERSION"));
                let bytes = update.download(|_, _| {}, || {}).await.expect("public installer signature must verify");
                assert_eq!(bytes, expected, "public installer must match the verified release");
            } else {
                assert!(update.is_none(), "current clients and newer clients must not update");
            }
        }
    }

    /// Uses the actual installer and signature generated by windows-feed.mjs.
    /// No window, user profile, installation or real update endpoint is touched.
    #[tokio::test]
    #[ignore = "set NOXTRAIL_TEST_UPDATER_DIR to the signed release directory"]
    async fn signed_release_download_and_version_guards() {
        use std::{io::{Read, Write}, net::TcpListener, path::Path};
        use tauri::test::{mock_builder, mock_context, noop_assets};
        let directory = std::env::var("NOXTRAIL_TEST_UPDATER_DIR").expect("NOXTRAIL_TEST_UPDATER_DIR");
        let original: serde_json::Value = serde_json::from_slice(&std::fs::read(Path::new(&directory).join("latest.json")).unwrap()).unwrap();
        let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let version = original["version"].as_str().unwrap();
        let artifact = std::fs::read(Path::new(&directory).join(format!("Noxtrail_{version}_x64-setup.exe"))).unwrap();
        for (current, bad_bytes, bad_version) in [(version, false, false), ("0.0.9", false, false), ("0.0.9", true, false), ("0.0.9", false, true), ("9.0.0", false, false)] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let mut manifest = original.clone();
            manifest["platforms"]["windows-x86_64"]["url"] = json!(format!("{base}/installer"));
            if bad_version {
                let (prefix, patch) = version.rsplit_once('.').unwrap();
                manifest["version"] = json!(format!("{prefix}.{}", patch.parse::<u64>().unwrap() + 1));
            }
            let mut bytes = artifact.clone();
            if bad_bytes { bytes[0] ^= 1; }
            let requests = if current == "0.0.9" { 2 } else { 1 };
            let thread = std::thread::spawn(move || {
                for _ in 0..requests {
                    let (mut stream, _) = listener.accept().unwrap();
                    let mut request = [0; 4096]; let count = stream.read(&mut request).unwrap();
                    let request = String::from_utf8_lossy(&request[..count]);
                    let payload = if request.starts_with("GET /installer ") { bytes.clone() } else { serde_json::to_vec(&manifest).unwrap() };
                    write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", payload.len()).unwrap();
                    let _ = stream.write_all(&payload);
                }
            });
            let mut context = mock_context(noop_assets());
            context.package_info_mut().version = current.parse().unwrap();
            let mut updater_config = config["plugins"]["updater"].clone();
            updater_config["dangerousInsecureTransportProtocol"] = json!(true);
            updater_config["endpoints"] = json!([format!("{base}/latest.json")]);
            context.config_mut().plugins.0.insert("updater".into(), updater_config);
            let app = mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(context).unwrap();
            let updater = app.updater_builder().target("windows-x86_64").executable_path("test/noxtrail-desktop.exe").no_proxy().build().unwrap();
            let result = updater.check().await.unwrap();
            if current != "0.0.9" { assert!(result.is_none(), "same version and downgrade must not update"); }
            else {
                let update = result.expect("newer release should be offered");
                let downloaded = update.download(|_, _| {}, || {}).await;
                if bad_bytes || bad_version { assert!(downloaded.is_err(), "invalid artifact or signed version must be rejected"); }
                else { assert_eq!(downloaded.unwrap(), artifact); }
            }
            thread.join().unwrap();
        }
    }
}
