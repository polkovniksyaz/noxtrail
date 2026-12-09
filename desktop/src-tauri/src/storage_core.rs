// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Crash-resumable migration around a real encrypted filesystem. The engine
//! must mount an authenticated encrypted view; there is no plaintext fallback.
use base64::Engine as _;
use noxtrail_shared::keys;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    io::{Read, Write},
    path::{Path, PathBuf},
};
use zeroize::Zeroizing;

pub type Result<T> = std::result::Result<T, String>;
#[derive(Clone)]
pub struct Locations {
    pub control: PathBuf,
    pub data: PathBuf,
    pub config: PathBuf,
    pub webview: PathBuf,
}
impl Locations {
    pub fn mount(&self) -> PathBuf {
        self.control.join("mount")
    }
    pub fn cipher(&self) -> PathBuf {
        self.control.join("encrypted")
    }
    pub fn record(&self) -> PathBuf {
        self.control.join("storage.json")
    }
    pub fn view(&self, name: &str) -> PathBuf {
        match name {
            "config" => self.mount().join("dev.noxtrail.desktop"),
            "webview" => self.mount().join("local/dev.noxtrail.desktop"),
            _ => self.mount().join("data"),
        }
    }
    fn sources(&self) -> [(&'static str, &Path); 3] {
        [
            ("data", &self.data),
            ("config", &self.config),
            ("webview", &self.webview),
        ]
    }
    pub fn validate(&self) -> Result<()> {
        let all = [&self.control, &self.data, &self.config, &self.webview];
        for p in all {
            if !p.is_absolute() || p.components().count() < 3 {
                return Err("Unsafe storage location".into());
            }
        }
        for (i, a) in all.iter().enumerate() {
            for b in all.iter().skip(i + 1) {
                if a.starts_with(b) || b.starts_with(a) {
                    return Err("Storage locations must be separate".into());
                }
            }
        }
        Ok(())
    }
}
pub trait FileSystem {
    fn initialize(&self, locations: &Locations, secret: &str) -> Result<()>;
    fn mount(&self, locations: &Locations, secret: &str) -> Result<()>;
    fn unmount(&self, locations: &Locations) -> Result<()>;
}
#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Enable,
    Sealing,
    Active,
    Disable,
    Restoring,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct KeySlot {
    salt: [u8; keys::SALT_LEN],
    wrapped: Vec<u8>,
}
impl KeySlot {
    pub fn seal(password: &str, secret: &str) -> Result<Self> {
        if password.chars().count() < 8
            || password.len() > 1024
            || password.encode_utf16().count() > 255
            || password.chars().any(|c| matches!(c, '\0' | '\r' | '\n'))
        {
            return Err(
                "Storage password must contain 8 to 255 characters without line breaks".into(),
            );
        }
        let salt = keys::new_salt();
        let key = Zeroizing::new(
            keys::user_key(password, &salt).map_err(|_| "Password derivation failed")?,
        );
        Ok(Self {
            salt,
            wrapped: keys::wrap(&key, secret.as_bytes()),
        })
    }
    pub fn open(&self, password: &str) -> Result<Zeroizing<String>> {
        if password.len() > 1024 || self.wrapped.len() > 256 {
            return Err("Invalid storage key record".into());
        }
        let key = Zeroizing::new(
            keys::user_key(password, &self.salt).map_err(|_| "Password derivation failed")?,
        );
        let bytes = Zeroizing::new(
            keys::unwrap(&key, &self.wrapped).map_err(|_| "Incorrect storage password")?,
        );
        let text = String::from_utf8(bytes.to_vec()).map_err(|_| "Invalid storage key")?;
        if text.len() != 43
            || base64::engine::general_purpose::URL_SAFE_NO_PAD
                .decode(&text)
                .map_err(|_| "Invalid storage key")?
                .len()
                != 32
        {
            return Err("Invalid storage key".into());
        }
        Ok(Zeroizing::new(text))
    }
}
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, Debug, Default)]
pub struct TreeDigest {
    pub files: u64,
    pub bytes: u64,
    pub sha256: String,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Record {
    pub version: u8,
    pub id: String,
    pub phase: Phase,
    pub slots: Vec<KeySlot>,
    #[serde(default)]
    pub receipts: BTreeMap<String, TreeDigest>,
    #[serde(default)]
    pub restored: Vec<String>,
}
impl Record {
    pub fn secret(&self, password: &str) -> Result<Zeroizing<String>> {
        self.slots
            .iter()
            .find_map(|s| s.open(password).ok())
            .ok_or_else(|| "Incorrect storage password".into())
    }
}
pub fn load(locations: &Locations) -> Result<Option<Record>> {
    locations.validate()?;
    let bytes = match std::fs::read(locations.record()) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err("Cannot read encrypted-storage state".into()),
    };
    if bytes.len() > 65536 {
        return Err("Invalid encrypted-storage record".into());
    }
    let r: Record =
        serde_json::from_slice(&bytes).map_err(|_| "Encrypted-storage state is damaged")?;
    if r.version != 1
        || uuid::Uuid::parse_str(&r.id).is_err()
        || r.slots.is_empty()
        || r.slots.len() > 2
        || r.restored
            .iter()
            .any(|n| !matches!(n.as_str(), "data" | "config" | "webview"))
    {
        return Err("Unsupported encrypted-storage state".into());
    }
    Ok(Some(r))
}
pub fn save(locations: &Locations, r: &Record) -> Result<()> {
    atomic_write(
        &locations.record(),
        &serde_json::to_vec_pretty(r).map_err(|_| "Cannot serialize encrypted-storage state")?,
    )
}
const GUARD: &[u8] =
    b"Noxtrail encrypted storage. Open a compatible Noxtrail beta and enter your password.";
