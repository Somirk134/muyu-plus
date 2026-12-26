#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod system;
mod win;

use serde::Deserialize;
use std::{
    ptr,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow,
};
use windows_sys::Win32::Foundation::RECT;

const WIDTH: f64 = 560.0;
const HEIGHT: f64 = 600.0;
const EXPANDED_MIN_HEIGHT: f64 = 100.0;
const PILL_WIDTH: f64 = 220.0;

#[derive(Clone, Copy, Deserialize)]
struct Rect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    /// Report the cursor but let clicks reach the app underneath.
    through: bool,
}

impl Rect {
    fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Anchor {
    Left,
    Center,
    Right,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Placement {
    anchor: Anchor,
    follow_cursor: bool,
    hide_fullscreen: bool,
    /// Logical height the collapsed island takes up at the top of the screen.
    band: f64,
    /// Report when an app window is under the island.
    watch_windows: bool,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SystemPrefs {
    stop_helper_on_quit: bool,
}

struct Shell {
    /// Interactive area in physical pixels, relative to the window. Unset until the UI is ready.
    hit: Mutex<Option<Rect>>,
    placement: Mutex<Placement>,
    enabled: Arc<AtomicBool>,
    stop_helper_on_quit: AtomicBool,
    hotkeys: system::HotkeyManager,
}

fn exit_app(app: &AppHandle) {
    if app.state::<Shell>().stop_helper_on_quit.load(Ordering::Relaxed) {
        system::stop_helper_server();
    }
    app.exit(0);
}

#[tauri::command]
fn set_hit_rect(rect: Rect, shell: State<Shell>) {
    *shell.hit.lock().unwrap() = Some(rect);
}

#[tauri::command]
fn set_placement(placement: Placement, shell: State<Shell>) {
    *shell.placement.lock().unwrap() = placement;
}

#[tauri::command]
fn get_system_status(shell: State<Shell>) -> system::SystemStatus {
    system::status(&shell.hotkeys)
}

#[tauri::command]
fn set_autostart(enabled: bool, shell: State<Shell>) -> Result<system::SystemStatus, String> {
    system::set_autostart(enabled)?;
    Ok(system::status(&shell.hotkeys))
}

#[tauri::command]
fn set_hotkey(spec: String, shell: State<Shell>) -> system::SystemStatus {
    shell.hotkeys.set(&spec);
    system::status(&shell.hotkeys)
}

#[tauri::command]
fn apply_system_prefs(prefs: SystemPrefs, shell: State<Shell>) {
    shell.stop_helper_on_quit.store(prefs.stop_helper_on_quit, Ordering::Relaxed);
}

#[tauri::command]
fn create_shortcuts(shell: State<Shell>) -> Result<system::SystemStatus, String> {
    system::create_shortcuts()?;
    Ok(system::status(&shell.hotkeys))
}

#[tauri::command]
fn open_startup_settings() {
    system::open_startup_settings();
}

#[tauri::command]
fn restart_helper_server() {
    system::restart_helper_server();
}

#[tauri::command]
fn quit(app: AppHandle) {
    exit_app(&app);
}

/// Keeps the window on the right monitor at the right size. Polling covers DPI changes,
/// monitor hot-plug and taskbar moves without separate handlers.
/// Returns the area the collapsed island occupies on screen.
fn place(win: &WebviewWindow, p: Placement, hit: Rect) -> tauri::Result<Option<RECT>> {
    let expanded = hit.h / win.scale_factor()? > EXPANDED_MIN_HEIGHT;
    let preferred = if !p.follow_cursor {
        None
    } else if expanded {
        win.current_monitor()?
    } else {
        let c = win.cursor_position()?;
        win.monitor_from_point(c.x, c.y)?
    };
    let Some(monitor) = preferred.or(win.primary_monitor()?) else {
        return Ok(None);
    };
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let size = PhysicalSize::new(
        ((WIDTH * scale) as u32).min(area.size.width),
        ((HEIGHT * scale) as u32).min(area.size.height),
    );
    let band = (p.band * scale).round() as i32;
    let top = area.position.y;
    let slack = (area.size.width - size.width) as i32;
    let dx = match p.anchor {
        Anchor::Left => 0,
        Anchor::Center => slack / 2,
        Anchor::Right => slack,
    };
    let pos = PhysicalPosition::new(area.position.x + dx, top);
    if win.outer_position()? != pos {
        win.set_position(pos)?;
    }
    if win.inner_size()? != size {
        win.set_size(size)?;
    }
    let center = pos.x + size.width as i32 / 2;
    let half = (PILL_WIDTH * scale / 2.0) as i32;
    Ok(Some(RECT {
        left: center - half,
        top,
        right: center + half,
        bottom: top + band - 2,
    }))
}

/// A transparent window still swallows clicks, so the cursor is hit-tested against the
/// island and everything outside it is passed through to the apps below.
fn watch(win: WebviewWindow) {
    let shell = win.state::<Shell>();
    let _ = win.set_ignore_cursor_events(true);
    let mut zone = None;
    let mut covered = false;
    let mut inside = None;
    let mut solid = false;
    let mut shown = true;
    for tick in 0u64.. {
        thread::sleep(Duration::from_millis(24));
        let Some(hit) = *shell.hit.lock().unwrap() else {
            continue;
        };
        let p = *shell.placement.lock().unwrap();
        if tick % 16 == 0 {
            let enabled = shell.enabled.load(Ordering::Relaxed);
            zone = place(&win, p, hit).unwrap_or(zone);
            let show = enabled && !(p.hide_fullscreen && win::fullscreen());
            if show != shown {
                win::set_visible(&win, show);
                shown = show;
            }
        }
        if !shown {
            continue;
        }
        if tick % 8 == 0 {
            let now = p.watch_windows && zone.as_ref().is_some_and(win::occupied);
            // Repeated now and then in case the UI was not listening yet.
            if now != covered || tick % 128 == 0 {
                let _ = win.emit("covered", now);
                covered = now;
            }
        }
        let (Ok(cursor), Ok(origin)) = (win.cursor_position(), win.inner_position()) else {
            continue;
        };
        let now = hit.contains(cursor.x - origin.x as f64, cursor.y - origin.y as f64);
        if win::mouse_down() {
            continue;
        }
        if solid != (now && !hit.through) {
            solid = !solid;
            let _ = win.set_ignore_cursor_events(!solid);
        }
        if inside != Some(now) {
            let _ = win.emit("cursor-inside", now);
            inside = Some(now);
        }
    }
}

/// Reads the current clipboard as Unicode text (empty on failure, e.g. clipboard busy).
fn read_clipboard_text() -> Option<String> {
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        if OpenClipboard(ptr::null_mut()) == 0 {
            return None;
        }
        let handle = GetClipboardData(CF_UNICODETEXT);
        if handle.is_null() {
            CloseClipboard();
            return None;
        }
        let data = GlobalLock(handle) as *const u16;
        if data.is_null() {
            CloseClipboard();
            return None;
        }
        let mut len = 0usize;
        while len < 4096 && *data.add(len) != 0 {
            len += 1;
        }
        let text = String::from_utf16_lossy(std::slice::from_raw_parts(data, len));
        GlobalUnlock(handle);
        CloseClipboard();
        Some(text)
    }
}

/// Pushes clipboard changes to the webview so the island can offer "translate copied text?".
fn watch_clipboard(app: AppHandle) {
    let mut last: Option<String> = None;
    loop {
        thread::sleep(Duration::from_millis(700));
        let Some(text) = read_clipboard_text() else {
            continue;
        };
        if last.is_none() {
            // Seed with whatever was already in the clipboard at launch so we don't prompt on stale text.
            last = Some(text);
            continue;
        }
        if text.is_empty() || text.len() > 4096 || last.as_deref() == Some(text.as_str()) {
            continue;
        }
        last = Some(text.clone());
        let _ = app.emit("clipboard-text", text);
    }
}

fn main() {
    system::ensure_helper_server();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            app.state::<Shell>().enabled.store(true, Ordering::Relaxed);
        }))
        .invoke_handler(tauri::generate_handler![
            set_hit_rect,
            set_placement,
            get_system_status,
            set_autostart,
            set_hotkey,
            apply_system_prefs,
            create_shortcuts,
            open_startup_settings,
            restart_helper_server,
            quit
        ])
        .setup(|app| {
            let enabled = Arc::new(AtomicBool::new(true));
            let hotkeys = system::HotkeyManager::spawn(app.handle().clone(), Arc::clone(&enabled));
            app.manage(Shell {
                hit: Mutex::new(None),
                placement: Mutex::new(Placement {
                    anchor: Anchor::Center,
                    follow_cursor: false,
                    hide_fullscreen: true,
                    band: 36.0,
                    watch_windows: false,
                }),
                enabled,
                stop_helper_on_quit: AtomicBool::new(true),
                hotkeys,
            });

            let toggle = MenuItem::with_id(app, "toggle", "显示 / 隐藏", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let mut tray = TrayIconBuilder::new()
                .tooltip("Muyu Plus v1.15.0")
                .menu(&Menu::with_items(app, &[&toggle, &quit])?)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "toggle" => {
                        app.state::<Shell>().enabled.fetch_xor(true, Ordering::Relaxed);
                    }
                    "quit" => exit_app(app),
                    _ => {}
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            let win = app.get_webview_window("island").expect("island window");
            let handle = app.handle().clone();
            thread::spawn(move || watch(win));
            thread::spawn(move || watch_clipboard(handle));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("failed to run Muyu Island");
}
