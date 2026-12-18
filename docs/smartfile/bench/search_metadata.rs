// SmartFile — Bước 1: benchmark SearchIndex của Xplorer ở chế độ metadata-only.
//
// Chỉ gọi API public của `search::index::SearchIndex` (không sửa code engine).
// Dữ liệu: cây đường dẫn tổng hợp, có seed cố định, content rỗng ("filename_only")
// giống luồng `index_directory_inner` phase 1.
//
// Đặt tại: apps/src-tauri/benches/search_metadata.rs ; thêm vào Cargo.toml:
//   [[bench]]
//   name = "search_metadata"
//   harness = false
// Chạy:  cd apps/src-tauri && cargo bench --bench search_metadata -- 100000 500000 1000000
//
// An toàn: HOME được trỏ sang một thư mục tạm trước khi gọi save/load, nên
// file cache thật của Xplorer (data_local_dir/xplorer/search_index.bin) không bị đụng tới.

use xplorer::search::SearchIndex;
use std::time::Instant;

// ---------- RNG xorshift có seed (không cần crate rand) ----------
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

const TOP: &[&str] = &["Documents", "Downloads", "Desktop", "Pictures", "Projects", "Music", "Movies"];
const DIRWORDS: &[&str] = &[
    "work", "perso", "archive", "2023", "2024", "2025", "2026", "scalian", "cea", "thesis",
    "src", "build", "assets", "photos", "invoices", "contracts", "notes", "backup", "old",
    "Tài liệu", "Hóa đơn", "Ảnh gia đình", "Công việc", "fpga_designs", "simulation",
    "clientProjects", "node_modules", "target", "data", "exports", "drafts", "final", "misc",
];
const NAMEWORDS: &[&str] = &[
    "report", "invoice", "contract", "meeting", "notes", "budget", "presentation", "summary",
    "thesis", "chapter", "draft", "final", "scan", "photo", "IMG", "DSC", "screenshot",
    "bảng lương", "hợp đồng", "báo cáo", "biên bản", "fpgaTopLevel", "testBench", "readme",
    "config", "main", "utils", "index", "quarterly", "review", "plan", "spec", "design",
    "Rafale", "Falcon", "sagen", "lesson", "exam", "handwriting", "chính tả", "kiểm tra",
];
const EXTS: &[&str] = &[
    "pdf", "docx", "xlsx", "pptx", "txt", "md", "jpg", "jpeg", "png", "heic", "mp4", "mov",
    "zip", "rs", "ts", "tsx", "py", "c", "h", "vhd", "json", "csv", "mp3", "dmg",
];

fn gen_path(rng: &mut Rng) -> String {
    let mut p = String::from("/Users/haidang/");
    p.push_str(rng.pick(TOP));
    let depth = 2 + rng.below(8); // 2..9 thư mục con => tổng độ sâu ~4..11
    for _ in 0..depth {
        p.push('/');
        p.push_str(rng.pick(DIRWORDS));
        if rng.below(3) == 0 {
            p.push_str(&format!("_{}", rng.below(50)));
        }
    }
    p.push('/');
    let w = 1 + rng.below(3);
    for i in 0..w {
        if i > 0 {
            p.push(if rng.below(2) == 0 { '_' } else { ' ' });
        }
        p.push_str(rng.pick(NAMEWORDS));
    }
    p.push_str(&format!("_{}", rng.below(100_000)));
    p.push('.');
    p.push_str(rng.pick(EXTS));
    p
}

fn rss_mb() -> f64 {
    // Linux: /proc; macOS: ps
    if let Ok(s) = std::fs::read_to_string("/proc/self/status") {
        for l in s.lines() {
            if let Some(v) = l.strip_prefix("VmRSS:") {
                let kb: f64 = v.trim().trim_end_matches("kB").trim().parse().unwrap_or(0.0);
                return kb / 1024.0;
            }
        }
    }
    let out = std::process::Command::new("ps")
        .args(["-o", "rss=", "-p", &std::process::id().to_string()])
        .output();
    out.ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.trim().parse::<f64>().ok())
        .map(|kb| kb / 1024.0)
        .unwrap_or(0.0)
}

fn pct(sorted: &[f64], p: f64) -> f64 {
    let i = ((sorted.len() as f64 - 1.0) * p).round() as usize;
    sorted[i]
}

fn ms(t: Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1000.0
}

