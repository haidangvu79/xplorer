use tauri::command;
use tauri::Emitter;

#[cfg(windows)]
use crate::operations::get_disk_space;
use crate::operations::validate_file_path;

#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::PathBuf;

#[derive(serde::Serialize)]
pub struct CommandExecutionResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
}

#[derive(serde::Serialize, Clone)]
pub struct DriveInfo {
    pub letter: String,
    pub label: String,
    pub path: String,
    pub total_space: u64,
    pub free_space: u64,
}

#[command]
pub async fn list_drives() -> Result<Vec<DriveInfo>, String> {
    #[cfg(windows)]
    {
        let mut drives = Vec::new();
        // Use GetLogicalDrives bitmask
        let bitmask = unsafe { windows_drives_bitmask() };
        for i in 0..26u32 {
            if bitmask & (1 << i) != 0 {
                let letter = (b'A' + i as u8) as char;
                let path = format!("{}:\\", letter);
                let label = get_volume_label(&path).unwrap_or_default();
                let display_label = if label.is_empty() {
                    match letter {
                        'C' => "Local Disk".to_string(),
                        _ => "Local Disk".to_string(),
                    }
                } else {
                    label
                };
                let (total, free) = get_disk_space(std::path::Path::new(&path)).unwrap_or((0, 0));
                drives.push(DriveInfo {
                    letter: letter.to_string(),
                    label: display_label,
                    path,
                    total_space: total,
                    free_space: free,
                });
            }
        }
        Ok(drives)
    }

    #[cfg(target_os = "macos")]
    {
        use crate::search::global::volume::{mount_of, mounts_with_space, Mount, Space};
        // The kernel's cached table: a network share that stopped answering
        // cannot block the drive list.
        let (table, spaces): (Vec<Mount>, Vec<Space>) = mounts_with_space().into_iter().unzip();
        let drive = |label: String, path: String| {
            let space = mount_of(&table, &path)
                .and_then(|m| table.iter().position(|t| t == m))
                .map_or_else(Space::default, |i| spaces[i]);
            DriveInfo {
                letter: String::new(),
                label,
                path,
                total_space: space.total,
                free_space: space.free,
            }
        };
        let mut drives = vec![drive("Macintosh HD".to_string(), "/".to_string())];
        // List /Volumes for external drives
        if let Ok(entries) = std::fs::read_dir("/Volumes") {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name == "Macintosh HD" {
                    continue;
                }
                drives.push(drive(name, entry.path().to_string_lossy().to_string()));
            }
        }
        Ok(drives)
    }

    #[cfg(target_os = "linux")]
    {
        let drives = vec![DriveInfo {
            letter: String::new(),
            label: "Root".to_string(),
            path: "/".to_string(),
            total_space: 0,
            free_space: 0,
        }];
        Ok(drives)
    }
}

/// Eject / unmount a volume by its mount path.
///
/// - macOS: `diskutil unmount <path>`
/// - Linux: `umount <path>`
/// - Windows: Uses the DeviceIoControl IOCTL_STORAGE_EJECT_MEDIA API
#[command]
pub async fn eject_volume(path: String) -> Result<(), String> {
    // Validate that the path exists
    let mount_path = std::path::Path::new(&path);
    if !mount_path.exists() {
        return Err(format!("Path '{}' does not exist", path));
    }

    // Validate that the path is an actual mount point or drive
    #[cfg(target_os = "macos")]
    {
        if !path.starts_with("/Volumes/") {
            return Err(format!(
                "Path '{}' is not a valid mount point (must be under /Volumes/)",
                path
            ));
        }
    }

    #[cfg(target_os = "linux")]
    {
        if !path.starts_with("/dev/") && !path.starts_with("/mnt/") && !path.starts_with("/media/")
        {
            return Err(format!(
                "Path '{}' is not a valid mount point (must be under /dev/, /mnt/, or /media/)",
                path
            ));
        }
    }

    #[cfg(windows)]
    {
        let path_bytes = path.as_bytes();
        if path_bytes.len() < 2
            || !path_bytes[0].is_ascii_alphabetic()
            || path_bytes[1] != b':'
            || (path_bytes.len() > 2 && path_bytes[2] != b'\\')
        {
            return Err(format!(
                "Path '{}' is not a valid drive (must match drive letter pattern like D:\\)",
                path
            ));
        }
    }

    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("diskutil")
            .arg("unmount")
            .arg(&path)
            .output()
            .map_err(|e| format!("Failed to run diskutil: {}", e))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();
            Err(format!("diskutil unmount failed: {}", stderr.trim()))
        }
    }

    #[cfg(target_os = "linux")]
    {
        let output = std::process::Command::new("umount")
            .arg(&path)
            .output()
            .map_err(|e| format!("Failed to run umount: {}", e))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr).to_string();
            Err(format!("umount failed: {}", stderr.trim()))
        }
    }

    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::iter::once;
        use std::os::windows::ffi::OsStrExt;

        // Derive the drive letter root (e.g. "D:\") from the path
        let root = if path.len() >= 2 && path.as_bytes()[1] == b':' {
            format!("{}:\\", &path[..1])
        } else {
            path.clone()
        };

        // Open the volume with GENERIC_READ | GENERIC_WRITE access
        let volume_path = format!("\\\\.\\{}", root.trim_end_matches('\\'));
        let wide: Vec<u16> = OsStr::new(&volume_path)
            .encode_wide()
            .chain(once(0))
            .collect();

        #[link(name = "kernel32")]
        extern "system" {
            fn CreateFileW(
                lpFileName: *const u16,
                dwDesiredAccess: u32,
                dwShareMode: u32,
                lpSecurityAttributes: *mut std::ffi::c_void,
                dwCreationDisposition: u32,
                dwFlagsAndAttributes: u32,
                hTemplateFile: *mut std::ffi::c_void,
            ) -> *mut std::ffi::c_void;

            fn DeviceIoControl(
                hDevice: *mut std::ffi::c_void,
                dwIoControlCode: u32,
                lpInBuffer: *mut std::ffi::c_void,
                nInBufferSize: u32,
                lpOutBuffer: *mut std::ffi::c_void,
                nOutBufferSize: u32,
                lpBytesReturned: *mut u32,
                lpOverlapped: *mut std::ffi::c_void,
            ) -> i32;

            fn CloseHandle(hObject: *mut std::ffi::c_void) -> i32;
        }

        const GENERIC_READ: u32 = 0x80000000;
        const GENERIC_WRITE: u32 = 0x40000000;
        const FILE_SHARE_READ: u32 = 0x00000001;
        const FILE_SHARE_WRITE: u32 = 0x00000002;
        const OPEN_EXISTING: u32 = 3;
        const IOCTL_STORAGE_EJECT_MEDIA: u32 = 0x2D4808;
        const INVALID_HANDLE_VALUE: *mut std::ffi::c_void = usize::MAX as *mut std::ffi::c_void;

        let handle = unsafe {
            CreateFileW(
                wide.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                FILE_SHARE_READ | FILE_SHARE_WRITE,
                std::ptr::null_mut(),
                OPEN_EXISTING,
                0,
                std::ptr::null_mut(),
            )
        };

        if handle == INVALID_HANDLE_VALUE {
            return Err(format!("Failed to open volume handle for '{}'", root));
        }

        let mut bytes_returned: u32 = 0;
        let ok = unsafe {
            DeviceIoControl(
                handle,
                IOCTL_STORAGE_EJECT_MEDIA,
                std::ptr::null_mut(),
                0,
                std::ptr::null_mut(),
                0,
                &mut bytes_returned,
                std::ptr::null_mut(),
            )
        };
        unsafe { CloseHandle(handle) };

        if ok != 0 {
            Ok(())
        } else {
            Err(format!("Failed to eject volume '{}'", root))
        }
    }
}

