// SmartFile content search — the background reader (singleton).
//
// One thread compares the name index with the database, reads what is missing
// one file at a time and writes the texts in batches. Searches use their own
// connection and never wait for it.

use rusqlite::{Connection, InterruptHandle};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tracing::{info, warn};

use super::extract::{Extracted, Kind, Problem, Reader};
use super::plan::{plan, Candidate, Context, Plan, Root};
use super::settings::ContentSettings;
use super::store::{self, Change, Store};
use crate::search::global::live::ChangeBatch;
use crate::search::global::manager::{lock, read, GlobalIndex};
use crate::search::global::scanner::is_dataless;
use crate::search::global::store::{flags, EntryKind, RootState};
use crate::utils::now_secs;

/// How often to look for changes in the name index.
const LOOK: Duration = Duration::from_secs(2);
/// Shortest time between two comparisons while there is still work to do.
const REPLAN: Duration = Duration::from_secs(10);
/// One transaction holds at most this many files, this much text and this
/// long a wait.
const BATCH_FILES: usize = 64;
const BATCH_BYTES: usize = 4 << 20;
const BATCH_TIME: Duration = Duration::from_millis(1500);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// Switched off by the user, or the name index is.
    Off,
    /// Waiting for the name index.
    Starting,
    Working,
    /// Everything is read.
    Idle,
    Paused,
    /// The size limit of the index is reached.
    Full,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProblemCount {
    pub problem: Problem,
    pub count: usize,
}

/// `total` = `done` + `pending` + all `problems`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentStatus {
    pub state: State,
    pub total: usize,
    /// Files whose text can be searched
    pub done: usize,
    pub pending: usize,
    pub problems: Vec<ProblemCount>,
    /// Files in the cloud only that were not read before; they are never
    /// downloaded for this.
    pub cloud_only: usize,
    /// Files on disks that are not connected; still searchable.
    pub offline: usize,
    pub current: Option<String>,
    pub index_bytes: u64,
    pub last_error: Option<String>,
}

#[derive(Default)]
struct Progress {
    state: Option<State>,
    done: usize,
    pending: usize,
    problems: HashMap<Problem, usize>,
    cloud_only: usize,
    offline: usize,
    current: Option<String>,
    index_bytes: u64,
    last_error: Option<String>,
}

pub(super) struct SearchConnection {
    pub db: Mutex<Option<Connection>>,
    /// Stops the query that is running
    pub interrupt: Mutex<Option<InterruptHandle>>,
    /// Number of the latest query
    pub latest: AtomicU64,
}

pub struct ContentIndex {
    pub(super) names: Arc<GlobalIndex>,
    settings: Mutex<ContentSettings>,
    settings_path: PathBuf,
    pub(super) db_path: PathBuf,
    /// Held while writing; `None` until first used and after clearing
    store: Mutex<Option<Store>>,
    pub(super) search: SearchConnection,
    reader: Reader,
    progress: Mutex<Progress>,
    paused: AtomicBool,
    stopping: AtomicBool,
    /// Counts settings changes, so that work planned before them is dropped
    epoch: AtomicU64,
    wake: (Mutex<bool>, Condvar),
    started: u64,
}

static INSTANCE: OnceLock<Arc<ContentIndex>> = OnceLock::new();

pub fn content() -> Arc<ContentIndex> {
    INSTANCE
        .get_or_init(|| {
            let dir = crate::search::global::settings::data_dir();
            Arc::new(ContentIndex::new(
                crate::search::global::global(),
                &dir,
                Reader::new(),
            ))
        })
        .clone()
}

/// What `scan_names` found.
struct Names {
    candidates: Vec<Candidate>,
    roots: Vec<Root>,
}

/// Changes whenever the name index does.
type Fingerprint = (u64, Vec<(String, RootState, usize, u64, u64, u64)>);

