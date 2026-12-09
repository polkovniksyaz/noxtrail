// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Pinned, independently signed cppcryptfs/Dokany runtime. Passwords travel
//! through anonymous stdin, never command arguments, environment or log files.
use crate::storage_core::{FileSystem, Locations, Result};
use sha2::{Digest, Sha256};
use std::{
    io::Write,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

pub const ASSET_BASE: &str =
    "https://github.com/polkovniksyaz/noxtrail/releases/download/storage-runtime-v1";
pub const FILES: [(&str, &str, u64); 3] = [
    (
        "cppcryptfs.exe",
        "e8721d8ad7f6c1c9c4b07442adf3a309e3e65516e1e9c579e1840817d4974b1f",
        7179112,
    ),
    (
        "cppcryptfsctl.exe",
        "587be2317a762ba8bc0f374cff97530d38bafa9db033ad7690a9dc521d2651f5",
        3906920,
    ),
    (
        "Dokan_x64.msi",
        "69ff8cb37bfec3a75921c85ffd1c6370b50a9ec4ecef2cf3a009d488dcbf5465",
        9269248,
    ),
];
pub fn verified(root: &Path, name: &str) -> Result<PathBuf> {
    let (_, expected, size) = FILES
        .iter()
        .find(|(n, _, _)| *n == name)
        .ok_or("Unknown encryption component")?;
    let path = root.join(name);
    let m = std::fs::symlink_metadata(&path).map_err(|_| "Encryption runtime is not installed")?;
    if !m.is_file() || m.file_type().is_symlink() || m.len() != *size {
        return Err("Encryption component integrity check failed".into());
    }
    let bytes = std::fs::read(&path).map_err(|_| "Cannot read encryption component")?;
    if format!("{:x}", Sha256::digest(&bytes)) != *expected {
        return Err("Encryption component integrity check failed".into());
    }
    Ok(path)
}
#[cfg(windows)]
pub fn driver_installed() -> bool {
    std::env::var_os("SystemRoot")
        .is_some_and(|root| PathBuf::from(root).join("System32/dokan2.dll").is_file())
}
#[cfg(not(windows))]
pub fn driver_installed() -> bool {
    false
}
fn hidden(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    let _ = command;
}
pub struct CppCryptFs {
    pub runtime: PathBuf,
}
impl CppCryptFs {
    fn ctl(&self, args: &[&std::ffi::OsStr], secret: Option<&str>) -> Result<bool> {
        let program = verified(&self.runtime, "cppcryptfsctl.exe")?;
        let mut command = Command::new(program);
        command
            .args(args)
            .current_dir(&self.runtime)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        hidden(&mut command);
        let mut child = command
            .spawn()
            .map_err(|_| "Cannot start encryption controller")?;
        if let Some(mut input) = child.stdin.take() {
            if let Some(secret) = secret {
                input
                    .write_all(secret.as_bytes())
                    .and_then(|_| input.write_all(b"\n"))
                    .map_err(|_| "Cannot send encryption password")?;
            }
            drop(input);
        }
        let start = Instant::now();
        loop {
            if let Some(status) = child
                .try_wait()
                .map_err(|_| "Cannot inspect encryption controller")?
            {
                return Ok(status.success());
            }
            if start.elapsed() > Duration::from_secs(60) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Encryption controller timed out".into());
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    fn server(&self) -> Result<()> {
        if !driver_installed() {
            return Err("Install the Dokany encryption component first".into());
        }
        let program = verified(&self.runtime, "cppcryptfs.exe")?;
        let mut command = Command::new(program);
        command
            .arg("--tray")
            .current_dir(&self.runtime)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hidden(&mut command);
        let mut server = command
            .spawn()
            .map_err(|_| "Cannot start encrypted filesystem")?;
        // cppcryptfsctl --version prints its result with exit code 1, so it
        // is not a readiness predicate. The authenticated mount below is the
        // authority; no file is copied based on this startup delay alone.
        std::thread::sleep(Duration::from_millis(300));
        let _ = server.try_wait();
        Ok(())
    }
    pub fn mounted(&self, l: &Locations) -> Result<bool> {
        self.ctl(&["--info".as_ref(), l.mount().as_os_str()], None)
    }
}
impl FileSystem for CppCryptFs {
    fn initialize(&self, l: &Locations, secret: &str) -> Result<()> {
        if !driver_installed() {
            return Err("Install the Dokany encryption component first".into());
        }
        if l.cipher().exists() {
            return Err(
                "Encrypted filesystem directory already exists; original data was preserved".into(),
            );
        }
        std::fs::create_dir_all(l.cipher()).map_err(|_| "Cannot create encrypted directory")?;
        if !self.ctl(
            &[
                "--init".as_ref(),
                l.cipher().as_os_str(),
                "--volumename".as_ref(),
                "Noxtrail".as_ref(),
            ],
            Some(secret),
        )? {
            return Err("Cannot initialize encrypted filesystem".into());
        }
        let config: serde_json::Value = serde_json::from_slice(
            &std::fs::read(l.cipher().join("gocryptfs.conf"))
                .map_err(|_| "Encrypted filesystem config missing")?,
        )
        .map_err(|_| "Invalid encrypted filesystem config")?;
        let flags = config["FeatureFlags"]
            .as_array()
            .ok_or("Invalid encrypted filesystem flags")?;
        if !flags.iter().any(|f| f == "EMENames")
            || flags.iter().any(|f| f == "PlaintextNames")
            || !flags.iter().any(|f| f == "GCMIV128")
        {
            return Err(
                "Encrypted filenames and authenticated file encryption are required".into(),
            );
        }
        Ok(())
    }
    fn mount(&self, l: &Locations, secret: &str) -> Result<()> {
        self.server()?;
        if self.mounted(l)? {
            return Ok(());
        }
        std::fs::create_dir_all(l.mount()).map_err(|_| "Cannot create encrypted mount point")?;
        if std::fs::read_dir(l.mount())
            .map_err(|_| "Cannot inspect mount point")?
            .next()
            .is_some()
        {
            return Err("Encryption mount directory is occupied; nothing was overwritten".into());
        }
        if !self.ctl(
            &[
                "--mount".as_ref(),
                l.cipher().as_os_str(),
                "--drive".as_ref(),
                l.mount().as_os_str(),
                "--deny-other-sessions".as_ref(),
                "1".as_ref(),
                "--deny-services".as_ref(),
                "1".as_ref(),
            ],
            Some(secret),
        )? {
            return Err("Cannot unlock encrypted filesystem".into());
        }
        if !self.mounted(l)? {
            return Err("Encrypted mount could not be verified; no data was copied".into());
        }
        Ok(())
    }
    fn unmount(&self, l: &Locations) -> Result<()> {
        if !self.mounted(l)? {
            return Ok(());
        }
        // Never --force or --unmount all: other applications may own volumes.
        if !self.ctl(
            &[
                "--unmount".as_ref(),
                l.mount().as_os_str(),
                "--exit".as_ref(),
            ],
            None,
        )? {
            return Err(
                "Encrypted storage is still in use; close profiles and other programs using it"
                    .into(),
            );
        }
        Ok(())
    }
}