#[cfg(windows)]
unsafe fn windows_drives_bitmask() -> u32 {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLogicalDrives() -> u32;
    }
    GetLogicalDrives()
}

#[cfg(windows)]
fn get_volume_label(root: &str) -> Option<String> {
    use std::ffi::OsStr;
    use std::iter::once;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetVolumeInformationW(
            lpRootPathName: *const u16,
            lpVolumeNameBuffer: *mut u16,
            nVolumeNameSize: u32,
            lpVolumeSerialNumber: *mut u32,
            lpMaximumComponentLength: *mut u32,
            lpFileSystemFlags: *mut u32,
            lpFileSystemNameBuffer: *mut u16,
            nFileSystemNameSize: u32,
        ) -> i32;
    }

    let root_wide: Vec<u16> = OsStr::new(root).encode_wide().chain(once(0)).collect();
    let mut name_buf = [0u16; 256];

    let ok = unsafe {
        GetVolumeInformationW(
            root_wide.as_ptr(),
            name_buf.as_mut_ptr(),
            name_buf.len() as u32,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            0,
        )
    };

    if ok != 0 {
        let len = name_buf
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(name_buf.len());
        let label = String::from_utf16_lossy(&name_buf[..len]);
        if label.is_empty() {
            None
        } else {
            Some(label)
        }
    } else {
        None
    }
}

#[derive(serde::Serialize)]
pub struct FileSearchMatch {
    pub file: String,
    pub line: usize,
    pub content: String,
}

/// Shell metacharacters that indicate chaining, piping, or injection.
/// These are ALWAYS rejected, whatever the command.
const SHELL_METACHARACTERS: &[char] = &['`', ';', '|', '&', '$', '>', '<', '\n'];

/// Remove safe stderr/stdout redirects like `2>/dev/null`, `2>&1`,
/// `>/dev/null`, `1>/dev/null`.
/// These are stripped before the metacharacter check so they don't
/// trigger false positives.
fn strip_safe_redirects(command: &str) -> String {
    // Match patterns: 2>/dev/null, 2>&1, >/dev/null, 1>/dev/null, 2>>/dev/null
    // with optional whitespace around >
    let mut result = command.to_string();
    // Order matters: strip the FD-prefixed redirects first, then bare ones
    // Pattern: [12]>>[&/]... or [12]>[&/]...
    loop {
        let before = result.clone();
        // Handle: 2>/dev/null, 1>/dev/null, 2>>/dev/null
        result = result
            .replace("2>/dev/null", " ")
            .replace("1>/dev/null", " ")
            .replace("2>>/dev/null", " ")
            .replace("1>>/dev/null", " ");
        // Handle: 2>&1, 2>&2, 1>&2
        result = result
            .replace("2>&1", " ")
            .replace("2>&2", " ")
            .replace("1>&2", " ");
        // Handle: >/dev/null (bare, no FD prefix) — but NOT "> somefile"
        // We only strip >/dev/null specifically
        result = result.replace(">/dev/null", " ");
        if result == before {
            break;
        }
    }
    result
}

/// Validate a command string before passing it to a shell.
///
/// Any program may be named: the user types the command or approves it in the
/// AI chat before it gets here. What is rejected is everything that would run
/// more than the one command that was shown (chaining, pipes, substitution).
fn sanitize_command(command: &str) -> Result<(), String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("Empty command".to_string());
    }

    // Prevent shell chaining attacks like `ls ; rm -rf /`.
    // Strip safe redirect patterns (2>/dev/null, 2>&1, etc.) first so
    // they don't trigger false positives on '>' and '&'.
    let cleaned = strip_safe_redirects(trimmed);
    for &mc in SHELL_METACHARACTERS {
        if cleaned.contains(mc) {
            return Err(format!(
                "Command contains a disallowed shell metacharacter '{}'",
                mc
            ));
        }
    }

    Ok(())
}

fn build_shell_command(command: &str) -> std::process::Command {
    #[cfg(windows)]
    {
        let mut cmd = std::process::Command::new("cmd");
        cmd.args(["/C", command]);
        return cmd;
    }

    #[cfg(not(windows))]
    {
        let mut cmd = std::process::Command::new("sh");
        cmd.args(["-c", command]);
        cmd
    }
}

fn walk_files(root: &PathBuf, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let entries = std::fs::read_dir(root)
        .map_err(|e| format!("Failed to read directory {}: {}", root.display(), e))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("Failed to read directory entry: {}", e))?;
        let path = entry.path();
        if path.is_dir() {
            walk_files(&path, out)?;
        } else if path.is_file() {
            out.push(path);
        }
    }
    Ok(())
}

#[command]
pub async fn open_url(url: String) -> Result<(), String> {
    // Only allow http/https URLs
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Only http and https URLs are allowed".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &url])
            .spawn()
            .map_err(|e| format!("Failed to open URL: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {}", e))?;
    }

    Ok(())
}

#[command]
pub async fn open_file(path: String) -> Result<(), String> {
    validate_file_path(&path)?;
    let path = std::path::Path::new(&path);

    if !path.exists() {
        return Err("File does not exist".to_string());
    }

    // Use the OS default application to open the file
    #[cfg(windows)]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {}", e))?;
    }

    Ok(())
}