impl ContentIndex {
    pub fn new(names: Arc<GlobalIndex>, dir: &Path, reader: Reader) -> Self {
        let settings_path = dir.join("content_index_settings.json");
        Self {
            names,
            settings: Mutex::new(ContentSettings::load(&settings_path)),
            settings_path,
            db_path: dir.join("content_index.db"),
            store: Mutex::new(None),
            search: SearchConnection {
                db: Mutex::new(None),
                interrupt: Mutex::new(None),
                latest: AtomicU64::new(0),
            },
            reader,
            progress: Mutex::new(Progress::default()),
            paused: AtomicBool::new(false),
            stopping: AtomicBool::new(false),
            epoch: AtomicU64::new(0),
            wake: (Mutex::new(false), Condvar::new()),
            started: now_secs(),
        }
    }

    pub fn start(self: &Arc<Self>) {
        let me = Arc::clone(self);
        let _ = std::thread::Builder::new()
            .name("content-index".into())
            .spawn(move || {
                crate::utils::lower_thread_priority();
                me.run();
            });
    }

    /// Stop for good (the app is closing).
    pub fn stop(&self) {
        self.stopping.store(true, Ordering::SeqCst);
        self.interrupt_work();
    }

    pub fn settings(&self) -> ContentSettings {
        lock(&self.settings).clone()
    }

    pub fn set_settings(&self, new: ContentSettings) -> Result<(), String> {
        new.save(&self.settings_path)?;
        let old = std::mem::replace(&mut *lock(&self.settings), new.clone());
        if old.max_text() != new.max_text() {
            if let Some(store) = lock(&self.store).as_ref() {
                store.forget_truncated().map_err(|e| e.to_string())?;
            }
        }
        self.interrupt_work();
        Ok(())
    }

    pub fn set_paused(&self, paused: bool) {
        self.paused.store(paused, Ordering::SeqCst);
        self.interrupt_work();
    }

    /// Switch the content search off and delete everything it has stored.
    pub fn clear(&self) -> Result<(), String> {
        let settings = ContentSettings {
            enabled: false,
            ..self.settings()
        };
        self.set_settings(settings)?;
        // Wait for the batch being written, then for the query being answered
        let mut store = lock(&self.store);
        *store = None;
        if let Some(handle) = lock(&self.search.interrupt).as_ref() {
            handle.interrupt();
        }
        let mut search = lock(&self.search.db);
        *search = None;
        let result = store::remove_files(&self.db_path);
        *lock(&self.progress) = Progress {
            state: Some(State::Off),
            ..Progress::default()
        };
        result
    }

    /// Give up the file being read and look at everything again.
    fn interrupt_work(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        self.reader.cancel.store(true, Ordering::SeqCst);
        *lock(&self.wake.0) = true;
        self.wake.1.notify_all();
    }

    pub fn status(&self) -> ContentStatus {
        let active = self.settings().enabled && self.names.settings().enabled;
        let p = lock(&self.progress);
        let mut problems: Vec<ProblemCount> = p
            .problems
            .iter()
            .filter(|(_, count)| **count > 0)
            .map(|(problem, count)| ProblemCount {
                problem: *problem,
                count: *count,
            })
            .collect();
        problems.sort_by_key(|c| (std::cmp::Reverse(c.count), c.problem.id()));
        ContentStatus {
            state: match p.state {
                _ if !active => State::Off,
                Some(State::Error) => State::Error,
                _ if self.paused.load(Ordering::SeqCst) => State::Paused,
                // Switched on a moment ago
                None | Some(State::Off) => State::Starting,
                Some(state) => state,
            },
            total: p.done + p.pending + problems.iter().map(|c| c.count).sum::<usize>(),
            done: p.done,
            pending: p.pending,
            problems,
            cloud_only: p.cloud_only,
            offline: p.offline,
            current: p.current.clone(),
            index_bytes: p.index_bytes,
            last_error: p.last_error.clone(),
        }
    }

    pub fn problems(
        &self,
        only: Option<Problem>,
        limit: usize,
    ) -> Result<Vec<(String, Problem)>, String> {
        match lock(&self.store).as_ref() {
            Some(store) => store.problems(only, limit).map_err(|e| e.to_string()),
            None => Ok(Vec::new()),
        }
    }

    // ----- background thread --------------------------------------------

