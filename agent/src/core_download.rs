// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Download the compatible core from Noxtrail Releases, pinned by SHA-256.
use anyhow::{bail, Context, Result};
use sha2::{Digest, Sha256};
use std::{io::Write, path::{Path, PathBuf}, time::{Duration, Instant}};
use crate::core_install::Shared;

struct Asset { name: &'static str, hash: &'static str, size: u64 }
const RELEASE_URL: &str = "https://github.com/polkovniksyaz/noxtrail/releases/download/core-v0.8.4";
fn asset() -> Result<Asset> {
    if cfg!(all(windows, target_arch = "x86_64")) {
        Ok(Asset { name: "noxtrail-core-0.8.4-windows-x64.tar.xz", hash: "6eab662151715475508bf3f1f2287aa1d0d7cafaa6bee2cd2b6efde9beb95652", size: 154431580 })
    } else { bail!("Automatic core downloads are not available for this platform; import a compatible local build.") }
}

// Every temporary directory is made by this module under Noxtrail's data root.
struct DownloadDir(PathBuf);
impl Drop for DownloadDir { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }

async fn cancelled(shared: &Shared) -> Result<()> {
    if shared.lock().await.cancel_requested { bail!("Download cancelled") }
    Ok(())
}

fn verify(actual: &[u8], expected: &str) -> Result<()> {
    let hex: String = actual.iter().map(|b| format!("{b:02x}")).collect();
    if hex != expected { bail!("Core SHA-256 mismatch; the downloaded file will not be installed") }
    Ok(())
}

async fn download_to(client: &reqwest::Client, url: &str, file_path: &Path, a: &Asset, shared: &Shared) -> Result<()> {
    let response = client.get(url).send().await.context("starting core download")?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        bail!("The Noxtrail core release is unavailable. A private GitHub repository cannot serve anonymous downloads; use local import until the release is public.")
    }
    let mut response = response.error_for_status()?;
    if response.content_length().is_some_and(|n| n != a.size) { bail!("Unexpected core archive size") }
    let mut file = std::fs::File::create(file_path)?;
    let mut hash = Sha256::new();
    let mut seen = 0_u64;
    let mut sample_bytes = 0_u64;
    let mut sample_at = Instant::now();
    { let mut p = shared.lock().await; p.stage = "downloading"; p.total = a.size; }
    while seen < a.size {
        cancelled(shared).await?;
        // Wake a cancelled download even when the network stops delivering chunks.
        let chunk = tokio::select! {
            result = response.chunk() => result.context("receiving core archive")?,
            _ = tokio::time::sleep(Duration::from_millis(250)) => continue,
        };
        let Some(chunk) = chunk else { break };
        seen += chunk.len() as u64;
        if seen > a.size { bail!("Core archive exceeds its expected size") }
        file.write_all(&chunk)?;
        hash.update(&chunk);
        let elapsed = sample_at.elapsed().as_secs_f64();
        let mut p = shared.lock().await;
        p.downloaded = seen;
        if elapsed >= 0.4 {
            let bytes_per_second = (seen - sample_bytes) as f64 / elapsed;
            p.mbps = bytes_per_second * 8.0 / 1_000_000.0;
            p.eta_seconds = (bytes_per_second > 0.0).then(|| ((a.size - seen) as f64 / bytes_per_second).ceil() as u64);
            sample_at = Instant::now(); sample_bytes = seen;
        }
    }
    file.flush()?;
    drop(file);
    if seen != a.size { bail!("Incomplete core archive: {seen} of {} bytes", a.size) }
    shared.lock().await.stage = "verifying";
    verify(&hash.finalize(), a.hash)
}

