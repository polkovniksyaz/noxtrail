// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Read-only Donut migration. No source mutation, source-process launch or
//! copying of OS-bound cookie/password databases is performed by this module.
use anyhow::{bail, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

#[derive(Debug, Serialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub group_id: Option<String>,
    pub tags: Vec<String>,
    pub notes: String,
    pub os: Option<String>,
    pub has_data: bool,
    pub password_protected: bool,
    pub source_running: bool,
    pub has_proxy: bool,
    pub start_urls: Vec<String>,
}
#[derive(Debug, Serialize)]
pub struct Preview {
    pub root: String,
    pub profiles: Vec<Profile>,
    pub groups: Vec<Value>,
    pub settings: Value,
    pub warnings: Vec<String>,
}

pub fn default_root() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_default()
        .join("DonutBrowser")
}
fn regular(path: &Path) -> Result<std::fs::Metadata> {
    let m = std::fs::symlink_metadata(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            bail!("Links and reparse points are not imported");
        }
    }
    if m.file_type().is_symlink() {
        bail!("Links are not imported");
    }
    Ok(m)
}
fn read_json(path: &Path) -> Result<Value> {
    let m = regular(path)?;
    if !m.is_file() || m.len() > 4 * 1024 * 1024 {
        bail!("Unsupported Donut metadata file");
    }
    serde_json::from_slice(&std::fs::read(path)?).context("Invalid Donut metadata JSON")
}
fn id(value: &str) -> Result<String> {
    Ok(uuid::Uuid::parse_str(value)?.to_string())
}
fn text(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .filter(|s| s.len() <= 8192)
        .map(str::to_owned)
}
fn root(path: &str) -> Result<PathBuf> {
    let p = if path.trim().is_empty() {
        default_root()
    } else {
        PathBuf::from(path)
    };
    if !regular(&p)?.is_dir() || !regular(&p.join("profiles"))?.is_dir() {
        bail!("Select the DonutBrowser data folder containing profiles");
    }
    Ok(p.canonicalize()?)
}
fn metadata(root: &Path, profile_id: &str) -> Result<(PathBuf, Value)> {
    let profile_id = id(profile_id)?;
    let directory = root.join("profiles").join(&profile_id);
    regular(&directory)?;
    let value = read_json(&directory.join("metadata.json"))?;
    if value["id"].as_str().map(id).transpose()?.as_deref() != Some(&profile_id) {
        bail!("Donut profile identifier mismatch");
    }
    Ok((directory, value))
}
fn running(v: &Value) -> bool {
    let Some(pid) = v["process_id"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n > 0)
    else {
        return false;
    };
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::Threading::{
            GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        };
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if h.is_null() {
                return std::io::Error::last_os_error().raw_os_error() != Some(87);
            }
            let mut code = 0;
            let ok = GetExitCodeProcess(h, &mut code);
            CloseHandle(h);
            ok == 0 || code == 259
        }
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
        true
    }
}
pub fn preview(path: &str) -> Result<Preview> {
    let root = root(path)?;
    let mut profiles = Vec::new();
    let mut warnings = Vec::new();
    for entry in std::fs::read_dir(root.join("profiles"))? {
        let entry = entry?;
        let Some(profile_id) = entry.file_name().to_str().and_then(|s| id(s).ok()) else {
            continue;
        };
        let (_, v) = match metadata(&root, &profile_id) {
            Ok(v) => v,
            Err(_) => {
                warnings.push(format!("Skipped unreadable profile {profile_id}"));
                continue;
            }
        };
        if v["temporary"] == true || v["ephemeral"] == true {
            warnings.push(format!("Skipped temporary profile {profile_id}"));
            continue;
        }
        let urls = v["start_urls"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|u| {
                reqwest::Url::parse(u).is_ok_and(|u| matches!(u.scheme(), "http" | "https"))
            })
            .take(100)
            .map(str::to_owned)
            .collect();
        profiles.push(Profile {
            id: profile_id.clone(),
            name: text(&v, "name").unwrap_or_else(|| profile_id.clone()),
            group_id: text(&v, "group_id"),
            tags: v["tags"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|s| s.len() <= 128)
                .take(100)
                .map(str::to_owned)
                .collect(),
            notes: text(&v, "note").unwrap_or_default(),
            os: text(&v["wayfern_config"], "os").or_else(|| text(&v, "host_os")),
            has_data: root
                .join("profiles")
                .join(&profile_id)
                .join("profile/Default/Preferences")
                .is_file(),
            password_protected: v["password_protected"] == true,
            source_running: running(&v),
            has_proxy: v["proxy_id"].is_string() || v["vpn_id"].is_string(),
            start_urls: urls,
        });
    }
    profiles.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    let groups = read_json(&root.join("data/groups.json"))
        .ok()
        .and_then(|v| v["groups"].as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|g| Some(json!({"id":text(&g,"id")?,"name":text(&g,"name")?})))
        .collect();
    let source = read_json(&root.join("settings/app_settings.json")).unwrap_or(Value::Null);
    let mut settings = serde_json::Map::new();
    // Never import account tokens, server addresses, API keys, startup tasks or
    // security-gate bypasses from a foreign application's settings document.
    for key in [
        "theme",
        "language",
        "interface_scale",
        "ui_scale",
        "reduce_motion",
    ] {
        if let Some(v) = source
            .get(key)
            .filter(|v| v.is_string() || v.is_number() || v.is_boolean())
        {
            settings.insert(key.into(), v.clone());
        }
    }
    Ok(Preview {
        root: root.display().to_string(),
        profiles,
        groups,
        settings: Value::Object(settings),
        warnings,
    })
}

