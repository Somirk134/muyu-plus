//! General-purpose OS integration & lifecycle helpers for Muyu Island (Windows).
//!
//! Covers:
//! - Auto-start at login (`HKCU\...\Run` + Task Manager `StartupApproved` detection)
//! - Silent login launch detection (`--autostart` CLI flag)
//! - Thread-safe global hotkey registration (`RegisterHotKey` / `WM_HOTKEY`)
//! - Helper server lifecycle (`ensure` / `stop` / `restart`)
//! - Desktop & Start Menu shortcut management + Windows Startup Apps deep-link

use serde::Serialize;
use std::{
    io::Write,
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    ptr,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Condvar, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const HELPER_PORT: u16 = 47831;
const RUN_VALUE_NAME: &str = "MuyuIsland";
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVED_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const HOTKEY_ID: i32 = 1;
const WM_RELOAD_HOTKEY: u32 = 0x8001; // WM_APP + 1

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatus {
    pub autostart: bool,
    pub autostart_blocked_by_os: bool,
    pub started_at_login: bool,
    pub shortcuts_exist: bool,
    pub hotkey: String,
    pub hotkey_active: bool,
    pub hotkey_error: Option<String>,
}

pub fn started_at_login() -> bool {
    std::env::args().any(|a| a == "--autostart")
}

// ------------------------------------------------------------------ Registry helpers

#[cfg(windows)]
fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
fn reg_read_string(subkey: &str, name: &str) -> Option<String> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_SZ,
    };
    let sk = wide(subkey);
    let vn = wide(name);
    let mut hkey: HKEY = ptr::null_mut();
    if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, sk.as_ptr(), 0, KEY_READ, &mut hkey) }
        != ERROR_SUCCESS
    {
        return None;
    }
    let mut ty = 0u32;
    let mut size = 0u32;
    let first = unsafe {
        RegQueryValueExW(hkey, vn.as_ptr(), ptr::null(), &mut ty, ptr::null_mut(), &mut size)
    };
    if first != ERROR_SUCCESS || ty != REG_SZ || size == 0 {
        unsafe { RegCloseKey(hkey) };
        return None;
    }
    let mut buf = vec![0u8; size as usize];
    let second = unsafe {
        RegQueryValueExW(hkey, vn.as_ptr(), ptr::null(), &mut ty, buf.as_mut_ptr(), &mut size)
    };
    unsafe { RegCloseKey(hkey) };
    if second != ERROR_SUCCESS {
        return None;
    }
    let u16s: Vec<u16> = buf[..size as usize]
        .chunks_exact(2)
        .map(|c| u16::from_le_bytes([c[0], c[1]]))
        .take_while(|&c| c != 0)
        .collect();
    Some(String::from_utf16_lossy(&u16s))
}

#[cfg(windows)]
fn reg_read_binary(subkey: &str, name: &str) -> Option<Vec<u8>> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
        REG_BINARY,
    };
    let sk = wide(subkey);
    let vn = wide(name);
    let mut hkey: HKEY = ptr::null_mut();
    if unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, sk.as_ptr(), 0, KEY_READ, &mut hkey) }
        != ERROR_SUCCESS
    {
        return None;
    }
    let mut ty = 0u32;
    let mut size = 0u32;
    let first = unsafe {
        RegQueryValueExW(hkey, vn.as_ptr(), ptr::null(), &mut ty, ptr::null_mut(), &mut size)
    };
    if first != ERROR_SUCCESS || ty != REG_BINARY || size == 0 {
        unsafe { RegCloseKey(hkey) };
        return None;
    }
    let mut buf = vec![0u8; size as usize];
    let second = unsafe {
        RegQueryValueExW(hkey, vn.as_ptr(), ptr::null(), &mut ty, buf.as_mut_ptr(), &mut size)
    };
    unsafe { RegCloseKey(hkey) };
    if second != ERROR_SUCCESS {
        return None;
    }
    buf.truncate(size as usize);
    Some(buf)
}

#[cfg(windows)]
fn reg_write_string(subkey: &str, name: &str, value: &str) -> Result<(), String> {
    use windows_sys::Win32::Foundation::ERROR_SUCCESS;
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_SZ,
    };
    let sk = wide(subkey);
    let vn = wide(name);
    let data = wide(value);
    let mut hkey: HKEY = ptr::null_mut();
    let code = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, sk.as_ptr(), 0, KEY_SET_VALUE, &mut hkey) };
    if code != ERROR_SUCCESS {
        return Err(format!("无法打开启动项注册表（错误码 {code}）"));
    }
    let res = unsafe {
        RegSetValueExW(
            hkey,
            vn.as_ptr(),
            0,
            REG_SZ,
            data.as_ptr() as *const u8,
            (data.len() * 2) as u32,
        )
    };
    unsafe { RegCloseKey(hkey) };
    if res != ERROR_SUCCESS {
        return Err(format!("写入启动项失败（错误码 {res}）"));
    }
    Ok(())
}