fn is_guard(path: &Path, name: &str) -> Result<bool> {
    if !path.exists() {
        return Ok(false);
    }
    if name == "data" {
        return Ok(path.is_file()
            && std::fs::read(path).map_err(|_| "Cannot inspect storage guard")? == GUARD);
    }
    if !path.is_dir() {
        return Ok(false);
    }
    let found = entries(path)?;
    if name == "webview" {
        return Ok(found.is_empty());
    }
    Ok(found == vec![PathBuf::from("app-lock.json")]
        && std::fs::read(path.join("app-lock.json")).map_err(|_| "Cannot inspect config guard")?
            == br#"{"version":2,"storage":"encrypted"}"#)
}
fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path.parent().ok_or("Missing storage parent")?;
    std::fs::create_dir_all(parent).map_err(|_| "Cannot create storage directory")?;
    let mut temp =
        tempfile::NamedTempFile::new_in(parent).map_err(|_| "Cannot write storage state")?;
    temp.write_all(bytes)
        .and_then(|_| temp.as_file().sync_all())
        .map_err(|_| "Cannot flush storage state")?;
    temp.persist(path)
        .map_err(|_| "Cannot commit storage state")?;
    Ok(())
}
fn regular(path: &Path) -> Result<std::fs::Metadata> {
    let m = std::fs::symlink_metadata(path).map_err(|_| "Cannot inspect storage file")?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return Err("Storage migration refuses links and reparse points".into());
        }
    }
    if m.file_type().is_symlink() {
        return Err("Storage migration refuses symbolic links".into());
    }
    Ok(m)
}
fn entries(root: &Path) -> Result<Vec<PathBuf>> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
        for entry in std::fs::read_dir(dir).map_err(|_| "Cannot list source data")? {
            let entry = entry.map_err(|_| "Cannot inspect source data")?;
            let path = entry.path();
            let m = regular(&path)?;
            if m.is_dir() {
                walk(root, &path, out)?;
            } else if m.is_file() {
                out.push(
                    path.strip_prefix(root)
                        .map_err(|_| "Invalid source path")?
                        .to_owned(),
                );
            } else {
                return Err("Unsupported source file type".into());
            }
        }
        Ok(())
    }
    if !root.exists() {
        return Ok(Vec::new());
    }
    if !regular(root)?.is_dir() {
        return Err("Source data is not a directory".into());
    }
    let mut out = Vec::new();
    walk(root, root, &mut out)?;
    out.sort();
    Ok(out)
}
fn hash_file(path: &Path) -> Result<(u64, [u8; 32])> {
    let mut file = std::fs::File::open(path).map_err(|_| "Cannot read data file")?;
    let mut hash = Sha256::new();
    let mut total = 0;
    let mut buffer = Zeroizing::new(vec![0u8; 1024 * 1024]);
    loop {
        let n = file
            .read(&mut buffer)
            .map_err(|_| "Cannot read data file")?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
        total += n as u64;
    }
    Ok((total, hash.finalize().into()))
}
pub fn digest_tree(root: &Path) -> Result<TreeDigest> {
    let files = entries(root)?;
    let mut hash = Sha256::new();
    let mut bytes = 0;
    for rel in &files {
        let name = rel.as_os_str().as_encoded_bytes();
        let (n, digest) = hash_file(&root.join(rel))?;
        hash.update((name.len() as u64).to_le_bytes());
        hash.update(name);
        hash.update(n.to_le_bytes());
        hash.update(digest);
        bytes += n;
    }
    Ok(TreeDigest {
        files: files.len() as u64,
        bytes,
        sha256: format!("{:x}", hash.finalize()),
    })
}
pub fn copy_verified(from: &Path, into: &Path) -> Result<TreeDigest> {
    let before = digest_tree(from)?;
    std::fs::create_dir_all(into).map_err(|_| "Cannot create destination")?;
    for rel in entries(from)? {
        let to = into.join(&rel);
        std::fs::create_dir_all(to.parent().ok_or("Invalid target path")?)
            .map_err(|_| "Cannot create target directory")?;
        std::fs::copy(from.join(rel), to).map_err(|_| "Cannot copy data into storage")?;
    }
    let source_after = digest_tree(from)?;
    let target = digest_tree(into)?;
    if before != source_after || target != before {
        return Err("Storage verification failed; original data was preserved".into());
    }
    Ok(target)
}
fn sibling(path: &Path, id: &str, kind: &str) -> Result<PathBuf> {
    uuid::Uuid::parse_str(id).map_err(|_| "Invalid migration identifier")?;
    let name = path
        .file_name()
        .ok_or("Invalid data location")?
        .to_string_lossy();
    Ok(path.with_file_name(format!("{name}.noxtrail-{kind}-{id}")))
}
pub fn prepare_enable(
    locations: &Locations,
    password: &str,
    fs: &impl FileSystem,
) -> Result<Record> {
    locations.validate()?;
    if load(locations)?.is_some() {
        return Err("Encrypted storage is already configured".into());
    }
    let mut random = Zeroizing::new([0u8; 32]);
    rand::rngs::OsRng.fill_bytes(random.as_mut());
    let secret =
        Zeroizing::new(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random.as_slice()));
    let record = Record {
        version: 1,
        id: uuid::Uuid::now_v7().to_string(),
        phase: Phase::Enable,
        slots: vec![KeySlot::seal(password, &secret)?],
        receipts: Default::default(),
        restored: Vec::new(),
    };
    fs.initialize(locations, &secret)?;
    save(locations, &record)?;
    Ok(record)
}
pub fn prepare_disable(locations: &Locations, password: &str) -> Result<()> {
    let mut r = load(locations)?.ok_or("Encrypted storage is not enabled")?;
    let _secret = r.secret(password)?;
    if r.phase != Phase::Active {
        return Err("Finish the pending storage migration first".into());
    }
    r.phase = Phase::Disable;
    r.restored.clear();
    r.receipts.clear();
    save(locations, &r)
}
pub fn stage_password_change(locations: &Locations, current: &str, next: &str) -> Result<()> {
    let mut r = load(locations)?.ok_or("Encrypted storage is not enabled")?;
    if r.phase != Phase::Active {
        return Err("Finish the pending storage migration first".into());
    }
    let secret = r.secret(current)?;
    let current_slot = r
        .slots
        .iter()
        .find(|s| s.open(current).is_ok())
        .cloned()
        .ok_or("Incorrect storage password")?;
    r.slots = vec![current_slot, KeySlot::seal(next, &secret)?];
    save(locations, &r)
}
/// Call only after the app-entry verifier has accepted this password. Two key
/// slots bridge a crash between the two atomic password-record writes.
pub fn finish_password_change(locations: &Locations, verified_password: &str) -> Result<()> {
    let mut r = load(locations)?.ok_or("Encrypted storage is not enabled")?;
    if r.slots.len() == 2 {
        let slot = r
            .slots
            .iter()
            .find(|s| s.open(verified_password).is_ok())
            .cloned()
            .ok_or("Incorrect storage password")?;
        r.slots = vec![slot];
        save(locations, &r)?;
    }
    Ok(())
}

