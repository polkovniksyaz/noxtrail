// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 Bogdan Shapovalov and the Fury authors

//! Local extension assignments survive the desktop and apply before Chromium starts.
use std::path::{Path, PathBuf};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Rule {
    pub id: String,
    pub name: String,
    pub version: String,
    pub store_id: Option<String>,
    pub all_profiles: bool,
    #[serde(default)]
    pub profile_ids: Vec<String>,
    #[serde(default)]
    pub excluded_profiles: Vec<String>,
}
impl Rule {
    pub fn applies(&self, profile: &str) -> bool {
        self.profile_ids.iter().any(|id| id == profile)
            || (self.all_profiles && !self.excluded_profiles.iter().any(|id| id == profile))
    }
}

pub struct Rules { root: PathBuf, pub entries: Vec<Rule> }
impl Rules {
    pub fn load(root: &Path) -> Result<Self> {
        let entries: Vec<Rule> = match std::fs::read(root.join("extension-rules.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes).context("reading extension installation rules")?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(e.into()),
        };
        for rule in &entries {
            anyhow::ensure!(noxtrail_shared::extensions::is_id(&rule.id), "invalid extension rule id");
            anyhow::ensure!(rule.store_id.as_ref().map_or(true, |id| id == &rule.id), "extension rule id mismatch");
        }
        Ok(Self { root: root.to_path_buf(), entries })
    }
    pub fn package_dir(&self, id: &str) -> Result<PathBuf> {
        anyhow::ensure!(noxtrail_shared::extensions::is_id(id), "invalid extension id");
        Ok(self.root.join("extension-library").join(id))
    }
    pub fn save(&self) -> Result<()> {
        std::fs::create_dir_all(&self.root)?;
        let temporary = self.root.join(format!("extension-rules-{}.tmp", uuid::Uuid::now_v7()));
        std::fs::write(&temporary, serde_json::to_vec_pretty(&self.entries)?)?;
        std::fs::rename(&temporary, self.root.join("extension-rules.json"))?;
        Ok(())
    }
    pub fn assign(&mut self, mut rule: Rule) -> Result<()> {
        if let Some(old) = self.entries.iter().find(|item| item.id == rule.id) {
            rule.all_profiles |= old.all_profiles;
            for id in &old.profile_ids { if !rule.profile_ids.contains(id) { rule.profile_ids.push(id.clone()); } }
            rule.excluded_profiles = old.excluded_profiles.iter().filter(|id| !rule.profile_ids.contains(id)).cloned().collect();
        }
        self.entries.retain(|item| item.id != rule.id);
        self.entries.push(rule);
        self.save()
    }
    pub fn remove(&mut self, id: &str) -> Result<()> {
        self.entries.retain(|item| item.id != id);
        self.save()
    }
    pub fn exclude(&mut self, extension: &str, profile: &str) -> Result<()> {
        if let Some(rule) = self.entries.iter_mut().find(|item| item.id == extension) {
            rule.profile_ids.retain(|id| id != profile);
            if rule.all_profiles && !rule.excluded_profiles.iter().any(|id| id == profile) { rule.excluded_profiles.push(profile.into()); }
            self.save()?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn assignments_survive_restart_and_respect_manual_removal() {
        let root = std::env::temp_dir().join(format!("noxtrail-extension-rules-{}", uuid::Uuid::now_v7()));
        let id = "a".repeat(32);
        let mut rules = Rules::load(&root).unwrap();
        rules.assign(Rule { id: id.clone(), name: "Test".into(), version: "1".into(), store_id: Some(id.clone()), all_profiles: false, profile_ids: vec!["one".into()], excluded_profiles: vec![] }).unwrap();
        let mut rules = Rules::load(&root).unwrap();
        assert!(rules.entries[0].applies("one")); assert!(!rules.entries[0].applies("future"));
        let mut global = rules.entries[0].clone(); global.all_profiles = true; rules.assign(global).unwrap();
        assert!(rules.entries[0].applies("future"));
        rules.exclude(&id, "one").unwrap();
        let mut rules = Rules::load(&root).unwrap();
        assert!(!rules.entries[0].applies("one")); assert!(rules.entries[0].applies("future"));
        rules.remove(&id).unwrap(); assert!(Rules::load(&root).unwrap().entries.is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }
}
