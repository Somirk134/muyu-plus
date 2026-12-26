import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Settings } from './settings';

/** Window-shell bridge. Every call is a no-op in a plain browser so the UI can be previewed there. */
export const inTauri = isTauri();

/** Space the collapsed island takes at the top of the screen, including its margins. */
const BAND = { notch: 36, float: 52 };

export interface SystemStatus {
  autostart: boolean;
  autostartBlockedByOs: boolean;
  startedAtLogin: boolean;
  shortcutsExist: boolean;
  hotkey: string;
  hotkeyActive: boolean;
  hotkeyError: string | null;
}

export const EMPTY_SYSTEM_STATUS: SystemStatus = {
  autostart: false,
  autostartBlockedByOs: false,
  startedAtLogin: false,
  shortcutsExist: false,
  hotkey: 'off',
  hotkeyActive: false,
  hotkeyError: null,
};

export function setHitRect(x: number, y: number, w: number, h: number, through: boolean) {
  if (!inTauri) return;
  const k = window.devicePixelRatio;
  void invoke('set_hit_rect', { rect: { x: x * k, y: y * k, w: w * k, h: h * k, through } });
}

export function setPlacement({ anchor, followCursor, hideFullscreen, shape, hide }: Settings) {
  if (!inTauri) return;
  const placement = { anchor, followCursor, hideFullscreen, band: BAND[shape], watchWindows: hide === 'covered' };
  void invoke('set_placement', { placement });
}

export function applySystemPrefs(prefs: { stopHelperOnQuit: boolean }) {
  if (!inTauri) return;
  void invoke('apply_system_prefs', { prefs });
}

export async function getSystemStatus(): Promise<SystemStatus> {
  if (!inTauri) return { ...EMPTY_SYSTEM_STATUS };
  return await invoke<SystemStatus>('get_system_status');
}

export async function setAutostart(enabled: boolean): Promise<SystemStatus> {
  if (!inTauri) return { ...EMPTY_SYSTEM_STATUS, autostart: enabled };
  return await invoke<SystemStatus>('set_autostart', { enabled });
}

export async function setHotkey(spec: string): Promise<SystemStatus> {
  if (!inTauri) return { ...EMPTY_SYSTEM_STATUS, hotkey: spec, hotkeyActive: spec !== 'off' };
  return await invoke<SystemStatus>('set_hotkey', { spec });
}

export async function createShortcuts(): Promise<SystemStatus> {
  if (!inTauri) return { ...EMPTY_SYSTEM_STATUS, shortcutsExist: true };
  return await invoke<SystemStatus>('create_shortcuts');
}

export function openStartupSettings() {
  if (inTauri) void invoke('open_startup_settings');
}

export async function restartHelperServer(): Promise<void> {
  if (inTauri) await invoke('restart_helper_server');
}

export function quit() {
  if (inTauri) void invoke('quit');
}

export function onCovered(fn: (covered: boolean) => void) {
  if (inTauri) void listen<boolean>('covered', (e) => fn(e.payload));
}

export function onToggleIsland(fn: () => void) {
  if (inTauri) void listen('toggle-island', () => fn());
}

/** In Tauri the native hit-test is authoritative: a click-through window gets no reliable mouseleave. */
export function onCursorInside(target: HTMLElement, fn: (inside: boolean) => void) {
  if (inTauri) {
    void listen<boolean>('cursor-inside', (e) => fn(e.payload));
    return;
  }
  target.addEventListener('pointerenter', () => fn(true));
  target.addEventListener('pointerleave', () => fn(false));
}

/** Clipboard text pushed by the Tauri shell (polling CF_UNICODETEXT). Browser preview has no clipboard watch. */
export function onClipboardText(fn: (text: string) => void) {
  if (!inTauri) return;
  void listen<string>('clipboard-text', (e) => fn(e.payload));
}