/// Must run before opening any app/agent/WebView database. A failed mount or
/// verification never authorizes deleting or replacing plaintext source data.
pub fn activate(locations: &Locations, password: &str, fs: &impl FileSystem) -> Result<Phase> {
    let mut r = load(locations)?.ok_or("Encrypted storage is not configured")?;
    let secret = r.secret(password)?;
    fs.mount(locations, &secret)?;
    if r.phase == Phase::Enable {
        for (name, source) in locations.sources() {
            let receipt = copy_verified(source, &locations.view(name))?;
            r.receipts.insert(name.into(), receipt);
            save(locations, &r)?;
        }
        // All encrypted reads matched before any original directory is renamed.
        r.phase = Phase::Sealing;
        save(locations, &r)?;
    }
    if r.phase == Phase::Sealing {
        for (name, source) in locations.sources() {
            let receipt = r
                .receipts
                .get(name)
                .ok_or("Missing verified migration receipt")?;
            if digest_tree(&locations.view(name))? != *receipt {
                return Err("Encrypted copy changed before migration completed".into());
            }
            let old = sibling(source, &r.id, "old")?;
            if !old.exists() && source.is_dir() && !is_guard(source, name)? {
                if digest_tree(source)? != *receipt {
                    return Err("Original data changed; migration paused".into());
                }
                std::fs::rename(source, &old)
                    .map_err(|_| "Close Noxtrail and its profiles before encryption")?;
            }
            if name == "data" {
                if !source.exists() {
                    atomic_write(source, GUARD)?;
                }
            } else {
                std::fs::create_dir_all(source).map_err(|_| "Cannot protect old storage path")?;
                if name == "config" {
                    atomic_write(
                        &source.join("app-lock.json"),
                        br#"{"version":2,"storage":"encrypted"}"#,
                    )?;
                }
            }
            if old.exists() {
                if digest_tree(&old)? != *receipt {
                    return Err("Original data changed; retained for recovery".into());
                }
                std::fs::remove_dir_all(&old).map_err(|_| {
                    "Cannot finish encrypted-storage cleanup; original data retained"
                })?;
            }
        }
        r.phase = Phase::Active;
        r.receipts.clear();
        save(locations, &r)?;
    }
    Ok(r.phase)
}

