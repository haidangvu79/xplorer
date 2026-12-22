// The parts together: files on disk, name index, database and queries.
// PDF and Office files need the app's own binary: see tests/content_index.rs.

use super::extract::{Problem, Reader};
use super::manager::{ContentIndex, Round, State};
use super::query::{ContentQuery, ContentSearchResponse, Match};
use super::settings::ContentSettings;
use crate::search::global::live::ChangeBatch;
use crate::search::global::{GlobalIndex, GlobalIndexSettings};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

struct Setup {
    _tmp: tempfile::TempDir,
    data: PathBuf,
    docs: PathBuf,
    names: Arc<GlobalIndex>,
    index: Arc<ContentIndex>,
    round: Round,
}

/// Write a file that was last changed `age` seconds ago.
fn write(path: &Path, text: &str, age: u64) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
    let time = SystemTime::now() - Duration::from_secs(age);
    let file = fs::File::options().write(true).open(path).unwrap();
    file.set_modified(time).unwrap();
}

impl Setup {
    fn new(files: &[(&str, &str)]) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(tmp.path()).unwrap();
        let (data, docs) = (base.join("data"), base.join("docs"));
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(&docs).unwrap();
        for (i, (name, text)) in files.iter().enumerate() {
            write(&docs.join(name), text, 1000 + i as u64);
        }
        let settings = GlobalIndexSettings {
            roots: vec![docs.to_string_lossy().to_string()],
            ..Default::default()
        };
        let names = Arc::new(GlobalIndex::new(settings, data.join("names.bin"), false));
        names.load_from_disk();
        names.run_scan(None);
        ContentSettings {
            enabled: true,
            ..Default::default()
        }
        .save(&data.join("content_index_settings.json"))
        .unwrap();
        let mut s = Setup {
            index: open(&names, &data),
            _tmp: tmp,
            data,
            docs,
            names,
            round: Round::default(),
        };
        s.settle();
        s
    }

    /// As if everything had been read long ago: a file that was read a moment
    /// ago is left alone for a while.
    fn rested(&self) {
        let db = rusqlite::Connection::open(self.data.join("content_index.db")).unwrap();
        db.execute("UPDATE files SET indexed_at = 1", []).unwrap();
    }

    /// Work until there is nothing left to do.
    fn settle(&mut self) -> State {
        for _ in 0..200 {
            self.index.step(&mut self.round).unwrap();
            let state = self.index.status().state;
            if self.round.read.is_empty() || state == State::Full || state == State::Paused {
                // Once more: the last batch may have found stale files
                self.index.step(&mut self.round).unwrap();
                if self.round.read.is_empty() || state == State::Full {
                    return self.index.status().state;
                }
            }
        }
        panic!("never done: {:?}", self.index.status());
    }

    /// The app is started again.
    fn restart(&mut self) {
        self.rested();
        self.index = open(&self.names, &self.data);
        self.round = Round::default();
        self.settle();
    }

    fn changed(&mut self, names: &[&str]) {
        self.rested();
        self.names.apply_batch(ChangeBatch {
            paths: names.iter().map(|n| self.docs.join(n)).collect(),
            ..Default::default()
        });
        self.settle();
    }

    fn set(&mut self, change: impl FnOnce(&mut ContentSettings)) {
        let mut s = self.index.settings();
        change(&mut s);
        self.index.set_settings(s).unwrap();
        self.settle();
    }

    fn query(&self, q: ContentQuery) -> ContentSearchResponse {
        self.index.search(&q).unwrap()
    }

    /// Names of the files found, in order.
    fn find(&self, text: &str) -> Vec<String> {
        let q = ContentQuery {
            text: text.into(),
            ..Default::default()
        };
        names(&self.query(q))
    }
}

fn open(names: &Arc<GlobalIndex>, data: &Path) -> Arc<ContentIndex> {
    let reader = Reader::with_program("/no/such/program".into());
    Arc::new(ContentIndex::new(Arc::clone(names), data, reader))
}

fn names(r: &ContentSearchResponse) -> Vec<String> {
    r.results.iter().map(|r| r.name.clone()).collect()
}

