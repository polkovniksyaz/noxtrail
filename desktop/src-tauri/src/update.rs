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
fn stage(value: &'static str) { if let Ok(mut p) = PROGRESS.lock() { p.stage = value; } }
fn error(message: impl Into<String>) -> ApiErr { ApiErr::local(message) }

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
            result.status = if e.to_string().contains("404") { "unpublished" } else { "unreachable" };
            result.message = Some(e.to_string());
        }
    }
    Ok(result)
}

async fn require_idle() -> Result<(), ApiErr> {
    crate::agent::ensure_running().await.map_err(ApiErr::from)?;
    let status: serde_json::Value = crate::agent::call("status", serde_json::json!({})).await.map_err(ApiErr::from)?;
    if status["running"].as_array().is_none_or(|a| !a.is_empty()) || status["core_install"]["running"].as_bool() != Some(false) {
        let mut e = error("Close running profiles and wait for the core installation before updating Noxtrail");
        e.code = Some("profiles_open".into()); return Err(e)
    }
    Ok(())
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
    if update.download_url.scheme() != "https" || update.download_url.host_str() != Some("github.com")
        || !update.download_url.path().starts_with("/polkovniksyaz/noxtrail/releases/download/") {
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
