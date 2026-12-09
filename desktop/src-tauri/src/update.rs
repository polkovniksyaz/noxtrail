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
    let status: serde_json::Value = crate::agent::call("status", serde_json::json!({}))
        .await
        .map_err(ApiErr::from)?;
    if !idle(&status) {
        let mut e = error("Close running profiles and wait for pending launches or core installation before updating Noxtrail");
        e.code = Some("profiles_open".into());
        return Err(e);
    }
    Ok(())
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
        let feed: serde_json::Value = serde_json::from_slice(
            &std::fs::read(std::path::Path::new(&directory).join("latest.json")).unwrap(),
        )
        .unwrap();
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
        let mut clients = vec![env!("CARGO_PKG_VERSION"), "0.0.9", "9.0.0", "0.1.1", "0.1.1-preview.1"];
        if env!("CARGO_PKG_VERSION") != "0.1.0" {
            clients.push("0.1.0");
        }
        for current in clients {
            let mut context = mock_context(noop_assets());
            context.package_info_mut().version = current.parse().unwrap();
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
        let original: serde_json::Value = serde_json::from_slice(
            &std::fs::read(Path::new(&directory).join("latest.json")).unwrap(),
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
                let (prefix, patch) = version.rsplit_once('.').unwrap();
                manifest["version"] =
                    json!(format!("{prefix}.{}", patch.parse::<u64>().unwrap() + 1));
            }
            let mut bytes = artifact.clone();
            if bad_bytes {
                bytes[0] ^= 1;
            }
            let expects_update = semver::Version::parse(current).unwrap().cmp_precedence(&semver::Version::parse(version).unwrap()).is_lt();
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
