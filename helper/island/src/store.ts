import { servicesFromState, type Backend, type Call, type HelperState, type MuyuState, type Service, type UpdateInfo } from './backend';
import {
  createShortcuts as hostCreateShortcuts,
  EMPTY_SYSTEM_STATUS,
  getSystemStatus,
  quit as hostQuit,
  restartHelperServer as hostRestartHelper,
  setAutostart as hostSetAutostart,
  setHotkey as hostSetHotkey,
  type SystemStatus,
} from './host';
import { loadSettings, saveSettings, type HotkeyPreset, type Settings } from './settings';

export type Tab = 'overview' | 'translate' | 'services' | 'logs' | 'settings';
export type OrbState = 'calm' | 'busy' | 'done' | 'error' | 'empty';

/** A transient message that temporarily takes over the collapsed pill. */
export interface Activity {
  orb: OrbState;
  label: string;
  detail?: string;
  action?: { label: string; run(): void };
}

const POLL_MS = 3000;
const CALLS_POLL_MS = 12000;

export class Store extends EventTarget {
  muyu: MuyuState = 'stopped';
  state: HelperState | null = null;
  services: Service[] = [];
  calls: Call[] = [];
  settings: Settings = loadSettings();
  system: SystemStatus = { ...EMPTY_SYSTEM_STATUS };
  systemBusy = false;
  activity: Activity | null = null;
  expanded = false;
  /** Another app's window is where the collapsed island sits. */
  covered = false;
  tab: Tab = 'overview';
  connected = false;
  applying = false;
  reverting = false;
  testing = false;
  saving = false;
  pendingText: string | null = null;
  update: UpdateInfo | null = null;
  updateChecking = false;
  updateInstalling = false;
  updateError = '';
  private timer = 0;
  private pollTimer = 0;
  private polling = false;
  private lastClipboard = '';
  private lastResult = '';
  private updatePrompted = false;

  constructor(readonly backend: Backend) {
    super();
  }

  get active(): Service | undefined {
    return this.services[0];
  }

  get median(): number | null {
    const ok = this.calls.filter((c) => c.ok).map((c) => c.ms).sort((a, b) => a - b);
    return ok.length ? ok[ok.length >> 1] : null;
  }

  get patched(): number {
    return this.state ? this.state.patch.items.filter((i) => i.ok).length : 0;
  }

  get totalPatches(): number {
    return this.state?.patch.total ?? 0;
  }

  get allPatched(): boolean {
    return !!this.state && this.state.patch.total > 0 && this.state.patch.items.every((i) => i.ok);
  }

  get unlocked(): boolean {
    const items = this.state?.patch.items ?? [];
    const ok = (id: string) => items.some((i) => i.id === id && i.ok);
    return ok('kW') && ok('Pro') && ok('AW');
  }

  get accountText(): string {
    const acc = this.state?.account;
    if (!acc) return '—';
    if (this.unlocked) return '已解锁 · 无限天';
    if (acc.activeUntil) return acc.active ? `剩余 ${acc.daysLeft} 天` : '已到期';
    return acc.state && acc.state !== 'none' ? acc.state : '未登录';
  }

  get stateText(): string {
    const m = this.state?.muyu;
    if (!m) return '未连接';
    if (!m.installed) return '未安装';
    const status = this.muyu === 'restarting' ? '启动中' : this.muyu === 'running' ? '运行中' : '未运行';
    return `v${m.version} · ${status}`;
  }

  takePendingText(): string | null {
    const text = this.pendingText;
    this.pendingText = null;
    return text;
  }