pub fn detail(path: &str, profile_id: &str) -> Result<Value> {
    let root = root(path)?;
    let (_, v) = metadata(&root, profile_id)?;
    let mut proxy_line = None;
    let mut warning = None;
    if let Some(proxy_id) = text(&v, "proxy_id") {
        if uuid::Uuid::parse_str(&proxy_id).is_ok() {
            if let Ok(proxy) = read_json(&root.join("proxies").join(format!("{proxy_id}.json"))) {
                let p = &proxy["proxy_settings"];
                if let Some(uri) = text(p, "vless_uri").filter(|u| {
                    [
                        "vless://",
                        "vmess://",
                        "trojan://",
                        "hysteria2://",
                        "hy2://",
                    ]
                    .iter()
                    .any(|prefix| u.starts_with(prefix))
                }) {
                    proxy_line = Some(uri);
                } else if let (Some(kind), Some(host), Some(port)) = (
                    text(p, "proxy_type"),
                    text(p, "host"),
                    p["port"].as_u64().and_then(|p| u16::try_from(p).ok()),
                ) {
                    let kind = kind.to_lowercase();
                    if matches!(kind.as_str(), "http" | "https" | "socks5") && port > 0 {
                        let mut url = reqwest::Url::parse(&format!("{kind}://localhost"))?;
                        url.set_host(Some(&host))
                            .map_err(|_| anyhow::anyhow!("Invalid proxy host"))?;
                        let _ = url.set_port(Some(port));
                        if let Some(user) = text(p, "username") {
                            let _ = url.set_username(&user);
                        }
                        if let Some(password) = text(p, "password") {
                            let _ = url.set_password(Some(&password));
                        }
                        proxy_line = Some(url.to_string());
                    }
                }
            }
        }
        if proxy_line.is_none() {
            warning =
                Some("Source proxy could not be transferred; assign a proxy before launching");
        }
    }
    if v["vpn_id"].is_string() {
        warning = Some("Source VPN is not transferred; assign a proxy before launching");
    }
    Ok(json!({"proxy_line":proxy_line,"warning":warning}))
}