#[command]
pub async fn open_in_terminal(path: String) -> Result<(), String> {
    validate_file_path(&path)?;
    let path = std::path::Path::new(&path);

    if !path.exists() {
        return Err("Path does not exist".to_string());
    }

    let dir_path = if path.is_dir() {
        path
    } else {
        path.parent().unwrap_or(path)
    };

    #[cfg(windows)]
    {
        // Use Command::new with proper args array to prevent injection via directory names
        let dir_str = dir_path.to_string_lossy().to_string();
        std::process::Command::new("cmd")
            .args(&[
                "/C",
                "start",
                "cmd",
                "/K",
                &format!("cd /D \"{}\"", dir_str.replace('"', "")),
            ])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .spawn()
            .map_err(|e| format!("Failed to open terminal: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-a", "Terminal", &dir_path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Failed to open terminal: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        // Try different terminal emulators
        let terminals = ["gnome-terminal", "konsole", "xterm", "alacritty", "kitty"];
        let mut success = false;

        for terminal in &terminals {
            if std::process::Command::new(terminal)
                .arg("--working-directory")
                .arg(dir_path)
                .spawn()
                .is_ok()
            {
                success = true;
                break;
            }
        }

        if !success {
            return Err("No suitable terminal emulator found".to_string());
        }
    }

    Ok(())
}

// Security consideration: This command is intentionally unrestricted because it backs
// the integrated terminal feature (execute_command_stream), which requires full shell
// access including pipes, chaining, and subshells. Access control should be enforced
// at the Tauri permission layer (capabilities) to restrict which frontends can invoke
// this command. Do NOT expose this to untrusted or sandboxed extension contexts.
#[command]
pub async fn execute_command(
    command: String,
    working_dir: String,
) -> Result<CommandExecutionResult, String> {
    let working_dir_path = std::path::Path::new(&working_dir);
    if !working_dir_path.exists() || !working_dir_path.is_dir() {
        return Err("Working directory does not exist or is not a directory".to_string());
    }

    // Validate command against the metacharacter rules
    sanitize_command(&command)?;

    let output = build_shell_command(&command)
        .current_dir(working_dir_path)
        .output()
        .map_err(|e| format!("Failed to execute command: {}", e))?;

    Ok(CommandExecutionResult {
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
        exit_code: output.status.code().unwrap_or(-1),
    })
}

#[command]
pub async fn execute_command_stream(
    app_handle: tauri::AppHandle,
    command: String,
    working_dir: String,
) -> Result<(), String> {
    let result = execute_command(command, working_dir).await?;
    if !result.stdout.is_empty() {
        app_handle
            .emit("terminal-output", result.stdout)
            .map_err(|e| format!("Failed to emit terminal output: {}", e))?;
    }
    if !result.stderr.is_empty() {
        app_handle
            .emit("terminal-output", result.stderr)
            .map_err(|e| format!("Failed to emit terminal output: {}", e))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // ─── sanitize_command tests ──────────────────────────────────────────

    #[test]
    fn test_sanitize_allows_common_commands() {
        assert!(sanitize_command("ls -la").is_ok());
        assert!(sanitize_command("dir").is_ok());
        assert!(sanitize_command("cat file.txt").is_ok());
        assert!(sanitize_command("head -n 10 file.txt").is_ok());
        assert!(sanitize_command("echo hello").is_ok());
        assert!(sanitize_command("pwd").is_ok());
        assert!(sanitize_command("whoami").is_ok());
        assert!(sanitize_command("grep pattern file").is_ok());
        assert!(sanitize_command("wc -l file.txt").is_ok());
        assert!(sanitize_command("sort data.csv").is_ok());
        assert!(sanitize_command("uniq lines.txt").is_ok());
        assert!(sanitize_command("file document.pdf").is_ok());
        assert!(sanitize_command("stat info.txt").is_ok());
        assert!(sanitize_command("df -h").is_ok());
        assert!(sanitize_command("du -sh .").is_ok());
        assert!(sanitize_command("printenv HOME").is_ok());
        assert!(sanitize_command("hostname").is_ok());
        assert!(sanitize_command("uname -a").is_ok());
        assert!(sanitize_command("date").is_ok());
        assert!(sanitize_command("which python").is_ok());
        assert!(sanitize_command("where cmd").is_ok());
        assert!(sanitize_command("type bash").is_ok());
        assert!(sanitize_command("tail -f log.txt").is_ok());
        assert!(sanitize_command("set").is_ok());
    }

    #[test]
    fn test_sanitize_rejects_shell_metacharacters_on_unknown_commands() {
        assert!(sanitize_command("unknown_cmd ; rm -rf /").is_err());
        assert!(sanitize_command("unknown_cmd | cat /etc/passwd").is_err());
        assert!(sanitize_command("unknown_cmd & background").is_err());
        assert!(sanitize_command("unknown_cmd $(whoami)").is_err());
        assert!(sanitize_command("unknown_cmd `whoami`").is_err());
        assert!(sanitize_command("unknown_cmd > output.txt").is_err());
        assert!(sanitize_command("unknown_cmd < input.txt").is_err());
        assert!(sanitize_command("unknown_cmd\necho pwned").is_err());
    }

    #[test]
    fn test_sanitize_rejects_metacharacters_even_for_common_commands() {
        // MED-01 fix: metacharacter checks ALWAYS run, whatever the command.
        // This prevents shell chaining attacks like `ls ; rm -rf /`.
        assert!(sanitize_command("echo hello | grep h").is_err());
        assert!(sanitize_command("ls > output.txt").is_err());
        assert!(sanitize_command("cat file.txt | head").is_err());
        assert!(sanitize_command("grep pattern ; echo done").is_err());
        assert!(sanitize_command("echo $(date)").is_err());
        assert!(sanitize_command("ls && rm -rf /").is_err());
        assert!(sanitize_command("cat file.txt `rm -rf /`").is_err());
        assert!(sanitize_command("echo hello\nrm -rf /").is_err());
    }

    #[test]
    fn test_sanitize_rejects_empty_command() {
        assert!(sanitize_command("").is_err());
        assert!(sanitize_command("   ").is_err());
    }

    #[test]
    fn test_sanitize_allows_any_single_command() {
        // The user types these or approves them in the AI chat first
        assert!(sanitize_command("mycustomtool --version").is_ok());
        assert!(sanitize_command("cargo build").is_ok());
        assert!(sanitize_command("code \"/Users/u/notes.md\"").is_ok());
    }

    #[test]
    fn test_sanitize_allows_commands_with_a_full_path() {
        assert!(sanitize_command("/usr/bin/ls -la").is_ok());
        assert!(sanitize_command("/bin/cat file.txt").is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn test_sanitize_allows_exe_names_on_windows() {
        assert!(sanitize_command("whoami.exe").is_ok());
        assert!(sanitize_command("C:\\Windows\\System32\\whoami.exe").is_ok());
    }

    #[test]
    fn test_sanitize_rejects_dollar_sign_in_unknown_command() {
        assert!(sanitize_command("custom_tool $HOME").is_err());
    }

    #[test]
    fn test_sanitize_find_and_env_cannot_chain_commands() {
        // They can start other programs, so they are approved like any command...
        assert!(sanitize_command("find . -name test").is_ok());
        assert!(sanitize_command("env HOME=/tmp myapp").is_ok());

        // ...but cannot smuggle in a second one:
        assert!(sanitize_command("find . -exec rm {} ;").is_err()); // contains ';'
        assert!(sanitize_command("find . -name '*.txt' | xargs rm").is_err()); // contains '|'
        assert!(sanitize_command("env VAR=val sh -c 'cmd' && evil").is_err()); // contains '&'
        assert!(sanitize_command("env $SHELL").is_err()); // contains '$'
    }

    #[test]
    fn test_sanitize_allows_safe_stderr_redirects() {
        // 2>/dev/null is a standard stderr suppression — not a security risk
        assert!(sanitize_command("git log main..HEAD --oneline 2>/dev/null").is_ok());
        assert!(sanitize_command("ls -la 2>/dev/null").is_ok());
        assert!(sanitize_command("cat file.txt 2>&1").is_ok());
        assert!(sanitize_command("grep pattern file 2>/dev/null").is_ok());
        assert!(sanitize_command("ls >/dev/null").is_ok());
        assert!(sanitize_command("du -sh . 2>/dev/null").is_ok());
    }

    #[test]
    fn test_sanitize_still_rejects_dangerous_redirects() {
        // Redirecting to actual files (not /dev/null) is still blocked
        assert!(sanitize_command("ls > output.txt").is_err());
        assert!(sanitize_command("echo data > /tmp/evil.sh").is_err());
        // Piping is still blocked
        assert!(sanitize_command("cat file.txt | head 2>/dev/null").is_err());
        // Shell chaining is still blocked even with safe redirects mixed in
        assert!(sanitize_command("ls 2>/dev/null ; rm -rf /").is_err());
        assert!(sanitize_command("echo hello 2>&1 && rm -rf /").is_err());
    }

    // ─── walk_files tests ────────────────────────────────────────────────

    #[test]
    fn test_walk_files_collects_files_recursively() {
        let temp = tempfile::tempdir().expect("create temp dir");
        let root = temp.path();

        // Create nested directory structure
        std::fs::create_dir_all(root.join("a/b")).unwrap();
        std::fs::write(root.join("top.txt"), "top").unwrap();
        std::fs::write(root.join("a/mid.txt"), "mid").unwrap();
        std::fs::write(root.join("a/b/deep.txt"), "deep").unwrap();

        let mut files = Vec::new();
        walk_files(&root.to_path_buf(), &mut files).unwrap();

        assert_eq!(files.len(), 3, "should find all 3 files");
        let names: Vec<String> = files
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().to_string())
            .collect();
        assert!(names.contains(&"top.txt".to_string()));
        assert!(names.contains(&"mid.txt".to_string()));
        assert!(names.contains(&"deep.txt".to_string()));
    }

    #[test]
    fn test_walk_files_empty_directory() {
        let temp = tempfile::tempdir().expect("create temp dir");
        let mut files = Vec::new();
        walk_files(&temp.path().to_path_buf(), &mut files).unwrap();
        assert!(files.is_empty());
    }

    #[test]
    fn test_walk_files_nonexistent_dir_returns_error() {
        let fake = std::path::PathBuf::from("/nonexistent_test_dir_12345");
        let mut files = Vec::new();
        let result = walk_files(&fake, &mut files);
        assert!(result.is_err());
    }

    // ─── grep_files tests ─────────────────────────────────────────────────

    fn grep_names(root: &std::path::Path, query: &str, options: &GrepOptions) -> Vec<String> {
        let found = grep_files(&root.to_path_buf(), query, 100, options).unwrap();
        let mut names: Vec<String> = found.into_iter().map(|m| m.filename).collect();
        names.sort();
        names
    }

    #[test]
    fn test_grep_case_and_extension_options() {
        let dir = tempfile::tempdir().unwrap();
        let write = |name: &str, text: &str| std::fs::write(dir.path().join(name), text).unwrap();
        write("a.ts", "new Segment()\nnew Segment()");
        write("b.RS", "let segment = 1;\nSegment::new()");
        write("c.ts", "const segment = 1;");
        write("notes.md", "Segment");

        let all = GrepOptions::default();
        assert_eq!(
            grep_names(dir.path(), "Segment", &all),
            ["a.ts", "b.RS", "c.ts", "notes.md"]
        );
        let code = GrepOptions {
            case_sensitive: true,
            extensions: vec!["ts".into(), "rs".into()],
        };
        assert_eq!(grep_names(dir.path(), "Segment", &code), ["a.ts", "b.RS"]);
        let found = grep_files(&dir.path().to_path_buf(), "Segment", 100, &code).unwrap();
        let b = found.iter().find(|m| m.filename == "b.RS").unwrap();
        assert_eq!(b.line, 2);
        let one = grep_files(&dir.path().to_path_buf(), "Segment", 1, &all).unwrap();
        assert_eq!(one.len(), 1);
    }

    #[test]
    fn test_grep_shortens_long_lines_between_characters() {
        let dir = tempfile::tempdir().unwrap();
        // Byte 500 falls inside a two-byte letter
        let line = format!("x{}", "é".repeat(400));
        std::fs::write(dir.path().join("long.txt"), &line).unwrap();
        let options = GrepOptions::default();
        let found = grep_files(&dir.path().to_path_buf(), "xé", 10, &options).unwrap();
        assert!(found[0].content.ends_with("é..."));
        assert!(found[0].content.len() <= 503);
    }

    // ─── build_shell_command tests ───────────────────────────────────────

    #[test]
    fn test_build_shell_command_returns_command() {
        let cmd = build_shell_command("echo hello");
        // Just verify it doesn't panic; the returned Command is opaque
        // but we can check the program
        let program = cmd.get_program().to_string_lossy().to_string();
        #[cfg(windows)]
        assert!(program.contains("cmd"), "should use cmd on Windows");
        #[cfg(not(windows))]
        assert!(program.contains("sh"), "should use sh on non-Windows");
    }
}

#[command]
pub async fn get_current_shell() -> Result<String, String> {
    #[cfg(windows)]
    {
        Ok(std::env::var("COMSPEC").unwrap_or_else(|_| "cmd".to_string()))
    }
    #[cfg(not(windows))]
    {
        Ok(std::env::var("SHELL").unwrap_or_else(|_| "sh".to_string()))
    }
}

#[command]
pub async fn find_files(pattern: String, search_path: String) -> Result<Vec<String>, String> {
    validate_file_path(&search_path)?;
    let root = PathBuf::from(&search_path);
    if !root.exists() || !root.is_dir() {
        return Err("Search path does not exist or is not a directory".to_string());
    }

    tokio::task::spawn_blocking(move || {
        let mut files = Vec::new();
        walk_files(&root, &mut files)?;

        let pattern_lower = pattern.to_lowercase();
        Ok(files
            .into_iter()
            .filter_map(|p| {
                let name = p.file_name()?.to_string_lossy().to_lowercase();
                if name.contains(&pattern_lower) {
                    Some(p.to_string_lossy().to_string())
                } else {
                    None
                }
            })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[command]
pub async fn search_in_files(
    pattern: String,
    search_path: String,
) -> Result<Vec<FileSearchMatch>, String> {
    validate_file_path(&search_path)?;
    let root = PathBuf::from(&search_path);
    if !root.exists() || !root.is_dir() {
        return Err("Search path does not exist or is not a directory".to_string());
    }

    const MAX_RESULTS: usize = 200;

    tokio::task::spawn_blocking(move || {
        let mut files = Vec::new();
        walk_files(&root, &mut files)?;

        let pattern_lower = pattern.to_lowercase();
        let mut matches = Vec::new();

        'outer: for file_path in files {
            let Ok(metadata) = std::fs::metadata(&file_path) else {
                continue;
            };
            // Reading a cloud file that is not on this disk would download it
            if metadata.len() > 1_000_000 || crate::search::global::scanner::is_dataless(&metadata)
            {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(&file_path) else {
                continue;
            };
            for (index, line) in content.lines().enumerate() {
                if line.to_lowercase().contains(&pattern_lower) {
                    matches.push(FileSearchMatch {
                        file: file_path.to_string_lossy().to_string(),
                        line: index + 1,
                        content: line.to_string(),
                    });
                    if matches.len() >= MAX_RESULTS {
                        break 'outer;
                    }
                }
            }
        }

        Ok(matches)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Directory names to skip during grep search — common large/irrelevant dirs.
const GREP_SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".next",
    ".nuxt",
    "dist",
    "build",
    ".cache",
    "__pycache__",
    ".venv",
    "venv",
    ".tox",
    "vendor",
    ".svn",
    ".hg",
    ".DS_Store",
    "coverage",
    ".idea",
    ".vscode",
];

/// Walk files recursively, skipping directories in GREP_SKIP_DIRS and hidden dirs.
fn walk_files_filtered(
    root: &PathBuf,
    out: &mut Vec<PathBuf>,
    max_files: usize,
) -> Result<(), String> {
    if out.len() >= max_files {
        return Ok(());
    }
    let entries = std::fs::read_dir(root)
        .map_err(|e| format!("Failed to read directory {}: {}", root.display(), e))?;
    for entry in entries {
        if out.len() >= max_files {
            return Ok(());
        }
        let entry = entry.map_err(|e| format!("Failed to read directory entry: {}", e))?;
        let path = entry.path();
        if path.is_dir() {
            let dir_name = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            // Skip hidden directories and known noisy directories
            if dir_name.starts_with('.') || GREP_SKIP_DIRS.contains(&dir_name.as_str()) {
                continue;
            }
            // A folder that cannot be read does not end the search
            let _ = walk_files_filtered(&path, out, max_files);
        } else if path.is_file() {
            out.push(path);
        }
    }
    Ok(())
}

#[derive(serde::Serialize)]
pub struct GrepSearchMatch {
    /// Absolute path to the file
    pub file: String,
    /// 1-based line number
    pub line: usize,
    /// The matching line content (trimmed to reasonable length)
    pub content: String,
    /// File name only (for display)
    pub filename: String,
}

/// Which lines and files `grep_files` looks at.
#[derive(Default)]
struct GrepOptions {
    case_sensitive: bool,
    /// Lowercase extensions to read; empty means all files.
    extensions: Vec<String>,
}

/// First match of `query` in each file below `root`, up to `limit` matches.
fn grep_files(
    root: &PathBuf,
    query: &str,
    limit: usize,
    options: &GrepOptions,
) -> Result<Vec<GrepSearchMatch>, String> {
    // Cap file discovery to avoid walking enormous trees forever
    const MAX_FILES: usize = 50_000;
    const MAX_FILE_SIZE: u64 = 5 * 1024 * 1024; // 5 MB
    const MAX_LINE_BYTES: usize = 500;

    let mut files = Vec::new();
    walk_files_filtered(root, &mut files, MAX_FILES)?;

    let query_lower = query.to_lowercase();
    let is_match = |line: &str| {
        if options.case_sensitive {
            line.contains(query)
        } else {
            line.to_lowercase().contains(&query_lower)
        }
    };
    let mut matches: Vec<GrepSearchMatch> = Vec::new();

    for file_path in files {
        if matches.len() >= limit {
            break;
        }
        if !options.extensions.is_empty() {
            let ext = file_path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if !options.extensions.contains(&ext) {
                continue;
            }
        }
        let Ok(metadata) = std::fs::metadata(&file_path) else {
            continue;
        };
        // Reading a cloud file that is not on this disk would download it
        if metadata.len() > MAX_FILE_SIZE || crate::search::global::scanner::is_dataless(&metadata)
        {
            continue;
        }
        // Skip binary files: try reading as UTF-8, skip if it fails
        let Ok(content) = std::fs::read_to_string(&file_path) else {
            continue;
        };
        // One match per file, so that a single file cannot flood the results
        let Some((index, line)) = content.lines().enumerate().find(|(_, l)| is_match(l)) else {
            continue;
        };
        // Trim very long lines for display
        let shown = crate::agent::truncate_to_char_boundary(line, MAX_LINE_BYTES);
        matches.push(GrepSearchMatch {
            file: file_path.to_string_lossy().to_string(),
            line: index + 1,
            content: if shown.len() < line.len() {
                format!("{shown}...")
            } else {
                line.to_string()
            },
            filename: file_path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default(),
        });
    }

    Ok(matches)
}

#[command]
pub async fn grep_search(
    query: String,
    search_path: String,
    max_results: Option<usize>,
    case_sensitive: Option<bool>,
    extensions: Option<Vec<String>>,
) -> Result<Vec<GrepSearchMatch>, String> {
    validate_file_path(&search_path)?;
    let root = PathBuf::from(&search_path);
    if !root.exists() || !root.is_dir() {
        return Err("Search path does not exist or is not a directory".to_string());
    }

    let limit = max_results.unwrap_or(1000).min(2000);
    let options = GrepOptions {
        case_sensitive: case_sensitive.unwrap_or(false),
        extensions: extensions.unwrap_or_default(),
    };

    tokio::task::spawn_blocking(move || grep_files(&root, &query, limit, &options))
        .await
        .map_err(|e| e.to_string())?
}

#[command]
pub async fn get_app_version(app_handle: tauri::AppHandle) -> Result<String, String> {
    Ok(app_handle.package_info().version.to_string())
}

#[command]
pub async fn show_in_folder(path: String) -> Result<(), String> {
    validate_file_path(&path)?;
    let path = std::path::Path::new(&path);
    if !path.exists() {
        return Err("Path does not exist".to_string());
    }

    #[cfg(windows)]
    {
        let mut args = vec!["/select,".to_string()];
        args[0].push_str(&path.to_string_lossy());
        std::process::Command::new("explorer")
            .arg(args[0].as_str())
            .spawn()
            .map_err(|e| format!("Failed to show in folder: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        // The Finder by name: this app may stand in for it (see macos_file_viewer),
        // and would only be sent its own file back
        std::process::Command::new("open")
            .args(["-R", &path.to_string_lossy()])
            .args(["--args", "-NSFileViewer", "com.apple.finder"])
            .spawn()
            .map_err(|e| format!("Failed to show in folder: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        let dir = if path.is_dir() {
            path.to_path_buf()
        } else {
            path.parent().unwrap_or(path).to_path_buf()
        };
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to show in folder: {}", e))?;
    }

    Ok(())
}

// ─── Directory Diagnostics ──────────────────────────────────────────────────

#[derive(serde::Serialize, Clone)]
pub struct DirectoryProblem {
    pub path: String,
    pub name: String,
    pub severity: String, // "error", "warning", "info"
    pub category: String, // "empty", "large", "broken", "naming", "permission", "junk"
    pub message: String,
    pub size: Option<u64>,
}

#[derive(serde::Serialize, Clone)]
pub struct DiagnosisResult {
    pub problems: Vec<DirectoryProblem>,
    pub scanned_files: u64,
    pub scanned_dirs: u64,
}

#[command]
pub async fn diagnose_directory(
    path: String,
    skip_hidden: Option<bool>,
    skip_gitignored: Option<bool>,
) -> Result<DiagnosisResult, String> {
    let root = PathBuf::from(&path);
    if !root.exists() || !root.is_dir() {
        return Err("Path does not exist or is not a directory".to_string());
    }

    let skip_hidden = skip_hidden.unwrap_or(true);
    let skip_gitignored = skip_gitignored.unwrap_or(true);

    let result = tokio::task::spawn_blocking(move || {
        let mut problems: Vec<DirectoryProblem> = Vec::new();
        let mut scanned_files: u64 = 0;
        let mut scanned_dirs: u64 = 0;

        // Track names for case-collision detection
        let mut seen_names: std::collections::HashMap<String, String> =
            std::collections::HashMap::new();

        let junk_files: std::collections::HashSet<&str> = [
            "thumbs.db",
            "desktop.ini",
            ".ds_store",
            ".spotlight-v100",
            ".trashes",
            ".fseventsd",
            "pagefile.sys",
            "hiberfil.sys",
            "swapfile.sys",
        ]
        .iter()
        .copied()
        .collect();

        let junk_extensions: std::collections::HashSet<&str> =
            ["tmp", "temp", "bak", "old", "orig", "swp", "swo"]
                .iter()
                .copied()
                .collect();

        // Use the `ignore` crate walker — respects .gitignore and hidden files
        let walker = ignore::WalkBuilder::new(&path)
            .max_depth(Some(5))
            .follow_links(false)
            .hidden(skip_hidden) // skip hidden files/dirs by default
            .git_ignore(skip_gitignored) // respect .gitignore by default
            .git_global(skip_gitignored)
            .git_exclude(skip_gitignored)
            .build();

        for entry_result in walker {
            let entry = match entry_result {
                Ok(e) => e,
                Err(err) => {
                    let msg = format!("{}", err);
                    problems.push(DirectoryProblem {
                        path: msg.clone(),
                        name: msg,
                        severity: "error".to_string(),
                        category: "permission".to_string(),
                        message: format!("Access error: {}", err),
                        size: None,
                    });
                    continue;
                }
            };

            if entry.depth() == 0 {
                continue;
            }

            let entry_path = entry.path();
            let p = entry_path.to_string_lossy().to_string();
            let name = entry_path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();

            let ft = match entry.file_type() {
                Some(ft) => ft,
                None => continue,
            };

            // Broken symlinks
            if ft.is_symlink() {
                if !entry_path.exists() {
                    problems.push(DirectoryProblem {
                        path: p,
                        name,
                        severity: "error".to_string(),
                        category: "broken".to_string(),
                        message: "Broken symlink — target does not exist".to_string(),
                        size: None,
                    });
                }
                continue;
            }

            if ft.is_dir() {
                scanned_dirs += 1;

                // Empty directories
                if let Ok(mut rd) = std::fs::read_dir(entry_path) {
                    if rd.next().is_none() {
                        problems.push(DirectoryProblem {
                            path: p.clone(),
                            name: name.clone(),
                            severity: "info".to_string(),
                            category: "empty".to_string(),
                            message: "Empty directory".to_string(),
                            size: None,
                        });
                    }
                }

                // Case collision for dirs
                let name_lower = name.to_lowercase();
                if let Some(existing) = seen_names.get(&name_lower) {
                    if existing != &name {
                        problems.push(DirectoryProblem {
                            path: p,
                            name: name.clone(),
                            severity: "warning".to_string(),
                            category: "naming".to_string(),
                            message: format!(
                                "Name collision (case-insensitive): \"{}\" vs \"{}\"",
                                name, existing
                            ),
                            size: None,
                        });
                    }
                } else {
                    seen_names.insert(name_lower, name);
                }
                continue;
            }

            // File
            scanned_files += 1;
            let metadata = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            let size = metadata.len();

            // Empty files
            if size == 0 {
                problems.push(DirectoryProblem {
                    path: p.clone(),
                    name: name.clone(),
                    severity: "info".to_string(),
                    category: "empty".to_string(),
                    message: "Empty file (0 bytes)".to_string(),
                    size: Some(0),
                });
            }

            // Very large files (>500MB)
            if size > 500 * 1024 * 1024 {
                let size_mb = size / (1024 * 1024);
                problems.push(DirectoryProblem {
                    path: p.clone(),
                    name: name.clone(),
                    severity: "warning".to_string(),
                    category: "large".to_string(),
                    message: format!("Very large file ({} MB)", size_mb),
                    size: Some(size),
                });
            }

            // Junk/temporary files
            let name_lower = name.to_lowercase();
            let is_junk = junk_files.contains(name_lower.as_str());
            let ext_lower = entry_path
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            let is_junk_ext = junk_extensions.contains(ext_lower.as_str());

            if is_junk || is_junk_ext {
                problems.push(DirectoryProblem {
                    path: p.clone(),
                    name: name.clone(),
                    severity: "info".to_string(),
                    category: "junk".to_string(),
                    message: if is_junk {
                        "System/junk file".to_string()
                    } else {
                        format!("Temporary/backup file (.{})", ext_lower)
                    },
                    size: Some(size),
                });
            }

            // Long file names (>200 chars)
            if name.len() > 200 {
                problems.push(DirectoryProblem {
                    path: p.clone(),
                    name: name.clone(),
                    severity: "warning".to_string(),
                    category: "naming".to_string(),
                    message: format!("Very long filename ({} chars)", name.len()),
                    size: Some(size),
                });
            }

            // Special characters in filename
            let has_special = name
                .chars()
                .any(|c| matches!(c, '<' | '>' | ':' | '"' | '|' | '?' | '*') || (c as u32) < 32);
            if has_special {
                problems.push(DirectoryProblem {
                    path: p.clone(),
                    name: name.clone(),
                    severity: "warning".to_string(),
                    category: "naming".to_string(),
                    message: "Filename contains special characters that may cause issues"
                        .to_string(),
                    size: Some(size),
                });
            }

            // ── Filename grammar / style checks ──
            let stem = entry_path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();

            // Leading or trailing spaces/dots
            if (name != name.trim()
                || stem.ends_with('.')
                || stem.starts_with('.') && stem.len() > 1 && (stem.chars().nth(1) == Some(' ')))
                && name != name.trim()
            {
                problems.push(DirectoryProblem {
                    path: p.clone(),
                    name: name.clone(),
                    severity: "warning".to_string(),
                    category: "naming".to_string(),
                    message: "Filename has leading or trailing spaces".to_string(),
                    size: Some(size),
                });
            }

            // Consecutive spaces
            if name.contains("  ") {
                problems.push(DirectoryProblem {
                    path: p.clone(),
                    name: name.clone(),
                    severity: "info".to_string(),
                    category: "naming".to_string(),
                    message: "Filename contains consecutive spaces".to_string(),
                    size: Some(size),
                });
            }

            // Mixed separators (both hyphens and underscores in same stem)
            if stem.contains('-') && stem.contains('_') {
                problems.push(DirectoryProblem {
                    path: p.clone(),
                    name: name.clone(),
                    severity: "info".to_string(),
                    category: "naming".to_string(),
                    message: "Mixed separators (both - and _ in filename)".to_string(),
                    size: Some(size),
                });
            }

            // Inconsistent casing — MiXeD CaSe (has uppercase in the middle after lowercase)
            {
                let chars: Vec<char> = stem.chars().collect();
                let mut saw_lower = false;
                let mut has_upper_after_lower = false;
                for ch in &chars {
                    if ch.is_lowercase() {
                        saw_lower = true;
                    } else if ch.is_uppercase() && saw_lower {
                        has_upper_after_lower = true;
                        break;
                    }
                }
                // Only flag if it also has spaces (e.g. "My file Name.txt")
                // camelCase/PascalCase in code files is normal, so only flag if spaces present
                if has_upper_after_lower && stem.contains(' ') {
                    problems.push(DirectoryProblem {
                        path: p.clone(),
                        name: name.clone(),
                        severity: "info".to_string(),
                        category: "naming".to_string(),
                        message: "Inconsistent casing in filename".to_string(),
                        size: Some(size),
                    });
                }
            }

            // Double extensions (e.g. "file.tar.gz.bak", "report.pdf.tmp")
            // Count dots in the name; flag if 3+ parts (2+ dots beyond the main extension)
            {
                let dot_count = name.chars().filter(|&c| c == '.').count();
                if dot_count >= 3 {
                    problems.push(DirectoryProblem {
                        path: p.clone(),
                        name: name.clone(),
                        severity: "info".to_string(),
                        category: "naming".to_string(),
                        message: format!("Multiple extensions ({} dots in filename)", dot_count),
                        size: Some(size),
                    });
                }
            }

            // Copy-style names: "file (1).txt", "file - Copy.txt", "file copy 2.txt"
            {
                let stem_lower = stem.to_lowercase();
                let is_copy_pattern =
                    // "file (1)", "file (2)", etc.
                    stem.ends_with(')') && stem.contains(" (") && {
                        let inner = stem.rsplit(" (").next().unwrap_or("");
                        let inner = &inner[..inner.len().saturating_sub(1)];
                        inner.chars().all(|c| c.is_ascii_digit())
                    }
                    // "file - Copy", "file - Copy (2)"
                    || stem_lower.contains(" - copy")
                    // "file copy", "file copy 2"
                    || stem_lower.ends_with(" copy")
                    || stem_lower.contains(" copy ");
                if is_copy_pattern {
                    problems.push(DirectoryProblem {
                        path: p.clone(),
                        name: name.clone(),
                        severity: "info".to_string(),
                        category: "naming".to_string(),
                        message: "Looks like a duplicate/copy filename".to_string(),
                        size: Some(size),
                    });
                }
            }

            // Case collision for files
            if let Some(existing) = seen_names.get(&name_lower) {
                if existing != &name {
                    problems.push(DirectoryProblem {
                        path: p,
                        name: name.clone(),
                        severity: "warning".to_string(),
                        category: "naming".to_string(),
                        message: format!(
                            "Name collision (case-insensitive): \"{}\" vs \"{}\"",
                            name, existing
                        ),
                        size: Some(size),
                    });
                }
            } else {
                seen_names.insert(name_lower, name);
            }
        }

        // Sort: errors first, then warnings, then info
        problems.sort_by(|a, b| {
            let severity_order = |s: &str| match s {
                "error" => 0,
                "warning" => 1,
                "info" => 2,
                _ => 3,
            };
            severity_order(&a.severity).cmp(&severity_order(&b.severity))
        });

        DiagnosisResult {
            problems,
            scanned_files,
            scanned_dirs,
        }
    })
    .await
    .map_err(|e| format!("Diagnosis task failed: {}", e))?;

    Ok(result)
}

/// Install the `xplorer` CLI command to the system PATH.
/// macOS/Linux: /usr/local/bin/xplorer (shell script)
/// Windows: %LOCALAPPDATA%\Xplorer\xplorer.cmd (batch file + add to PATH via registry)
#[command]
pub async fn install_cli() -> Result<String, String> {
    tokio::task::spawn_blocking(|| {
        #[cfg(target_os = "windows")]
        {
            use std::path::PathBuf;

            let local_app_data = std::env::var("LOCALAPPDATA")
                .map_err(|_| "LOCALAPPDATA not set".to_string())?;
            let cli_dir = PathBuf::from(&local_app_data).join("Xplorer");
            std::fs::create_dir_all(&cli_dir)
                .map_err(|e| format!("Failed to create CLI directory: {}", e))?;

            // Write xplorer.cmd
            let cmd_path = cli_dir.join("xplorer.cmd");
            let script = r#"@echo off
where node >nul 2>nul
if %errorlevel% equ 0 (
    node "%~dp0xplorer.mjs" %*
) else (
    if "%~1"=="" (
        start "" "xplorer://"
    ) else (
        start "" "xplorer://%~1"
    )
)
"#;
            std::fs::write(&cmd_path, script)
                .map_err(|e| format!("Failed to write CLI script: {}", e))?;

            // Copy the CLI JS if available
            let exe_dir = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.to_path_buf()));
            if let Some(ref exe) = exe_dir {
                let src_mjs = exe.join("resources").join("xplorer.mjs");
                if src_mjs.exists() {
                    let _ = std::fs::copy(&src_mjs, cli_dir.join("xplorer.mjs"));
                }
            }

            // Add to PATH via registry (user-level, no admin needed)
            let cli_dir_str = cli_dir.to_string_lossy().to_string();
            let output = std::process::Command::new("reg")
                .args([
                    "query", "HKCU\\Environment", "/v", "Path"
                ])
                .output()
                .map_err(|e| format!("Failed to read PATH: {}", e))?;

            let current_path = String::from_utf8_lossy(&output.stdout);
            if !current_path.contains(&cli_dir_str) {
                // Extract current PATH value
                let path_val = current_path
                    .lines()
                    .find(|l| l.contains("Path") || l.contains("PATH"))
                    .and_then(|l| l.split("REG_EXPAND_SZ").nth(1).or_else(|| l.split("REG_SZ").nth(1)))
                    .map(|v| v.trim().to_string())
                    .unwrap_or_default();

                let new_path = if path_val.is_empty() {
                    cli_dir_str.clone()
                } else {
                    format!("{};{}", path_val, cli_dir_str)
                };

                let _ = std::process::Command::new("reg")
                    .args([
                        "add", "HKCU\\Environment", "/v", "Path", "/t", "REG_EXPAND_SZ", "/d", &new_path, "/f"
                    ])
                    .status();

                // Broadcast environment change
                let _ = std::process::Command::new("cmd")
                    .args(["/c", "setx", "XPLORER_CLI_INSTALLED", "1"])
                    .status();
            }

            Ok(format!("CLI installed to {}\nRestart your terminal for PATH changes.", cmd_path.display()))
        }

        #[cfg(target_os = "macos")]
        {
            let target = std::path::Path::new("/usr/local/bin/xplorer");

            let script = r#"#!/bin/bash
APP_PATH="/Applications/Xplorer.app"
CLI_SCRIPT="$APP_PATH/Contents/Resources/xplorer.mjs"
if [ -f "$CLI_SCRIPT" ] && command -v node &>/dev/null; then
    exec node "$CLI_SCRIPT" "$@"
fi
if [ $# -eq 0 ]; then open "$APP_PATH"
elif [ -d "$1" ] || [ -f "$1" ]; then open -a Xplorer "$1"
else echo "Node.js required for full CLI features."; exit 1; fi
"#;

            let tmp = std::env::temp_dir().join("xplorer-cli-install.sh");
            std::fs::write(&tmp, script)
                .map_err(|e| format!("Failed to write temp script: {}", e))?;

            let status = std::process::Command::new("sh")
                .args(["-c", &format!(
                    "cp '{}' '{}' && chmod +x '{}' 2>/dev/null || osascript -e 'do shell script \"cp \\'{}\\' \\'{}\\' && chmod +x \\'{}\\'\" with administrator privileges'",
                    tmp.display(), target.display(), target.display(),
                    tmp.display(), target.display(), target.display()
                )])
                .status()
                .map_err(|e| format!("Failed to install CLI: {}", e))?;

            let _ = std::fs::remove_file(&tmp);

            if status.success() {
                Ok("CLI installed to /usr/local/bin/xplorer".to_string())
            } else {
                Err("Failed to install CLI — admin permission denied.".to_string())
            }
        }

        #[cfg(target_os = "linux")]
        {
            let target = std::path::Path::new("/usr/local/bin/xplorer");

            // On Linux, the app could be in various locations
            let script = r#"#!/bin/bash
CLI_LOCATIONS=(
    "/opt/Xplorer/resources/xplorer.mjs"
    "$HOME/.local/share/Xplorer/xplorer.mjs"
    "/usr/share/xplorer/xplorer.mjs"
)
for loc in "${CLI_LOCATIONS[@]}"; do
    if [ -f "$loc" ] && command -v node &>/dev/null; then
        exec node "$loc" "$@"
    fi
done
if [ $# -eq 0 ]; then xdg-open "xplorer://" 2>/dev/null || echo "Xplorer not found"
elif [ -d "$1" ] || [ -f "$1" ]; then xdg-open "xplorer://$(realpath "$1")" 2>/dev/null
else echo "Node.js required for full CLI features."; exit 1; fi
"#;

            let tmp = std::env::temp_dir().join("xplorer-cli-install.sh");
            std::fs::write(&tmp, script)
                .map_err(|e| format!("Failed to write temp script: {}", e))?;

            let status = std::process::Command::new("sh")
                .args(["-c", &format!(
                    "cp '{}' '{}' && chmod +x '{}' 2>/dev/null || pkexec cp '{}' '{}' && pkexec chmod +x '{}'",
                    tmp.display(), target.display(), target.display(),
                    tmp.display(), target.display(), target.display()
                )])
                .status()
                .map_err(|e| format!("Failed to install CLI: {}", e))?;

            let _ = std::fs::remove_file(&tmp);

            if status.success() {
                Ok("CLI installed to /usr/local/bin/xplorer".to_string())
            } else {
                Err("Failed to install CLI — admin permission denied.".to_string())
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
