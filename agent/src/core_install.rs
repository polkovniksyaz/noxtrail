// SPDX-License-Identifier: AGPL-3.0-or-later

//! Background installation from a local engine archive or directory.

use serde::Serialize;
use std::{path::PathBuf, sync::Arc};
use tokio::sync::Mutex;

#[derive(Debug, Default, Serialize)]
pub struct Progress {
    pub running: bool,
    pub stage: &'static str,
    pub downloaded: u64,
    pub total: u64,
    pub mbps: f64,
    pub eta_seconds: Option<u64>,
    #[serde(skip)]
    pub cancel_requested: bool,
    pub installed: Option<PathBuf>,
    pub error: Option<String>,
}

pub type Shared = Arc<Mutex<Progress>>;

/// Called only after IPC reserved the same installation lock used by local imports.
pub fn download(shared: Shared) {
    tokio::spawn(async move {
        let result = crate::core_download::run(&shared).await;
        let mut p = shared.lock().await;
        p.running = false;
        p.mbps = 0.0;
        p.eta_seconds = None;
        match result {
            Ok(path) => { p.stage = "complete"; p.installed = Some(path); }
            Err(error) => { p.stage = if p.cancel_requested { "cancelled" } else { "failed" }; p.error = Some(format!("{error:#}")); }
        }
    });
}

pub fn start(shared: Shared, path: PathBuf) {
    tokio::spawn(async move {
        let result = tokio::task::spawn_blocking(move || crate::install_core::install(&path)).await;
        let mut progress = shared.lock().await;
        *progress = match result {
            Ok(Ok(installed)) => Progress { installed: Some(installed), ..Progress::default() },
            Ok(Err(error)) => Progress { error: Some(format!("{error:#}")), ..Progress::default() },
            Err(error) => Progress { error: Some(error.to_string()), ..Progress::default() },
        };
    });
}
