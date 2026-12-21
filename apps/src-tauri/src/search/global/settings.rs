// SmartFile Global Index — settings and exclusion rules.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GlobalIndexSettings {
    pub enabled: bool,
    /// Folders to index. `~` is expanded. Nested roots are de-duplicated.
    pub roots: Vec<String>,
    /// Exclusion rules (see `ExcludeRule::parse`).
    pub excludes: Vec<String>,
    /// Index names starting with '.' (and descend into such folders).
    pub include_hidden: bool,
    /// Directory extensions treated as macOS packages: the package itself is
    /// indexed, its contents are not.
    pub package_extensions: Vec<String>,
    /// Do not cross into other file systems/volumes below a root.
    pub stay_on_volume: bool,
}

impl Default for GlobalIndexSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            roots: vec!["~".into()],
            excludes: vec![
                "~/Library".into(),
                "node_modules".into(),
                "__pycache__".into(),
                "*.photoslibrary".into(),
            ],
            include_hidden: false,
            package_extensions: [
                "app",
                "bundle",
                "framework",
                "plugin",
                "kext",
                "photoslibrary",
            ]
            .iter()
            .map(|s| s.to_string())
            .collect(),
            stay_on_volume: true,
        }
    }
}

/// Expand a leading `~` to the home directory.
pub fn expand_tilde(p: &str) -> PathBuf {
    if p == "~" {
        return dirs::home_dir().unwrap_or_else(|| PathBuf::from(p));
    }
    if let Some(rest) = p.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    }
    PathBuf::from(p)
}

/// Follow symlinks in a path whose end does not exist (a disk that is not
/// connected), so that it is spelled as when it was indexed.
fn resolve_links(path: &Path) -> PathBuf {
    let mut todo: Vec<std::ffi::OsString> = path.iter().rev().map(|c| c.to_owned()).collect();
    let mut done = PathBuf::new();
    let mut links_left = 40; // a loop of links ends here
    while let Some(part) = todo.pop() {
        if part == "." {
            continue;
        }
        if part == ".." {
            done.pop();
            continue;
        }
        let next = done.join(&part);
        match std::fs::read_link(&next) {
            Ok(_) if links_left == 0 => return path.to_path_buf(),
            // Relative targets start at `done`; absolute ones reset it below.
            Ok(target) => {
                links_left -= 1;
                todo.extend(target.iter().rev().map(|c| c.to_owned()));
            }
            Err(_) => done = next,
        }
    }
    done
}

/// Normalize configured roots: expand `~`, canonicalize when the path exists,
/// drop duplicates and roots nested inside another root.
/// Returns (roots to scan, roots dropped because another root covers them).
pub fn normalize_roots(roots: &[String]) -> (Vec<String>, Vec<String>) {
    let mut paths: Vec<String> = Vec::new();
    for r in roots {
        let r = r.trim();
        if r.is_empty() {
            continue;
        }
        let p = expand_tilde(r);
        let p = std::fs::canonicalize(&p).unwrap_or_else(|_| resolve_links(&p));
        let s = p.to_string_lossy().to_string();
        if !paths.contains(&s) {
            paths.push(s);
        }
    }
    let mut kept = Vec::new();
    let mut covered = Vec::new();
    for p in &paths {
        let nested = paths
            .iter()
            .any(|other| other != p && Path::new(p).starts_with(Path::new(other)));
        if nested {
            covered.push(p.clone());
        } else {
            kept.push(p.clone());
        }
    }
    (kept, covered)
}

/// A compiled exclusion rule.
#[derive(Debug, Clone)]
pub enum ExcludeRule {
    /// Absolute path: the folder and everything below it.
    Path(PathBuf),
    /// Name pattern matched against a single file/folder name, case-insensitive.
    /// `*` matches any run of characters.
    Name(String),
}

impl ExcludeRule {
    /// Rules containing a path separator or starting with `~` are paths;
    /// everything else is a name pattern.
    pub fn parse(rule: &str) -> Option<Self> {
        let rule = rule.trim();
        if rule.is_empty() {
            return None;
        }
        if rule.starts_with('~') || rule.contains('/') || rule.contains('\\') {
            let p = expand_tilde(rule);
            Some(Self::Path(std::fs::canonicalize(&p).unwrap_or(p)))
        } else {
            Some(Self::Name(rule.to_lowercase()))
        }
    }

    pub fn matches(&self, path: &Path, name: &str) -> bool {
        match self {
            Self::Path(p) => path.starts_with(p),
            Self::Name(pat) => wildcard_match(pat, &name.to_lowercase()),
        }
    }
}

pub fn compile_rules(rules: &[String]) -> Vec<ExcludeRule> {
    rules.iter().filter_map(|r| ExcludeRule::parse(r)).collect()
}

