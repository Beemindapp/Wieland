use std::path::PathBuf;

use serde::Deserialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(try_from = "u8")]
pub enum Tier {
    Core,
    OnDemand,
    Checked,
    Enforced,
}

impl Tier {
    pub fn level(self) -> u8 {
        match self {
            Tier::Core => 0,
            Tier::OnDemand => 1,
            Tier::Checked => 2,
            Tier::Enforced => 3,
        }
    }

    pub fn needs_detector(self) -> bool {
        matches!(self, Tier::Checked | Tier::Enforced)
    }
}

impl TryFrom<u8> for Tier {
    type Error = String;

    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            0 => Ok(Tier::Core),
            1 => Ok(Tier::OnDemand),
            2 => Ok(Tier::Checked),
            3 => Ok(Tier::Enforced),
            other => Err(format!("tier must be one of 0,1,2,3 (got {other})")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Info,
    Warn,
    Deny,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Enforceability {
    Compiler,
    Gate,
    Check,
    Judge,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    #[default]
    Rust,
    Typescript,
    Go,
    Elixir,
}

impl Language {
    pub const ALL: [Language; 4] = [
        Language::Rust,
        Language::Typescript,
        Language::Go,
        Language::Elixir,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Language::Rust => "rust",
            Language::Typescript => "typescript",
            Language::Go => "go",
            Language::Elixir => "elixir",
        }
    }

    pub fn from_name(name: &str) -> Option<Language> {
        Language::ALL.into_iter().find(|l| l.name() == name)
    }

    pub fn pack_dir(self) -> Option<&'static str> {
        match self {
            Language::Rust => None,
            Language::Typescript => Some("typescript"),
            Language::Go => Some("go"),
            Language::Elixir => Some("elixir"),
        }
    }

    pub fn gate_detector_names(self) -> &'static str {
        match self {
            Language::Rust => "detect.clippy",
            Language::Typescript => "detect.oxlint or detect.tsconfig",
            Language::Go => "detect.golangci",
            Language::Elixir => "detect.credo",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Module {
    Pixi,
}

impl Module {
    pub const ALL: [Module; 1] = [Module::Pixi];

    pub fn name(self) -> &'static str {
        match self {
            Module::Pixi => "pixi",
        }
    }

    pub fn from_name(name: &str) -> Option<Module> {
        Module::ALL.into_iter().find(|m| m.name() == name)
    }

    pub fn language(self) -> Language {
        match self {
            Module::Pixi => Language::Typescript,
        }
    }

    pub fn packages(self) -> &'static [(&'static str, u64)] {
        match self {
            Module::Pixi => &[("pixi.js", 8), ("@pixi/3d", 0), ("@pixi/sound", 6)],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
#[serde(try_from = "String")]
pub struct Version([u64; 3]);

impl TryFrom<String> for Version {
    type Error = String;

    fn try_from(text: String) -> Result<Self, Self::Error> {
        text.parse()
    }
}

impl std::str::FromStr for Version {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let release = text.split(['-', '+']).next().unwrap_or_default();
        let numbers: Vec<u64> = release
            .split('.')
            .map(str::parse)
            .collect::<Result<_, _>>()
            .map_err(|_| format!("`{text}` is not a version like 1.2.3"))?;
        <[u64; 3]>::try_from(numbers)
            .map(Version)
            .map_err(|_| format!("`{text}` is not a version like 1.2.3"))
    }
}

impl std::fmt::Display for Version {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let [major, minor, patch] = self.0;
        write!(f, "{major}.{minor}.{patch}")
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Pack {
    pub language: Language,
    pub module: Option<Module>,
}

impl Pack {
    pub fn all() -> Vec<Pack> {
        Language::ALL
            .into_iter()
            .map(Pack::from)
            .chain(Module::ALL.into_iter().map(Pack::from))
            .collect()
    }

    pub fn dir(self) -> Option<PathBuf> {
        let language = self.language.pack_dir().map(PathBuf::from);
        match self.module {
            Some(module) => Some(language.unwrap_or_default().join(module.name())),
            None => language,
        }
    }

    pub fn name(self) -> String {
        match self.module {
            Some(module) => format!("{}/{}", self.language.name(), module.name()),
            None => self.language.name().to_string(),
        }
    }
}

impl From<Language> for Pack {
    fn from(language: Language) -> Self {
        Pack {
            language,
            module: None,
        }
    }
}

impl From<Module> for Pack {
    fn from(module: Module) -> Self {
        Pack {
            language: module.language(),
            module: Some(module),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Detect {
    #[serde(default)]
    pub clippy: Vec<String>,
    #[serde(default)]
    pub oxlint: Vec<String>,
    #[serde(default)]
    pub tsconfig: Vec<String>,
    #[serde(default)]
    pub golangci: Vec<String>,
    #[serde(default)]
    pub credo: Vec<String>,
    #[serde(default)]
    pub grep: Vec<String>,
    #[serde(default)]
    pub ast_query: Option<String>,
}

impl Detect {
    pub fn is_empty(&self) -> bool {
        self.clippy.is_empty()
            && self.oxlint.is_empty()
            && self.tsconfig.is_empty()
            && self.golangci.is_empty()
            && self.credo.is_empty()
            && self.grep.is_empty()
            && self.ast_query.is_none()
    }

    pub fn has_gate_detector(&self) -> bool {
        self.has_gate_detector_for(Language::Rust)
    }

    pub fn has_gate_detector_for(&self, language: Language) -> bool {
        match language {
            Language::Rust => !self.clippy.is_empty(),
            Language::Typescript => !self.oxlint.is_empty() || !self.tsconfig.is_empty(),
            Language::Go => !self.golangci.is_empty(),
            Language::Elixir => !self.credo.is_empty(),
        }
    }

    pub fn foreign_detectors(&self, language: Language) -> Vec<&'static str> {
        let mut out = Vec::new();
        if language != Language::Rust && !self.clippy.is_empty() {
            out.push("clippy");
        }
        if language != Language::Typescript && !self.oxlint.is_empty() {
            out.push("oxlint");
        }
        if language != Language::Typescript && !self.tsconfig.is_empty() {
            out.push("tsconfig");
        }
        if language != Language::Go && !self.golangci.is_empty() {
            out.push("golangci");
        }
        if language != Language::Elixir && !self.credo.is_empty() {
            out.push("credo");
        }
        out
    }
}

#[derive(Debug, Clone)]
pub struct Rule {
    pub id: String,
    pub title: String,
    pub category: String,
    pub severity: Severity,
    pub tier: Tier,
    pub enforceability: Enforceability,
    pub tags: Vec<String>,
    pub applies_to: Vec<String>,
    pub language: Language,
    pub module: Option<Module>,
    pub package: Option<String>,
    pub checked_up_to: Option<Version>,
    pub fixed_in: Option<Version>,
    pub ts_version: Option<String>,
    pub go_version: Option<String>,
    pub elixir_version: Option<String>,
    pub rust_edition: String,
    pub msrv: Option<String>,
    pub reviewed: Option<String>,
    pub detect: Detect,
    pub autofix: bool,
    pub sources: Vec<String>,
    pub supersedes: Vec<String>,
    pub status: String,
    pub body: String,
    pub raw: String,
    pub path: PathBuf,
}
