// SmartFile: benchmark of the global metadata store (search/global: store + query)
// on a synthetic tree (~1 folder per 9 files). No file system access.
// Run: cd apps/src-tauri && cargo bench --bench global_index -- 100000 500000 1000000
use std::sync::Arc;
use std::time::Instant;
use xplorer::search::global::query::{search, GlobalQuery};
use xplorer::search::global::store::{EntryKind, Segment, NO_PARENT};

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }
    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    fn pick<'a>(&mut self, v: &'a [&'a str]) -> &'a str {
        v[self.below(v.len())]
    }
}
const TOP: &[&str] = &[
    "Documents",
    "Downloads",
    "Desktop",
    "Pictures",
    "Projects",
    "Music",
    "Movies",
];
const DIRWORDS: &[&str] = &[
    "work",
    "perso",
    "archive",
    "2023",
    "2024",
    "2025",
    "2026",
    "scalian",
    "cea",
    "thesis",
    "src",
    "build",
    "assets",
    "photos",
    "invoices",
    "contracts",
    "notes",
    "backup",
    "old",
    "Tài liệu",
    "Hóa đơn",
    "Ảnh gia đình",
    "Công việc",
    "fpga_designs",
    "simulation",
    "clientProjects",
    "node_modules",
    "target",
    "data",
    "exports",
    "drafts",
    "final",
    "misc",
];
const NAMEWORDS: &[&str] = &[
    "report",
    "invoice",
    "contract",
    "meeting",
    "notes",
    "budget",
    "presentation",
    "summary",
    "thesis",
    "chapter",
    "draft",
    "final",
    "scan",
    "photo",
    "IMG",
    "DSC",
    "screenshot",
    "bảng lương",
    "hợp đồng",
    "báo cáo",
    "biên bản",
    "fpgaTopLevel",
    "testBench",
    "readme",
    "config",
    "main",
    "utils",
    "index",
    "quarterly",
    "review",
    "plan",
    "spec",
    "design",
    "Rafale",
    "Falcon",
    "sagen",
    "lesson",
    "exam",
    "handwriting",
    "chính tả",
    "kiểm tra",
];
const EXTS: &[&str] = &[
    "pdf", "docx", "xlsx", "pptx", "txt", "md", "jpg", "jpeg", "png", "heic", "mp4", "mov", "zip",
    "rs", "ts", "tsx", "py", "c", "h", "vhd", "json", "csv", "mp3", "dmg",
];

fn gen_rel(rng: &mut Rng) -> Vec<String> {
    let mut parts = vec![rng.pick(TOP).to_string()];
    for _ in 0..(2 + rng.below(8)) {
        let mut d = rng.pick(DIRWORDS).to_string();
        if rng.below(3) == 0 {
            d.push_str(&format!("_{}", rng.below(50)));
        }
        parts.push(d);
    }
    let mut f = String::new();
    for i in 0..(1 + rng.below(3)) {
        if i > 0 {
            f.push(if rng.below(2) == 0 { '_' } else { ' ' });
        }
        f.push_str(rng.pick(NAMEWORDS));
    }
    f.push_str(&format!("_{}.{}", rng.below(100_000), rng.pick(EXTS)));
    parts.push(f);
    parts
}

fn pct(v: &[f64], p: f64) -> f64 {
    v[((v.len() as f64 - 1.0) * p).round() as usize]
}