/// Minimal `*` wildcard matcher (no `?`, no character classes).
pub fn wildcard_match(pattern: &str, text: &str) -> bool {
    let parts: Vec<&str> = pattern.split('*').collect();
    if parts.len() == 1 {
        return pattern == text;
    }
    let mut rest = text;
    // First part must be a prefix.
    if let Some(first) = parts.first() {
        if !rest.starts_with(first) {
            return false;
        }
        rest = &rest[first.len()..];
    }
    // Middle parts in order.
    for mid in &parts[1..parts.len() - 1] {
        match rest.find(mid) {
            Some(i) => rest = &rest[i + mid.len()..],
            None => return false,
        }
    }
    // Last part must be a suffix of what remains.
    let last = parts[parts.len() - 1];
    rest.len() >= last.len() && rest.ends_with(last)
}

// ===== Persistence ==========================================================

pub fn data_dir() -> PathBuf {
    let dir = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("smartfile");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

fn settings_path() -> PathBuf {
    data_dir().join("global_index_settings.json")
}

pub fn load_settings() -> GlobalIndexSettings {
    std::fs::read_to_string(settings_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn save_settings(s: &GlobalIndexSettings) -> Result<(), String> {
    let json = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    super::persist::atomic_write(&settings_path(), json.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wildcard() {
        assert!(wildcard_match("node_modules", "node_modules"));
        assert!(!wildcard_match("node_modules", "node_modules2"));
        assert!(wildcard_match(
            "*.photoslibrary",
            "photos library.photoslibrary"
        ));
        assert!(wildcard_match("build*", "build-output"));
        assert!(wildcard_match("*cache*", "mycachedir"));
        assert!(!wildcard_match("*.tmp", "file.txt"));
        assert!(wildcard_match("*", "anything"));
    }

    #[test]
    fn rule_kinds() {
        assert!(matches!(
            ExcludeRule::parse("node_modules"),
            Some(ExcludeRule::Name(_))
        ));
        assert!(matches!(
            ExcludeRule::parse("/tmp/x"),
            Some(ExcludeRule::Path(_))
        ));
        assert!(matches!(
            ExcludeRule::parse("~/Library"),
            Some(ExcludeRule::Path(_))
        ));
        assert!(ExcludeRule::parse("  ").is_none());
    }

    #[test]
    fn name_rules_are_case_insensitive() {
        let r = ExcludeRule::parse("Node_Modules").unwrap();
        assert!(r.matches(Path::new("/a/node_modules"), "node_modules"));
    }

    #[test]
    fn path_rules_match_subtrees_only() {
        let r = ExcludeRule::Path(PathBuf::from("/a/b"));
        assert!(r.matches(Path::new("/a/b"), "b"));
        assert!(r.matches(Path::new("/a/b/c"), "c"));
        assert!(!r.matches(Path::new("/a/bc"), "bc"));
    }

    #[test]
    fn nested_roots_are_dropped() {
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("a");
        let ab = a.join("b");
        std::fs::create_dir_all(&ab).unwrap();
        let (kept, covered) = normalize_roots(&[
            ab.to_string_lossy().into(),
            a.to_string_lossy().into(),
            a.to_string_lossy().into(),
        ]);
        assert_eq!(kept.len(), 1);
        assert_eq!(covered.len(), 1);
        assert!(kept[0].ends_with("a"));
    }

    #[test]
    fn old_settings_files_still_load() {
        let s: GlobalIndexSettings = serde_json::from_str(r#"{"roots":["/x"]}"#).unwrap();
        assert_eq!(s.roots, vec!["/x".to_string()]);
        assert!(s.enabled);
        assert!(!s.package_extensions.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn link_to_a_missing_disk_is_still_resolved() {
        let tmp = tempfile::tempdir().unwrap();
        let base = std::fs::canonicalize(tmp.path()).unwrap();
        let link = |to: &str, name: &str| {
            std::os::unix::fs::symlink(to, tmp.path().join(name)).unwrap();
        };
        let gone = base.join("gone").to_string_lossy().to_string();
        link(&gone, "absolute");
        link("absolute/Docs", "relative");
        link("./absolute/Docs", "dotted");
        link("loop", "loop");
        let at = |name: &str| {
            let p = tmp.path().join(name).to_string_lossy().to_string();
            normalize_roots(&[p]).0.remove(0)
        };
        assert_eq!(at("absolute"), gone);
        assert_eq!(at("relative"), format!("{gone}/Docs"));
        assert_eq!(at("dotted"), format!("{gone}/Docs"));
        assert!(at("loop").ends_with("loop"));
    }
}
