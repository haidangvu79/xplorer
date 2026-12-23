// SmartFile phase 4.0: where should the text of documents be indexed?
// Compares SQLite FTS5 with the existing in-memory engine on synthetic
// documents (Vietnamese, French and English words, Zipf-distributed).
//
// Run: cd apps/src-tauri && cargo bench --bench content_index -- <variant> <docs> <KB per doc>
//   variant: fts | fts-exact | fts-text | old
// Or on real files, with the finished index (needs a release build of the app):
//   cargo bench --bench content_index -- real <empty folder for the index> [folder to read]
// Without a folder: the PDF and Office files known to the name index.
use std::time::Instant;
use xplorer::search::global::fold::fold;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    /// In [0, 1)
    fn unit(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
}

const ONSETS: &[&str] = &[
    "", "b", "c", "ch", "d", "đ", "g", "h", "kh", "l", "m", "n", "ng", "nh", "ph", "qu", "r", "s",
    "t", "th", "tr", "v", "x",
];
const RIMES: &[&str] = &[
    "a", "á", "à", "ả", "ạ", "an", "ảnh", "ang", "ay", "ế", "ên", "ện", "i", "ìn", "iết", "o", "ỏ",
    "ong", "ồng", "ợp", "ơn", "u", "ủa", "ung", "ước", "ương", "uyên", "ý",
];
const STEMS: &[&str] = &[
    "report", "invoice", "contract", "project", "système", "données", "réunion", "analyse",
    "network", "budget", "model", "service", "client", "facture", "étude", "version",
];

/// About 600 syllables plus 40,000 longer words, most frequent first.
fn vocabulary() -> Vec<String> {
    let mut words: Vec<String> = Vec::new();
    for rime in RIMES {
        for onset in ONSETS {
            words.push(format!("{onset}{rime}"));
        }
    }
    let mut rng = Rng(7);
    for i in (1..words.len()).rev() {
        words.swap(i, (rng.next() % (i as u64 + 1)) as usize);
    }
    for i in 0..40_000 {
        words.push(format!("{}{i}", STEMS[i % STEMS.len()]));
    }
    words
}

fn document(vocabulary: &[String], rng: &mut Rng, bytes: usize) -> String {
    let mut out = String::with_capacity(bytes + 32);
    let ln = (vocabulary.len() as f64).ln();
    while out.len() < bytes {
        // Zipf with exponent 1: rank = exp(uniform * ln(n))
        let rank = (rng.unit() * ln).exp() as usize - 1;
        out.push_str(&vocabulary[rank.min(vocabulary.len() - 1)]);
        out.push(if rng.next().is_multiple_of(12) {
            '\n'
        } else {
            ' '
        });
    }
    out
}

/// Half to one and a half times `kb`.
fn sizes(kb: usize, rng: &mut Rng) -> usize {
    (kb as f64 * 1024.0 * (0.5 + rng.unit())) as usize
}