const FILLER: &str = "một hai ba bốn năm sáu bảy tám chín mười mười một mười hai ";

#[test]
fn finds_text_without_accents_best_match_first() {
    let scattered = format!("thuê xe {FILLER} đồng hồ {FILLER} hợp kim");
    let near = "hợp nhất các đồng minh rồi thuê";
    let s = Setup::new(&[
        ("scattered.txt", &scattered),
        ("near.txt", near),
        ("sub/phrase.md", "Bản HỢP ĐỒNG thuê nhà"),
        ("other.txt", "không liên quan"),
        ("code.rs", "// hợp đồng thuê"),
    ]);
    assert_eq!(
        s.find("hop dong thue "),
        ["phrase.md", "near.txt", "scattered.txt"]
    );
    let r = s.query(ContentQuery {
        text: "hop dong thue ".into(),
        ..Default::default()
    });
    let matched: Vec<_> = r.results.iter().map(|r| r.matched).collect();
    assert_eq!(matched, [Match::Phrase, Match::Near, Match::Words]);
    let first = r.results[0].excerpt.as_ref().unwrap();
    assert_eq!(first.text, "Bản HỢP ĐỒNG thuê nhà");
    assert_eq!(first.marks.len(), 3);
    assert!(!r.more && !r.cancelled);

    // While typing, in quotes, and what must not be found
    assert_eq!(s.find("khong lien qu"), ["other.txt"]);
    assert_eq!(s.find("\"hop dong thue\""), ["phrase.md"]);
    assert!(s.find("h").is_empty());
    assert!(s.find("\"").is_empty());
    assert!(s.find("vắng mặt").is_empty());
}

#[test]
fn typed_accents_decide_between_equal_matches() {
    let s = Setup::new(&[
        ("a.txt", "chuyện con ma nhà họ Hứa"),
        ("b.txt", "chuyện con má nhà họ Hứa"),
        ("c.txt", "chuyện con mạ nhà họ Hứa"),
    ]);
    assert_eq!(s.find("má ")[0], "b.txt");
    assert_eq!(s.find("mạ ")[0], "c.txt");
    assert_eq!(s.find("ma ").len(), 3);
}

#[test]
fn filters_and_limit() {
    let s = Setup::new(&[
        ("a/one.txt", "budget"),
        ("a/two.csv", "budget and more budget"),
        ("ab/three.txt", "budget"),
    ]);
    let go = |change: fn(&mut ContentQuery, &Path)| {
        let mut q = ContentQuery {
            text: "budget".into(),
            ..Default::default()
        };
        change(&mut q, &s.docs);
        let r = s.query(q);
        let mut n = names(&r);
        n.sort();
        (n, r.more)
    };
    let scope = |q: &mut ContentQuery, docs: &Path| {
        q.scope = Some(docs.join("a").to_string_lossy().to_string());
    };
    assert_eq!(go(scope).0, ["one.txt", "two.csv"]);
    assert_eq!(
        go(|q, _| q.extensions = vec![".TXT".into()]).0,
        ["one.txt", "three.txt"]
    );
    assert_eq!(go(|q, _| q.size_min = Some(10)).0, ["two.csv"]);
    assert_eq!(
        go(|q, _| q.modified_after = Some(crate::utils::now_secs() as i64))
            .0
            .len(),
        0
    );
    let (some, more) = go(|q, _| q.limit = Some(2));
    assert_eq!((some.len(), more), (2, true));
    assert_eq!(go(|q, _| q.limit = Some(3)).1, false);
}

