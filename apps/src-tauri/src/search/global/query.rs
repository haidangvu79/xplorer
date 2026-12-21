// SmartFile Global Index — query execution.
//
// Every query scans the folded-name arena of each segment (parallel chunks via
// rayon). All query tokens must match, each either in the entry's own name or
// in one of its ancestor directory names. Metadata filters are exact (not
// bucketed). Results are ranked and the top `limit` are returned.

use memchr::memmem::Finder;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::time::Instant;

use super::fold::{fold, is_word_start};
use super::store::{flags, EntryKind, RootState, Segment, NO_PARENT};

/// Hard cap on `limit` to keep responses small.
pub const MAX_LIMIT: usize = 1000;
const DEFAULT_LIMIT: usize = 100;
/// Entries per parallel work unit when matching names.
const CHUNK: usize = 16 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KindFilter {
    File,
    Dir,
}

/// Query sent by the frontend. All filters are optional and combined with AND.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GlobalQuery {
    /// Free text; whitespace-separated tokens, all must match.
    pub text: String,
    /// Allowed extensions (lowercase, no dot). Empty = any.
    pub extensions: Vec<String>,
    pub kind: Option<KindFilter>,
    pub size_min: Option<u64>,
    pub size_max: Option<u64>,
    /// Unix seconds, inclusive.
    pub modified_after: Option<i64>,
    pub modified_before: Option<i64>,
    /// Only return entries at or below this absolute path.
    pub scope: Option<String>,
    pub limit: Option<usize>,
}

