// SmartFile phase 4: how well are real documents read?
// Takes the PDF and Office files known to the global index, reads each one in
// a process of its own and prints totals only: no names, paths or text.
//
// Run: cd apps/src-tauri && cargo bench --bench extract_documents -- <max PDFs> [reference tool]
// The reference tool gets the path of a PDF or Word file and prints "<pages> <locked>\n<text>".
use std::collections::{BTreeMap, HashSet};
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use xplorer::search::content::extract::{read_document, Kind, Reader};
use xplorer::search::global::fold::fold;
use xplorer::search::global::persist;
use xplorer::search::global::store::{flags, EntryKind};

const TIMEOUT: Duration = Duration::from_secs(20);
const WORKERS: usize = 4;
const MAX_TEXT: usize = 1 << 20;

struct Run {
    /// Exit code; `None` if it was killed for taking too long
    code: Option<i32>,
    out: Vec<u8>,
    ms: f64,
}

fn run(program: &str, args: &[&str]) -> Run {
    let start = Instant::now();
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .expect("the helper starts");
    let mut stdout = child.stdout.take().unwrap();
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = stdout.read_to_end(&mut out);
        out
    });
    let code = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break Some(status.code().unwrap_or(-1));
        }
        if start.elapsed() > TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(5));
    };
    Run {
        code,
        out: reader.join().unwrap(),
        ms: start.elapsed().as_secs_f64() * 1e3,
    }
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

/// Child: read one file. Prints "<peak MB>\n<text>", or "<peak MB>\n<problem>"
/// with exit code 3.
fn read_one(path: &str) -> ! {
    let path = Path::new(path);
    let ext = path.extension().unwrap_or_default().to_string_lossy();
    let result = match Kind::of(&ext.to_lowercase()) {
        Some(Kind::OldOffice) => Reader::new().read(path, Kind::OldOffice, MAX_TEXT),
        _ => read_document(path, MAX_TEXT),
    };
    let (code, text) = match result {
        Ok(e) => (0, e.text),
        Err(problem) => (3, format!("{problem:?}")),
    };
    let mut out = std::io::stdout().lock();
    let _ = write!(out, "{}\n{text}", peak_mb());
    let _ = out.flush();
    std::process::exit(code)
}

fn split(out: &[u8]) -> (Vec<u64>, String) {
    let text = String::from_utf8_lossy(out);
    let (head, body) = text.split_once('\n').unwrap_or((&text, ""));
    let numbers = head.split(' ').filter_map(|n| n.parse().ok()).collect();
    (numbers, body.to_string())
}

fn words(text: &str) -> HashSet<String> {
    text.split(|c: char| !c.is_alphanumeric() && !('\u{300}'..='\u{36F}').contains(&c))
        .filter(|w| w.chars().count() > 1)
        .map(str::to_lowercase)
        .collect()
}

fn has_accent(word: &str) -> bool {
    word.chars().any(|c| c.is_alphabetic() && !c.is_ascii())
}

/// Letters that only Vietnamese uses.
fn is_vietnamese(words: &HashSet<String>) -> bool {
    let marks = "ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ";
    words
        .iter()
        .filter(|w| w.chars().any(|c| marks.contains(c)))
        .count()
        >= 20
}

#[derive(Default)]
struct Totals {
    files: usize,
    bytes: u64,
    ok: usize,
    empty: usize,
    problems: BTreeMap<String, usize>,
    crash: usize,
    timeout: usize,
    ms: Vec<f64>,
    peak: Vec<u64>,
    chars: Vec<usize>,
    compressed: usize,
    capped_chars: usize,
    // -- compared with the reference
    ref_ms: Vec<f64>,
    ref_text: usize,
    ref_scan: usize,
    ref_locked: usize,
    ref_error: usize,
    only_ref: usize,
    only_ours: usize,
    /// Share of the reference's words that we found: folded / exact
    found: Vec<(f64, f64)>,
    vietnamese: Vec<(f64, f64)>,
}

fn percentile<T: Copy + PartialOrd>(values: &mut [T], p: f64) -> Option<T> {
    values.sort_by(|a, b| a.partial_cmp(b).unwrap());
    values
        .get(((values.len() as f64 - 1.0).max(0.0) * p) as usize)
        .copied()
}