#[test]
fn follows_changes() {
    let mut s = Setup::new(&[
        ("a.txt", "apple"),
        ("b.txt", "banana"),
        ("dir/c.txt", "cherry"),
    ]);
    write(&s.docs.join("a.txt"), "apricot instead", 100);
    write(&s.docs.join("new.txt"), "nectarine", 90);
    fs::remove_file(s.docs.join("b.txt")).unwrap();
    s.changed(&["a.txt", "new.txt", "b.txt"]);
    assert!(s.find("apple").is_empty() && s.find("banana").is_empty());
    assert_eq!(
        (s.find("apricot"), s.find("nectarine")),
        (vec!["a.txt".into()], vec!["new.txt".into()])
    );

    // A renamed folder: the files are known by their size and date
    fs::rename(s.docs.join("dir"), s.docs.join("renamed")).unwrap();
    s.changed(&["dir", "renamed"]);
    let r = s.query(ContentQuery {
        text: "cherry".into(),
        ..Default::default()
    });
    assert!(r.results[0].path.ends_with("renamed/c.txt"));
    assert_eq!(r.results.len(), 1);
    let status = s.index.status();
    assert_eq!((status.total, status.done, status.pending), (3, 3, 0));
    assert_eq!(status.state, State::Idle);
}

#[test]
fn a_file_that_was_just_read_rests() {
    let mut s = Setup::new(&[("a.txt", "before")]);
    write(&s.docs.join("a.txt"), "after!", 100);
    s.names.apply_batch(ChangeBatch {
        paths: [s.docs.join("a.txt")].into(),
        ..Default::default()
    });
    s.settle();
    let status = s.index.status();
    assert_eq!(
        (status.state, status.pending, status.total),
        (State::Working, 1, 1)
    );
    assert_eq!(s.find("before"), ["a.txt"]);
    s.rested();
    s.changed(&["a.txt"]);
    s.index.set_paused(false); // look again now
    s.settle();
    assert_eq!(s.find("after"), ["a.txt"]);
}

#[test]
fn notices_what_changed_while_the_app_was_closed() {
    let mut s = Setup::new(&[("a.txt", "before"), ("b.txt", "same")]);
    // Same folder, same names: the folder's date does not change
    write(&s.docs.join("a.txt"), "after!", 100);
    s.restart();
    assert_eq!(
        (
            s.find("after"),
            s.find("before").len(),
            s.find("same").len()
        ),
        (vec!["a.txt".into()], 0, 1)
    );
}

#[test]
fn a_disk_that_is_away_stays_searchable() {
    let mut s = Setup::new(&[("a.txt", "content on a disk")]);
    let away = s.docs.with_extension("away");
    fs::rename(&s.docs, &away).unwrap();
    s.names.run_scan(None); // finds the folder missing
    s.settle();
    let r = s.query(ContentQuery {
        text: "content".into(),
        ..Default::default()
    });
    assert_eq!(r.results.len(), 1);
    assert!(r.results[0].offline && r.results[0].excerpt.is_none());
    let status = s.index.status();
    assert_eq!((status.total, status.offline), (0, 1));

    // Back, with a file changed on another computer
    s.rested();
    write(&away.join("a.txt"), "different now", 50);
    fs::rename(&away, &s.docs).unwrap();
    s.names.run_scan(None);
    s.settle();
    assert_eq!(
        (s.find("different"), s.find("disk").len()),
        (vec!["a.txt".into()], 0)
    );
}

#[test]
fn settings_take_effect() {
    let long = format!("{} needle", "x ".repeat(20 << 10));
    let mut s = Setup::new(&[
        ("a.txt", "alpha"),
        ("b.rs", "beta"),
        ("long.md", &long),
        ("bin.txt", "a\0b"),
    ]);
    assert!(s.find("beta").is_empty());
    s.set(|s| s.code = true);
    assert_eq!(s.find("beta"), ["b.rs"]);
    s.set(|s| s.text = false);
    assert!(s.find("alpha").is_empty());
    assert_eq!(s.index.status().total, 1);
    s.set(|s| s.text = true);

    // Files cut at the old limit are read again with the new one
    s.set(|s| s.max_text_kb = 16);
    s.set(|s| s.text = false);
    s.set(|s| s.text = true);
    assert!(s.find("needle").is_empty());
    s.set(|s| s.max_text_kb = 64);
    assert_eq!(s.find("needle"), ["long.md"]);

    let status = s.index.status();
    assert_eq!(
        (status.total, status.done, status.problems.len()),
        (4, 3, 1)
    );
    assert_eq!(status.problems[0].problem, Problem::NotText);
    let problems = s.index.problems(None, 10).unwrap();
    assert!(problems[0].0.ends_with("bin.txt"));
}