impl GlobalQuery {
    fn has_filters(&self) -> bool {
        !self.extensions.is_empty()
            || self.kind.is_some()
            || self.size_min.is_some()
            || self.size_max.is_some()
            || self.modified_after.is_some()
            || self.modified_before.is_some()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalResult {
    pub path: String,
    pub name: String,
    pub extension: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified: i64,
    /// File content is in the cloud only (macOS placeholder); opening it downloads it.
    pub cloud_only: bool,
    pub root: String,
    /// The disk holding this entry is not connected; the data is from the last scan.
    pub offline: bool,
    pub score: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalSearchResponse {
    pub results: Vec<GlobalResult>,
    /// Number of entries matching before `limit` was applied.
    pub total_matches: usize,
    pub elapsed_ms: f64,
    pub entries_searched: usize,
    /// The index covers the whole scope (or, without a scope, has any data).
    /// `false` means "not indexed", so no results does not mean no such file.
    pub scope_indexed: bool,
}

/// Per-token match level in an entry's own name.
const LVL_NONE: u8 = 0;
const LVL_SUBSTRING: u8 = 1;
const LVL_WORD: u8 = 2;
const LVL_PREFIX: u8 = 3;

#[inline]
fn match_level(name: &str, finder: &Finder<'_>) -> u8 {
    let hay = name.as_bytes();
    let first = match finder.find(hay) {
        None => return LVL_NONE,
        Some(i) => i,
    };
    if first == 0 {
        return LVL_PREFIX;
    }
    if is_word_start(name, first) {
        return LVL_WORD;
    }
    // A later occurrence may start a word ("annual report" vs "reportable").
    if finder
        .find_iter(&hay[first + 1..])
        .any(|i| is_word_start(name, first + 1 + i))
    {
        LVL_WORD
    } else {
        LVL_SUBSTRING
    }
}

struct Candidate {
    seg: usize,
    id: u32,
    score: u32,
    mtime: i64,
    name_len: u16,
}

/// Split and fold the free text into unique, non-empty tokens.
pub fn tokenize(text: &str) -> Vec<String> {
    let mut toks: Vec<String> = Vec::new();
    for t in fold(text).split_whitespace() {
        if !toks.iter().any(|x| x == t) {
            toks.push(t.to_string());
        }
    }
    toks
}

/// How a query scope relates to one segment.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Scope {
    /// No scope, or the whole segment lies inside it.
    Whole,
    /// Only this entry and everything below it.
    Within(u32),
    /// Nothing in this segment is in scope.
    Outside,
}

fn resolve_scope(seg: &Segment, scope: Option<&str>) -> Scope {
    let Some(scope) = scope.filter(|s| !s.is_empty()) else {
        return Scope::Whole;
    };
    if super::store::strip_path_prefix(scope, &seg.root).is_some() {
        // Inside this root; `None` means it is not indexed.
        seg.resolve_shared(scope)
            .map_or(Scope::Outside, Scope::Within)
    } else if super::store::strip_path_prefix(&seg.root, scope).is_some() {
        Scope::Whole
    } else {
        Scope::Outside
    }
}

/// True when the segment knows everything below the scope folder.
fn covers(seg: &Segment, scope: Scope, has_scope: bool) -> bool {
    const PARTIAL: u8 = flags::NOT_DESCENDED | flags::UNREADABLE;
    if seg.is_empty() || seg.state == RootState::Denied {
        return false;
    }
    match scope {
        Scope::Within(id) => {
            let e = &seg.entries[id as usize];
            e.kind == EntryKind::Dir && e.flags & PARTIAL == 0
        }
        // A scope above the root also holds folders that are not indexed.
        Scope::Whole => !has_scope,
        Scope::Outside => false,
    }
}

/// Run a query across all segments.
pub fn search(segments: &[&Segment], q: &GlobalQuery) -> GlobalSearchResponse {
    let start = Instant::now();
    let limit = q.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let tokens = tokenize(&q.text);
    let whole = fold(q.text.trim());
    let entries_searched = segments.iter().map(|s| s.live_len()).sum();
    let scope = q.scope.as_deref().filter(|s| !s.is_empty());
    // Resolved once per segment: without a child index it is a linear search.
    let scopes: Vec<Scope> = segments.iter().map(|s| resolve_scope(s, scope)).collect();
    let scope_indexed = segments
        .iter()
        .zip(&scopes)
        .any(|(seg, sc)| covers(seg, *sc, scope.is_some()));

    if tokens.is_empty() && !q.has_filters() {
        return GlobalSearchResponse {
            results: Vec::new(),
            total_matches: 0,
            elapsed_ms: 0.0,
            entries_searched,
            scope_indexed,
        };
    }

    let mut candidates: Vec<Candidate> = Vec::new();
    for (si, seg) in segments.iter().enumerate() {
        search_segment(si, seg, q, scopes[si], &tokens, &whole, &mut candidates);
    }

    let total_matches = candidates.len();
    // Highest score first; then shorter name, then most recent.
    let cmp = |a: &Candidate, b: &Candidate| {
        b.score
            .cmp(&a.score)
            .then(a.name_len.cmp(&b.name_len))
            .then(b.mtime.cmp(&a.mtime))
    };
    if candidates.len() > limit {
        candidates.select_nth_unstable_by(limit - 1, cmp);
        candidates.truncate(limit);
    }
    candidates.sort_by(cmp);

    let results = candidates
        .into_iter()
        .map(|c| {
            let seg = &segments[c.seg];
            let e = &seg.entries[c.id as usize];
            GlobalResult {
                path: seg.path(c.id),
                name: seg.name(c.id).to_string(),
                extension: seg.ext(c.id).to_string(),
                is_dir: e.kind == EntryKind::Dir,
                is_symlink: e.kind == EntryKind::Symlink,
                size: e.size,
                modified: e.mtime,
                cloud_only: e.flags & flags::DATALESS != 0,
                root: seg.root.clone(),
                offline: seg.state == RootState::Offline,
                score: c.score,
            }
        })
        .collect();

    GlobalSearchResponse {
        results,
        total_matches,
        elapsed_ms: start.elapsed().as_secs_f64() * 1000.0,
        entries_searched,
        scope_indexed,
    }
}

fn search_segment(
    si: usize,
    seg: &Segment,
    q: &GlobalQuery,
    scope: Scope,
    tokens: &[String],
    whole: &str,
    out: &mut Vec<Candidate>,
) {
    let n = seg.len();
    if n == 0 {
        return;
    }

    // -- Scope: restrict to a subtree (ids are only valid within this segment).
    let scope_id = match scope {
        Scope::Whole => None,
        Scope::Within(id) => Some(id),
        Scope::Outside => return,
    };

    // -- Extension filter -> ids for this segment (unknown extension = no match).
    let ext_ids: Option<Vec<u16>> = if q.extensions.is_empty() {
        None
    } else {
        let ids: Vec<u16> = q
            .extensions
            .iter()
            .filter_map(|e| seg.ext_id(e.trim_start_matches('.')))
            .collect();
        if ids.is_empty() {
            return;
        }
        Some(ids)
    };

    // -- Per-entry score accumulation across tokens.
    // alive[i]: still a candidate; score[i]: accumulated score.
    let mut alive: Vec<bool> = seg
        .entries
        .iter()
        .map(|e| e.flags & flags::DELETED == 0)
        .collect();
    let mut score = vec![0u32; n];
    // path_hit[i]: token matched in entry i or one of its ancestors.
    let mut path_hit = vec![false; n];
    // name_any[i]: at least one token matched the entry's own name. Required,
    // so that "documents" finds the Documents folder, not everything inside it.
    let mut name_any = vec![tokens.is_empty(); n];

    let mut levels = vec![LVL_NONE; n];
    for (ti, token) in tokens.iter().enumerate() {
        let finder = Finder::new(token.as_bytes());
        // Name matching is the expensive part: run it in parallel. After the
        // first token, files already ruled out are skipped (directories are
        // always checked because their matches propagate to descendants).
        let first = ti == 0;
        let alive_ref = &alive;
        levels
            .par_iter_mut()
            .with_min_len(CHUNK)
            .enumerate()
            .for_each(|(i, lvl)| {
                let e = &seg.entries[i];
                *lvl = if e.flags & flags::DELETED != 0 {
                    LVL_NONE
                } else if first || alive_ref[i] || e.kind == EntryKind::Dir {
                    match_level(seg.folded_name(i as u32), &finder)
                } else {
                    LVL_NONE
                };
            });

        // Forward pass: parents precede children, so ancestor hits propagate.
        for i in 0..n {
            let lvl = levels[i];
            let parent = seg.entries[i].parent;
            let via_parent = parent != NO_PARENT && path_hit[parent as usize];
            // The root's own name matches the root entry, but does not make
            // every entry in the segment match (that would turn e.g. the
            // user name into a match-all token).
            path_hit[i] = i != 0
                && seg.entries[i].flags & flags::DELETED == 0
                && (lvl != LVL_NONE || via_parent);
            if !alive[i] {
                continue;
            }
            if lvl != LVL_NONE {
                score[i] += 10 * lvl as u32;
                name_any[i] = true;
            } else if via_parent {
                score[i] += 3;
            } else {
                alive[i] = false;
            }
        }
    }

    // -- Scope membership (same forward-pass trick).
    let in_scope: Option<Vec<bool>> = scope_id.map(|sid| {
        let mut v = vec![false; n];
        v[sid as usize] = true;
        for i in (sid as usize + 1)..n {
            let p = seg.entries[i].parent;
            if p != NO_PARENT && v[p as usize] && seg.entries[i].flags & flags::DELETED == 0 {
                v[i] = true;
            }
        }
        v
    });

    for i in 0..n {
        if !alive[i] || !name_any[i] {
            continue;
        }
        let e = &seg.entries[i];
        if i == 0 && tokens.is_empty() {
            continue; // never return the root itself for filter-only queries
        }
        if let Some(ref sc) = in_scope {
            if !sc[i] {
                continue;
            }
        }
        if let Some(ref ids) = ext_ids {
            if !ids.contains(&e.ext) {
                continue;
            }
        }
        match q.kind {
            Some(KindFilter::File) if e.kind == EntryKind::Dir => continue,
            Some(KindFilter::Dir) if e.kind != EntryKind::Dir => continue,
            _ => {}
        }
        // Only files have a size; folders are stored with 0 and would all
        // pass a "smaller than" filter.
        if (q.size_min.is_some() || q.size_max.is_some()) && e.kind != EntryKind::File {
            continue;
        }
        if q.size_min.is_some_and(|m| e.size < m) || q.size_max.is_some_and(|m| e.size > m) {
            continue;
        }
        if q.modified_after.is_some_and(|t| e.mtime < t)
            || q.modified_before.is_some_and(|t| e.mtime > t)
        {
            continue;
        }
        let mut s = score[i];
        if !whole.is_empty() {
            let name = seg.folded_name(i as u32);
            let ext_len = super::store::extension_of(name).len();
            // "annual report" == "annual report.pdf" minus ".pdf"
            let is_exact = name == whole
                || (ext_len > 0
                    && name.len() == whole.len() + 1 + ext_len
                    && name.starts_with(whole));
            if is_exact {
                s += 100; // exact name, with or without extension
            }
        }
        out.push(Candidate {
            seg: si,
            id: i as u32,
            score: s,
            mtime: e.mtime,
            name_len: e.name_len,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::search::global::store::{EntryKind, Segment, NO_PARENT};

    fn seg() -> Segment {
        let mut s = Segment::new("/home/u");
        let root = s.push(NO_PARENT, "/home/u", EntryKind::Dir, 0, 0, 0);
        let docs = s.push(root, "Documents", EntryKind::Dir, 0, 100, 0);
        let y2024 = s.push(docs, "2024", EntryKind::Dir, 0, 100, 0);
        s.push(y2024, "invoice_march.pdf", EntryKind::File, 2_000, 1_000, 0);
        s.push(
            y2024,
            "Hợp đồng thuê nhà.docx",
            EntryKind::File,
            50_000,
            2_000,
            0,
        );
        s.push(
            docs,
            "annual report.pdf",
            EntryKind::File,
            5_000_000,
            3_000,
            0,
        );
        s.push(docs, "reportable.txt", EntryKind::File, 10, 4_000, 0);
        let pics = s.push(root, "Pictures", EntryKind::Dir, 0, 0, 0);
        s.push(pics, "IMG_1234.HEIC", EntryKind::File, 3_000_000, 5_000, 0);
        s.push(
            pics,
            "cloud.pdf",
            EntryKind::File,
            1,
            6_000,
            flags::DATALESS,
        );
        s
    }

    fn names(r: &GlobalSearchResponse) -> Vec<String> {
        r.results.iter().map(|x| x.name.clone()).collect()
    }

    fn q(text: &str) -> GlobalQuery {
        GlobalQuery {
            text: text.into(),
            ..Default::default()
        }
    }

    #[test]
    fn prefix_while_typing() {
        let r = search(&[&seg()], &q("inv"));
        assert_eq!(names(&r), vec!["invoice_march.pdf"]);
    }

    #[test]
    fn substring_inside_a_word() {
        let r = search(&[&seg()], &q("arch"));
        assert!(names(&r).contains(&"invoice_march.pdf".to_string()));
    }

    #[test]
    fn diacritic_insensitive_both_ways() {
        let a = search(&[&seg()], &q("hop dong"));
        let b = search(&[&seg()], &q("Hợp Đồng"));
        assert_eq!(names(&a), vec!["Hợp đồng thuê nhà.docx"]);
        assert_eq!(names(&a), names(&b));
    }

    #[test]
    fn tokens_can_match_ancestor_directories() {
        // "2024" is a folder name; "invoice" is in the file name.
        let r = search(&[&seg()], &q("invoice 2024"));
        assert_eq!(names(&r), vec!["invoice_march.pdf"]);
    }

    #[test]
    fn plain_words_like_pdf_are_not_swallowed_as_filters() {
        let r = search(&[&seg()], &q("pdf"));
        let n = names(&r);
        assert!(n.contains(&"annual report.pdf".to_string()));
        assert!(n.contains(&"invoice_march.pdf".to_string()));
    }

    #[test]
    fn word_start_ranks_above_mid_word() {
        let r = search(&[&seg()], &q("report"));
        let n = names(&r);
        // "reportable" is a prefix match (highest), "annual report" a word match.
        assert_eq!(n[0], "reportable.txt");
        assert_eq!(n[1], "annual report.pdf");
    }

    #[test]
    fn exact_name_gets_top_rank() {
        let r = search(&[&seg()], &q("annual report"));
        assert_eq!(r.results[0].name, "annual report.pdf");
        assert!(r.results[0].score >= 100);
    }

    #[test]
    fn filter_only_queries_return_results() {
        let r = search(
            &[&seg()],
            &GlobalQuery {
                extensions: vec!["pdf".into()],
                ..Default::default()
            },
        );
        assert_eq!(r.total_matches, 3);
    }

    #[test]
    fn exact_size_and_date_filters() {
        let r = search(
            &[&seg()],
            &GlobalQuery {
                text: "pdf".into(),
                size_min: Some(1_000),
                modified_before: Some(2_500),
                ..Default::default()
            },
        );
        assert_eq!(names(&r), vec!["invoice_march.pdf"]);
    }

    #[test]
    fn kind_filter_dirs_only() {
        let r = search(
            &[&seg()],
            &GlobalQuery {
                text: "doc".into(),
                kind: Some(KindFilter::Dir),
                ..Default::default()
            },
        );
        assert_eq!(names(&r), vec!["Documents"]);
    }

    #[test]
    fn scope_limits_to_subtree() {
        let r = search(
            &[&seg()],
            &GlobalQuery {
                text: "pdf".into(),
                scope: Some("/home/u/Pictures".into()),
                ..Default::default()
            },
        );
        assert_eq!(names(&r), vec!["cloud.pdf"]);
        assert!(r.results[0].cloud_only);
    }

    #[test]
    fn scope_outside_all_roots_returns_nothing() {
        let r = search(
            &[&seg()],
            &GlobalQuery {
                text: "pdf".into(),
                scope: Some("/elsewhere".into()),
                ..Default::default()
            },
        );
        assert!(r.results.is_empty());
    }

    #[test]
    fn size_filters_match_files_only() {
        let mut s = seg();
        s.push(0, "shortcut", EntryKind::Symlink, 0, 0, 0);
        let files = s.entries.iter().filter(|e| e.kind == EntryKind::File);
        let files = files.count();
        for (size_min, size_max) in [(None, Some(u64::MAX)), (Some(0), None)] {
            let query = GlobalQuery {
                size_min,
                size_max,
                ..Default::default()
            };
            let r = search(&[&s], &query);
            assert_eq!(r.total_matches, files);
            assert!(r.results.iter().all(|r| !r.is_dir && !r.is_symlink));
        }
    }

    #[test]
    fn scope_indexed_tells_missing_from_not_indexed() {
        let scoped = |s: &Segment, scope: &str| {
            let query = GlobalQuery {
                text: "no such name".into(),
                scope: Some(scope.into()),
                ..Default::default()
            };
            search(&[s], &query).scope_indexed
        };
        let mut s = seg();
        assert!(scoped(&s, "/home/u"));
        assert!(scoped(&s, "/home/u/Pictures"));
        assert!(!scoped(&s, "/home/u/not-indexed"));
        assert!(!scoped(&s, "/elsewhere"));
        assert!(!scoped(&s, "/home/u/Documents/reportable.txt")); // a file
        assert!(!scoped(&Segment::new("/home/u"), "/home/u")); // never scanned
                                                               // The index knows only a part of a folder above the root.
        assert!(!scoped(&s, "/home"));
        // Packages and other volumes are listed but not descended into.
        let id = s.resolve_shared("/home/u/Pictures").unwrap();
        s.entries[id as usize].flags |= flags::NOT_DESCENDED;
        assert!(!scoped(&s, "/home/u/Pictures"));

        assert!(search(&[&s], &q("zzz")).scope_indexed);
        assert!(!search(&[], &q("zzz")).scope_indexed);
        s.state = RootState::Denied;
        assert!(!scoped(&s, "/home/u"));
    }

    #[test]
    fn results_of_a_disconnected_disk_are_marked() {
        let mut s = seg();
        assert!(!search(&[&s], &q("invoice")).results[0].offline);
        s.state = RootState::Offline;
        assert!(search(&[&s], &q("invoice")).results[0].offline);
    }

    #[test]
    fn unknown_extension_filter_returns_nothing() {
        let r = search(
            &[&seg()],
            &GlobalQuery {
                text: "invoice".into(),
                extensions: vec!["xyz".into()],
                ..Default::default()
            },
        );
        assert!(r.results.is_empty());
    }

    #[test]
    fn root_name_is_not_a_match_all_token() {
        // "u" is the root's last component; it must not match every entry.
        let r = search(&[&seg()], &q("home"));
        assert!(r.results.is_empty());
    }

    #[test]
    fn folder_match_alone_does_not_return_its_contents() {
        let r = search(&[&seg()], &q("2024"));
        assert_eq!(names(&r), vec!["2024"]);
        let r = search(&[&seg()], &q("documents"));
        assert_eq!(names(&r), vec!["Documents"]);
    }

    #[test]
    fn empty_query_returns_nothing() {
        let r = search(&[&seg()], &q("   "));
        assert!(r.results.is_empty());
    }

    #[test]
    fn limit_is_applied_after_ranking() {
        let mut query = q("pdf");
        query.limit = Some(1);
        let r = search(&[&seg()], &query);
        assert_eq!(r.results.len(), 1);
        assert_eq!(r.total_matches, 3);
    }

    #[test]
    fn results_carry_metadata_and_full_path() {
        let r = search(&[&seg()], &q("IMG_1234"));
        let x = &r.results[0];
        assert_eq!(x.extension, "heic");
        assert_eq!(x.size, 3_000_000);
        assert!(x.path.ends_with("IMG_1234.HEIC"));
        assert!(x.path.starts_with("/home/u"));
    }
}
