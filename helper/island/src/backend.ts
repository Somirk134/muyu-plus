/**
 * Real backend for Muyu Island: talks to the local muyu-plus helper service
 * (helper/windows/server.mjs, default http://127.0.0.1:47831).
 */
import { inTauri } from './host';

export type MuyuState = 'running' | 'stopped' | 'restarting';
export type ProviderMode = 'auto' | 'official' | 'local';

export interface Service {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  mode: ProviderMode;
  enabled: boolean;
  hasKey: boolean;
  maskedKey: string;
}

export interface Call {
  at: number;
  source: string;
  result: string;
  ms: number;
  ok: boolean;
}

export interface TranslateRequest {
  text: string;
  target: string;
  onPartial(text: string): void;
}

export interface PatchItem {
  id: string;
  ok: boolean;
}

export interface HelperState {
  muyu: {
    installed: boolean;
    version: string;
    running: boolean;
    pids: number[];
    supported: string[];
    compatible: boolean;
  };
  patch: { total: number; items: PatchItem[] };
  account: { state: string; activeUntil: string; daysLeft: number; active: boolean };
  config: {
    enabled: boolean;
    mode: ProviderMode;
    baseUrl: string;
    model: string;
    hasKey: boolean;
    maskedKey: string;
  };
  autoPatch: boolean;
  self: { version: string };
  logTail?: string;
}

export interface CmdResult {
  id: string;
  ok: boolean;
  message?: string;
  toast?: string;
  ms?: number;
  hasUpdate?: boolean;
  current?: string;
  latest?: string;
  notes?: string;
  htmlUrl?: string;
  publishedAt?: string;
  assetName?: string;
  assetUrl?: string;
  canInstall?: boolean;
}

export interface UpdateInfo {
  hasUpdate: boolean;
  current: string;
  latest: string;
  notes?: string;
  htmlUrl?: string;
  publishedAt?: string;
  assetName?: string;
  canInstall?: boolean;
  message?: string;
}

export interface Backend {
  state(): Promise<HelperState>;
  applyPatch(): Promise<{ ok: boolean; message: string }>;
  revertPatch(): Promise<{ ok: boolean; message: string }>;
  restartMuyu(): Promise<void>;
  setAutoPatch(on: boolean): Promise<void>;
  services(): Promise<Service[]>;
  saveService(service: Service): Promise<void>;
  testService(service: Service, signal?: AbortSignal): Promise<{ ms: number; text: string }>;
  recentCalls(limit?: number): Promise<Call[]>;
  translate(request: TranslateRequest): Promise<string>;
  openConfigDir(): Promise<void>;
  openLog(): Promise<void>;
  clearLog(): Promise<void>;
  checkUpdate(): Promise<UpdateInfo>;
  installUpdate(): Promise<string>;
}

export const SAMPLE_TEXT = 'The build passes locally but fails in CI because the lockfile is out of date.';

const API = 'http://127.0.0.1:47831';
const TIMEOUT_MS = 6000;
const TEST_TIMEOUT_MS = 18000;
const TRANSLATE_TIMEOUT_MS = 120000;

function connectHint(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  if (/Failed to fetch|fetch failed|NetworkError|ECONNREFUSED|Load failed/i.test(raw)) {
    return inTauri
      ? '无法连接本地助手服务（请在 muyu-plus 目录运行 muyu-plus.cmd）'
      : '无法连接本地助手服务（请先运行 node helper/windows/server.mjs）';
  }
  return raw || '请求失败';
}

async function request(
  path: string,
  init?: RequestInit,
  timeoutMs = TIMEOUT_MS,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, timeoutMs);
  const onAbort = () => ac.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      const err = new Error('请求已取消');
      err.name = 'AbortError';
      throw err;
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    return await fetch(API + path, { ...init, signal: ac.signal });
  } catch (e) {
    if (e instanceof Error && e.name === 'AbortError') {
      if (timedOut) throw new Error(`请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`);
      const err = new Error('请求已取消');
      err.name = 'AbortError';
      throw err;
    }
    throw new Error(connectHint(e));
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onAbort);
  }
}

async function getJson<T>(path: string): Promise<T> {
  const res = await request(path);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function cmd(name: string, extra: Record<string, unknown> = {}, timeoutMs = 30000): Promise<CmdResult> {
  const res = await request('/api/cmd', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ cmd: name, ...extra }),
  }, timeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { payload?: { result?: CmdResult; state?: HelperState } };
  const result = data.payload?.result;
  if (!result) throw new Error('助手返回为空');
  if (result.ok === false) throw new Error(result.message || result.toast || '操作失败');
  return result;
}

