// Nguyên mẫu Hướng B: kho metadata dạng mảng + quét tuần tự trên tên đã chuẩn hoá.
// Không phải code sản phẩm — chỉ để kiểm tra độ lớn latency với cùng dữ liệu tổng hợp.
use std::time::Instant;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 { let mut x = self.0; x ^= x << 13; x ^= x >> 7; x ^= x << 17; self.0 = x; x }
    fn below(&mut self, n: usize) -> usize { (self.next() % n as u64) as usize }
    fn pick<'a>(&mut self, v: &'a [&'a str]) -> &'a str { v[self.below(v.len())] }
}
const TOP: &[&str] = &["Documents", "Downloads", "Desktop", "Pictures", "Projects", "Music", "Movies"];
const DIRWORDS: &[&str] = &["work","perso","archive","2023","2024","2025","2026","scalian","cea","thesis","src","build","assets","photos","invoices","contracts","notes","backup","old","Tài liệu","Hóa đơn","Ảnh gia đình","Công việc","fpga_designs","simulation","clientProjects","node_modules","target","data","exports","drafts","final","misc"];
const NAMEWORDS: &[&str] = &["report","invoice","contract","meeting","notes","budget","presentation","summary","thesis","chapter","draft","final","scan","photo","IMG","DSC","screenshot","bảng lương","hợp đồng","báo cáo","biên bản","fpgaTopLevel","testBench","readme","config","main","utils","index","quarterly","review","plan","spec","design","Rafale","Falcon","sagen","lesson","exam","handwriting","chính tả","kiểm tra"];
const EXTS: &[&str] = &["pdf","docx","xlsx","pptx","txt","md","jpg","jpeg","png","heic","mp4","mov","zip","rs","ts","tsx","py","c","h","vhd","json","csv","mp3","dmg"];

fn gen_path(rng: &mut Rng) -> String {
    let mut p = String::from("/Users/haidang/");
    p.push_str(rng.pick(TOP));
    for _ in 0..(2 + rng.below(8)) {
        p.push('/'); p.push_str(rng.pick(DIRWORDS));
        if rng.below(3) == 0 { p.push_str(&format!("_{}", rng.below(50))); }
    }
    p.push('/');
    for i in 0..(1 + rng.below(3)) {
        if i > 0 { p.push(if rng.below(2) == 0 { '_' } else { ' ' }); }
        p.push_str(rng.pick(NAMEWORDS));
    }
    p.push_str(&format!("_{}", rng.below(100_000)));
    p.push('.'); p.push_str(rng.pick(EXTS));
    p
}

// Chuẩn hoá: lowercase + bỏ dấu tiếng Việt (đủ cho thử nghiệm).
fn fold(s: &str) -> String {
    s.to_lowercase().chars().map(|c| match c {
        'à'|'á'|'ả'|'ã'|'ạ'|'ă'|'ằ'|'ắ'|'ẳ'|'ẵ'|'ặ'|'â'|'ầ'|'ấ'|'ẩ'|'ẫ'|'ậ' => 'a',
        'è'|'é'|'ẻ'|'ẽ'|'ẹ'|'ê'|'ề'|'ế'|'ể'|'ễ'|'ệ' => 'e',
        'ì'|'í'|'ỉ'|'ĩ'|'ị' => 'i',
        'ò'|'ó'|'ỏ'|'õ'|'ọ'|'ô'|'ồ'|'ố'|'ổ'|'ỗ'|'ộ'|'ơ'|'ờ'|'ớ'|'ở'|'ỡ'|'ợ' => 'o',
        'ù'|'ú'|'ủ'|'ũ'|'ụ'|'ư'|'ừ'|'ứ'|'ử'|'ữ'|'ự' => 'u',
        'ỳ'|'ý'|'ỷ'|'ỹ'|'ỵ' => 'y', 'đ' => 'd', c => c }).collect()
}

struct Store {
    names: String,               // mọi tên đã chuẩn hoá, nối liền
    spans: Vec<(u32, u16)>,      // (offset, len) trong `names`
    meta: Vec<(u64, u64, u16)>,  // (size, mtime, ext_id) — mảng song song
}

fn search(st: &Store, q: &str, limit: usize) -> (usize, Vec<u32>) {
    let toks: Vec<String> = q.split_whitespace().map(fold).collect();
    if toks.is_empty() { return (0, vec![]); }
    let mut hits: Vec<(u32, u32)> = Vec::new(); // (score, id)
    for (id, &(off, len)) in st.spans.iter().enumerate() {
        let name = &st.names[off as usize..off as usize + len as usize];
        let mut score = 0u32;
        let mut ok = true;
        for t in &toks {
            match name.find(t.as_str()) {
                None => { ok = false; break; }
                Some(0) => score += 3, // prefix của tên
                Some(i) => {
                    let prev = name.as_bytes()[i - 1];
                    score += if !prev.is_ascii_alphanumeric() { 2 } else { 1 }; // đầu từ > giữa từ
                }
            }
        }
        if ok { hits.push((score, id as u32)); }
    }
    let total = hits.len();
    let k = limit.min(total);
    if k > 0 {
        hits.select_nth_unstable_by(k - 1, |a, b| b.0.cmp(&a.0));
        hits.truncate(k);
        hits.sort_by(|a, b| b.0.cmp(&a.0));
    }
    (total, hits.into_iter().map(|h| h.1).collect())
}

fn main() {
    let sizes: Vec<usize> = std::env::args().skip(1).filter_map(|a| a.parse().ok()).collect();
    for n in if sizes.is_empty() { vec![100_000, 500_000, 1_000_000] } else { sizes } {
        let mut rng = Rng(0x5EED_1234_ABCD_9876 ^ n as u64);
        let t = Instant::now();
        let mut st = Store { names: String::new(), spans: Vec::with_capacity(n), meta: Vec::with_capacity(n) };
        for i in 0..n {
            let p = gen_path(&mut rng);
            let name = p.rsplit('/').next().unwrap();
            let f = fold(name);
            st.spans.push((st.names.len() as u32, f.len() as u16));
            st.names.push_str(&f);
            st.meta.push((i as u64, 1_700_000_000 + i as u64, (i % 24) as u16));
        }
        let build = t.elapsed().as_secs_f64() * 1000.0;
        let mem = st.names.len() + st.spans.len() * 8 + st.meta.len() * 24;
        println!("\n== N={n} | build {build:.0} ms (gồm sinh dữ liệu) | bộ nhớ tên+metadata ≈ {:.0} MB", mem as f64 / 1048576.0);
        let qs = ["handwriting exam", "report", "invoice 2024", "haidang", "hợp đồng", "hop dong", "invoi", "inv", "port", "img 123"];
        let mut all = vec![];
        for q in qs {
            let mut lat = vec![]; let mut tot = 0;
            for _ in 0..30 {
                let t = Instant::now();
                let (n_hits, _) = search(&st, q, 50);
                lat.push(t.elapsed().as_secs_f64() * 1000.0); tot = n_hits;
            }
            lat.sort_by(|a, b| a.partial_cmp(b).unwrap());
            println!("{:<22} p50 {:>6.2} ms  p95 {:>6.2} ms  khớp {}", format!("\"{q}\""), lat[15], lat[28], tot);
            all.extend(lat);
        }
        all.sort_by(|a, b| a.partial_cmp(b).unwrap());
        println!("TỔNG HỢP: p50 {:.2} ms  p95 {:.2} ms (1 luồng)", all[all.len() / 2], all[(all.len() as f64 * 0.95) as usize]);
    }
}
