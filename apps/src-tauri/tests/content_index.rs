// Content search with the real app binary: documents are read by a child
// process of it (`xplorer --extract-text`).

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};
use xplorer::search::content::extract::{Kind, Problem, Reader};
use xplorer::search::content::manager::State;
use xplorer::search::content::query::ContentQuery;
use xplorer::search::content::settings::ContentSettings;
use xplorer::search::content::ContentIndex;
use xplorer::search::global::{GlobalIndex, GlobalIndexSettings};

fn reader() -> Reader {
    Reader::with_program(PathBuf::from(env!("CARGO_BIN_EXE_xplorer")))
}

fn docx(path: &Path, text: &str) {
    let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
    zip.start_file("word/document.xml", zip::write::FileOptions::default())
        .unwrap();
    write!(zip, "<w:document><w:p><w:t>{text}</w:t></w:p></w:document>").unwrap();
    zip.finish().unwrap();
}

fn age(path: &Path) {
    let file = fs::File::options().write(true).open(path).unwrap();
    file.set_modified(SystemTime::now() - Duration::from_secs(1000))
        .unwrap();
}

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/content")
        .join(name)
}

#[test]
fn the_child_process_reads_documents() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a b & $c.docx");
    docx(&path, "Biên bản họp");
    let e = reader().read(&path, Kind::Office, 1000).unwrap();
    assert_eq!((e.text.trim(), e.truncated), ("Biên bản họp", false));
    let e = reader().read(&path, Kind::Office, 5).unwrap();
    assert!(e.truncated && e.text.len() <= 5);

    fs::write(&path, b"PK\x03\x04 broken").unwrap();
    assert_eq!(reader().read(&path, Kind::Office, 9), Err(Problem::Damaged));
    let none = dir.path().join("none.docx");
    assert_eq!(
        reader().read(&none, Kind::Office, 9),
        Err(Problem::Unreadable)
    );
}

#[test]
fn real_pdf_files() {
    let read = |name: &str| reader().read(&fixture(name), Kind::Pdf, 1 << 20);
    let text = read("vietnamese.pdf").unwrap().text;
    assert!(text.contains("Hợp đồng thuê nhà"), "{text}");
    assert_eq!(read("locked.pdf"), Err(Problem::Locked));
}

#[test]
fn from_file_to_search_result() {
    let tmp = tempfile::tempdir().unwrap();
    let base = fs::canonicalize(tmp.path()).unwrap();
    let (data, docs) = (base.join("data"), base.join("docs"));
    fs::create_dir_all(&data).unwrap();
    fs::create_dir_all(&docs).unwrap();
    docx(&docs.join("minutes.docx"), "Biên bản họp quý bốn");
    docx(&docs.join("~$minutes.docx"), "marker of an open file");
    fs::copy(fixture("vietnamese.pdf"), docs.join("lease.pdf")).unwrap();
    fs::copy(fixture("locked.pdf"), docs.join("locked.pdf")).unwrap();
    fs::write(docs.join("note.md"), "ghi chú về cuộc họp").unwrap();
    for f in fs::read_dir(&docs).unwrap() {
        age(&f.unwrap().path());
    }

    let settings = GlobalIndexSettings {
        roots: vec![docs.to_string_lossy().to_string()],
        ..Default::default()
    };
    let names = Arc::new(GlobalIndex::new(settings, data.join("names.bin"), false));
    names.load_from_disk();
    names.run_scan(None);
    let index = Arc::new(ContentIndex::new(names, &data, reader()));
    index.start();
    assert_eq!(index.status().state, State::Off);
    index
        .set_settings(ContentSettings {
            enabled: true,
            ..Default::default()
        })
        .unwrap();
    let start = Instant::now();
    while index.status().state != State::Idle {
        assert!(
            start.elapsed() < Duration::from_secs(30),
            "{:?}",
            index.status()
        );
        std::thread::sleep(Duration::from_millis(50));
    }
    let status = index.status();
    assert_eq!((status.total, status.done, status.pending), (4, 3, 0));
    assert_eq!(status.problems[0].problem, Problem::Locked);

    let find = |text: &str| {
        let r = index
            .search(&ContentQuery {
                text: text.into(),
                ..Default::default()
            })
            .unwrap();
        r.results
            .into_iter()
            .map(|r| (r.name, r.excerpt.map(|e| e.text).unwrap_or_default()))
            .collect::<Vec<_>>()
    };
    assert_eq!(
        find("bien ban hop"),
        [("minutes.docx".into(), "Biên bản họp quý bốn".into())]
    );
    let lease = find("hop dong thue nha");
    assert_eq!(lease.len(), 1);
    assert_eq!(lease[0].0, "lease.pdf");
    assert!(lease[0].1.contains("Hợp đồng thuê nhà"));
    assert_eq!(find("ghi chu")[0].0, "note.md");
    index.stop();
}