#[cfg(windows)]
fn reg_delete_value(subkey: &str, name: &str) -> Result<(), String> {
    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegDeleteValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE,
    };
    let sk = wide(subkey);
    let vn = wide(name);
    let mut hkey: HKEY = ptr::null_mut();
    let code = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, sk.as_ptr(), 0, KEY_SET_VALUE, &mut hkey) };
    if code == ERROR_FILE_NOT_FOUND {
        return Ok(());
    }
    if code != ERROR_SUCCESS {
        return Err(format!("无法打开启动项注册表（错误码 {code}）"));
    }
    let res = unsafe { RegDeleteValueW(hkey, vn.as_ptr()) };
    unsafe { RegCloseKey(hkey) };
    if res != ERROR_SUCCESS && res != ERROR_FILE_NOT_FOUND {
        return Err(format!("删除启动项失败（错误码 {res}）"));
    }
    Ok(())
}

fn normalized_exe_path(raw: &str) -> String {
    let trimmed = raw.trim();
    let path = if let Some(rest) = trimmed.strip_prefix('"') {
        rest.split('"').next().unwrap_or("")
    } else {
        trimmed.split_whitespace().next().unwrap_or("")
    };
    path.replace('/', "\\").to_lowercase()
}

pub fn query_autostart() -> (bool, bool) {
    #[cfg(windows)]
    {
        let Ok(exe) = std::env::current_exe() else {
            return (false, false);
        };
        let Some(val) = reg_read_string(RUN_KEY, RUN_VALUE_NAME) else {
            return (false, false);
        };
        let ours = exe.to_string_lossy().replace('/', "\\").to_lowercase();
        if normalized_exe_path(&val) != ours {
            return (false, false);
        }
        // Windows Task Manager / Startup Apps stores enabled/disabled state in StartupApproved\Run.
        // Byte 0: even (0x02/0x06) = enabled, odd (0x03/0x07) = disabled by user/OS.
        let blocked = reg_read_binary(APPROVED_KEY, RUN_VALUE_NAME)
            .and_then(|b| b.first().copied())
            .is_some_and(|flag| flag & 1 == 1);
        (!blocked, blocked)
    }
    #[cfg(not(windows))]
    {
        (false, false)
    }
}

pub fn set_autostart(enabled: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let cmd = format!("\"{}\" --autostart", exe.to_string_lossy());
            reg_write_string(RUN_KEY, RUN_VALUE_NAME, &cmd)?;
            // Clear any prior Task Manager "disabled" override so the setting takes effect immediately.
            let _ = reg_delete_value(APPROVED_KEY, RUN_VALUE_NAME);
            Ok(())
        } else {
            reg_delete_value(RUN_KEY, RUN_VALUE_NAME)
        }
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("当前平台不支持自动启动设置".into())
    }
}

// ------------------------------------------------------------------ Shortcuts & OS settings

fn shortcut_paths() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Ok(profile) = std::env::var("USERPROFILE") {
        out.push(Path::new(&profile).join("Desktop").join("Muyu Plus.lnk"));
    }
    if let Ok(appdata) = std::env::var("APPDATA") {
        out.push(
            Path::new(&appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
                .join("Muyu Plus.lnk"),
        );
    }
    out
}

pub fn shortcuts_exist() -> bool {
    let paths = shortcut_paths();
    !paths.is_empty() && paths.iter().all(|p| p.is_file())
}