    fn run(self: &Arc<Self>) {
        let mut round = Round::default();
        while !self.stopping.load(Ordering::SeqCst) {
            let wait = match self.step(&mut round) {
                Ok(wait) => wait,
                // Switched off in the middle of it
                Err(_) if !self.settings().enabled => continue,
                Err(e) => {
                    warn!("[ContentIndex] {e}");
                    {
                        let mut p = lock(&self.progress);
                        p.state = Some(State::Error);
                        p.last_error = Some(e);
                    }
                    // The database may be gone or full: open it again later
                    *lock(&self.store) = None;
                    round = Round::default();
                    Duration::from_secs(30)
                }
            };
            let woken = lock(&self.wake.0);
            let (mut woken, _) = self
                .wake
                .1
                .wait_timeout_while(woken, wait, |woken| !*woken)
                .unwrap_or_else(|e| e.into_inner());
            *woken = false;
        }
    }

    /// Do some work. Returns how long to wait before the next step.
    pub(super) fn step(self: &Arc<Self>, round: &mut Round) -> Result<Duration, String> {
        // In this order: a change after this line cancels what follows
        self.reader.cancel.store(false, Ordering::SeqCst);
        let epoch = self.epoch.load(Ordering::SeqCst);
        let settings = self.settings();
        if !settings.enabled || !self.names.settings().enabled {
            lock(&self.progress).state = Some(State::Off);
            *round = Round::default();
            // The name index does not tell when it is switched on again
            return Ok(Duration::from_secs(if settings.enabled { 5 } else { 3600 }));
        }
        if self.paused.load(Ordering::SeqCst) {
            lock(&self.progress).current = None;
            return Ok(Duration::from_secs(3600));
        }
        if !self.names.is_loaded() {
            lock(&self.progress).state = Some(State::Starting);
            return Ok(Duration::from_millis(200));
        }

        let fingerprint = self.fingerprint();
        let now = now_secs();
        let changed = round.fingerprint.as_ref() != Some(&fingerprint);
        let due = round.look_again.is_some_and(|t| t <= now);
        let recent = round.planned.is_some_and(|t| t.elapsed() < REPLAN);
        let busy = !round.read.is_empty();
        if round.epoch != Some(epoch) || ((changed || due) && !(busy && recent)) {
            self.make_plan(round, &settings, now)?;
            round.fingerprint = Some(fingerprint);
            round.epoch = Some(epoch);
            round.planned = Some(Instant::now());
        }

        if round.read.is_empty() {
            if !round.tidy {
                self.with_store(|s| s.tidy())?;
                round.tidy = true;
            }
            let mut p = lock(&self.progress);
            p.current = None;
            p.state = Some(if p.pending == 0 {
                State::Idle
            } else {
                State::Working
            });
            return Ok(LOOK);
        }
        if lock(&self.progress).index_bytes >= u64::from(settings.max_index_mb) << 20 {
            let mut p = lock(&self.progress);
            p.current = None;
            p.state = Some(State::Full);
            return Ok(LOOK);
        }
        lock(&self.progress).state = Some(State::Working);
        self.read_batch(round, &settings, epoch)?;
        round.tidy = false;
        Ok(Duration::ZERO)
    }

    fn with_store<T>(
        &self,
        f: impl FnOnce(&mut Store) -> rusqlite::Result<T>,
    ) -> Result<T, String> {
        let mut store = lock(&self.store);
        // `clear` switches off first: do not create again what it deletes
        if !self.settings().enabled {
            return Err("the content search is switched off".into());
        }
        if store.is_none() {
            *store = Some(Store::open(&self.db_path)?);
            // It may be a new database: searches must not go on with the old
            *lock(&self.search.db) = None;
        }
        let store = store.as_mut().ok_or("the content index is not open")?;
        f(store).map_err(|e| format!("content index: {e}"))
    }