#[cfg(target_os = "macos")]
fn peak_mb() -> u64 {
    // SAFETY: `rusage` is plain integers, filled in by the kernel.
    let mut usage: libc::rusage = unsafe { std::mem::zeroed() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
    usage.ru_maxrss as u64 >> 20
}
#[cfg(not(target_os = "macos"))]
fn peak_mb() -> u64 {
    0
}

/// Median, p95 and maximum in milliseconds of 40 runs.
fn time(mut run: impl FnMut() -> usize) -> (f64, f64, f64, usize) {
    let mut ms = Vec::new();
    let mut hits = 0;
    for _ in 0..40 {
        let start = Instant::now();
        hits = run();
        ms.push(start.elapsed().as_secs_f64() * 1e3);
    }
    ms.sort_by(f64::total_cmp);
    (ms[20], ms[37], ms[39], hits)
}

fn report(label: &str, r: (f64, f64, f64, usize)) {
    println!(
        "{label:<44} p50 {:>7.1}  p95 {:>7.1}  max {:>7.1} ms  {:>6} rows  peak {:>4} MB",
        r.0,
        r.1,
        r.2,
        r.3,
        peak_mb()
    );
}

fn queries(vocabulary: &[String]) -> Vec<(&'static str, Vec<String>)> {
    let w = |i: usize| vocabulary[i].clone();
    vec![
        ("one very common word", vec![w(0)]),
        ("one word", vec![w(200)]),
        ("one rare word", vec![w(5_000)]),
        ("two common words", vec![w(3), w(8)]),
        ("three words", vec![w(20), w(45), w(90)]),
        ("four words", vec![w(10), w(150), w(60), w(300)]),
    ]
}

fn bench_fts(variant: &str, docs: usize, kb: usize) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("content.db");
    let open = || {
        let c = rusqlite::Connection::open(&path).unwrap();
        c.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA cache_size=-32000;",
        )
        .unwrap();
        c
    };
    let columns = match variant {
        "fts-exact" => "folded, exact",
        _ => "folded",
    };
    let mut db = open();
    db.execute_batch(&format!(
        "CREATE TABLE files(id INTEGER PRIMARY KEY, path TEXT UNIQUE, ext TEXT, size INT, mtime INT, text BLOB);
         CREATE VIRTUAL TABLE body USING fts5({columns}, content='', contentless_delete=1);"
    ))
    .unwrap();

    let vocabulary = vocabulary();
    let mut rng = Rng(42);
    let mut raw = 0usize;
    let mut writing = 0.0;
    let mut slowest_commit = 0f64;
    let mut id = 0i64;
    while (id as usize) < docs {
        let batch: Vec<String> = (0..200.min(docs - id as usize))
            .map(|_| {
                let bytes = sizes(kb, &mut rng);
                document(&vocabulary, &mut rng, bytes)
            })
            .collect();
        let start = Instant::now();
        let tx = db.transaction().unwrap();
        for text in &batch {
            id += 1;
            raw += text.len();
            let stored = (variant == "fts-text").then(|| {
                use std::io::Write;
                let mut z =
                    flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
                z.write_all(text.as_bytes()).unwrap();
                z.finish().unwrap()
            });
            tx.prepare_cached("INSERT INTO files VALUES(?1,?2,?3,?4,0,?5)")
                .unwrap()
                .execute(rusqlite::params![
                    id,
                    format!("/Users/someone/Documents/{}/file {id}.pdf", id % 700),
                    ["pdf", "docx", "txt"][id as usize % 3],
                    text.len() as i64,
                    stored
                ])
                .unwrap();
            if variant == "fts-exact" {
                tx.prepare_cached("INSERT INTO body(rowid, folded, exact) VALUES(?1,?2,?3)")
                    .unwrap()
                    .execute(rusqlite::params![id, fold(text), text.to_lowercase()])
                    .unwrap();
            } else {
                tx.prepare_cached("INSERT INTO body(rowid, folded) VALUES(?1,?2)")
                    .unwrap()
                    .execute(rusqlite::params![id, fold(text)])
                    .unwrap();
            }
        }
        tx.commit().unwrap();
        let took = start.elapsed().as_secs_f64();
        writing += took;
        slowest_commit = slowest_commit.max(took);
    }
    db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
        .unwrap();
    let size = std::fs::metadata(&path).unwrap().len();
    println!(
        "{variant}: {docs} docs, {} MB text | write {writing:.1} s ({:.0} MB/s), slowest batch of 200: {:.0} ms | file {} MB = {:.0}% | peak RAM {} MB",
        raw >> 20,
        (raw >> 20) as f64 / writing,
        slowest_commit * 1e3,
        size >> 20,
        size as f64 / raw as f64 * 100.0,
        peak_mb()
    );

    let reader = open();
    let run = |sql: &str, q: &str| {
        time(|| {
            let mut s = reader.prepare_cached(sql).unwrap();
            let rows = s.query_map([q], |r| r.get::<_, i64>(0)).unwrap();
            rows.map(Result::unwrap).count()
        })
    };
    // Not `ORDER BY rank`: that sorts all matches with their positions in
    // memory (500 MB for a common word in 65,000 documents).
    let ranked = "SELECT rowid FROM body WHERE body MATCH ?1 ORDER BY bm25(body) LIMIT 50";
    let quoted = |w: &[String]| {
        w.iter()
            .map(|w| format!("\"{}\"", fold(w)))
            .collect::<Vec<_>>()
    };
    for (label, words) in queries(&vocabulary) {
        let q = quoted(&words);
        report(
            &format!("{label}: all words, best 50"),
            run(ranked, &format!("folded : ({})", q.join(" AND "))),
        );
        if words.len() > 1 {
            let phrase = fold(&words.join(" "));
            report(
                "    as a phrase",
                run(ranked, &format!("folded : \"{phrase}\"")),
            );
            report(
                "    near each other",
                run(ranked, &format!("folded : NEAR({}, 10)", q.join(" "))),
            );
        }
        if variant == "fts-exact" {
            let exact = words.join(" ").to_lowercase();
            report(
                "    with accents",
                run(ranked, &format!("exact : \"{exact}\"")),
            );
        }
    }
    report(
        "one common word in one folder, pdf only",
        run(
            "SELECT body.rowid FROM body JOIN files ON files.id = body.rowid
             WHERE body MATCH ?1 AND files.ext = 'pdf'
               AND files.path >= '/Users/someone/Documents/5/' AND files.path < '/Users/someone/Documents/50'
             ORDER BY bm25(body) LIMIT 50",
            &quoted(&[vocabulary[0].clone()])[0],
        ),
    );
    report("prefix of two letters", run(ranked, "ho*"));

    // Search while another connection keeps writing
    let stop = std::sync::atomic::AtomicBool::new(false);
    std::thread::scope(|s| {
        s.spawn(|| {
            let mut writer = open();
            let mut rng = Rng(99);
            let mut n = docs as i64;
            while !stop.load(std::sync::atomic::Ordering::Relaxed) {
                let tx = writer.transaction().unwrap();
                for _ in 0..50 {
                    n += 1;
                    let text = document(&vocabulary, &mut rng, kb * 1024);
                    tx.execute(
                        "INSERT INTO body(rowid, folded) VALUES(?1,?2)",
                        rusqlite::params![n, fold(&text)],
                    )
                    .unwrap();
                }
                tx.commit().unwrap();
            }
        });
        let q = quoted(&queries(&vocabulary)[4].1).join(" AND ");
        report("three words while indexing", run(ranked, &q));
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
    });

    // One changed file: remove and add again
    let mut rng = Rng(5);
    let mut next = 1i64;
    report(
        "replace one document",
        time(|| {
            let text = document(&vocabulary, &mut rng, kb * 1024);
            let tx = db.transaction().unwrap();
            tx.execute("DELETE FROM body WHERE rowid = ?1", [next])
                .unwrap();
            tx.execute(
                "INSERT INTO body(rowid, folded) VALUES(?1,?2)",
                rusqlite::params![next, fold(&text)],
            )
            .unwrap();
            tx.commit().unwrap();
            next += 1;
            1
        }),
    );
    println!("peak RAM at the end: {} MB", peak_mb());
}