/// Disable is a verified migration back to each original location, not removal
/// of a password gate over still-encrypted files. Caller verifies the app lock.
pub fn restore_plaintext(
    locations: &Locations,
    password: &str,
    fs: &impl FileSystem,
) -> Result<()> {
    let mut r = load(locations)?.ok_or("Encrypted storage is not configured")?;
    if !matches!(r.phase, Phase::Disable | Phase::Restoring) {
        return Err("Decryption was not requested".into());
    }
    let secret = r.secret(password)?;
    fs.mount(locations, &secret)?;
    for (name, target) in locations.sources() {
        if r.restored.iter().any(|s| s == name) {
            continue;
        }
        let source = locations.view(name);
        let staging = sibling(target, &r.id, "restore")?;
        let receipt = copy_verified(&source, &staging)?;
        r.receipts.insert(name.into(), receipt.clone());
        r.phase = Phase::Restoring;
        save(locations, &r)?;
        // Only known guard files/directories from our own enable transaction can
        // be displaced. Unknown new files cause a recoverable stop, never merge.
        let guard = sibling(target, &r.id, "guard")?;
        if target.exists() {
            if digest_tree(target).is_ok_and(|d| d == receipt) {
                r.restored.push(name.into());
                save(locations, &r)?;
                continue;
            }
            if !is_guard(target, name)? {
                return Err("Original data location is occupied; nothing was overwritten".into());
            }
            if guard.exists() {
                return Err("Unfinished restore guard requires recovery".into());
            }
            std::fs::rename(target, &guard).map_err(|_| "Cannot prepare original data location")?;
        }
        std::fs::rename(&staging, target).map_err(|_| "Cannot activate decrypted data")?;
        r.restored.push(name.into());
        save(locations, &r)?;
    }
    // Remove the app-entry password only after every data tree was restored.
    let verifier = locations.config.join("app-lock.json");
    if verifier.exists() {
        std::fs::remove_file(verifier).map_err(|_| "Cannot remove the application password")?;
    }
    fs.unmount(locations)?;
    for (_, target) in locations.sources() {
        let guard = sibling(target, &r.id, "guard")?;
        if guard.is_dir() {
            std::fs::remove_dir_all(guard).map_err(|_| "Cannot clean restore guard")?;
        } else if guard.is_file() {
            std::fs::remove_file(guard).map_err(|_| "Cannot clean restore guard")?;
        }
    }
    // Keep the former ciphertext as an encrypted recovery copy. Its wrapper is
    // archived atomically so a crash never strands the verified restored data.
    atomic_write(
        &locations.control.join(format!("decrypted-{}.json", r.id)),
        &serde_json::to_vec(&r).map_err(|_| "Cannot archive recovery metadata")?,
    )?;
    std::fs::remove_file(locations.record()).map_err(|_| "Cannot finalize storage decryption")?;
    // A future enable creates a new filesystem. Old ciphertext is retained
    // separately as password-protected recovery material, never reused.
    if locations.cipher().exists() {
        std::fs::rename(
            locations.cipher(),
            locations
                .control
                .join(format!("encrypted-recovery-{}", r.id)),
        )
        .map_err(|_| {
            "Data was decrypted, but the old encrypted recovery directory could not be archived"
        })?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    struct FixtureFs;
    impl FileSystem for FixtureFs {
        fn initialize(&self, l: &Locations, _: &str) -> Result<()> {
            std::fs::create_dir_all(l.cipher()).map_err(|e| e.to_string())
        }
        fn mount(&self, l: &Locations, _: &str) -> Result<()> {
            std::fs::create_dir_all(l.mount()).map_err(|e| e.to_string())
        }
        fn unmount(&self, _: &Locations) -> Result<()> {
            Ok(())
        }
    }
    fn fixture() -> (tempfile::TempDir, Locations) {
        let t = tempfile::tempdir().unwrap();
        let l = Locations {
            control: t.path().join("control"),
            data: t.path().join("data"),
            config: t.path().join("config"),
            webview: t.path().join("webview"),
        };
        for (_, path) in l.sources() {
            std::fs::create_dir_all(path).unwrap();
            std::fs::write(path.join("fixture.txt"), b"fixture private data").unwrap();
        }
        std::fs::write(l.config.join("app-lock.json"), br#"{"version":1}"#).unwrap();
        (t, l)
    }
    #[test]
    fn key_slots_reject_wrong_password_and_tampering() {
        let secret = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode([7u8; 32]);
        let mut s = KeySlot::seal("fixture-password", &secret).unwrap();
        assert!(s.open("wrong-password").is_err());
        assert_eq!(&**s.open("fixture-password").unwrap(), &secret);
        s.wrapped[25] ^= 1;
        assert!(s.open("fixture-password").is_err());
    }
    #[test]
    fn migration_roundtrip_preserves_data_and_removes_password() {
        let (_t, l) = fixture();
        let original = digest_tree(&l.data).unwrap();
        prepare_enable(&l, "fixture-password", &FixtureFs).unwrap();
        assert!(l.data.is_dir());
        activate(&l, "fixture-password", &FixtureFs).unwrap();
        assert!(l.data.is_file());
        assert_eq!(load(&l).unwrap().unwrap().phase, Phase::Active);
        prepare_disable(&l, "fixture-password").unwrap();
        restore_plaintext(&l, "fixture-password", &FixtureFs).unwrap();
        assert_eq!(digest_tree(&l.data).unwrap(), original);
        assert!(!l.config.join("app-lock.json").exists());
        assert!(load(&l).unwrap().is_none());
    }
    #[test]
    fn wrong_password_does_not_move_originals() {
        let (_t, l) = fixture();
        prepare_enable(&l, "fixture-password", &FixtureFs).unwrap();
        assert!(activate(&l, "incorrect", &FixtureFs).is_err());
        assert!(l.data.is_dir());
        assert_eq!(
            std::fs::read(l.data.join("fixture.txt")).unwrap(),
            b"fixture private data"
        );
    }
    #[test]
    fn password_change_has_recoverable_slots() {
        let (_t, l) = fixture();
        prepare_enable(&l, "fixture-password", &FixtureFs).unwrap();
        activate(&l, "fixture-password", &FixtureFs).unwrap();
        stage_password_change(&l, "fixture-password", "new-fixture-password").unwrap();
        let r = load(&l).unwrap().unwrap();
        assert!(r.secret("fixture-password").is_ok());
        assert!(r.secret("new-fixture-password").is_ok());
        finish_password_change(&l, "new-fixture-password").unwrap();
        assert!(load(&l)
            .unwrap()
            .unwrap()
            .secret("fixture-password")
            .is_err());
    }
    #[test]
    fn sealing_can_resume_after_originals_were_cleaned() {
        let (_t, l) = fixture();
        prepare_enable(&l, "fixture-password", &FixtureFs).unwrap();
        activate(&l, "fixture-password", &FixtureFs).unwrap();
        let mut r = load(&l).unwrap().unwrap();
        for (name, _) in l.sources() {
            r.receipts
                .insert(name.into(), digest_tree(&l.view(name)).unwrap());
        }
        r.phase = Phase::Sealing;
        save(&l, &r).unwrap();
        assert_eq!(
            activate(&l, "fixture-password", &FixtureFs).unwrap(),
            Phase::Active
        );
    }
    #[test]
    fn occupied_restore_location_is_never_overwritten() {
        let (_t, l) = fixture();
        prepare_enable(&l, "fixture-password", &FixtureFs).unwrap();
        activate(&l, "fixture-password", &FixtureFs).unwrap();
        prepare_disable(&l, "fixture-password").unwrap();
        std::fs::write(l.config.join("new-unrelated-file"), b"preserve this").unwrap();
        assert!(restore_plaintext(&l, "fixture-password", &FixtureFs).is_err());
        assert_eq!(
            std::fs::read(l.config.join("new-unrelated-file")).unwrap(),
            b"preserve this"
        );
        assert!(load(&l).unwrap().is_some());
    }
    #[cfg(windows)]
    #[test]
    #[ignore = "requires installed Dokany and NOXTRAIL_TEST_STORAGE_RUNTIME; isolated data only"]
    fn actual_encrypted_filesystem_migration_roundtrip() {
        let runtime = PathBuf::from(
            std::env::var_os("NOXTRAIL_TEST_STORAGE_RUNTIME").expect("private test runtime"),
        );
        let engine = crate::storage_runtime::CppCryptFs { runtime };
        assert!(crate::storage_runtime::driver_installed());
        let (_t, l) = fixture();
        let expected = digest_tree(&l.data).unwrap();
        // Real app-password verifier, but only inside the test's config tree.
        let lock = crate::app_lock::AppLock::load(l.config.join("test-lock.json"));
        lock.set_for_test("fixture-password").unwrap();
        std::fs::copy(
            l.config.join("test-lock.json"),
            l.config.join("app-lock.json"),
        )
        .unwrap();
        prepare_enable(&l, "fixture-password", &engine).unwrap();
        let result = (|| -> Result<()> {
            activate(&l, "fixture-password", &engine)?;
            use std::os::windows::fs::MetadataExt;
            assert_ne!(
                std::fs::symlink_metadata(l.mount())
                    .unwrap()
                    .file_attributes()
                    & 0x400,
                0,
                "MCP redirect requires a real filesystem mount point"
            );
            assert!(l.data.is_file());
            let lock = crate::app_lock::AppLock::load(l.view("config").join("app-lock.json"));
            lock.unlock_for_storage("fixture-password")?;
            assert_eq!(digest_tree(&l.view("data"))?, expected);
            for rel in entries(&l.cipher())? {
                let bytes = std::fs::read(l.cipher().join(rel)).unwrap();
                assert!(!bytes
                    .windows(b"fixture private data".len())
                    .any(|w| w == b"fixture private data"));
            }
            engine.unmount(&l)?;
            assert!(!l.view("data").join("fixture.txt").exists());
            assert!(activate(&l, "wrong-password", &engine).is_err());
            activate(&l, "fixture-password", &engine)?;
            std::fs::write(l.view("data").join("new.txt"), b"written while encrypted").unwrap();
            prepare_disable(&l, "fixture-password")?;
            restore_plaintext(&l, "fixture-password", &engine)?;
            assert_eq!(
                std::fs::read(l.data.join("new.txt")).unwrap(),
                b"written while encrypted"
            );
            assert!(!l.config.join("app-lock.json").exists());
            assert!(load(&l)?.is_none());
            Ok(())
        })();
        let _ = engine.unmount(&l);
        result.unwrap();
    }
}
