// Reading a document in a child process, so that a file that crashes its
// parser, never ends or eats all memory costs only that file.

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use super::{extension, read_document, text, Extracted, Extraction, Problem};

/// First argument that makes the app read one file and exit.
pub const CHILD_FLAG: &str = "--extract-text";

const TIMEOUT: Duration = Duration::from_secs(20);
const MAX_MEMORY: u64 = 1 << 30;
/// Exit codes of the child: this plus the id of the problem.
const EXIT_PROBLEM: i32 = 40;
/// The child found more text than was asked for.
const EXIT_TRUNCATED: i32 = 30;

/// The child: `xplorer --extract-text <file> <max bytes>`. Writes the text to
/// its standard output.
pub fn run_child(args: &[String]) -> ! {
    std::panic::set_hook(Box::new(|_| {}));
    crate::utils::lower_thread_priority();
    let code = match args {
        [path, max] => match read_document(Path::new(path), max.parse().unwrap_or(1 << 20)) {
            Ok(e) => {
                let mut out = std::io::stdout().lock();
                let written = out.write_all(e.text.as_bytes()).and_then(|()| out.flush());
                match (written, e.truncated) {
                    (Err(_), _) => 1,
                    (Ok(()), true) => EXIT_TRUNCATED,
                    (Ok(()), false) => 0,
                }
            }
            Err(p) => EXIT_PROBLEM + p.id() as i32,
        },
        _ => 2,
    };
    std::process::exit(code)
}

pub fn read(program: &Path, path: &Path, max: usize, cancel: &AtomicBool) -> Extraction {
    let mut command = Command::new(program);
    command.arg(CHILD_FLAG).arg(path).arg(max.to_string());
    let (code, out) = run(command, max, TIMEOUT, MAX_MEMORY, cancel)?;
    let text = String::from_utf8_lossy(&out).into_owned();
    match code {
        Some(0) => Ok(Extracted {
            text,
            truncated: false,
        }),
        Some(EXIT_TRUNCATED) => Ok(Extracted {
            text,
            truncated: true,
        }),
        Some(code) => {
            Err(Problem::from_id(i64::from(code - EXIT_PROBLEM)).unwrap_or(Problem::Crashed))
        }
        None => Err(Problem::Crashed),
    }
}

/// Word 97 and RTF, with the converter that comes with macOS.
pub fn read_old_office(path: &Path, max: usize, cancel: &AtomicBool) -> Extraction {
    let ext = extension(path);
    if !cfg!(target_os = "macos") || !matches!(ext.as_str(), "doc" | "rtf") {
        return Err(Problem::Unsupported);
    }
    // Some ".doc" files are plain text; the converter does not check
    let mut magic = Vec::new();
    std::fs::File::open(path)?.take(8).read_to_end(&mut magic)?;
    if !magic.starts_with(b"{\\rtf") && !magic.starts_with(&[0xD0, 0xCF, 0x11, 0xE0]) {
        return text::read(path, max);
    }
    let mut command = Command::new("/usr/bin/textutil");
    command
        .args(["-convert", "txt", "-encoding", "UTF-8", "-stdout"])
        .arg(path);
    // One byte more than needed tells whether there is more
    match run(command, max + 1, TIMEOUT, MAX_MEMORY, cancel)? {
        // It stops with an error once nobody reads the rest
        (code, out) if code == Some(0) || out.len() > max => Ok(Extracted::cut(
            String::from_utf8_lossy(&out).into_owned(),
            max,
        )),
        _ => Err(Problem::Damaged),
    }
}

/// Run a program and return its exit code (`None`: killed by a signal) and at
/// most `max` bytes of its output.
fn run(
    mut command: Command,
    max: usize,
    timeout: Duration,
    max_memory: u64,
    cancel: &AtomicBool,
) -> Result<(Option<i32>, Vec<u8>), Problem> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let stdout = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut out = Vec::new();
        if let Some(stdout) = stdout {
            let _ = stdout.take(max as u64).read_to_end(&mut out);
        }
        out
    });
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status.code()),
            Ok(None) => {}
            Err(_) => break Err(Problem::Crashed),
        }
        if start.elapsed() > timeout
            || memory_of(child.id()) > max_memory
            || cancel.load(Ordering::Relaxed)
        {
            break Err(Problem::LimitReached);
        }
        // Most files take 10 to 100 ms
        let waited = start.elapsed().as_millis() as u64;
        std::thread::sleep(Duration::from_millis((waited / 10).clamp(1, 20)));
    };
    if status.is_err() {
        let _ = child.kill();
        let _ = child.wait();
    }
    let out = reader.join().unwrap_or_default();
    status.map(|code| (code, out))
}