    fn make_plan(
        &self,
        round: &mut Round,
        settings: &ContentSettings,
        now: u64,
    ) -> Result<(), String> {
        let rows = self.with_store(|s| s.rows())?;
        self.catch_up(round, &rows);
        let names = self.scan_names(settings);
        let cx = Context {
            settings,
            roots: &names.roots,
            now,
            started: self.started,
        };
        let plan = plan(names.candidates, &rows, &cx);
        let Plan {
            read,
            too_large,
            moved,
            removed,
            resting,
            look_again,
            done,
            mut problems,
            cloud_only,
            offline,
        } = plan;
        *problems.entry(Problem::TooLarge).or_default() += too_large.len();
        let changes: Vec<Change> = removed
            .into_iter()
            .map(|id| Change::Remove { id })
            .chain(
                moved
                    .into_iter()
                    .map(|(id, path)| Change::Move { id, path }),
            )
            .chain(too_large.into_iter().map(|c| Change::Put {
                path: c.path,
                kind: c.kind,
                size: c.size,
                mtime: c.mtime,
                result: Err(Problem::TooLarge),
            }))
            .collect();
        let bytes = self.with_store(|s| {
            // In parts, so that a large clean-up does not block the others
            for part in changes.chunks(500) {
                s.apply(part, now)?;
            }
            Ok(s.size())
        })?;
        round.tidy &= changes.is_empty();
        round.look_again = look_again;
        // Taken from the end
        round.read = read;
        round.read.reverse();

        let mut p = lock(&self.progress);
        p.done = done;
        p.pending = round.read.len() + resting;
        p.problems = problems;
        p.cloud_only = cloud_only;
        p.offline = offline;
        p.index_bytes = bytes;
        p.last_error = None;
        Ok(())
    }

    /// The files the name index knows, of the kinds that are switched on.
    fn scan_names(&self, settings: &ContentSettings) -> Names {
        let mut names = Names {
            candidates: Vec::new(),
            roots: Vec::new(),
        };
        let segments = self.names.snapshot();
        for path in self.names.normalized_roots() {
            let segment = segments.iter().find(|s| read(s).root == path);
            // Reading over a lost network connection can block for minutes
            let network = GlobalIndex::is_on_network(Path::new(&path));
            let complete = segment.is_some_and(|s| {
                let s = read(s);
                matches!(s.state, RootState::Ready | RootState::Partial) && s.scanned_at > 0
            }) && !network;
            names.roots.push(Root {
                path: path.clone(),
                complete,
            });
            let Some(segment) = segment.filter(|_| complete) else {
                continue;
            };
            let s = read(segment);
            let kinds: Vec<Option<Kind>> = s
                .exts
                .iter()
                .map(|e| Kind::of(e).filter(|k| settings.includes(*k)))
                .collect();
            for (id, e) in s.entries.iter().enumerate() {
                let Some(kind) = kinds[e.ext as usize] else {
                    continue;
                };
                if e.kind != EntryKind::File || e.flags & flags::DELETED != 0 {
                    continue;
                }
                // Word's marker that a document is open: ~$name.docx
                if s.name(id as u32).starts_with("~$") {
                    continue;
                }
                names.candidates.push(Candidate {
                    path: s.path(id as u32),
                    kind,
                    size: e.size,
                    mtime: e.mtime,
                    cloud: e.flags & flags::DATALESS != 0,
                });
            }
        }
        names
    }

    fn fingerprint(&self) -> Fingerprint {
        let segments = self.names.snapshot();
        let parts = segments
            .iter()
            .map(|s| {
                let s = read(s);
                (
                    s.root.clone(),
                    s.state,
                    s.len(),
                    s.deleted_count,
                    s.scanned_at,
                    s.updated_at,
                )
            })
            .collect();
        (self.names.changes_applied.load(Ordering::Relaxed), parts)
    }

