// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Offline hardware choices shipped with the application.
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
pub struct Processor {
    pub id: String,
    pub name: String,
    pub threads: u32,
}
#[derive(Deserialize, Serialize)]
pub struct Graphics {
    pub name: String,
    pub persona_id: String,
}
#[derive(Deserialize, Serialize)]
pub struct Distribution {
    pub id: String,
    pub name: String,
}
#[derive(Deserialize, Serialize)]
pub struct HardwareCatalogue {
    pub processors: Vec<Processor>,
    pub graphics: Vec<Graphics>,
    pub distributions: Vec<Distribution>,
}
pub fn catalogue() -> HardwareCatalogue {
    serde_json::from_str(include_str!("../../shared/hardware/catalogue.json"))
        .expect("the bundled hardware catalogue is valid")
}

pub fn linux_personas(windows: &[crate::persona::Persona]) -> Vec<crate::persona::Persona> {
    let mut result = Vec::new();
    let hardware = catalogue();
    for distro in &hardware.distributions {
        for card in &hardware.graphics {
            let Some(donor) = windows.iter().find(|persona| persona.id == card.persona_id) else { continue };
            let mut persona = donor.clone();
            persona.id = format!("linux-{}-{}", distro.id, donor.id);
            persona.source = Some("derived-linux-preset".into());
            persona.machine = Some(format!("{} · {}", distro.name, card.name));
            persona.weight = 0.005;
            persona.os.name = "Linux".into();
            persona.os.version = distro.name.clone();
            persona.os.platform = "Linux x86_64".into();
            persona.os.ch_platform = "Linux".into();
            persona.os.ch_platform_version = "6.0.0".into();
            persona.os.user_agent_template = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/{CHROME_MAJOR}.0.0.0 Safari/537.36".into();
            let vendor = if card.name.contains("NVIDIA") { "NVIDIA" } else if card.name.contains("AMD") { "AMD" } else { "Intel" };
            persona.gpu.webgl_renderer = format!("ANGLE ({vendor}, {}, OpenGL 4.5)", card.name);
            persona.gpu.webgpu = None;
            persona.fonts = ["Arial", "Courier New", "Times New Roman", "DejaVu Sans", "DejaVu Serif", "Liberation Sans", "Liberation Serif", "Noto Sans"].map(String::from).to_vec();
            persona.voices.clear();
            result.push(persona);
        }
    }
    result
}

#[cfg(test)]
mod tests {
    #[test]
    fn offline_catalogue_and_linux_presets_are_valid() {
        let hardware = super::catalogue();
        assert!(hardware.processors.len() >= 30);
        assert!(hardware.graphics.len() >= 15);
        let all = crate::catalogue::all();
        for card in hardware.graphics {
            assert!(all.iter().any(|persona| persona.id == card.persona_id));
        }
        let linux = super::linux_personas(&all);
        assert_eq!(linux.len(), hardware.distributions.len() * super::catalogue().graphics.len());
        for persona in linux {
            assert!(persona.validate().is_ok(), "{}: {:?}", persona.id, persona.validate());
        }
    }

    #[test]
    fn processors_apply_and_survive_serialization() {
        let mut all = crate::catalogue::all();
        all.extend(super::linux_personas(&all));
        for base in all.iter().filter(|persona| persona.os.name == "Windows" || persona.os.name == "Linux").take(40) {
            for cpu in super::catalogue().processors {
                let overrides = crate::overrides::MachineOverrides {
                    processor: Some(cpu.id), cores: Some(cpu.threads), ..Default::default()
                };
                let stored = serde_json::to_string(&overrides).unwrap();
                let loaded: crate::overrides::MachineOverrides = serde_json::from_str(&stored).unwrap();
                let result = loaded.apply(base, &all).unwrap();
                assert_eq!(result.cpu.model.as_deref(), Some(cpu.name.as_str()));
                assert_eq!(result.cpu.cores, cpu.threads);
            }
        }
    }
}