fn run(n: usize) {
    println!("\n================ N = {n} ================");
    let mut rng = Rng(0x5EED_1234_ABCD_9876 ^ n as u64);
    let paths: Vec<String> = (0..n).map(|_| gen_path(&mut rng)).collect();
    let rss0 = rss_mb();

    // 1. Index (metadata-only)
    let mut idx = SearchIndex::new();
    let t = Instant::now();
    for (i, p) in paths.iter().enumerate() {
        idx.index_document(p, "", "filename_only", 1000 + (i as u64 % 5_000_000), 1_700_000_000 + i as u64);
    }
    let t_index = ms(t);
    let t = Instant::now();
    idx.rebuild_fst();
    let t_fst = ms(t);
    let t = Instant::now();
    idx.update_scorer_stats();
    let t_stats = ms(t);
    let rss1 = rss_mb();
    println!(
        "index_document: {:.0} ms ({:.2} µs/doc) | rebuild_fst: {:.0} ms | update_scorer_stats: {:.0} ms",
        t_index,
        t_index * 1000.0 / n as f64,
        t_fst,
        t_stats
    );
    println!(
        "docs={} terms={} | estimated_memory_bytes={:.0} MB | RSS tăng thêm ≈ {:.0} MB (gồm cả {} path nguồn)",
        idx.doc_count(),
        idx.term_count(),
        idx.estimated_memory_bytes() as f64 / 1048576.0,
        rss1 - rss0,
        n
    );

    // 2. Query latency
    let queries: &[(&str, &str)] = &[
        ("tên hiếm, khớp đúng", "handwriting exam"),
        ("1 token phổ biến", "report"),
        ("2 token", "invoice 2024"),
        ("token đường dẫn phổ biến", "documents"),
        ("token có trong MỌI path", "haidang"),
        ("tiếng Việt", "hợp đồng"),
        ("gõ sai 1 ký tự", "invocie"),
        ("đang gõ dở (prefix)", "invoi"),
        ("đang gõ dở, ngắn", "inv"),
        ("ext + từ khoá", "ext:pdf report"),
        ("chỉ filter", "ext:pdf"),
    ];
    let reps = 30;
    let mut all: Vec<f64> = Vec::new();
    println!("{:<28} {:>8} {:>8} {:>8} {:>8}", "query", "p50 ms", "p95 ms", "max ms", "#kq");
    for (label, q) in queries {
        let mut lat = Vec::with_capacity(reps);
        let mut count = 0;
        for _ in 0..reps {
            let t = Instant::now();
            let r = idx.search(q, 50);
            lat.push(ms(t));
            count = r.len();
        }
        lat.sort_by(|a, b| a.partial_cmp(b).unwrap());
        all.extend_from_slice(&lat);
        println!(
            "{:<28} {:>8.2} {:>8.2} {:>8.2} {:>8}",
            format!("{label}: \"{q}\""),
            pct(&lat, 0.5),
            pct(&lat, 0.95),
            lat[lat.len() - 1],
            count
        );
    }
    all.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("TỔNG HỢP mọi query: p50={:.2} ms  p95={:.2} ms  max={:.2} ms", pct(&all, 0.5), pct(&all, 0.95), all[all.len() - 1]);

    // 3. Xoá 1000 tài liệu (mô phỏng xoá một thư mục)
    let k = 1000.min(n);
    let t = Instant::now();
    for p in paths.iter().take(k) {
        idx.remove_document(p);
    }
    let t_rm = ms(t);
    println!("remove_document x{k}: {:.0} ms ({:.2} ms/doc)", t_rm, t_rm / k as f64);

    // 4. Một batch watcher: 10 file mới + rebuild_fst + update_scorer_stats
    let t = Instant::now();
    for p in paths.iter().take(10) {
        idx.index_document(p, "", "filename_only", 1, 1);
    }
    idx.rebuild_fst();
    idx.update_scorer_stats();
    println!("1 batch watcher (10 file + rebuild FST + stats): {:.0} ms (giữ write lock suốt thời gian này)", ms(t));

    // 5. Persist
    let t = Instant::now();
    idx.save_to_disk();
    let t_save = ms(t);
    let cache = std::path::PathBuf::from(std::env::var("HOME").unwrap())
        .join(if cfg!(target_os = "macos") { "Library/Application Support" } else { ".local/share" })
        .join("xplorer/search_index.bin");
    let size = std::fs::metadata(&cache).map(|m| m.len()).unwrap_or(0);
    drop(idx);
    let t = Instant::now();
    let loaded = SearchIndex::load_from_disk();
    let t_load = ms(t);
    println!(
        "save_to_disk: {:.0} ms ({:.0} MB) | load_from_disk (+rebuild FST/bitmap/stats): {:.0} ms | load ok: {}",
        t_save,
        size as f64 / 1048576.0,
        t_load,
        loaded.is_some()
    );
    let _ = std::fs::remove_file(&cache);
}

fn main() {
    let tmp = std::env::temp_dir().join(format!("smartfile-bench-{}", std::process::id()));
    std::fs::create_dir_all(&tmp).unwrap();
    std::env::set_var("HOME", &tmp); // bảo vệ cache thật của Xplorer
    std::env::set_var("XDG_DATA_HOME", tmp.join(".local/share"));
    println!("HOME tạm: {}", tmp.display());

    let sizes: Vec<usize> = std::env::args()
        .skip(1)
        .filter_map(|a| a.parse().ok())
        .collect();
    let sizes = if sizes.is_empty() { vec![100_000, 500_000] } else { sizes };
    for n in sizes {
        run(n);
    }
    let _ = std::fs::remove_dir_all(&tmp);
}