    /// Files changed in place while the app was closed or their disk was away
    /// do not change their folder, so the name index has missed them. Look at
    /// every file that was read, once per disk and start.
    fn catch_up(&self, round: &mut Round, rows: &HashMap<String, store::Row>) {
        let mut online: HashSet<String> = HashSet::new();
        for segment in self.names.snapshot() {
            let s = read(&segment);
            if s.state != RootState::Offline && !s.is_empty() {
                online.insert(s.root.clone());
            }
        }
        online.retain(|root| !GlobalIndex::is_on_network(Path::new(root)));
        let back: Vec<&String> = online.difference(&round.online).collect();
        let changed: HashSet<PathBuf> = rows
            .iter()
            .filter(|(path, _)| {
                back.iter().any(|root| {
                    crate::search::global::store::strip_path_prefix(path, root).is_some()
                })
            })
            .filter(|(path, row)| match std::fs::symlink_metadata(path) {
                Ok(m) => m.len() != row.size || modified(&m) != row.mtime,
                Err(_) => false, // deletions are noticed by the name index
            })
            .map(|(path, _)| PathBuf::from(path))
            .collect();
        round.online = online;
        if !changed.is_empty() {
            info!("[ContentIndex] {} files changed meanwhile", changed.len());
            self.tell_names(changed);
        }
    }

    /// The name index is behind: have it look at these paths again.
    fn tell_names(&self, paths: HashSet<PathBuf>) {
        self.names.apply_batch(ChangeBatch {
            paths,
            ..ChangeBatch::default()
        });
    }

    fn read_batch(
        &self,
        round: &mut Round,
        settings: &ContentSettings,
        epoch: u64,
    ) -> Result<(), String> {
        let start = Instant::now();
        let mut changes: Vec<Change> = Vec::new();
        let mut stale: HashSet<PathBuf> = HashSet::new();
        let mut bytes = 0;
        while changes.len() < BATCH_FILES && bytes < BATCH_BYTES && start.elapsed() < BATCH_TIME {
            if self.epoch.load(Ordering::SeqCst) != epoch {
                break;
            }
            let Some(c) = round.read.pop() else {
                break;
            };
            lock(&self.progress).current = Some(c.path.clone());
            if !is_as_expected(&c) {
                stale.insert(c.path.into());
                continue;
            }
            let result = self
                .reader
                .read(Path::new(&c.path), c.kind, settings.max_text());
            if self.epoch.load(Ordering::SeqCst) != epoch {
                break; // cancelled: this result means nothing
            }
            // Unplugged or replaced while it was read
            if result.is_err() && !is_as_expected(&c) {
                stale.insert(c.path.into());
                continue;
            }
            bytes += result.as_ref().map_or(0, |e: &Extracted| e.text.len());
            changes.push(Change::Put {
                path: c.path,
                kind: c.kind,
                size: c.size,
                mtime: c.mtime,
                result,
            });
        }

        let mut p_problems: HashMap<Problem, usize> = HashMap::new();
        let mut done = 0;
        for change in &changes {
            if let Change::Put { result, .. } = change {
                match result {
                    Ok(_) => done += 1,
                    Err(problem) => *p_problems.entry(*problem).or_default() += 1,
                }
            }
        }
        let size = if changes.is_empty() {
            None
        } else {
            Some(self.with_store(|s| {
                s.apply(&changes, now_secs())?;
                Ok(s.size())
            })?)
        };
        let mut p = lock(&self.progress);
        p.pending = p.pending.saturating_sub(changes.len() + stale.len());
        p.done += done;
        for (problem, count) in p_problems {
            *p.problems.entry(problem).or_default() += count;
        }
        if let Some(size) = size {
            p.index_bytes = size;
        }
        drop(p);
        if !stale.is_empty() {
            self.tell_names(stale);
        }
        Ok(())
    }
}

/// What the background thread remembers between two steps.
#[derive(Default)]
pub(super) struct Round {
    fingerprint: Option<Fingerprint>,
    epoch: Option<u64>,
    planned: Option<Instant>,
    look_again: Option<u64>,
    /// Files still to read, the next one last
    pub(super) read: Vec<Candidate>,
    online: HashSet<String>,
    tidy: bool,
}

fn modified(m: &std::fs::Metadata) -> i64 {
    crate::search::global::scanner::mtime_secs(m)
}

/// Still the file the name index described, and stored on this disk.
fn is_as_expected(c: &Candidate) -> bool {
    std::fs::symlink_metadata(&c.path).is_ok_and(|m| {
        m.is_file() && !is_dataless(&m) && m.len() == c.size && modified(&m) == c.mtime
    })
}