pub fn copy(
    path: &str,
    profile_id: &str,
    destination: &Path,
) -> Result<crate::import_browser::Imported> {
    let root = root(path)?;
    let (directory, v) = metadata(&root, profile_id)?;
    if running(&v) {
        bail!("Close the Donut profile before importing its files");
    }
    if v["password_protected"] == true {
        bail!("Decrypt this profile in Donut before importing its browser data");
    }
    let source = directory.join("profile/Default");
    regular(&directory.join("profile"))?;
    regular(&source)?;
    fn inspect(dir: &Path) -> Result<()> {
        for e in std::fs::read_dir(dir)? {
            let path = e?.path();
            if regular(&path)?.is_dir() {
                inspect(&path)?;
            }
        }
        Ok(())
    }
    inspect(&source)?;
    if destination.exists() {
        bail!("Browser-data import requires a new empty Noxtrail profile");
    }
    if destination.starts_with(&root) || root.starts_with(destination) {
        bail!("Source and destination must be separate");
    }
    let parent = destination.parent().context("Missing destination parent")?;
    std::fs::create_dir_all(parent)?;
    let staging = tempfile::tempdir_in(parent)?;
    let report = crate::import_browser::import(&source, &staging.path().join("Default"))?;
    std::fs::rename(staging.path().join("Default"), destination)?;
    Ok(report)
}

