// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Persistent policy around Tauri's signed updater. No installer is run by a check/download.
use crate::commands::ApiErr;
use base64::Engine;
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const REPO: &str = "https://github.com/polkovniksyaz/noxtrail/releases/download";
const STABLE: &str =
    "https://github.com/polkovniksyaz/noxtrail/releases/latest/download/latest.json";
const MAX_PACKAGE: u64 = 512 * 1024 * 1024;
static BUSY: AtomicBool = AtomicBool::new(false);
static EXIT_HANDLED: AtomicBool = AtomicBool::new(false);
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn err(message: impl Into<String>) -> ApiErr {
    ApiErr::local(message)
}
fn parse(version: &str) -> Result<Version, ApiErr> {
    Version::parse(version).map_err(|_| err("Invalid SemVer"))
}
fn newer(candidate: &str, current: &str) -> Result<bool, ApiErr> {
    Ok(parse(candidate)?.cmp_precedence(&parse(current)?).is_gt())
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Channel {
    #[default]
    Stable,
    Beta,
    Dev,
}
impl Channel {
    fn endpoint(self) -> String {
        match self {
            Self::Stable => STABLE.into(),
            Self::Beta => format!("{REPO}/updates-beta/beta.json"),
            Self::Dev => format!("{REPO}/updates-dev/dev.json"),
        }
    }
    fn accepts(self, v: &Version) -> bool {
        if v.pre.is_empty() {
            return self == Self::Stable;
        }
        matches!(
            (self, v.pre.as_str().split('.').next().unwrap_or("")),
            (Self::Beta, "beta" | "rc") | (Self::Dev, "dev")
        )
    }
    fn of(v: &Version) -> Option<Self> {
        [Self::Stable, Self::Beta, Self::Dev]
            .into_iter()
            .find(|c| c.accepts(v))
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Preferences {
    pub channel: Channel,
    pub auto_check: bool,
    pub background_download: bool,
    pub auto_install: bool,
    pub notifications: bool,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            channel: Channel::Stable,
            auto_check: true,
            background_download: false,
            auto_install: false,
            notifications: true,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Release {
    pub version: String,
    pub channel: Channel,
    pub notes: String,
    pub date: Option<String>,
    pub size: Option<u64>,
    pub critical: bool,
    pub url: String,
    pub signature: String,
    pub manifest: String,
    pub sha256: Option<String>,
    #[serde(default)]
    pub rollback: bool,
}
impl Release {
    fn same_artifact(&self, other: &Self) -> bool {
        self.version == other.version
            && self.channel == other.channel
            && self.url == other.url
            && self.signature == other.signature
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct History {
    pub version: String,
    pub channel: Channel,
    pub installed_at: u64,
    pub previous: Option<String>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
struct Saved {
    schema: u32,
    prefs: Preferences,
    migrated: bool,
    ignored: Option<(String, Channel)>,
    remind_at: Option<u64>,
    last_check: Option<u64>,
    history: Vec<History>,
    release: Option<Release>,
    scheduled: bool,
    cache_hash: Option<String>,
    pending: Option<String>,
    installation_paused: bool,
    download_paused: bool,
    install_requested: bool,
}
struct Inner {
    saved: Saved,
    update: Option<Update>,
    stage: String,
    error: Option<String>,
    received: u64,
    total: Option<u64>,
    mbps: f64,
    eta_seconds: Option<u64>,
}
pub struct Center {
    path: PathBuf,
    inner: Mutex<Inner>,
    cancel: tokio::sync::Notify,
}
#[derive(Clone, Serialize)]
pub struct View {
    pub current: &'static str,
    pub prefs: Preferences,
    pub migrated: bool,
    pub release: Option<Release>,
    pub stage: String,
    pub error: Option<String>,
    pub last_check: Option<u64>,
    pub history: Vec<History>,
    pub scheduled: bool,
    pub notify: bool,
    pub received: u64,
    pub total: Option<u64>,
    pub mbps: f64,
    pub eta_seconds: Option<u64>,
    pub ready: bool,
    pub install_requested: bool,
    pub installation_paused: bool,
    pub download_paused: bool,
}
impl Center {
    pub fn load(config: PathBuf) -> Self {
        let path = config.join("updates");
        let mut saved: Saved = std::fs::read(path.join("state.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        // 0.1.2 could leave an immediate install request armed after its
        // preparation error. Do not unexpectedly retry that old intent on startup.
        if saved.schema == 0 && saved.pending.is_none() && saved.install_requested {
            saved.install_requested = false;
            saved.installation_paused = true;
        }
        saved.schema = 1;
        // History records observed installations, never merely a successful ShellExecute.
        if saved.pending.as_deref() == Some(env!("CARGO_PKG_VERSION")) {
            let previous = saved.history.last().map(|h| h.version.clone());
            saved.history.push(History {
                version: env!("CARGO_PKG_VERSION").into(),
                channel: Channel::of(&Version::parse(env!("CARGO_PKG_VERSION")).unwrap())
                    .unwrap_or_default(),
                installed_at: now(),
                previous,
            });
            saved.pending = None;
            saved.scheduled = false;
            saved.release = None;
            saved.cache_hash = None;
            saved.installation_paused = false;
            saved.download_paused = false;
            saved.install_requested = false;
        }
        if saved.history.is_empty() {
            saved.history.push(History {
                version: env!("CARGO_PKG_VERSION").into(),
                channel: Channel::of(&Version::parse(env!("CARGO_PKG_VERSION")).unwrap())
                    .unwrap_or_default(),
                installed_at: now(),
                previous: None,
            });
        }
        if saved.history.len() > 100 {
            saved.history.drain(..saved.history.len() - 100);
        }
        let paused = saved.installation_paused;
        let center = Self {
            path,
            inner: Mutex::new(Inner {
                saved,
                update: None,
                stage: if paused { "error" } else { "idle" }.into(),
                error: paused.then(|| {
                    "Previous installation was cancelled or failed. Retry manually.".into()
                }),
                received: 0,
                total: None,
                mbps: 0.0,
                eta_seconds: None,
            }),
            cancel: Default::default(),
        };
        if let Err(e) = center.save() {
            center.fail(e.message);
        }
        center
    }
    fn save(&self) -> Result<(), ApiErr> {
        let inner = self.inner.lock().unwrap();
        let bytes = serde_json::to_vec_pretty(&inner.saved).map_err(|e| err(e.to_string()))?;
        std::fs::create_dir_all(&self.path).map_err(|e| err(e.to_string()))?;
        let mut file =
            tempfile::NamedTempFile::new_in(&self.path).map_err(|e| err(e.to_string()))?;
        use std::io::Write;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|e| err(e.to_string()))?;
        file.persist(self.path.join("state.json"))
            .map_err(|e| err(e.to_string()))?;
        Ok(())
    }
    fn set_stage(&self, stage: &str) {
        self.inner.lock().unwrap().stage = stage.into();
    }
    fn fail(&self, message: String) {
        let mut i = self.inner.lock().unwrap();
        i.stage = "error".into();
        i.error = Some(message);
    }
    fn view(&self) -> View {
        let i = self.inner.lock().unwrap();
        let s = &i.saved;
        View {
            current: env!("CARGO_PKG_VERSION"),
            prefs: s.prefs.clone(),
            migrated: s.migrated,
            release: s.release.clone(),
            stage: i.stage.clone(),
            error: i.error.clone(),
            last_check: s.last_check,
            history: s.history.clone(),
            scheduled: s.scheduled,
            notify: should_notify(s, now()) && i.stage != "error",
            received: i.received,
            total: i.total,
            mbps: i.mbps,
            eta_seconds: i.eta_seconds,
            ready: s.cache_hash.is_some() && self.path.join("installer.exe").is_file(),
            install_requested: s.install_requested,
            installation_paused: s.installation_paused,
            download_paused: s.download_paused,
        }
    }
}
fn should_notify(s: &Saved, time: u64) -> bool {
    s.prefs.notifications
        && !s.install_requested
        && !s.scheduled
        && s.release.as_ref().is_some_and(|r| {
            !r.rollback
                && (r.critical || s.ignored.as_ref() != Some(&(r.version.clone(), r.channel)))
                && s.remind_at.is_none_or(|t| time >= t)
        })
}
struct Operation;
impl Operation {
    fn begin() -> Result<Self, ApiErr> {
        BUSY.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .map_err(|_| err("An update operation is already in progress"))?;
        Ok(Self)
    }
}
impl Drop for Operation {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::SeqCst);
        crate::update::set_installing(false);
    }
}

#[tauri::command]
pub fn update_center(app: AppHandle) -> View {
    app.state::<Center>().view()
}
#[tauri::command]
pub fn update_preferences(
    app: AppHandle,
    prefs: Preferences,
    beta_consent: bool,
    legacy: Option<String>,
) -> Result<View, ApiErr> {
    if BUSY.load(Ordering::SeqCst) {
        return Err(err("Wait for the current update operation"));
    }
    let c = app.state::<Center>();
    {
        let mut i = c.inner.lock().unwrap();
        if prefs.channel != Channel::Stable
            && prefs.channel != i.saved.prefs.channel
            && !beta_consent
        {
            return Err(err("Beta participation requires explicit consent"));
        }
        let changed = i.saved.prefs.channel != prefs.channel;
        if prefs.auto_install && !i.saved.prefs.auto_install {
            i.saved.installation_paused = false;
        }
        if prefs.background_download && !i.saved.prefs.background_download {
            i.saved.download_paused = false;
        }
        if !i.saved.migrated && legacy.as_deref() == Some("off") {
            i.saved.prefs = Preferences {
                auto_check: false,
                ..prefs
            };
        } else {
            i.saved.prefs = prefs;
        }
        i.saved.migrated = true;
        if changed {
            i.saved.installation_paused = false;
            i.saved.download_paused = false;
            i.saved.install_requested = false;
            i.saved.release = None;
            i.saved.cache_hash = None;
            i.saved.scheduled = false;
            i.saved.remind_at = None;
            i.saved.last_check = None;
            i.update = None;
            i.stage = if i.saved.prefs.channel == Channel::Stable
                && !parse(env!("CARGO_PKG_VERSION"))?.pre.is_empty()
            {
                "waiting_stable"
            } else {
                "idle"
            }
            .into();
            i.error = None;
        }
    }
    c.save()?;
    Ok(c.view())
}

fn own_artifact(url: &str, version: &str) -> bool {
    let expected = [
        format!("{REPO}/v{version}/Noxtrail_{version}_x64-setup.exe"),
        format!("{REPO}/v{version}/Noxtrail_{version}_x64-user-setup.exe"),
    ];
    expected.iter().any(|e| url == e)
}
fn manifest_for(version: &str) -> String {
    format!("{REPO}/v{version}/version.json")
}
fn validate(update: &Update, source: Channel, endpoint: String) -> Result<Release, ApiErr> {
    let version = parse(&update.version)?;
    if !source.accepts(&version) || !own_artifact(update.download_url.as_str(), &update.version) {
        return Err(err("Update source, version or channel mismatch"));
    }
    if let Some(channel) = update.raw_json.get("channel") {
        if channel != &serde_json::to_value(source).unwrap() {
            return Err(err("Manifest channel mismatch"));
        }
    }
    let platform = update.raw_json["platforms"]
        .get(&update.target)
        .or_else(|| update.raw_json["platforms"].get("windows-x86_64"));
    let size = platform.and_then(|p| p["size"].as_u64());
    if size.is_some_and(|n| n == 0 || n > MAX_PACKAGE) {
        return Err(err("Invalid update size"));
    }
    let sha256 = platform
        .and_then(|p| p["sha256"].as_str())
        .map(str::to_owned);
    if sha256
        .as_ref()
        .is_some_and(|h| h.len() != 64 || !h.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err(err("Invalid update checksum"));
    }
    Ok(Release {
        version: update.version.clone(),
        channel: source,
        notes: update.body.clone().unwrap_or_default(),
        date: update.raw_json["pub_date"].as_str().map(str::to_owned),
        size,
        critical: update.raw_json["critical"].as_bool().unwrap_or(false),
        url: update.download_url.to_string(),
        signature: update.signature.clone(),
        manifest: endpoint,
        sha256,
        rollback: false,
    })
}
fn scope() -> Option<&'static str> {
    #[cfg(windows)]
    {
        use winreg::{
            enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
            RegKey,
        };
        let parent = std::env::current_exe().ok()?.parent()?.to_path_buf();
        for (root, mode) in [
            (HKEY_CURRENT_USER, "/CurrentUser"),
            (HKEY_LOCAL_MACHINE, "/AllUsers"),
        ] {
            if let Ok(key) = RegKey::predef(root)
                .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Noxtrail")
            {
                if key
                    .get_value::<String, _>("InstallLocation")
                    .ok()
                    .is_some_and(|v| PathBuf::from(v.trim_matches('"')) == parent)
                {
                    return Some(mode);
                }
            }
        }
    }
    None
}
async fn fetch(
    app: &AppHandle,
    channel: Channel,
    endpoint: String,
) -> Result<(Update, Release), ApiErr> {
    let build = |target: &str| -> Result<tauri_plugin_updater::Updater, ApiErr> {
        let mut b = app
            .updater_builder()
            .target(target)
            .timeout(Duration::from_secs(30))
            .version_comparator(|_, _| true)
            .configure_client(|client| client.https_only(true))
            .endpoints(vec![endpoint
                .parse()
                .map_err(|_| err("Invalid built-in update endpoint"))?])
            .map_err(|e| err(e.to_string()))?;
        if let Some(scope) = scope() {
            b = b.installer_arg(scope);
        }
        if let Some(parent) = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|p| p.to_owned()))
        {
            b = b.installer_arg(format!("/D={}", parent.display()));
        }
        b.build().map_err(|e| err(e.to_string()))
    };
    let mut update = build("windows-x86_64")?
        .check()
        .await
        .map_err(|e| err(e.to_string()))?
        .ok_or_else(|| err("No update manifest published"))?;
    if scope() == Some("/CurrentUser")
        && update.raw_json["platforms"]
            .get("windows-x86_64-user")
            .is_some()
    {
        update = build("windows-x86_64-user")?
            .check()
            .await
            .map_err(|e| err(e.to_string()))?
            .ok_or_else(|| err("Per-user manifest missing"))?;
    }
    update.timeout = Some(Duration::from_secs(1800));
    let mut release = validate(&update, channel, endpoint)?;
    if release.notes
        == format!(
            "https://github.com/polkovniksyaz/noxtrail/releases/tag/v{}",
            release.version
        )
    {
        // Legacy manifests linked to release notes instead of embedding them.
        if let Ok(client) = reqwest::Client::builder()
            .https_only(true)
            .timeout(Duration::from_secs(12))
            .user_agent("Noxtrail Update Center")
            .build()
        {
            if let Ok(response) = client
                .get(format!(
                    "https://api.github.com/repos/polkovniksyaz/noxtrail/releases/tags/v{}",
                    release.version
                ))
                .send()
                .await
            {
                if response.status().is_success() {
                    if let Ok(body) = response.json::<serde_json::Value>().await {
                        if let Some(notes) = body["body"].as_str() {
                            release.notes = notes.chars().take(64000).collect();
                        }
                        if let Some(assets) = body["assets"].as_array() {
                            release.size = assets
                                .iter()
                                .find(|a| a["browser_download_url"] == release.url)
                                .and_then(|a| a["size"].as_u64())
                                .filter(|n| *n > 0 && *n <= MAX_PACKAGE);
                        }
                    }
                }
            }
        }
    }
    Ok((update, release))
}
async fn check(app: &AppHandle) -> Result<(), ApiErr> {
    let c = app.state::<Center>();
    c.set_stage("checking");
    let channel = c.inner.lock().unwrap().saved.prefs.channel;
    let mut candidates = Vec::new();
    let mut failures = Vec::new();
    for source in if channel == Channel::Stable {
        vec![Channel::Stable]
    } else {
        vec![channel, Channel::Stable]
    } {
        match fetch(app, source, source.endpoint()).await {
            Ok(pair) => candidates.push(pair),
            Err(e) => failures.push(e.message),
        }
    }
    let current = parse(env!("CARGO_PKG_VERSION"))?;
    candidates.sort_by(|a, b| {
        parse(&a.1.version)
            .unwrap()
            .cmp_precedence(&parse(&b.1.version).unwrap())
    });
    let selected = candidates.pop();
    {
        let mut i = c.inner.lock().unwrap();
        i.saved.last_check = Some(now());
        i.error = None;
        if let Some((update, release)) = selected {
            // A missing selected beta feed is an error, even if stable is reachable.
            if !failures.is_empty()
                && channel != Channel::Stable
                && !newer(&release.version, env!("CARGO_PKG_VERSION"))?
            {
                i.stage = "error".into();
                i.error = Some(failures.join("; "));
            } else if newer(&release.version, env!("CARGO_PKG_VERSION"))? {
                if !i
                    .saved
                    .release
                    .as_ref()
                    .is_some_and(|old| old.same_artifact(&release))
                {
                    i.saved.cache_hash = None;
                    i.saved.remind_at = None;
                    i.saved.scheduled = false;
                    i.saved.installation_paused = false;
                    i.saved.download_paused = false;
                    i.saved.install_requested = false;
                }
                if release.critical && i.saved.release.as_ref().is_some_and(|old| !old.critical) {
                    i.saved.remind_at = None;
                }
                i.saved.release = Some(release);
                i.update = Some(update);
                i.stage = if i.saved.cache_hash.is_some() {
                    "ready"
                } else {
                    "available"
                }
                .into();
            } else {
                i.saved.release = None;
                i.saved.install_requested = false;
                i.saved.cache_hash = None;
                i.saved.scheduled = false;
                i.update = None;
                i.stage = if channel == Channel::Stable && !current.pre.is_empty() {
                    "waiting_stable"
                } else {
                    "current"
                }
                .into();
            }
        } else {
            i.stage = "error".into();
            i.error = Some(failures.join("; "));
        }
    }
    c.save()
}
fn verify(bytes: &[u8], r: &Release) -> Result<String, ApiErr> {
    if bytes.is_empty()
        || bytes.len() as u64 > MAX_PACKAGE
        || r.size.is_some_and(|s| s != bytes.len() as u64)
    {
        return Err(err("Update size mismatch"));
    }
    let decode = |s: &str| -> Result<String, ApiErr> {
        String::from_utf8(
            base64::engine::general_purpose::STANDARD
                .decode(s)
                .map_err(|_| err("Malformed signature"))?,
        )
        .map_err(|_| err("Malformed signature"))
    };
    let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let key = minisign_verify::PublicKey::decode(&decode(
        conf["plugins"]["updater"]["pubkey"].as_str().unwrap(),
    )?)
    .map_err(|_| err("Invalid public key"))?;
    let sig = minisign_verify::Signature::decode(&decode(&r.signature)?)
        .map_err(|_| err("Invalid update signature"))?;
    key.verify(bytes, &sig, true)
        .map_err(|_| err("Invalid update signature"))?;
    let signed = sig
        .trusted_comment()
        .split('\t')
        .find_map(|s| s.strip_prefix("version:"))
        .ok_or_else(|| err("Missing signed version"))?;
    if parse(signed)? != parse(&r.version)?
        || Channel::of(&parse(signed)?) != Some(r.channel)
        || !own_artifact(&r.url, &r.version)
    {
        return Err(err("Signed version/channel mismatch"));
    }
    let hash = format!("{:x}", Sha256::digest(bytes));
    if r.sha256
        .as_ref()
        .is_some_and(|h| !h.eq_ignore_ascii_case(&hash))
    {
        return Err(err("Update checksum mismatch"));
    }
    Ok(hash)
}
async fn materialize(app: &AppHandle) -> Result<(Update, Release), ApiErr> {
    let c = app.state::<Center>();
    let (release, update) = {
        let i = c.inner.lock().unwrap();
        (
            i.saved
                .release
                .clone()
                .ok_or_else(|| err("Check for an update first"))?,
            i.update.clone(),
        )
    };
    if let Some(u) = update {
        return Ok((u, release));
    }
    let valid_endpoint = release.manifest == release.channel.endpoint()
        || release.manifest == manifest_for(&release.version)
        || (release.channel == Channel::Stable
            && release.manifest == format!("{REPO}/v{}/latest.json", release.version));
    if !valid_endpoint {
        return Err(err("Untrusted persisted manifest URL"));
    }
    let (u, fresh) = fetch(app, release.channel, release.manifest.clone()).await?;
    if fresh.version != release.version
        || fresh.signature != release.signature
        || fresh.url != release.url
    {
        return Err(err("The release changed; check for updates again"));
    }
    c.inner.lock().unwrap().update = Some(u.clone());
    Ok((u, release))
}
async fn download(app: &AppHandle) -> Result<(), ApiErr> {
    let (update, release) = materialize(app).await?;
    let c = app.state::<Center>();
    if c.inner.lock().unwrap().saved.cache_hash.is_some() {
        let cached = std::fs::read(c.path.join("installer.exe"))
            .map_err(|e| err(e.to_string()))
            .and_then(|b| verify(&b, &release));
        match cached {
            Ok(_) => {
                c.inner.lock().unwrap().saved.download_paused = false;
                c.set_stage("ready");
                c.save()?;
                return Ok(());
            }
            Err(e) => {
                c.inner.lock().unwrap().saved.cache_hash = None;
                c.save()?;
                return Err(e);
            }
        }
    }
    {
        let mut i = c.inner.lock().unwrap();
        i.stage = "downloading".into();
        i.received = 0;
        i.total = release.size;
        i.error = None;
    }
    let mut time = std::time::Instant::now();
    let mut measured = 0;
    let bytes = tokio::select! {
        result=update.download(|chunk,total| {let mut i=c.inner.lock().unwrap();i.received+=chunk as u64;i.total=total.or(release.size);let elapsed=time.elapsed().as_secs_f64();if elapsed>=0.3{let rate=(i.received-measured)as f64/elapsed;i.mbps=rate*8.0/1_000_000.0;i.eta_seconds=i.total.filter(|_|rate>0.0).map(|t|((t.saturating_sub(i.received))as f64/rate).ceil()as u64);time=std::time::Instant::now();measured=i.received;}},||c.set_stage("verifying"))=>result.map_err(|e|err(e.to_string()))?,
        _=c.cancel.notified()=>{c.set_stage("available");return Ok(())}
    };
    let hash = verify(&bytes, &release)?;
    std::fs::create_dir_all(&c.path).map_err(|e| err(e.to_string()))?;
    use std::io::Write;
    let mut f = tempfile::NamedTempFile::new_in(&c.path).map_err(|e| err(e.to_string()))?;
    f.write_all(&bytes)
        .and_then(|_| f.as_file().sync_all())
        .map_err(|e| err(e.to_string()))?;
    f.persist(c.path.join("installer.exe"))
        .map_err(|e| err(e.to_string()))?;
    {
        let mut i = c.inner.lock().unwrap();
        i.saved.cache_hash = Some(hash);
        i.saved.download_paused = false;
        i.stage = "ready".into();
        i.mbps = 0.0;
        i.eta_seconds = None;
    }
    c.save()
}
async fn install(app: &AppHandle) -> Result<(), ApiErr> {
    let result = install_inner(app).await;
    if let Err(e) = &result {
        let c = app.state::<Center>();
        if e.code.as_deref() == Some("profiles_open") {
            c.set_stage("waiting_profiles");
        } else {
            {
                let mut i = c.inner.lock().unwrap();
                i.saved.pending = None;
                i.saved.install_requested = false;
                i.saved.scheduled = false;
                i.saved.installation_paused = true;
            }
            c.save()?;
        }
    }
    result
}
async fn install_inner(app: &AppHandle) -> Result<(), ApiErr> {
    download(app).await?;
    let c = app.state::<Center>();
    if c.inner.lock().unwrap().saved.cache_hash.is_none() {
        return Ok(());
    }
    if let Err(e) = crate::update::require_idle().await {
        c.set_stage("waiting_profiles");
        return Err(e);
    }
    let (update, r) = materialize(app).await?;
    if !r.rollback && !newer(&r.version, env!("CARGO_PKG_VERSION"))? {
        return Err(err("Automatic downgrade is forbidden"));
    }
    let bytes = std::fs::read(c.path.join("installer.exe")).map_err(|e| err(e.to_string()))?;
    c.set_stage("verifying");
    let hash = verify(&bytes, &r)?;
    if c.inner.lock().unwrap().saved.cache_hash.as_deref() != Some(&hash) {
        return Err(err("Cached installer integrity mismatch"));
    }
    let agent_file = crate::agent::agent_binary().ok_or_else(|| err("Agent executable missing"))?;
    c.set_stage("preparing");
    let entered_installer = AtomicBool::new(false);
    let result = crate::update::with_stopped_idle_agent(
        &crate::agent::ipc_endpoint(),
        Some(&agent_file),
        scope() == Some("/AllUsers"),
        || {
            entered_installer.store(true, Ordering::SeqCst);
            {
                let mut i = c.inner.lock().unwrap();
                i.saved.pending = Some(r.version.clone());
                i.saved.install_requested = false;
                i.stage = "installing".into();
            }
            c.save()?;
            update.install(bytes).map_err(|e| err(e.to_string()))
        },
    )
    .await;
    // The barrier has been released before recovery. UAC cancellation or a
    // failed save/installer launch must leave a usable local agent behind.
    if result.is_err()
        && (entered_installer.load(Ordering::SeqCst)
            || result.as_ref().err().is_some_and(|e| {
                e.code
                    .as_deref()
                    .is_some_and(|code| code.starts_with("update_files_"))
            }))
    {
        let _ = crate::agent::ensure_running().await;
    }
    result
}

#[tauri::command]
pub async fn update_action(
    app: AppHandle,
    action: String,
    version: Option<String>,
    confirmed: Option<bool>,
) -> Result<View, ApiErr> {
    let c = app.state::<Center>();
    if action == "cancel" {
        {
            let mut i = c.inner.lock().unwrap();
            i.saved.install_requested = false;
            i.saved.scheduled = false;
            i.saved.installation_paused = true;
            i.saved.download_paused = true;
        }
        c.save()?;
        c.cancel.notify_waiters();
        return Ok(c.view());
    }
    // Notification preferences must remain usable while the package downloads.
    if matches!(action.as_str(), "skip" | "later" | "unschedule") {
        {
            let mut i = c.inner.lock().unwrap();
            match action.as_str() {
                "skip" => {
                    if let Some(r) = &i.saved.release {
                        i.saved.ignored = Some((r.version.clone(), r.channel));
                    }
                }
                "later" => i.saved.remind_at = Some(now() + 86400),
                _ => {
                    i.saved.scheduled = false;
                    i.saved.install_requested = false;
                    i.saved.installation_paused = true;
                }
            }
        }
        c.save()?;
        return Ok(c.view());
    }
    if BUSY.load(Ordering::SeqCst) && matches!(action.as_str(), "install" | "exit") {
        {
            let mut i = c.inner.lock().unwrap();
            if !matches!(i.stage.as_str(), "downloading" | "verifying") {
                return Err(err("Wait for the current update operation"));
            }
            i.saved.install_requested = action == "install";
            i.saved.scheduled = action == "exit";
            i.saved.installation_paused = false;
        }
        c.save()?;
        return Ok(c.view());
    }
    let _operation = Operation::begin()?;
    if matches!(action.as_str(), "download" | "install" | "exit") {
        c.inner.lock().unwrap().saved.download_paused = false;
    }
    if action == "install" {
        {
            let mut i = c.inner.lock().unwrap();
            i.saved.install_requested = true;
            i.saved.scheduled = false;
            i.saved.installation_paused = false;
        }
        c.save()?;
    }
    let result=async {match action.as_str(){
        "check"=>check(&app).await?, "download"=>download(&app).await?, "install"=>install(&app).await?,
        "exit"=>{{let mut i=c.inner.lock().unwrap();i.saved.scheduled=true;i.saved.install_requested=false;i.saved.installation_paused=false;}c.save()?;download(&app).await?;},
        "rollback"=>{
            if app.state::<crate::encrypted_storage::Storage>().active {return Err(err("Disable encrypted storage and restart Noxtrail before selecting an older version"));}
            if confirmed!=Some(true){return Err(err("Rollback requires confirmation and a user data backup"))}
            let version=version.ok_or_else(||err("Choose an earlier signed version"))?;let v=parse(&version)?;
            if !v.cmp_precedence(&parse(env!("CARGO_PKG_VERSION"))?).is_lt(){return Err(err("Choose an earlier version"))}
            if v.cmp_precedence(&parse("0.1.1")?).is_lt(){return Err(err("Rollback installers before 0.1.1 do not support safe custom-directory updates"))}
            let channel=Channel::of(&v).ok_or_else(||err("Unknown release channel"))?;
            let endpoint=manifest_for(&version);
            let (update,mut release)=match fetch(&app,channel,endpoint).await {
                Ok(pair)=>pair,
                Err(_) if channel==Channel::Stable=>fetch(&app,channel,format!("{REPO}/v{version}/latest.json")).await?,
                Err(e)=>return Err(e),
            };
            if release.version!=version{return Err(err("Rollback version mismatch"))}release.rollback=true;
            {let mut i=c.inner.lock().unwrap();i.saved.release=Some(release);i.saved.cache_hash=None;i.saved.scheduled=false;i.saved.installation_paused=false;i.update=Some(update);i.stage="available".into();i.error=None;}c.save()?;
        },_=>return Err(err("Unknown update action"))
    }Ok::<(),ApiErr>(())}.await;
    if let Err(e) = result {
        if e.code.as_deref() != Some("profiles_open") {
            c.fail(e.message.clone());
        }
        return Err(e);
    }
    Ok(c.view())
}
#[tauri::command]
pub async fn update_tick(app: AppHandle) -> Result<View, ApiErr> {
    if BUSY.load(Ordering::SeqCst) {
        return Ok(app.state::<Center>().view());
    }
    let _operation = Operation::begin()?;
    let c = app.state::<Center>();
    let state = c.view();
    let result = async {
        if !state.release.as_ref().is_some_and(|r| r.rollback)
            && state.prefs.auto_check
            && state
                .last_check
                .is_none_or(|t| now().saturating_sub(t) >= 21600)
        {
            check(&app).await?;
        }
        let v = c.view();
        let requested = c.inner.lock().unwrap().saved.install_requested;
        if (v.release.as_ref().is_some_and(|r| !r.rollback) || requested) && v.stage != "error" {
            if v.prefs.background_download
                && !v.ready
                && !c.inner.lock().unwrap().saved.download_paused
            {
                download(&app).await?;
            }
            if (v.prefs.auto_install || c.inner.lock().unwrap().saved.install_requested)
                && !v.scheduled
                && !c.inner.lock().unwrap().saved.installation_paused
            {
                if crate::update::require_idle().await.is_ok() {
                    install(&app).await?;
                } else {
                    c.set_stage("waiting_profiles");
                }
            }
        }
        Ok::<(), ApiErr>(())
    }
    .await;
    if let Err(e) = result {
        c.fail(e.message);
    }
    Ok(c.view())
}
/// No focus-stealing popups: the UI asks only while focused; native idle is authoritative.
#[tauri::command]
pub async fn update_can_notify(app: AppHandle) -> bool {
    app.get_webview_window("main")
        .is_some_and(|w| w.is_focused().unwrap_or(false))
        && crate::update::require_idle().await.is_ok()
}
#[tauri::command]
pub async fn update_release_history() -> Result<Vec<String>, ApiErr> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(20))
        .user_agent("Noxtrail Update Center")
        .build()
        .map_err(|e| err(e.to_string()))?;
    let response: serde_json::Value = client
        .get("https://api.github.com/repos/polkovniksyaz/noxtrail/releases?per_page=100")
        .send()
        .await
        .map_err(|e| err(e.to_string()))?
        .error_for_status()
        .map_err(|e| err(e.to_string()))?
        .json()
        .await
        .map_err(|e| err(e.to_string()))?;
    let current = parse(env!("CARGO_PKG_VERSION"))?;
    let mut versions: Vec<Version> = response
        .as_array()
        .ok_or_else(|| err("Invalid release list"))?
        .iter()
        .filter(|r| r["draft"] != true)
        .filter_map(|r| {
            let tag = r["tag_name"].as_str()?;
            let v = Version::parse(tag.strip_prefix('v')?).ok()?;
            // Legacy signed stable releases use latest.json as their versioned manifest.
            (v.cmp_precedence(&current).is_lt()
                && !v.cmp_precedence(&Version::new(0, 1, 1)).is_lt()
                && Channel::of(&v).is_some()
                && r["assets"]
                    .as_array()?
                    .iter()
                    .any(|a| a["name"] == "version.json" || a["name"] == "latest.json"))
            .then_some(v)
        })
        .collect();
    versions.sort_by(Version::cmp_precedence);
    versions.reverse();
    versions.dedup();
    Ok(versions.into_iter().map(|v| v.to_string()).collect())
}
pub fn exit_requested(app: &AppHandle, api: &tauri::ExitRequestApi) {
    let scheduled = app.state::<Center>().view().scheduled;
    if scheduled
        && !app.state::<crate::app_lock::AppLock>().is_locked()
        && !EXIT_HANDLED.swap(true, Ordering::SeqCst)
        && !BUSY.load(Ordering::SeqCst)
    {
        api.prevent_exit();
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            // Closing with active sessions keeps the queued update for a later exit.
            if crate::update::require_idle().await.is_ok() {
                let _ = update_action(app.clone(), "install".into(), None, None).await;
            }
            app.exit(0);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn semver_channels_and_stable_priority() {
        let versions = ["0.1.3-dev.1", "0.1.3-beta.1", "0.1.3-rc.1", "0.1.3"];
        assert!(parse(versions[1]).unwrap() < parse(versions[2]).unwrap());
        assert!(parse(versions[2]).unwrap() < parse(versions[3]).unwrap());
        for (channel, v) in [
            (Channel::Dev, versions[0]),
            (Channel::Beta, versions[1]),
            (Channel::Beta, versions[2]),
            (Channel::Stable, versions[3]),
        ] {
            assert!(channel.accepts(&parse(v).unwrap()));
            for other in [Channel::Stable, Channel::Beta, Channel::Dev] {
                if other != channel {
                    assert!(!other.accepts(&parse(v).unwrap()));
                }
            }
        }
        assert!(parse("0.1.10").unwrap() > parse("0.1.9").unwrap());
    }
    fn release() -> Release {
        Release {
            version: "0.1.2".into(),
            channel: Channel::Stable,
            notes: String::new(),
            date: None,
            size: None,
            critical: false,
            url: format!("{REPO}/v0.1.2/Noxtrail_0.1.2_x64-setup.exe"),
            signature: String::new(),
            manifest: STABLE.into(),
            sha256: None,
            rollback: false,
        }
    }
    #[test]
    fn ignored_version_does_not_hide_next_or_critical() {
        let mut s = Saved {
            release: Some(release()),
            ..Saved::default()
        };
        assert!(should_notify(&s, 1));
        s.ignored = Some(("0.1.2".into(), Channel::Stable));
        assert!(!should_notify(&s, 1));
        s.release.as_mut().unwrap().version = "0.1.3".into();
        assert!(should_notify(&s, 1));
        s.release.as_mut().unwrap().version = "0.1.2".into();
        s.release.as_mut().unwrap().critical = true;
        assert!(should_notify(&s, 1));
        s.remind_at = Some(100);
        assert!(!should_notify(&s, 99));
        assert!(should_notify(&s, 100));
        s.prefs.notifications = false;
        assert!(!should_notify(&s, 101));
    }
    #[test]
    fn persistence_and_legacy_defaults() {
        let temp = tempfile::tempdir().unwrap();
        let c = Center::load(temp.path().into());
        {
            let mut i = c.inner.lock().unwrap();
            i.saved.prefs.channel = Channel::Dev;
            i.saved.prefs.background_download = true;
            i.saved.ignored = Some(("0.1.2-dev.1".into(), Channel::Dev));
            i.saved.remind_at = Some(123);
            i.saved.last_check = Some(111);
            i.saved.scheduled = true;
        }
        c.save().unwrap();
        let restored = Center::load(temp.path().into());
        assert_eq!(restored.view().prefs.channel, Channel::Dev);
        assert!(restored.view().scheduled);
        assert_eq!(restored.view().last_check, Some(111));
        assert_eq!(restored.inner.lock().unwrap().saved.remind_at, Some(123));
        assert!(!Preferences::default().auto_install);
    }
    #[test]
    fn cancelled_install_is_not_retried_after_restart() {
        let temp = tempfile::tempdir().unwrap();
        let center = Center::load(temp.path().into());
        {
            let mut inner = center.inner.lock().unwrap();
            inner.saved.installation_paused = true;
            inner.saved.prefs.auto_install = true;
            inner.saved.release = Some(release());
        }
        center.save().unwrap();
        let restored = Center::load(temp.path().into());
        assert!(restored.inner.lock().unwrap().saved.installation_paused);
        assert_eq!(restored.view().stage, "error");
        let mut metadata_edit = release();
        metadata_edit.notes = "Edited release notes".into();
        assert!(release().same_artifact(&metadata_edit));
        metadata_edit.signature = "different signature".into();
        assert!(!release().same_artifact(&metadata_edit));
    }
    #[test]
    fn explicit_install_request_and_download_pause_survive_restart() {
        let temp = tempfile::tempdir().unwrap();
        let center = Center::load(temp.path().into());
        {
            let mut i = center.inner.lock().unwrap();
            i.saved.release = Some(release());
            i.saved.install_requested = true;
            i.saved.download_paused = true;
        }
        center.save().unwrap();
        let restored = Center::load(temp.path().into());
        assert!(restored.view().install_requested);
        assert!(restored.view().download_paused);
        assert!(!restored.view().notify);
    }
    #[test]
    fn legacy_failed_request_does_not_retry_on_startup() {
        let temp = tempfile::tempdir().unwrap();
        let center = Center::load(temp.path().into());
        {
            let mut i = center.inner.lock().unwrap();
            i.saved.schema = 0;
            i.saved.release = Some(release());
            i.saved.install_requested = true;
            i.saved.pending = None;
        }
        center.save().unwrap();
        let restored = Center::load(temp.path().into());
        assert!(!restored.view().install_requested);
        assert!(restored.view().installation_paused);
        assert_eq!(restored.inner.lock().unwrap().saved.schema, 1);
    }
    #[test]
    fn strict_origin_and_exact_version() {
        let r = release();
        assert!(own_artifact(&r.url, &r.version));
        for u in [
            r.url.replace("https:", "http:"),
            format!("{}?x=1", r.url),
            r.url.replace("github.com", "github.com.evil.test"),
            r.url.replace("v0.1.2/", "v0.1.1/"),
        ] {
            assert!(!own_artifact(&u, &r.version));
        }
    }
    #[test]
    fn invalid_signatures_fail_closed() {
        let mut r = release();
        assert!(verify(b"installer", &r).is_err());
        r.size = Some(1);
        assert!(verify(b"installer", &r).is_err());
    }
    #[test]
    fn version_transition_matrix() {
        for (installed, remote, newer) in [
            ("0.1.1", "0.1.2", true),
            ("0.1.2", "0.1.3-beta.1", true),
            ("0.1.3-beta.1", "0.1.3-beta.2", true),
            ("0.1.3-beta.2", "0.1.2", false),
            ("0.1.3-beta.2", "0.1.3", true),
            ("0.1.3", "0.1.3-rc.2", false),
            ("0.1.1-preview.1", "0.1.1", true),
            ("0.1.10", "0.1.9", false),
        ] {
            assert_eq!(
                super::newer(remote, installed).unwrap(),
                newer,
                "{installed} -> {remote}"
            );
        }
    }
    #[test]
    fn build_metadata_does_not_change_update_precedence() {
        for (installed, offered) in [
            ("0.1.2+1", "0.1.2+2"),
            ("0.1.2", "0.1.2+sha.9"),
            ("0.1.3-beta.1+a", "0.1.3-beta.1+b"),
        ] {
            assert!(!newer(offered, installed).unwrap());
            assert!(!newer(installed, offered).unwrap());
        }
        assert!(newer("0.1.3+old", "0.1.3-rc.9+new").unwrap());
    }
    #[test]
    fn pending_install_is_recorded_only_after_observed_version() {
        let temp = tempfile::tempdir().unwrap();
        let c = Center::load(temp.path().into());
        c.inner.lock().unwrap().saved.pending = Some("99.0.0".into());
        c.save().unwrap();
        let c = Center::load(temp.path().into());
        assert_eq!(c.view().history.len(), 1);
        c.inner.lock().unwrap().saved.pending = Some(env!("CARGO_PKG_VERSION").into());
        c.save().unwrap();
        let c = Center::load(temp.path().into());
        assert_eq!(c.view().history.len(), 2);
        assert!(c.inner.lock().unwrap().saved.pending.is_none());
    }
    #[test]
    #[ignore = "requires NOXTRAIL_TEST_UPDATER_DIR; verifies bytes only, never installs"]
    fn signed_cache_rejects_tampering_and_channel_changes() {
        let dir = PathBuf::from(std::env::var("NOXTRAIL_TEST_UPDATER_DIR").unwrap());
        let feed: serde_json::Value =
            serde_json::from_slice(&std::fs::read(dir.join("latest.json")).unwrap()).unwrap();
        let version = feed["version"].as_str().unwrap();
        for asset in feed["platforms"].as_object().unwrap().values() {
            let mut r = release();
            r.version = version.into();
            r.signature = asset["signature"].as_str().unwrap().into();
            r.url = asset["url"].as_str().unwrap().into();
            let mut bytes = std::fs::read(dir.join(r.url.rsplit('/').next().unwrap())).unwrap();
            let hash = verify(&bytes, &r).unwrap();
            r.sha256 = Some(hash);
            assert!(verify(&bytes, &r).is_ok());
            bytes[100] ^= 1;
            assert!(verify(&bytes, &r).is_err());
            bytes[100] ^= 1;
            r.channel = Channel::Beta;
            assert!(verify(&bytes, &r).is_err());
            r.channel = Channel::Stable;
            r.version = "99.0.0".into();
            assert!(verify(&bytes, &r).is_err());
        }
    }
    #[tokio::test]
    async fn offline_and_interrupted_download_fail_without_installation() {
        use std::{
            io::{Read, Write},
            net::TcpListener,
        };
        use tauri::test::{mock_builder, mock_context, noop_assets};
        for interrupted in [false, true] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = if interrupted {
                Some(std::thread::spawn(move || {
                    for n in 0..2 {
                        let (mut stream, _) = listener.accept().unwrap();
                        let mut request = [0; 4096];
                        let _ = stream.read(&mut request);
                        if n == 0 {
                            let body=serde_json::json!({"version":"99.0.0","platforms":{"windows-x86_64":{"url":format!("http://{address}/installer"),"signature":"invalid"}}}).to_string();
                            write!(stream,"HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body).unwrap();
                        } else {
                            stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100000\r\nConnection: close\r\n\r\npartial").unwrap();
                        }
                    }
                }))
            } else {
                drop(listener);
                None
            };
            let mut context = mock_context(noop_assets());
            let mut config: serde_json::Value =
                serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
            config["plugins"]["updater"]["dangerousInsecureTransportProtocol"] =
                serde_json::json!(true);
            config["plugins"]["updater"]["endpoints"] =
                serde_json::json!([format!("http://{address}/feed")]);
            context
                .config_mut()
                .plugins
                .0
                .insert("updater".into(), config["plugins"]["updater"].clone());
            let app = mock_builder()
                .plugin(tauri_plugin_updater::Builder::new().build())
                .build(context)
                .unwrap();
            let updater = app
                .updater_builder()
                .target("windows-x86_64")
                .executable_path("test/noxtrail-desktop.exe")
                .no_proxy()
                .timeout(Duration::from_secs(3))
                .build()
                .unwrap();
            let result = updater.check().await;
            if interrupted {
                assert!(result
                    .unwrap()
                    .unwrap()
                    .download(|_, _| {}, || {})
                    .await
                    .is_err());
            } else {
                assert!(result.is_err());
            }
            if let Some(server) = server {
                server.join().unwrap();
            }
        }
    }
}
