// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz

//! Import just our MCP entry; preserve the rest of Codex's TOML and comments.
use std::path::{Path, PathBuf};
use toml_edit::{value, Array, DocumentMut, Item, Table};
use crate::commands::ApiErr;

pub fn path() -> PathBuf {
    let home = std::env::var_os("CODEX_HOME").filter(|value| !value.is_empty()).map(PathBuf::from)
        .unwrap_or_else(|| {
            let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
            PathBuf::from(std::env::var_os(var).unwrap_or_default()).join(".codex")
        });
    home.join("config.toml")
}

fn read(path: &Path) -> Result<String, ApiErr> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(ApiErr::local(format!("Could not read {}: {e}", path.display()))),
    }
}

fn parse(text: &str) -> Result<DocumentMut, ApiErr> {
    text.parse().map_err(|_| ApiErr::local("Codex config.toml is not valid TOML. It was left unchanged."))
}

pub fn status(path: &Path, agent: Option<&Path>) -> (bool, bool) {
    let Ok(doc) = read(path).and_then(|text| parse(&text)) else { return (false, false); };
    let Some(entry) = doc.get("mcp_servers").and_then(|item| item.get("noxtrail")) else { return (false, false); };
    let connected = agent.is_some_and(|agent| {
        entry.get("command").and_then(Item::as_str) == Some(agent.to_string_lossy().as_ref())
            && entry.get("args").and_then(Item::as_array).is_some_and(|args| args.len() == 1 && args.get(0).and_then(toml_edit::Value::as_str) == Some("mcp"))
            && entry.get("enabled").and_then(Item::as_bool) != Some(false)
            && entry.get("url").is_none()
    });
    (connected, !connected)
}

pub fn edit(path: &Path, agent: Option<&Path>) -> Result<(), ApiErr> {
    let before = read(path)?;
    let mut doc = parse(&before)?;
    if doc.get("mcp_servers").is_none() {
        if agent.is_none() { return Ok(()); }
        doc["mcp_servers"] = Item::Table(Table::new());
    }
    let servers = doc["mcp_servers"].as_table_like_mut()
        .ok_or_else(|| ApiErr::local("Codex mcp_servers must be a TOML table. Configuration was left unchanged."))?;
    if let Some(agent) = agent {
        let mut server = Table::new();
        server.insert("command", value(agent.to_string_lossy().as_ref()));
        let mut args = Array::new(); args.push("mcp");
        server.insert("args", value(args));
        servers.insert("noxtrail", Item::Table(server));
    } else if servers.remove("noxtrail").is_none() { return Ok(()); }
    let after = doc.to_string();
    // Validate before touching disk, including unusual inline-table configs.
    parse(&after)?;
    let fail = |e| ApiErr::local(format!("Could not save {}: {e}", path.display()));
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(fail)?; }
    if read(path)? != before { return Err(ApiErr::local("Codex configuration changed while importing. Please try again.")); }
    let backup = path.with_extension("toml.before-noxtrail");
    if path.exists() && !backup.exists() { std::fs::copy(path, backup).map_err(fail)?; }
    let tmp = path.with_extension("toml.noxtrail-tmp");
    std::fs::write(&tmp, after).map_err(fail)?;
    std::fs::rename(tmp, path).map_err(fail)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn import_preserves_comments_other_servers_and_keeps_original_backup() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("config.toml");
        let before = "# My settings\nmodel = 'example' # keep\n[mcp_servers.other]\ncommand = 'node'\nargs = ['server.js']\n";
        std::fs::write(&path, before).unwrap();
        let agent = Path::new(r"C:\Program Files\Нокстрейл\noxtrail-agent.exe");
        edit(&path, Some(agent)).unwrap();
        let after = read(&path).unwrap();
        assert!(after.contains("# My settings")); assert!(after.contains("model = 'example' # keep"));
        assert!(after.contains("command = 'node'")); assert_eq!(status(&path, Some(agent)), (true, false));
        edit(&path, Some(Path::new(r"D:\Noxtrail\noxtrail-agent.exe"))).unwrap();
        assert_eq!(read(&path.with_extension("toml.before-noxtrail")).unwrap(), before);
        edit(&path, None).unwrap();
        let doc = parse(&read(&path).unwrap()).unwrap();
        assert!(doc["mcp_servers"].get("other").is_some()); assert!(doc["mcp_servers"].get("noxtrail").is_none());
    }
    #[test]
    fn invalid_config_is_not_overwritten_and_empty_config_can_be_created() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("config.toml");
        edit(&path, Some(Path::new("agent.exe"))).unwrap(); assert_eq!(status(&path, Some(Path::new("agent.exe"))), (true,false));
        std::fs::write(&path, "[broken").unwrap(); assert!(edit(&path, Some(Path::new("agent.exe"))).is_err());
        assert_eq!(read(&path).unwrap(), "[broken");
    }
    #[test]
    fn inline_tables_stale_and_disabled_entries_are_handled() {
        let dir = tempfile::tempdir().unwrap(); let path = dir.path().join("config.toml");
        std::fs::write(&path, "mcp_servers = { other = { command = 'node' } }\n").unwrap();
        let agent = Path::new("agent.exe"); edit(&path, Some(agent)).unwrap();
        assert_eq!(status(&path, Some(agent)), (true,false)); assert_eq!(status(&path, Some(Path::new("moved.exe"))), (false,true));
        assert!(read(&path).unwrap().contains("other"));
        let mut doc = parse(&read(&path).unwrap()).unwrap(); doc["mcp_servers"]["noxtrail"]["enabled"] = value(false);
        std::fs::write(&path, doc.to_string()).unwrap(); assert_eq!(status(&path, Some(agent)), (false,true));
    }
}