fn bench_old(docs: usize, kb: usize) {
    const STOP_AT_MB: u64 = 4_000;
    let vocabulary = vocabulary();
    let mut rng = Rng(42);
    let mut index = xplorer::search::index::SearchIndex::new();
    let (mut raw, mut writing, mut done) = (0usize, 0.0, 0usize);
    for id in 0..docs {
        // The engine reads at most 32 KB of each file
        let bytes = sizes(kb, &mut rng).min(32 * 1024);
        let text = document(&vocabulary, &mut rng, bytes);
        raw += text.len();
        let path = format!("/Users/someone/Documents/{}/file {id}.txt", id % 700);
        let start = Instant::now();
        index.index_document(&path, &text, "text", text.len() as u64, 0);
        writing += start.elapsed().as_secs_f64();
        done += 1;
        if id % 500 == 0 && peak_mb() > STOP_AT_MB {
            println!("stopped at {STOP_AT_MB} MB of RAM");
            break;
        }
    }
    let start = Instant::now();
    index.rebuild_fst();
    index.update_scorer_stats();
    println!(
        "old: {done} docs, {} MB text | index {writing:.1} s, finish {:.1} s | own estimate {} MB, peak RAM {} MB",
        raw >> 20,
        start.elapsed().as_secs_f64(),
        index.estimated_memory_bytes() >> 20,
        peak_mb()
    );
    for (label, words) in queries(&vocabulary) {
        report(label, time(|| index.search(&words.join(" "), 50).len()));
    }
}