pub fn create_shortcuts() -> Result<(), String> {
    #[cfg(windows)]
    {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let wd = find_repo_root(&exe)
            .unwrap_or_else(|| exe.parent().map(|p| p.to_path_buf()).unwrap_or_default());
        let esc = |p: &Path| p.to_string_lossy().replace('\'', "''");
        let exe_s = esc(&exe);
        let wd_s = esc(&wd);
        let targets: Vec<String> = shortcut_paths()
            .iter()
            .map(|p| format!("'{}'", esc(p)))
            .collect();
        if targets.is_empty() {
            return Err("无法定位桌面或开始菜单目录".into());
        }
        let script = format!(
            "$sh = New-Object -ComObject WScript.Shell; foreach ($dst in @({})) {{ $l = $sh.CreateShortcut($dst); $l.TargetPath = '{}'; $l.WorkingDirectory = '{}'; $l.IconLocation = '{},0'; $l.Description = 'Muyu Plus'; $l.WindowStyle = 1; $l.Save() }}",
            targets.join(","),
            exe_s,
            wd_s,
            exe_s
        );
        let status = Command::new("powershell.exe")
            .args(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map_err(|e| format!("无法创建快捷方式: {e}"))?;
        if !status.success() {
            return Err("创建快捷方式失败".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err("当前平台不支持快捷方式创建".into())
    }
}

pub fn open_startup_settings() {
    #[cfg(windows)]
    {
        let _ = Command::new("cmd.exe")
            .args(["/c", "start", "", "ms-settings:startupapps"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
}

// ------------------------------------------------------------------ Helper server lifecycle

fn find_repo_root(exe: &Path) -> Option<PathBuf> {
    let mut dir = exe.parent().map(|p| p.to_path_buf());
    while let Some(d) = dir {
        if d.join("helper").join("windows").join("server.mjs").is_file() {
            return Some(d);
        }
        dir = d.parent().map(|p| p.to_path_buf());
    }
    None
}

fn helper_alive() -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], HELPER_PORT).into();
    TcpStream::connect_timeout(&addr, Duration::from_millis(200)).is_ok()
}

pub fn ensure_helper_server() {
    if helper_alive() {
        return;
    }
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(root) = find_repo_root(&exe) else {
        return;
    };
    let script = root.join("helper").join("windows").join("server.mjs");
    #[cfg(windows)]
    {
        let spawned = Command::new("node")
            .arg(&script)
            .current_dir(&root)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
        if spawned.is_err() {
            let fallback = Path::new(r"C:\Program Files\nodejs\node.exe");
            if fallback.is_file() {
                let _ = Command::new(fallback)
                    .arg(&script)
                    .current_dir(&root)
                    .creation_flags(CREATE_NO_WINDOW)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn();
            }
        }
    }
}

pub fn stop_helper_server() {
    let addr: SocketAddr = ([127, 0, 0, 1], HELPER_PORT).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(350)) else {
        return;
    };
    let _ = stream.set_write_timeout(Some(Duration::from_millis(350)));
    let body = r#"{"cmd":"quit"}"#;
    let req = format!(
        "POST /api/cmd HTTP/1.1\r\nHost: 127.0.0.1:{HELPER_PORT}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(req.as_bytes());
    let _ = stream.flush();
}

pub fn restart_helper_server() {
    stop_helper_server();
    for _ in 0..10 {
        if !helper_alive() {
            break;
        }
        thread::sleep(Duration::from_millis(120));
    }
    ensure_helper_server();
    for _ in 0..15 {
        if helper_alive() {
            break;
        }
        thread::sleep(Duration::from_millis(120));
    }
}

// ------------------------------------------------------------------ Global hotkey manager

#[derive(Default)]
struct HotkeyState {
    spec: String,
    active: bool,
    error: Option<String>,
    version: u64,
}

pub struct HotkeyManager {
    thread_id: u32,
    shared: Arc<(Mutex<HotkeyState>, Condvar)>,
}

#[cfg(windows)]
fn parse_hotkey(spec: &str) -> Result<Option<(u32, u32)>, String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, MOD_SHIFT,
    };
    let s = spec.trim().to_lowercase();
    if s.is_empty() || s == "off" || s == "none" {
        return Ok(None);
    }
    let mut mods = 0u32;
    let mut vk: Option<u32> = None;
    for part in s.split('+').map(str::trim).filter(|p| !p.is_empty()) {
        match part {
            "ctrl" | "control" => mods |= MOD_CONTROL,
            "alt" => mods |= MOD_ALT,
            "shift" => mods |= MOD_SHIFT,
            "space" => vk = Some(0x20),
            k if k.len() == 1 => {
                let b = k.as_bytes()[0];
                if b.is_ascii_lowercase() {
                    vk = Some((b - b'a' + b'A') as u32);
                } else if b.is_ascii_digit() {
                    vk = Some(b as u32);
                } else {
                    return Err(format!("不支持的按键：{part}"));
                }
            }
            other => return Err(format!("不支持的按键：{other}")),
        }
    }
    let Some(key) = vk else {
        return Err("快捷键缺少主键".into());
    };
    if mods == 0 {
        return Err("全局快捷键必须包含修饰键（Ctrl / Alt / Shift）".into());
    }
    Ok(Some((mods | MOD_NOREPEAT, key)))
}

impl HotkeyManager {
    pub fn spawn(app: AppHandle, enabled: Arc<AtomicBool>) -> Self {
        let shared = Arc::new((
            Mutex::new(HotkeyState {
                spec: "off".into(),
                active: false,
                error: None,
                version: 0,
            }),
            Condvar::new(),
        ));
        let (tx, rx) = mpsc::sync_channel::<u32>(1);
        let shared_bg = Arc::clone(&shared);

        thread::spawn(move || {
            #[cfg(windows)]
            {
                use windows_sys::Win32::System::Threading::GetCurrentThreadId;
                use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
                    RegisterHotKey, UnregisterHotKey,
                };
                use windows_sys::Win32::UI::WindowsAndMessaging::{
                    GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_HOTKEY,
                };

                let mut msg = MSG::default();
                // Force creation of the thread message queue before advertising the thread id.
                unsafe { PeekMessageW(&mut msg, ptr::null_mut(), 0, 0, PM_NOREMOVE) };
                let _ = tx.send(unsafe { GetCurrentThreadId() });

                let mut registered = false;
                loop {
                    let ret = unsafe { GetMessageW(&mut msg, ptr::null_mut(), 0, 0) };
                    if ret <= 0 {
                        break;
                    }
                    match msg.message {
                        WM_RELOAD_HOTKEY => {
                            if registered {
                                unsafe { UnregisterHotKey(ptr::null_mut(), HOTKEY_ID) };
                                registered = false;
                            }
                            let spec = {
                                let (lock, _) = &*shared_bg;
                                lock.lock().unwrap().spec.clone()
                            };
                            let (active, error) = match parse_hotkey(&spec) {
                                Ok(None) => (false, None),
                                Ok(Some((mods, vk))) => {
                                    let ok = unsafe {
                                        RegisterHotKey(ptr::null_mut(), HOTKEY_ID, mods, vk)
                                    } != 0;
                                    if ok {
                                        registered = true;
                                        (true, None)
                                    } else {
                                        (false, Some("快捷键已被其他程序占用，请换一个组合".into()))
                                    }
                                }
                                Err(e) => (false, Some(e)),
                            };
                            let (lock, cv) = &*shared_bg;
                            let mut st = lock.lock().unwrap();
                            st.active = active;
                            st.error = error;
                            st.version += 1;
                            cv.notify_all();
                        }
                        WM_HOTKEY => {
                            enabled.store(true, Ordering::Relaxed);
                            let _ = app.emit("toggle-island", ());
                        }
                        _ => {}
                    }
                }
                if registered {
                    unsafe { UnregisterHotKey(ptr::null_mut(), HOTKEY_ID) };
                }
            }
            #[cfg(not(windows))]
            {
                let _ = (tx.send(0), app, enabled, shared_bg);
            }
        });

        let thread_id = rx.recv().unwrap_or(0);
        Self { thread_id, shared }
    }

    pub fn set(&self, spec: &str) {
        let cleaned = spec.trim().to_lowercase();
        let norm = if cleaned.is_empty() { "off".into() } else { cleaned };
        let (lock, cv) = &*self.shared;
        let target_version = {
            let mut st = lock.lock().unwrap();
            st.spec = norm;
            st.version + 1
        };
        #[cfg(windows)]
        if self.thread_id != 0 {
            use windows_sys::Win32::UI::WindowsAndMessaging::PostThreadMessageW;
            unsafe { PostThreadMessageW(self.thread_id, WM_RELOAD_HOTKEY, 0, 0) };
            let guard = lock.lock().unwrap();
            let _ = cv.wait_timeout_while(guard, Duration::from_millis(800), |st| {
                st.version < target_version
            });
        }
        #[cfg(not(windows))]
        {
            let _ = (cv, target_version);
        }
    }

    pub fn state(&self) -> (String, bool, Option<String>) {
        let (lock, _) = &*self.shared;
        let st = lock.lock().unwrap();
        (st.spec.clone(), st.active, st.error.clone())
    }
}

pub fn status(hotkeys: &HotkeyManager) -> SystemStatus {
    let (autostart, autostart_blocked_by_os) = query_autostart();
    let (hotkey, hotkey_active, hotkey_error) = hotkeys.state();
    SystemStatus {
        autostart,
        autostart_blocked_by_os,
        started_at_login: started_at_login(),
        shortcuts_exist: shortcuts_exist(),
        hotkey,
        hotkey_active,
        hotkey_error,
    }
}