/// Memory of a running process, 0 if unknown.
#[cfg(target_os = "macos")]
fn memory_of(pid: u32) -> u64 {
    let mut info = std::mem::MaybeUninit::<libc::rusage_info_v4>::zeroed();
    // SAFETY: the buffer has the type that belongs to this flavor, and all
    // zeroes is a valid value of it.
    unsafe {
        let buffer = info.as_mut_ptr().cast::<libc::rusage_info_t>();
        if libc::proc_pid_rusage(pid as libc::c_int, libc::RUSAGE_INFO_V4, buffer) != 0 {
            return 0;
        }
        info.assume_init().ri_phys_footprint
    }
}

#[cfg(not(target_os = "macos"))]
fn memory_of(_pid: u32) -> u64 {
    0
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn sh(
        script: &str,
        max: usize,
        ms: u64,
        memory: u64,
    ) -> Result<(Option<i32>, Vec<u8>), Problem> {
        let mut c = Command::new("/bin/sh");
        c.args(["-c", script]);
        run(
            c,
            max,
            Duration::from_millis(ms),
            memory,
            &AtomicBool::new(false),
        )
    }

    #[test]
    fn returns_output_and_exit_code() {
        assert_eq!(
            sh("printf abc; exit 7", 100, 5000, u64::MAX),
            Ok((Some(7), b"abc".to_vec()))
        );
        assert_eq!(sh("kill -9 $$", 100, 5000, u64::MAX), Ok((None, vec![])));
        // More output than a pipe holds, and more than was asked for
        let (_, out) = sh("yes | head -c 300000", 200_000, 5000, u64::MAX).unwrap();
        assert_eq!(out.len(), 200_000);
    }

    #[test]
    fn stops_a_program_that_takes_too_long_or_is_cancelled() {
        let start = Instant::now();
        assert_eq!(
            sh("exec sleep 30", 100, 200, u64::MAX),
            Err(Problem::LimitReached)
        );
        let mut c = Command::new("/bin/sleep");
        c.arg("30");
        let r = run(
            c,
            1,
            Duration::from_secs(30),
            u64::MAX,
            &AtomicBool::new(true),
        );
        assert_eq!(r, Err(Problem::LimitReached));
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn stops_a_program_that_uses_too_much_memory() {
        assert!(memory_of(std::process::id()) > 1 << 20);
        assert_eq!(
            sh("exec sleep 30", 100, 30_000, 1),
            Err(Problem::LimitReached)
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_rtf_with_the_system_converter() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.rtf");
        std::fs::write(
            &path,
            br"{\rtf1\ansi H\u7907?p \u273?\u7891?ng \b thu\b0 \u234?\par}",
        )
        .unwrap();
        let go = |max| read_old_office(&path, max, &AtomicBool::new(false));
        assert_eq!(go(1000).unwrap().text.trim(), "Hợp đồng thuê");
        assert!(go(5).unwrap().truncated);
        std::fs::write(&path, b"plain text").unwrap();
        assert_eq!(go(1000).unwrap().text, "plain text");
        std::fs::write(&path, b"BXDIFF\0\0").unwrap();
        assert_eq!(go(1000), Err(Problem::NotText));
        let xls = read_old_office(Path::new("/x/a.xls"), 9, &AtomicBool::new(false));
        assert_eq!(xls, Err(Problem::Unsupported));
    }

    #[test]
    fn a_missing_program_is_reported() {
        let r = read(
            Path::new("/no/such/program"),
            Path::new("/a.pdf"),
            9,
            &AtomicBool::new(false),
        );
        assert_eq!(r, Err(Problem::Unreadable));
    }
}