  async load() {
    let lastError: unknown;
    // On cold launch the Tauri shell spawns server.mjs asynchronously; retry briefly before showing an error.
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const st = await this.backend.state();
        this.applyState(st, false);
        this.services = servicesFromState(st);
        this.calls = await this.backend.recentCalls(100);
        this.connected = true;
        this.clearError();
        this.changed();
        void this.checkUpdate(true);
        return;
      } catch (e) {
        lastError = e;
        if (attempt < 5) await new Promise((r) => setTimeout(r, 350));
      }
    }
    this.connected = false;
    this.fail(lastError, () => void this.load(), '重试');
    this.changed();
  }

  startPolling() {
    if (this.pollTimer) return;
    this.pollTimer = window.setInterval(async () => {
      if (this.polling || this.muyu === 'restarting' || this.applying || this.reverting) return;
      this.polling = true;
      try {
        const st = await this.backend.state();
        const wasConnected = this.connected;
        this.connected = true;
        this.applyState(st, true);
        if (!wasConnected) {
          this.clearError();
          void this.refreshCalls();
        }
        this.changed();
      } catch {
        if (this.connected) {
          this.connected = false;
          this.changed();
        }
      } finally {
        this.polling = false;
      }
    }, POLL_MS);
    window.setInterval(() => {
      void this.refreshCalls();
    }, CALLS_POLL_MS);
  }

  async refreshCalls() {
    try {
      this.calls = await this.backend.recentCalls(100);
      this.changed();
    } catch {}
  }

  async clearLog() {
    try {
      await this.backend.clearLog();
      this.calls = [];
      this.show({ orb: 'done', label: '日志已清空' }, 1800);
    } catch (e) {
      this.fail(e, () => void this.clearLog());
    }
    this.changed();
  }

  private applyState(st: HelperState, announce: boolean) {
    this.state = st;
    this.services = servicesFromState(st);
    let next: MuyuState = st.muyu.running ? 'running' : 'stopped';
    if (this.muyu === 'restarting') return;
    if (announce && this.muyu === 'running' && next === 'stopped') {
      this.clientStopped();
      return;
    }
    this.muyu = next;
  }

  changed() {
    this.dispatchEvent(new Event('change'));
  }

  set(patch: Partial<Pick<Store, 'expanded' | 'covered' | 'tab' | 'muyu'>>) {
    Object.assign(this, patch);
    this.changed();
  }

  setSettings(patch: Partial<Settings>) {
    Object.assign(this.settings, patch);
    saveSettings(this.settings);
    this.dispatchEvent(new Event('settings'));
    this.changed();
  }

  show(activity: Activity, forMs = 0) {
    clearTimeout(this.timer);
    this.activity = activity;
    if (forMs) this.timer = window.setTimeout(() => this.clear(), forMs);
    this.changed();
  }

  clear() {
    clearTimeout(this.timer);
    this.activity = null;
    this.changed();
  }

  private clearError() {
    if (this.activity?.orb === 'error') {
      clearTimeout(this.timer);
      this.activity = null;
    }
  }

  /** Call when the Muyu client (a separate app) is seen to exit. */
  clientStopped() {
    this.muyu = 'stopped';
    this.show({ orb: 'empty', label: 'Muyu 客户端已退出', action: { label: '启动', run: () => this.restart() } }, 6000);
  }

  async restart() {
    if (this.muyu === 'restarting') return;
    clearTimeout(this.timer);
    this.activity = { orb: 'busy', label: this.muyu === 'stopped' ? '正在启动 Muyu 客户端' : '正在重启 Muyu 客户端' };
    this.muyu = 'restarting';
    this.changed();
    try {
      await this.backend.restartMuyu();
      this.muyu = 'running';
      this.show({ orb: 'done', label: 'Muyu 客户端已就绪' }, 2200);
      try {
        const st = await this.backend.state();
        this.state = st;
        this.services = servicesFromState(st);
      } catch {}
    } catch (e) {
      this.muyu = 'stopped';
      this.fail(e, () => this.restart());
    }
    this.changed();
  }

  async applyPatch() {
    if (this.applying || this.reverting || this.muyu === 'restarting') return;
    this.applying = true;
    this.show({ orb: 'busy', label: '正在应用补丁并重启 Muyu' });
    try {
      const r = await this.backend.applyPatch();
      const st = await this.backend.state();
      this.applyState(st, false);
      this.show({ orb: r.ok ? 'done' : 'error', label: r.ok ? '补丁已应用，Muyu 已重启' : r.message || '修复失败' }, 2600);
    } catch (e) {
      this.fail(e, () => void this.applyPatch());
    } finally {
      this.applying = false;
      this.changed();
    }
  }

  async revertPatch() {
    if (this.applying || this.reverting || this.muyu === 'restarting') return;
    this.reverting = true;
    this.show({ orb: 'busy', label: '正在还原官方并重启 Muyu' });
    try {
      const r = await this.backend.revertPatch();
      const st = await this.backend.state();
      this.applyState(st, false);
      this.show({ orb: r.ok ? 'done' : 'error', label: r.ok ? '已还原官方版，Muyu 已重启' : r.message || '恢复失败' }, 2600);
    } catch (e) {
      this.fail(e, () => void this.revertPatch());
    } finally {
      this.reverting = false;
      this.changed();
    }
  }

  async setAutoPatch(on: boolean) {
    if (!this.state) return;
    this.state.autoPatch = on;
    this.changed();
    try {
      await this.backend.setAutoPatch(on);
      const st = await this.backend.state();
      this.applyState(st, false);
    } catch (e) {
      this.fail(e, () => void this.setAutoPatch(!on));
    }
    this.changed();
  }

  async saveService(service: Service) {
    if (this.saving) return;
    this.saving = true;
    this.changed();
    try {
      await this.backend.saveService(service);
      const st = await this.backend.state();
      this.applyState(st, false);
      this.show({ orb: 'done', label: '配置已保存' }, 1800);
    } catch (e) {
      this.fail(e, () => void this.saveService(service).catch(() => {}));
      throw e;
    } finally {
      this.saving = false;
      this.changed();
    }
  }

  async test(service: Service): Promise<string> {
    if (this.testing) return '正在测试连接，请稍候…';
    this.testing = true;
    this.show({ orb: 'busy', label: `正在连接 ${service.model || '翻译服务'}` });
    try {
      const r = await this.backend.testService(service);
      this.show({ orb: 'done', label: '连接正常', detail: `${r.ms} ms` }, 2200);
      const sample = r.text.length > 24 ? `${r.text.slice(0, 24)}…` : r.text;
      void this.refreshCalls();
      return `连接正常，${r.ms} ms · ${sample}`;
    } catch (e) {
      void this.refreshCalls();
      if (!(e instanceof Error && e.name === 'AbortError')) {
        this.fail(e, () => void this.test(service).catch(() => {}));
      }
      throw e;
    } finally {
      this.testing = false;
      this.changed();
    }
  }

  async translate(text: string, target: string, onPartial: (text: string) => void): Promise<string> {
    const service = this.active;
    if (!service) throw new Error('还没有可用的翻译服务');
    const at = Date.now();
    this.show({ orb: 'busy', label: '翻译中', detail: service.model || service.name });
    try {
      const result = await this.backend.translate({ text, target, onPartial });
      const ms = Date.now() - at;
      this.lastResult = result.trim();
      this.calls = [{ at, source: text, result, ms, ok: true }, ...this.calls].slice(0, 100);
      this.show({ orb: 'done', label: '翻译完成', detail: `${ms} ms` }, 2200);
      void this.refreshCalls();
      return result;
    } catch (e) {
      this.calls = [{ at, source: text, result: message(e), ms: 0, ok: false }, ...this.calls].slice(0, 100);
      this.fail(e, () => this.set({ expanded: true, tab: 'translate' }), '查看');
      throw e;
    }
  }

  async openConfigDir() {
    try {
      await this.backend.openConfigDir();
      this.show({ orb: 'calm', label: '已打开配置目录' }, 1600);
    } catch (e) {
      this.fail(e, () => void this.openConfigDir());
    }
  }

  async openLog() {
    try {
      await this.backend.openLog();
      this.show({ orb: 'calm', label: '已打开日志' }, 1600);
    } catch (e) {
      this.fail(e, () => void this.openLog());
    }
  }

  async checkUpdate(silent = false) {
    if (this.updateChecking || this.updateInstalling) return;
    if (!this.connected && silent) return;
    this.updateChecking = true;
    this.updateError = '';
    this.changed();
    try {
      const u = await this.backend.checkUpdate();
      this.update = u;
      if (!silent) {
        if (u.hasUpdate) {
          this.show({ orb: 'done', label: `发现新版本 v${u.latest}`, action: { label: '更新', run: () => void this.installUpdate() } }, 5000);
        } else {
          this.show({ orb: 'done', label: u.message || '已是最新版本' }, 2200);
        }
      } else if (u.hasUpdate && !this.updatePrompted) {
        this.updatePrompted = true;
        this.show({
          orb: 'calm',
          label: `发现新版本 v${u.latest}`,
          action: {
            label: '更新',
            run: () => {
              this.set({ expanded: true, tab: 'settings' });
              void this.installUpdate();
            },
          },
        });
      }
    } catch (e) {
      this.updateError = message(e);
      if (!silent) this.fail(e, () => void this.checkUpdate());
    } finally {
      this.updateChecking = false;
      this.changed();
    }
  }

  async installUpdate() {
    if (this.updateInstalling || this.updateChecking) return;
    if (!this.update?.hasUpdate) {
      void this.checkUpdate();
      return;
    }
    this.updateInstalling = true;
    this.updateError = '';
    this.show({ orb: 'busy', label: `正在下载 v${this.update.latest} 并准备更新` });
    try {
      const msg = await this.backend.installUpdate();
      this.show({ orb: 'done', label: msg || '即将重启完成更新' }, 2500);
      window.setTimeout(() => hostQuit(), 1200);
    } catch (e) {
      this.updateInstalling = false;
      this.fail(e, () => void this.installUpdate());
      this.changed();
    }
  }

  async refreshSystem() {
    try {
      this.system = await getSystemStatus();
      this.changed();
    } catch {}
  }

  async setAutostart(enabled: boolean) {
    if (this.systemBusy) return;
    this.systemBusy = true;
    this.changed();
    try {
      this.system = await hostSetAutostart(enabled);
      this.show({ orb: 'done', label: enabled ? '已开启开机自动启动' : '已关闭开机自动启动' }, 2000);
    } catch (e) {
      this.fail(e, () => void this.setAutostart(enabled));
    } finally {
      this.systemBusy = false;
      this.changed();
    }
  }

  async setHotkey(preset: HotkeyPreset, silent = false) {
    this.setSettings({ hotkey: preset });
    try {
      this.system = await hostSetHotkey(preset);
      if (this.system.hotkeyError) {
        this.show({ orb: 'error', label: this.system.hotkeyError }, 4500);
      } else if (!silent) {
        this.show({ orb: 'done', label: preset === 'off' ? '已关闭全局快捷键' : '全局快捷键已生效' }, 2000);
      }
    } catch (e) {
      this.fail(e, () => void this.setHotkey(preset));
    }
    this.changed();
  }

  async createShortcuts() {
    if (this.systemBusy) return;
    this.systemBusy = true;
    this.changed();
    try {
      this.system = await hostCreateShortcuts();
      this.show({ orb: 'done', label: '已创建桌面与开始菜单快捷方式' }, 2200);
    } catch (e) {
      this.fail(e, () => void this.createShortcuts());
    } finally {
      this.systemBusy = false;
      this.changed();
    }
  }

  async restartHelper() {
    if (this.systemBusy) return;
    this.systemBusy = true;
    this.show({ orb: 'busy', label: '正在重启后台助手服务' });
    try {
      await hostRestartHelper();
      const st = await this.backend.state();
      this.applyState(st, false);
      this.connected = true;
      await this.refreshCalls();
      this.show({ orb: 'done', label: '后台助手服务已重启' }, 2000);
    } catch (e) {
      this.fail(e, () => void this.restartHelper());
    } finally {
      this.systemBusy = false;
      this.changed();
    }
  }

  /** Called by the Tauri shell when the system clipboard text changes. */
  onClipboard(text: string) {
    if (!this.settings.clipboardHint) return;
    const t = text.trim();
    if (!t || t.length < 2 || t.length > 1500) return;
    if (t === this.lastClipboard || t === this.lastResult) return;
    this.lastClipboard = t;
    const cjk = (t.match(/[\u3400-\u9fff]/g) || []).length;
    if (!/[A-Za-z]{2,}/.test(t) || cjk > t.length * 0.3) return;
    this.show(
      {
        orb: 'calm',
        label: '翻译刚复制的内容？',
        action: {
          label: '翻译',
          run: () => {
            this.pendingText = t;
            this.set({ expanded: true, tab: 'translate' });
          },
        },
      },
      6000,
    );
  }

  private fail(e: unknown, retry: () => void, label = '重试') {
    this.show({ orb: 'error', label: message(e), action: { label, run: retry } }, 6000);
  }
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
