use std::{mem::size_of, ptr::null_mut};
use tauri::WebviewWindow;
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS},
    UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON},
        Shell::{
            SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE,
            QUNS_RUNNING_D3D_FULL_SCREEN,
        },
        WindowsAndMessaging::{
            GetClassNameW, GetTopWindow, GetWindow, GetWindowLongW, GetWindowThreadProcessId,
            IsIconic, IsWindowVisible, IsZoomed, ShowWindowAsync, GWL_EXSTYLE, GW_HWNDNEXT,
            SW_HIDE, SW_SHOWNOACTIVATE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
        },
    },
};

/// Maximized windows may report a frame that sticks out of the work area by this much.
const MAXIMIZED_OVERHANG: i32 = 12;

fn dwm<T: Default>(hwnd: HWND, attribute: i32) -> Option<T> {
    let mut value = T::default();
    let size = size_of::<T>() as u32;
    let hr = unsafe {
        DwmGetWindowAttribute(hwnd, attribute as _, &mut value as *mut T as *mut _, size)
    };
    (hr >= 0).then_some(value)
}

fn is_desktop(hwnd: HWND) -> bool {
    let mut buf = [0u16; 16];
    let len = unsafe { GetClassNameW(hwnd, buf.as_mut_ptr(), buf.len() as i32) } as usize;
    matches!(String::from_utf16_lossy(&buf[..len]).as_str(), "Progman" | "WorkerW")
}

/// Whether an ordinary app window is on screen anywhere inside `zone`.
pub fn occupied(zone: &RECT) -> bool {
    const OVERLAY: u32 = WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE;
    let mut hwnd = unsafe { GetTopWindow(null_mut()) };
    while !hwnd.is_null() {
        let candidate = unsafe {
            let mut pid = 0;
            IsWindowVisible(hwnd) != 0
                && IsIconic(hwnd) == 0
                && GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & OVERLAY == 0
                && GetWindowThreadProcessId(hwnd, &mut pid) != 0
                && pid != std::process::id()
        };
        if candidate {
            if let Some(mut r) = dwm::<RECT>(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS as i32) {
                if unsafe { IsZoomed(hwnd) } != 0 {
                    r.top += MAXIMIZED_OVERHANG;
                }
                let hit = r.left < zone.right
                    && r.right > zone.left
                    && r.top < zone.bottom
                    && r.bottom > zone.top;
                if hit && dwm::<u32>(hwnd, DWMWA_CLOAKED as i32) == Some(0) && !is_desktop(hwnd) {
                    return true;
                }
            }
        }
        hwnd = unsafe { GetWindow(hwnd, GW_HWNDNEXT) };
    }
    false
}

pub fn fullscreen() -> bool {
    let mut state = 0;
    let ok = unsafe { SHQueryUserNotificationState(&mut state) } >= 0;
    ok && matches!(
        state,
        QUNS_BUSY | QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE
    )
}

pub fn mouse_down() -> bool {
    unsafe { GetAsyncKeyState(VK_LBUTTON as i32) < 0 }
}

/// Tauri's own `show()` activates the window and would steal focus from the user's app.
/// The window must be created visible: tao re-applies its own visibility flag on style changes.
pub fn set_visible(win: &WebviewWindow, visible: bool) {
    if let Ok(hwnd) = win.hwnd() {
        let cmd = if visible { SW_SHOWNOACTIVATE } else { SW_HIDE };
        unsafe { ShowWindowAsync(hwnd.0 as _, cmd) };
    }
}
