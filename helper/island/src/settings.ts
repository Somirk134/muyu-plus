export type HotkeyPreset = 'off' | 'alt+space' | 'ctrl+alt+m' | 'ctrl+shift+m';

export interface Settings {
  theme: 'system' | 'dark' | 'light';
  shape: 'float' | 'notch';
  /** When to shrink to a line at the screen edge: always, only over other windows, or never. */
  hide: 'always' | 'covered' | 'never';
  anchor: 'left' | 'center' | 'right';
  openOnHover: boolean;
  clipboardHint: boolean;
  hideFullscreen: boolean;
  followCursor: boolean;
  reduceMotion: boolean;
  /** General-purpose startup & lifecycle preferences (autostart itself is read directly from the OS). */
  silentStart: boolean;
  launchMuyuOnStart: boolean;
  stopHelperOnQuit: boolean;
  hotkey: HotkeyPreset;
}

const KEY = 'muyu-island';

const DEFAULTS: Settings = {
  theme: 'system',
  shape: 'notch',
  hide: 'always',
  anchor: 'center',
  openOnHover: false,
  clipboardHint: true,
  hideFullscreen: true,
  followCursor: false,
  reduceMotion: false,
  silentStart: false,
  launchMuyuOnStart: false,
  stopHelperOnQuit: true,
  hotkey: 'off',
};

export function loadSettings(): Settings {
  try {
    const saved: Partial<Settings> = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return { ...DEFAULTS, ...saved };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: Settings) {
  localStorage.setItem(KEY, JSON.stringify(settings));
}