pub async fn run(shared: &Shared) -> Result<PathBuf> {
    let a = asset()?;
    let client = reqwest::Client::builder()
        .user_agent(concat!("Noxtrail/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(30 * 60)).https_only(true).build()?;
    let dir = DownloadDir(crate::paths::data_dir().join("downloads").join(uuid::Uuid::now_v7().to_string()));
    std::fs::create_dir_all(&dir.0)?;
    let archive = dir.0.join(a.name);
    let url = format!("{RELEASE_URL}/{}", a.name);
    for attempt in 0..3 {
        cancelled(shared).await?;
        { let mut p = shared.lock().await; p.downloaded = 0; p.mbps = 0.0; p.eta_seconds = None; }
        match download_to(&client, &url, &archive, &a, shared).await {
            Ok(()) => break,
            Err(error) => {
                cancelled(shared).await?;
                if attempt == 2 { return Err(error) }
                shared.lock().await.stage = "retrying";
                tokio::time::sleep(Duration::from_secs(2 + attempt * 2)).await;
            }
        }
    }
    { let mut p = shared.lock().await; if p.cancel_requested { bail!("Download cancelled") } p.stage = "installing"; }
    let installed = tokio::task::spawn_blocking(move || crate::install_core::install(&archive)).await??;
    let found = crate::core_binary().context("installed core cannot be found")?;
    if crate::core_outdated(&found).is_some() { bail!("Installed core has an incompatible Chromium version") }
    Ok(installed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::Read, net::TcpListener, sync::Arc};
    #[test]
    fn core_download_uses_only_our_versioned_windows_release() {
        assert_eq!(RELEASE_URL, "https://github.com/polkovniksyaz/noxtrail/releases/download/core-v0.8.4");
        #[cfg(all(windows, target_arch = "x86_64"))]
        {
            let asset = asset().unwrap();
            assert_eq!(asset.name, "noxtrail-core-0.8.4-windows-x64.tar.xz");
            assert_eq!(asset.size, 154431580);
            assert_eq!(asset.hash, "6eab662151715475508bf3f1f2287aa1d0d7cafaa6bee2cd2b6efde9beb95652");
        }
    }
    fn serve(body: Vec<u8>, advertised: usize, paced: bool) -> (String, std::thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let thread = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = [0; 4096]; let _ = stream.read(&mut request);
            let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {advertised}\r\nConnection: close\r\n\r\n");
            for chunk in body.chunks(1024) {
                if paced { std::thread::sleep(Duration::from_millis(180)); }
                if stream.write_all(chunk).is_err() { break }
            }
        });
        (format!("http://{address}/archive"), thread)
    }
    async fn attempt(body: Vec<u8>, size: u64, hash: &'static str, cancel: bool, paced: bool) -> (Result<()>, crate::core_install::Progress) {
        let dir = DownloadDir(std::env::temp_dir().join(format!("noxtrail-download-test-{}", uuid::Uuid::now_v7())));
        std::fs::create_dir_all(&dir.0).unwrap();
        let shared = Arc::new(tokio::sync::Mutex::new(crate::core_install::Progress { running: true, cancel_requested: cancel, ..Default::default() }));
        let (url, server) = serve(body, size as usize, paced);
        let result = download_to(&reqwest::Client::new(), &url, &dir.0.join("core.tar.xz"), &Asset { name: "test", hash, size }, &shared).await;
        server.join().unwrap();
        let progress = Arc::try_unwrap(shared).unwrap().into_inner();
        (result, progress)
    }
    #[test]
    fn archive_digest_rejects_tampering() {
        let good = Sha256::digest(b"core");
        let hex: String = good.iter().map(|b| format!("{b:02x}")).collect();
        assert!(verify(&good, &hex).is_ok());
        assert!(verify(&Sha256::digest(b"tampered"), &hex).is_err());
    }
    #[tokio::test]
    async fn download_tracks_bytes_speed_and_remaining_time() {
        let body = vec![b'c'; 4096];
        let hash: String = Sha256::digest(&body).iter().map(|b| format!("{b:02x}")).collect();
        let (result, p) = attempt(body, 4096, Box::leak(hash.into_boxed_str()), false, true).await;
        result.unwrap();
        assert_eq!((p.downloaded, p.total, p.stage), (4096, 4096, "verifying"));
        assert!(p.mbps > 0.0); assert!(p.eta_seconds.is_some());
    }
    #[tokio::test]
    async fn download_rejects_truncation_tampering_and_cancellation() {
        assert!(attempt(b"co".to_vec(), 4, "bad", false, false).await.0.is_err());
        assert!(attempt(b"core".to_vec(), 4, "bad", false, false).await.0.unwrap_err().to_string().contains("SHA-256"));
        assert!(attempt(b"core".to_vec(), 4, "bad", true, false).await.0.unwrap_err().to_string().contains("cancelled"));
    }
}