/// Rewrites only a private copy of the foreign cookie database. Supported raw
/// 32-byte Wayfern keys open v10 AES-GCM records; unknown ciphers never become
/// empty-value cookies. Chromium reads value when encrypted_value is empty and
/// seals it with its own key on subsequent writes.
pub async fn cookies(path: &str, profile_id: &str, destination: &Path) -> Result<Value> {
    use sha2::{Digest, Sha256};
    use sqlx::{
        sqlite::{SqliteConnectOptions, SqlitePoolOptions},
        Row,
    };
    use zeroize::Zeroizing;
    let root = root(path)?;
    let (directory, v) = metadata(&root, profile_id)?;
    if running(&v) || v["password_protected"] == true {
        bail!("Close and decrypt the Donut profile before importing cookies");
    }
    let user = directory.join("profile");
    regular(&user)?;
    let default = user.join("Default");
    regular(&default)?;
    let source = if default.join("Network/Cookies").is_file() {
        regular(&default.join("Network"))?;
        default.join("Network/Cookies")
    } else {
        default.join("Cookies")
    };
    if !source.exists() {
        return Ok(json!({"imported":0,"skipped":0}));
    }
    if regular(&source)?.len() > 128 * 1024 * 1024 {
        bail!("Cookie database is too large for safe import");
    }
    if !destination.is_dir()
        || destination.join("Cookies").exists()
        || destination.join("Network/Cookies").exists()
    {
        bail!("Cookie import requires a new empty cookie store");
    }
    let keyfile = user.join("os_crypt_key");
    let key = if regular(&keyfile).is_ok_and(|m| m.is_file() && m.len() == 32) {
        Some(Zeroizing::new(std::fs::read(keyfile)?))
    } else {
        None
    };
    let cipher = key
        .as_ref()
        .and_then(|key| ring::aead::UnboundKey::new(&ring::aead::AES_256_GCM, key).ok())
        .map(ring::aead::LessSafeKey::new);
    let temp = tempfile::tempdir_in(destination)?;
    let snapshot = temp.path().join("Cookies");
    std::fs::copy(&source, &snapshot)?;
    let wal = source.with_file_name("Cookies-wal");
    if wal.exists() {
        if regular(&wal)?.len() > 128 * 1024 * 1024 {
            bail!("Cookie journal is too large");
        }
        std::fs::copy(wal, temp.path().join("Cookies-wal"))?;
    }
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&snapshot)
                .journal_mode(sqlx::sqlite::SqliteJournalMode::Delete),
        )
        .await?;
    let result = async {
        let rows = sqlx::query(
            "SELECT rowid AS source_rowid, host_key, value, encrypted_value FROM cookies",
        )
        .fetch_all(&pool)
        .await?;
        let partitioned = sqlx::query("PRAGMA table_info(cookies)")
            .fetch_all(&pool)
            .await?
            .iter()
            .any(|r| {
                r.try_get::<String, _>("name")
                    .is_ok_and(|n| n == "top_frame_site_key")
            });
        let mut imported = 0u64;
        let mut skipped = 0u64;
        for row in rows {
            let rowid: i64 = row.try_get("source_rowid")?;
            let host: String = row.try_get("host_key")?;
            let value: String = row.try_get("value")?;
            let encrypted: Vec<u8> = row.try_get("encrypted_value")?;
            if partitioned
                && sqlx::query_scalar::<_, String>(
                    "SELECT top_frame_site_key FROM cookies WHERE rowid=?",
                )
                .bind(rowid)
                .fetch_one(&pool)
                .await?
                .len()
                    > 0
            {
                sqlx::query("DELETE FROM cookies WHERE rowid=?")
                    .bind(rowid)
                    .execute(&pool)
                    .await?;
                skipped += 1;
                continue;
            }
            let plain = if encrypted.is_empty() || !value.is_empty() {
                Some(Zeroizing::new(value))
            } else if encrypted.starts_with(b"v10") && encrypted.len() >= 3 + 12 + 16 {
                cipher.as_ref().and_then(|cipher| {
                    let nonce =
                        ring::aead::Nonce::try_assume_unique_for_key(&encrypted[3..15]).ok()?;
                    let mut body = Zeroizing::new(encrypted[15..].to_vec());
                    let opened = cipher
                        .open_in_place(nonce, ring::aead::Aad::empty(), &mut body)
                        .ok()?;
                    let hash = Sha256::digest(host.as_bytes());
                    if opened.len() < 32 || opened[..32] != hash[..] {
                        return None;
                    }
                    String::from_utf8(opened[32..].to_vec())
                        .ok()
                        .map(Zeroizing::new)
                })
            } else {
                None
            };
            if let Some(plain) = plain {
                sqlx::query("UPDATE cookies SET value=?, encrypted_value=X'' WHERE rowid=?")
                    .bind(plain.as_str())
                    .bind(rowid)
                    .execute(&pool)
                    .await?;
                imported += 1;
            } else {
                sqlx::query("DELETE FROM cookies WHERE rowid=?")
                    .bind(rowid)
                    .execute(&pool)
                    .await?;
                skipped += 1;
            }
        }
        sqlx::query("VACUUM").execute(&pool).await?;
        Ok::<_, anyhow::Error>((imported, skipped))
    }
    .await;
    pool.close().await;
    let (imported, skipped) = result?;
    let network = destination.join("Network");
    std::fs::create_dir_all(&network)?;
    std::fs::rename(snapshot, network.join("Cookies"))?;
    std::fs::write(network.join("NetworkDataMigrated"), b"")?;
    Ok(json!({"imported":imported,"skipped":skipped}))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn source() -> (tempfile::TempDir, String) {
        let temp = tempfile::tempdir().unwrap();
        let id = uuid::Uuid::now_v7().to_string();
        let p = temp.path().join("profiles").join(&id);
        std::fs::create_dir_all(p.join("profile/Default/Local Storage")).unwrap();
        std::fs::write(p.join("metadata.json"),serde_json::to_vec(&json!({"id":id,"name":"Example session","tags":["example"],"wayfern_config":{"os":"windows"},"start_urls":["https://example.test/","file:///private"],"process_id":null})).unwrap()).unwrap();
        std::fs::write(p.join("profile/Default/Preferences"), "{}").unwrap();
        std::fs::write(
            p.join("profile/Default/Local Storage/test"),
            b"fixture state",
        )
        .unwrap();
        std::fs::write(
            p.join("profile/Default/Cookies"),
            b"foreign encrypted database",
        )
        .unwrap();
        std::fs::create_dir_all(temp.path().join("settings")).unwrap();
        std::fs::write(temp.path().join("settings/app_settings.json"),br#"{"theme":"light","language":"ru","api_token":"fixture-do-not-copy","mcp_remote_enabled":true}"#).unwrap();
        (temp, id)
    }
    #[test]
    fn preview_allowlists_settings_and_never_changes_source() {
        let (temp, id) = source();
        let before =
            std::fs::read(temp.path().join("profiles").join(&id).join("metadata.json")).unwrap();
        let p = preview(temp.path().to_str().unwrap()).unwrap();
        assert_eq!(p.profiles.len(), 1);
        assert_eq!(p.profiles[0].start_urls, vec!["https://example.test/"]);
        assert!(p.settings.get("api_token").is_none());
        assert!(p.settings.get("mcp_remote_enabled").is_none());
        assert_eq!(p.settings["language"], "ru");
        assert_eq!(
            before,
            std::fs::read(temp.path().join("profiles").join(id).join("metadata.json")).unwrap()
        );
    }
    #[test]
    fn copies_into_new_profile_and_reports_foreign_secrets() {
        let (temp, id) = source();
        let target = tempfile::tempdir().unwrap();
        let dest = target.path().join("Default");
        let report = copy(temp.path().to_str().unwrap(), &id, &dest).unwrap();
        assert!(report.files > 0);
        assert_eq!(report.cookies_skipped, 1);
        assert_eq!(
            std::fs::read(dest.join("Local Storage/test")).unwrap(),
            b"fixture state"
        );
        assert!(!dest.join("Cookies").exists());
        assert!(copy(temp.path().to_str().unwrap(), &id, &dest).is_err());
        assert!(copy(temp.path().to_str().unwrap(), "../../escape", &dest).is_err());
    }
    #[tokio::test]
    async fn cookie_import_authenticates_raw_windows_key_and_preserves_source() {
        use ring::aead;
        use sha2::{Digest, Sha256};
        use sqlx::Row;
        let (temp, id) = source();
        let profile = temp.path().join("profiles").join(&id).join("profile");
        let cookie_file = profile.join("Default/Cookies");
        std::fs::remove_file(&cookie_file).unwrap();
        std::fs::write(profile.join("os_crypt_key"), [9u8; 32]).unwrap();
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(
                sqlx::sqlite::SqliteConnectOptions::new()
                    .filename(&cookie_file)
                    .create_if_missing(true),
            )
            .await
            .unwrap();
        sqlx::query("CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, top_frame_site_key TEXT)").execute(&pool).await.unwrap();
        let key =
            aead::LessSafeKey::new(aead::UnboundKey::new(&aead::AES_256_GCM, &[9u8; 32]).unwrap());
        let nonce = [4u8; 12];
        let mut encrypted = Sha256::digest(b".example.test").to_vec();
        encrypted.extend_from_slice(b"fixture-cookie-secret");
        key.seal_in_place_append_tag(
            aead::Nonce::assume_unique_for_key(nonce),
            aead::Aad::empty(),
            &mut encrypted,
        )
        .unwrap();
        let mut tagged = b"v10".to_vec();
        tagged.extend_from_slice(&nonce);
        tagged.extend_from_slice(&encrypted);
        for (name, bytes) in [("valid", tagged), ("invalid", b"v10-damaged".to_vec())] {
            sqlx::query("INSERT INTO cookies VALUES(?,?,'',?,'')")
                .bind(".example.test")
                .bind(name)
                .bind(bytes)
                .execute(&pool)
                .await
                .unwrap();
        }
        pool.close().await;
        let before = std::fs::read(&cookie_file).unwrap();
        let target = tempfile::tempdir().unwrap();
        let result = cookies(temp.path().to_str().unwrap(), &id, target.path())
            .await
            .unwrap();
        assert_eq!(result["imported"], 1);
        assert_eq!(result["skipped"], 1);
        assert_eq!(std::fs::read(&cookie_file).unwrap(), before);
        let output = sqlx::sqlite::SqlitePoolOptions::new()
            .connect_with(
                sqlx::sqlite::SqliteConnectOptions::new()
                    .filename(target.path().join("Network/Cookies"))
                    .read_only(true),
            )
            .await
            .unwrap();
        let rows = sqlx::query("SELECT name,value,encrypted_value FROM cookies")
            .fetch_all(&output)
            .await
            .unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].get::<String, _>("value"), "fixture-cookie-secret");
        assert!(rows[0].get::<Vec<u8>, _>("encrypted_value").is_empty());
        output.close().await;
    }
}