#[test]
fn pause_full_and_clear() {
    let mut s = Setup::new(&[("a.txt", "alpha")]);
    s.index.set_paused(true);
    write(&s.docs.join("b.txt"), "beta", 100);
    s.names.apply_batch(ChangeBatch {
        paths: [s.docs.join("b.txt")].into(),
        ..Default::default()
    });
    s.index.step(&mut s.round).unwrap();
    assert_eq!(s.index.status().state, State::Paused);
    assert_eq!((s.find("alpha").len(), s.find("beta").len()), (1, 0));

    s.index.set_paused(false);
    s.set(|s| s.max_index_mb = 0);
    assert_eq!(s.index.status().state, State::Full);
    assert_eq!((s.index.status().pending, s.find("beta").len()), (1, 0));
    s.set(|s| s.max_index_mb = 100);
    assert_eq!(
        (s.index.status().state, s.find("beta").len()),
        (State::Idle, 1)
    );

    let left = |s: &Setup| {
        fs::read_dir(&s.data)
            .unwrap()
            .filter(|f| {
                f.as_ref()
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .contains(".db")
            })
            .count()
    };
    assert!(left(&s) >= 1);
    s.index.clear().unwrap();
    assert_eq!((left(&s), s.index.status().state), (0, State::Off));
    assert!(!s.index.settings().enabled && s.find("alpha").is_empty());
    s.index.step(&mut s.round).unwrap();
    assert_eq!(left(&s), 0, "nothing is created while it is off");
    s.set(|s| s.enabled = true);
    assert_eq!(s.find("alpha"), ["a.txt"]);
}

#[test]
fn excerpts_on_request_only_for_indexed_files() {
    let s = Setup::new(&[("a.txt", "some alpha text"), ("b.rs", "alpha in code")]);
    let get = |name: &str| {
        let path = s.docs.join(name);
        s.index.excerpt(&path.to_string_lossy(), "alpha").unwrap()
    };
    assert_eq!(get("a.txt").unwrap().text, "some alpha text");
    assert_eq!(get("b.rs"), None);
    // Changed since it was read: no excerpt rather than a wrong one
    write(&s.docs.join("a.txt"), "alpha moved", 10);
    assert_eq!(get("a.txt"), None);
}

#[test]
fn searching_while_indexing_and_many_at_once() {
    let mut s = Setup::new(&[]);
    for i in 0..300 {
        write(
            &s.docs.join(format!("f{i}.txt")),
            &format!("{} common word{i}", FILLER.repeat(20)),
            100,
        );
    }
    s.names.run_scan(None);
    let index = Arc::clone(&s.index);
    std::thread::scope(|scope| {
        for _ in 0..3 {
            scope.spawn(|| {
                for _ in 0..40 {
                    let q = ContentQuery {
                        text: "common".into(),
                        ..Default::default()
                    };
                    index.search(&q).unwrap();
                }
            });
        }
        s.settle();
    });
    assert_eq!(s.index.status().done, 300);
    assert_eq!(s.find("word299"), ["f299.txt"]);
}

#[test]
fn clearing_during_the_work_leaves_nothing_behind() {
    let s = Setup::new(&[]);
    for i in 0..200 {
        write(&s.docs.join(format!("f{i}.txt")), &FILLER.repeat(50), 100);
    }
    s.names.run_scan(None);
    s.index.start();
    for i in 0..8 {
        let mut settings = s.index.settings();
        settings.enabled = true;
        s.index.set_settings(settings).unwrap();
        std::thread::sleep(Duration::from_millis(5 * i));
        s.index.clear().unwrap();
        s.find("mười");
        std::thread::sleep(Duration::from_millis(20));
        assert!(!s.data.join("content_index.db").exists(), "round {i}");
        assert_eq!(s.index.status().state, State::Off);
    }
    s.index.stop();
}