export function servicesFromState(st: HelperState): Service[] {
  const c = st.config;
  const mode: ProviderMode = c.mode === 'official' || c.mode === 'local' ? c.mode : 'auto';
  return [
    {
      id: 'provider',
      name: c.model ? c.model : '翻译服务',
      baseUrl: c.baseUrl || '',
      model: c.model || '',
      apiKey: '',
      mode,
      enabled: c.enabled !== false,
      hasKey: !!c.hasKey,
      maskedKey: c.maskedKey || '',
    },
  ];
}

function parseSseBlock(block: string): { event: string; data: string } | null {
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trim());
  }
  return data.length ? { event, data: data.join('\n') } : null;
}

export const realBackend: Backend = {
  async state() {
    const data = await getJson<{ state?: HelperState }>('/api/state');
    if (!data.state) throw new Error('助手状态为空');
    return data.state;
  },
  async applyPatch() {
    const r = await cmd('apply');
    return { ok: r.ok !== false, message: r.message || r.toast || '' };
  },
  async revertPatch() {
    const r = await cmd('revert');
    return { ok: r.ok !== false, message: r.message || r.toast || '' };
  },
  async restartMuyu() {
    await cmd('restart');
  },
  async setAutoPatch(on) {
    await cmd('setAutoPatch', { enabled: on });
  },
  async services() {
    return servicesFromState(await realBackend.state());
  },
  async saveService(service) {
    await cmd('saveConfig', {
      enabled: service.enabled,
      mode: service.mode,
      baseUrl: service.baseUrl,
      model: service.model,
      apiKey: service.apiKey,
    });
  },
  async testService(service, signal) {
    const res = await request(
      '/api/test',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service: {
            baseUrl: service.baseUrl,
            model: service.model,
            apiKey: service.apiKey,
            mode: service.mode,
            enabled: service.enabled,
          },
        }),
      },
      TEST_TIMEOUT_MS,
      signal,
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const r = (await res.json()) as { ok: boolean; ms?: number; message?: string };
    const raw = String(r.message || '').replace(/^(→|✗)\s*/, '');
    if (!r.ok) throw new Error(raw || '连接失败');
    return { ms: Number(r.ms) || 0, text: raw };
  },
  async recentCalls(limit = 100) {
    const data = await getJson<{ calls?: Call[] }>(`/api/calls?limit=${encodeURIComponent(limit)}`);
    return Array.isArray(data.calls) ? data.calls : [];
  },
  async translate({ text, target, onPartial }) {
    const res = await request(
      '/api/translate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, target, source: 'auto', purpose: 'REPLY_FOR_READER' }),
      },
      TRANSLATE_TIMEOUT_MS,
    );
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = (await res.json()) as { error?: string };
        if (j?.error) msg = j.error;
      } catch {}
      throw new Error(msg);
    }
    const reader = res.body?.getReader();
    if (!reader) throw new Error('响应流不可用');
    const decoder = new TextDecoder();
    let buffer = '';
    const outcome: { result: string | null; failure: string | null } = { result: null, failure: null };
    const consume = (block: string) => {
      const evt = parseSseBlock(block);
      if (!evt) return;
      try {
        const payload = JSON.parse(evt.data) as { text?: string; message?: string };
        if (evt.event === 'snapshot' && typeof payload.text === 'string') onPartial(payload.text);
        else if (evt.event === 'done') outcome.result = String(payload.text ?? '');
        else if (evt.event === 'error') outcome.failure = payload.message || '翻译失败';
      } catch {}
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        consume(buffer.slice(0, idx));
        buffer = buffer.slice(idx + 2);
      }
    }
    if (buffer.trim()) consume(buffer);
    if (outcome.failure) throw new Error(outcome.failure);
    if (outcome.result === null) throw new Error('翻译流意外结束');
    return outcome.result;
  },
  async openConfigDir() {
    await cmd('openConfigDir');
  },
  async openLog() {
    await cmd('openLog');
  },
  async clearLog() {
    await cmd('clearLog');
  },
  async checkUpdate() {
    const r = await cmd('checkUpdate', { force: true }, 30000);
    return {
      hasUpdate: !!r.hasUpdate,
      current: String(r.current || ''),
      latest: String(r.latest || ''),
      notes: r.notes || '',
      htmlUrl: r.htmlUrl || '',
      publishedAt: r.publishedAt || '',
      assetName: r.assetName || '',
      canInstall: !!r.canInstall,
      message: r.message || r.toast || '',
    };
  },
  async installUpdate() {
    const r = await cmd('installUpdate', {}, 120000);
    return r.message || r.toast || '即将重启完成更新';
  },
};