fn bench_real(data: &std::path::Path, folder: Option<&String>) {
    use std::sync::Arc;
    use xplorer::search::content::extract::Reader;
    use xplorer::search::content::manager::State;
    use xplorer::search::content::query::ContentQuery;
    use xplorer::search::content::settings::ContentSettings;
    use xplorer::search::content::ContentIndex;
    use xplorer::search::global::{persist, GlobalIndex, GlobalIndexSettings, GlobalQuery};

    // Neither index is written to: this one is a copy in memory
    let names = match folder {
        Some(folder) => {
            let settings = GlobalIndexSettings {
                roots: vec![folder.clone()],
                ..Default::default()
            };
            let names = GlobalIndex::new(settings, data.join("names.bin"), false);
            names.load_from_disk();
            names.run_scan(None);
            names
        }
        None => {
            let copy = data.join("names.bin");
            std::fs::copy(persist::index_path(), &copy).unwrap();
            let names = GlobalIndex::new(GlobalIndexSettings::default(), copy, false);
            names.load_from_disk();
            names
        }
    };
    let names = Arc::new(names);
    let by_name = || {
        ["report", "in", "hop dong", "invoice 2024"].map(|text| {
            let q = GlobalQuery {
                text: text.into(),
                ..Default::default()
            };
            time(|| names.search(&q).results.len())
        })
    };
    let app = std::env::current_exe().unwrap().with_file_name("xplorer");
    let app = app.parent().unwrap().parent().unwrap().join("xplorer");
    let index = Arc::new(ContentIndex::new(
        Arc::clone(&names),
        data,
        Reader::with_program(app),
    ));
    index
        .set_settings(ContentSettings {
            enabled: true,
            text: folder.is_some(),
            code: folder.is_some(),
            data: folder.is_some(),
            ..Default::default()
        })
        .unwrap();
    let alone = by_name();
    let before = peak_mb();
    let start = Instant::now();
    index.start();
    std::thread::sleep(std::time::Duration::from_secs(1));
    let busy = index.status().state == State::Working;
    let meanwhile = by_name();
    while index.status().state != State::Idle {
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let mut status = index.status();
    status.current = None;
    println!(
        "read in {:.0} s | peak RAM {before} -> {} MB | {status:?}",
        start.elapsed().as_secs_f64(),
        peak_mb()
    );
    println!("files by name, alone and while documents are read ({busy}):");
    for (a, b) in alone.into_iter().zip(meanwhile) {
        report("  alone", a);
        report("  meanwhile", b);
    }
    for text in [
        "report",
        "nha",
        "hop dong",
        "hợp đồng",
        "bien ban hop",
        "invoice 2024",
        "the ",
        "search index",
    ] {
        let mut missing = 0;
        let result = time(|| {
            let q = ContentQuery {
                text: text.into(),
                ..Default::default()
            };
            let r = index.search(&q).unwrap();
            missing = r.results.iter().filter(|r| r.excerpt.is_none()).count();
            r.results.len()
        });
        report(&format!("\"{text}\" ({missing} without excerpt)"), result);
    }
    index.stop();
    index.clear().unwrap();
}

fn main() {
    let args: Vec<String> = std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with("--"))
        .collect();
    let number =
        |i: usize, default: usize| args.get(i).and_then(|a| a.parse().ok()).unwrap_or(default);
    let variant = args.first().map_or("fts", String::as_str);
    let (docs, kb) = (number(1, 2_000), number(2, 8));
    match variant {
        "old" => bench_old(docs, kb),
        "real" => bench_real(args[1].as_ref(), args.get(2)),
        _ => bench_fts(variant, docs, kb),
    }
}