fn main() {
    let sizes: Vec<usize> = std::env::args()
        .skip(1)
        .filter_map(|a| a.parse().ok())
        .collect();
    println!("rayon threads: {}", rayon::current_num_threads());
    for n_files in if sizes.is_empty() {
        vec![100_000, 500_000, 1_000_000]
    } else {
        sizes
    } {
        let mut rng = Rng(0x5EED_1234_ABCD_9876 ^ n_files as u64);
        let t = Instant::now();
        let mut seg = Segment::new("/Users/haidang");
        let root = seg.push(NO_PARENT, "/Users/haidang", EntryKind::Dir, 0, 0, 0);
        // Realistic-ish tree: ~1 directory per 9 files, depth grows by
        // attaching new folders under existing ones (biased to recent ones).
        let mut dir_ids: Vec<u32> = TOP
            .iter()
            .map(|t| seg.push(root, t, EntryKind::Dir, 0, 1_700_000_000, 0))
            .collect();
        let n_dirs = n_files / 9;
        // Interleave dir and file creation so parents always precede children.
        let mut files_made = 0usize;
        for k in 0..n_dirs {
            let pi = if rng.below(4) == 0 {
                rng.below(dir_ids.len())
            } else {
                dir_ids.len() - 1 - rng.below(dir_ids.len().min(50))
            };
            let mut d = rng.pick(DIRWORDS).to_string();
            if rng.below(2) == 0 {
                d.push_str(&format!("_{}", rng.below(1000)));
            }
            let id = seg.push(dir_ids[pi], &d, EntryKind::Dir, 0, 1_700_000_000, 0);
            dir_ids.push(id);
            let target = (k + 1) * n_files / n_dirs.max(1);
            while files_made < target {
                let parts = gen_rel(&mut rng);
                let parent = dir_ids[rng.below(dir_ids.len())];
                seg.push(
                    parent,
                    parts.last().unwrap(),
                    EntryKind::File,
                    (files_made as u64 * 7919) % 50_000_000,
                    1_700_000_000 + files_made as i64,
                    0,
                );
                files_made += 1;
            }
        }
        let build_ms = t.elapsed().as_secs_f64() * 1000.0;
        let segs = vec![Arc::new(seg)];
        let total = segs[0].len();
        println!("\n== {n_files} files ({total} entries incl. {} dirs) | build {build_ms:.0} ms | store ≈ {:.0} MB",
            total - n_files, segs[0].estimated_bytes() as f64 / 1048576.0);

        let mk = |text: &str| GlobalQuery {
            text: text.into(),
            limit: Some(100),
            ..Default::default()
        };
        let mut cases: Vec<(String, GlobalQuery)> = [
            "i",
            "in",
            "inv",
            "invo",
            "invoi",
            "invoice",
            "invoice 2024",
            "hop dong",
            "hợp đồng",
            "report",
            "pdf",
            "port",
            "handwriting exam",
            "IMG 123",
            "haidang",
            "zzzz",
        ]
        .iter()
        .map(|t| (format!("\"{t}\""), mk(t)))
        .collect();
        cases.push((
            "ext:pdf size>1MB (chỉ filter)".into(),
            GlobalQuery {
                extensions: vec!["pdf".into()],
                size_min: Some(1 << 20),
                limit: Some(100),
                ..Default::default()
            },
        ));
        cases.push((
            "\"report\" scope=Documents".into(),
            GlobalQuery {
                text: "report".into(),
                scope: Some("/Users/haidang/Documents".into()),
                limit: Some(100),
                ..Default::default()
            },
        ));

        let mut all = vec![];
        println!(
            "{:<34} {:>8} {:>8} {:>10}",
            "query", "p50 ms", "p95 ms", "khớp"
        );
        for (label, q) in &cases {
            let _ = search(&segs, q); // warm-up
            let mut lat = vec![];
            let mut m = 0;
            for _ in 0..30 {
                let t = Instant::now();
                let r = search(&segs, q);
                lat.push(t.elapsed().as_secs_f64() * 1000.0);
                m = r.total_matches;
            }
            lat.sort_by(|a, b| a.partial_cmp(b).unwrap());
            println!(
                "{:<34} {:>8.2} {:>8.2} {:>10}",
                label,
                pct(&lat, 0.5),
                pct(&lat, 0.95),
                m
            );
            all.extend(lat);
        }
        all.sort_by(|a, b| a.partial_cmp(b).unwrap());
        println!(
            "TỔNG HỢP: p50 {:.2} ms | p95 {:.2} ms | max {:.2} ms",
            pct(&all, 0.5),
            pct(&all, 0.95),
            all[all.len() - 1]
        );

        let t = Instant::now();
        let bytes = bincode::serialize(segs[0].as_ref()).unwrap();
        let ser = t.elapsed().as_secs_f64() * 1000.0;
        let t = Instant::now();
        let mut back: Segment = bincode::deserialize(&bytes).unwrap();
        back.rebuild_lookups();
        let de = t.elapsed().as_secs_f64() * 1000.0;
        println!(
            "snapshot {:.0} MB | serialize {ser:.0} ms | deserialize {de:.0} ms",
            bytes.len() as f64 / 1048576.0
        );
    }
}