fn examine(path: &str, size: u64, reference: Option<&str>, totals: &Mutex<Totals>) {
    let me = std::env::current_exe().unwrap();
    let ours = run(me.to_str().unwrap(), &["--read", path]);
    let (numbers, text) = split(&ours.out);
    let reference = reference
        .filter(|_| !path.to_lowercase().ends_with("x") || path.to_lowercase().ends_with("docx"))
        .map(|tool| run(tool, &[path]));

    let mut t = totals.lock().unwrap();
    t.files += 1;
    t.bytes += size;
    t.ms.push(ours.ms);
    t.peak.extend(numbers.first());
    let letters = text.chars().filter(|c| c.is_alphanumeric()).count();
    let readable = ours.code == Some(0) && letters >= 20;
    match ours.code {
        None => t.timeout += 1,
        Some(0) if readable => t.ok += 1,
        Some(0) => t.empty += 1,
        Some(3) => *t.problems.entry(text.clone()).or_default() += 1,
        Some(_) => t.crash += 1,
    }
    if readable {
        t.chars.push(text.len());
        let mut end = text.len().min(1 << 20);
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        t.capped_chars += end;
        let mut z = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::default());
        z.write_all(&text.as_bytes()[..end]).unwrap();
        t.compressed += z.finish().unwrap().len();
    }

    let Some(reference) = reference else { return };
    t.ref_ms.push(reference.ms);
    if reference.code != Some(0) {
        t.ref_error += 1;
        return;
    }
    let (numbers, ref_text) = split(&reference.out);
    if numbers.get(1) == Some(&1) {
        t.ref_locked += 1;
        return;
    }
    if ref_text.chars().filter(|c| c.is_alphanumeric()).count() < 20 {
        t.ref_scan += 1;
        t.only_ours += usize::from(readable);
        return;
    }
    t.ref_text += 1;
    if !readable {
        t.only_ref += 1;
        return;
    }
    let (theirs, ours) = (words(&ref_text), words(&text));
    if theirs.len() < 20 {
        return;
    }
    let ours_folded: HashSet<String> = ours.iter().map(|w| fold(w)).collect();
    let share = |n: usize, of: usize| n as f64 / of.max(1) as f64;
    let folded = share(
        theirs
            .iter()
            .filter(|w| ours_folded.contains(&fold(w)))
            .count(),
        theirs.len(),
    );
    let accented: Vec<_> = theirs.iter().filter(|w| has_accent(w)).collect();
    let exact = share(
        accented.iter().filter(|w| ours.contains(**w)).count(),
        accented.len(),
    );
    if is_vietnamese(&theirs) {
        t.vietnamese.push((folded, exact));
    }
    t.found
        .push((folded, if accented.is_empty() { 1.0 } else { exact }));
}

fn quality(label: &str, shares: &[(f64, f64)]) {
    if shares.is_empty() {
        return println!("  {label}: none");
    }
    let mut folded: Vec<f64> = shares.iter().map(|s| s.0).collect();
    let mut exact: Vec<f64> = shares.iter().map(|s| s.1).collect();
    let bad = folded.iter().filter(|s| **s < 0.8).count();
    println!(
        "  {label}: {} files | words found without accents: median {:.1}%, worst tenth {:.1}%, {bad} files below 80% | accented words exact: median {:.1}%",
        shares.len(),
        percentile(&mut folded, 0.5).unwrap() * 100.0,
        percentile(&mut folded, 0.1).unwrap() * 100.0,
        percentile(&mut exact, 0.5).unwrap() * 100.0,
    );
}

fn print(label: &str, t: &mut Totals) {
    println!("\n== {label}: {} files, {} MB", t.files, t.bytes >> 20);
    println!(
        "  text {} | no text {} | problems {:?} | crash {} | over {} s {}",
        t.ok,
        t.empty,
        t.problems,
        t.crash,
        TIMEOUT.as_secs(),
        t.timeout
    );
    let total: f64 = t.ms.iter().sum();
    println!(
        "  time: median {:.0} ms, p95 {:.0} ms, total {:.0} s | peak RAM: median {} MB, p95 {} MB, max {} MB",
        percentile(&mut t.ms, 0.5).unwrap_or(0.0),
        percentile(&mut t.ms, 0.95).unwrap_or(0.0),
        total / 1e3,
        percentile(&mut t.peak, 0.5).unwrap_or(0),
        percentile(&mut t.peak, 0.95).unwrap_or(0),
        t.peak.iter().max().unwrap_or(&0),
    );
    println!(
        "  text: median {} KB, max {} KB | cut at 1 MB: {} MB, compressed {} MB",
        percentile(&mut t.chars, 0.5).unwrap_or(0) >> 10,
        t.chars.iter().max().unwrap_or(&0) >> 10,
        t.capped_chars >> 20,
        t.compressed >> 20,
    );
    if t.ref_ms.is_empty() {
        return;
    }
    let total: f64 = t.ref_ms.iter().sum();
    println!(
        "  reference: text {} | scanned {} | locked {} | error {} | median {:.0} ms, p95 {:.0} ms, total {:.0} s",
        t.ref_text,
        t.ref_scan,
        t.ref_locked,
        t.ref_error,
        percentile(&mut t.ref_ms, 0.5).unwrap(),
        percentile(&mut t.ref_ms, 0.95).unwrap(),
        total / 1e3
    );
    println!(
        "  text only with the reference: {} | only with ours: {}",
        t.only_ref, t.only_ours
    );
    quality("all", &t.found);
    quality("Vietnamese", &t.vietnamese);
}

fn main() {
    let args: Vec<String> = std::env::args()
        .skip(1)
        .filter(|a| a != "--bench")
        .collect();
    if args.first().is_some_and(|a| a == "--read") {
        read_one(&args[1]);
    }
    let max_pdfs: usize = args.first().and_then(|a| a.parse().ok()).unwrap_or(100);
    let reference = args.get(1).cloned();

    let (mut pdfs, mut office) = (Vec::new(), Vec::new());
    let segments = persist::load(&persist::index_path())
        .unwrap()
        .expect("a saved index");
    for s in &segments {
        for id in 0..s.len() as u32 {
            let e = s.entries[id as usize];
            // Never open cloud files that are not on this disk
            if s.is_deleted(id) || e.kind != EntryKind::File || e.flags & flags::DATALESS != 0 {
                continue;
            }
            match s.ext(id) {
                "pdf" => pdfs.push((s.path(id), e.size)),
                "docx" | "xlsx" | "pptx" | "doc" | "xls" | "ppt" | "rtf" => {
                    office.push((s.path(id), e.size))
                }
                _ => {}
            }
        }
    }
    println!(
        "{} PDF and {} Office files in the index",
        pdfs.len(),
        office.len()
    );
    // An even sample over the whole index
    let step = (pdfs.len() as f64 / max_pdfs as f64).max(1.0);
    let sample: Vec<_> = (0..pdfs.len().min(max_pdfs))
        .map(|i| pdfs[(i as f64 * step) as usize].clone())
        .collect();

    let of = |ext: &str| {
        office
            .iter()
            .filter(|f| f.0.to_lowercase().ends_with(ext))
            .cloned()
            .collect::<Vec<_>>()
    };
    let old = office
        .iter()
        .filter(|f| !f.0.to_lowercase().ends_with('x'))
        .cloned()
        .collect();
    let groups = [
        ("Word", of(".docx")),
        ("Excel", of(".xlsx")),
        ("PowerPoint", of(".pptx")),
        ("Old Office and RTF", old),
        ("PDF", sample),
    ];
    for (label, files) in groups {
        let totals = Mutex::new(Totals::default());
        let next = AtomicUsize::new(0);
        let start = Instant::now();
        std::thread::scope(|scope| {
            for _ in 0..WORKERS {
                scope.spawn(|| {
                    while let Some((path, size)) = files.get(next.fetch_add(1, Ordering::Relaxed)) {
                        examine(path, *size, reference.as_deref(), &totals);
                    }
                });
            }
        });
        print(label, &mut totals.into_inner().unwrap());
        println!(
            "  measured in {:.0} s with {WORKERS} files at a time",
            start.elapsed().as_secs_f64()
        );
    }
}
