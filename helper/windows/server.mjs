#!/usr/bin/env node
// muyu-plus Windows 可视化助手（承载本地 API 与回退网页面板）
//
// 用法：
//   node helper/windows/server.mjs           只起服务（http://127.0.0.1:47831/）
//   node helper/windows/server.mjs --open    起服务并打开独立窗口
//   node helper/windows/server.mjs --app <Muyu 安装目录>
//
// 环境变量 MUYU_PLUS_PORT 可改端口（默认 47831）。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, execFile } from 'node:child_process';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const UI_DIR = path.join(REPO, 'helper', 'ui');
const PATCH = path.join(REPO, 'patch-win.mjs');
const SELF_VERSION = '1.16.0';
const REPO_SLUG = 'Somirk134/muyu-plus';
const RELEASE_ASSET = 'MuyuPlus-win-x64.zip';
const SUPPORTED = ['2.0.1', '2.0.3', '2.0.4', '2.0.5', '2.0.8', '2.2.0', '2.2.2', '2.2.4'];
const HOME = process.env.USERPROFILE || process.env.HOME || os.homedir();
const MUYU_DIR = path.join(HOME, '.muyu');
const CONFIG = path.join(MUYU_DIR, 'translation-provider.json');
const HELPER_CFG = path.join(MUYU_DIR, 'helper.json');
const LOG = path.join(MUYU_DIR, 'provider.log');
const PORT = Number(process.env.MUYU_PLUS_PORT || 47831);
const ARGS = process.argv.slice(2);
const OPEN = ARGS.includes('--open');

// --app 参数通过环境变量传给 patch-win.mjs（它在模块加载时读取 MUYU_APP_DIR）
{
  const i = ARGS.indexOf('--app');
  if (i >= 0 && ARGS[i + 1] && !process.env.MUYU_APP_DIR) process.env.MUYU_APP_DIR = ARGS[i + 1];
}
const { resolveAppDir, layout, readAsarVersion, findGateBundle, findAppBundle, findTranslationTarget, findTelemetryTarget } =
  await import(new URL('../../patch-win.mjs', import.meta.url).href);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const execFileAsync = (cmd, args, opts) => new Promise((resolve) => {
  execFile(cmd, args, opts, (err, stdout, stderr) => resolve({ err, stdout: String(stdout || ''), stderr: String(stderr || '') }));
});

// ------------------------------------------------------------------ 小工具
function readJson(p) {
  try {
    const v = JSON.parse(fs.readFileSync(p, 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}
function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf8');
}
function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } }
function readHelperCfg() {
  const c = readJson(HELPER_CFG);
  if (c.autoPatch === undefined) c.autoPatch = true;
  return c;
}
function autoPatchEnabled() { return readHelperCfg().autoPatch !== false; }
function setAutoPatch(enabled) {
  const c = readJson(HELPER_CFG);
  c.autoPatch = !!enabled;
  writeJson(HELPER_CFG, c);
}
function maskKey(k) {
  k = String(k || '');
  return k.length > 10 ? k.slice(0, 4) + '********' + k.slice(-4) : k;
}
function installProvider() {
  const src = path.join(REPO, 'provider', 'translation-provider.js');
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(MUYU_DIR, { recursive: true });
  const dst = path.join(MUYU_DIR, 'translation-provider.js');
  const a = fs.readFileSync(src, 'utf8');
  const b = fs.existsSync(dst) ? fs.readFileSync(dst, 'utf8') : null;
  if (a !== b) fs.writeFileSync(dst, a, 'utf8');
}

function appVersion() {
  try {
    const pkg = readJson(path.join(REPO, 'helper', 'island', 'package.json'));
    if (pkg.version) return String(pkg.version);
  } catch {}
  return SELF_VERSION;
}

// ------------------------------------------------------------------ 状态（异步、带缓存、不阻塞事件循环）
let appCache = { t: 0, info: null };
function appInfo() {
  const now = Date.now();
  if (appCache.info && now - appCache.t < 5000) return appCache.info;
  let info = { appDir: null, L: null, version: null };
  try {
    const appDir = resolveAppDir();
    const L = layout(appDir);
    info = { appDir, L, version: readAsarVersion(L) };
  } catch {}
  appCache = { t: now, info };
  return info;
}

// 用 tasklist 异步查 Muyu.exe（比同步 powershell 快 ~15x，且绝不卡死 HTTP 事件循环）
let pidsCache = { t: 0, v: [] };
let pidsInFlight = null;
async function getPids() {
  const now = Date.now();
  if (now - pidsCache.t < 2500) return pidsCache.v;
  if (pidsInFlight) return pidsInFlight;
  pidsInFlight = (async () => {
    let pids = [];
    try {
      const { stdout } = await execFileAsync(
        'tasklist.exe',
        ['/FI', 'IMAGENAME eq Muyu.exe', '/FO', 'CSV', '/NH'],
        { encoding: 'utf8', timeout: 4000, windowsHide: true },
      );
      for (const line of stdout.split(/\r?\n/)) {
        const m = /^"Muyu\.exe","(\d+)"/i.exec(line.trim());
        if (m) pids.push(Number(m[1]));
      }
    } catch {}
    pidsCache = { t: Date.now(), v: pids };
    pidsInFlight = null;
    return pids;
  })();
  return pidsInFlight;
}

function accountInfo() {
  const appdata = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
  const a = readJson(path.join(appdata, 'Muyu', 'muyu', 'account.json'));
  const acc = a.access || {};
  const state = typeof acc.state === 'string' ? acc.state : 'none';
  const until = typeof acc.activeUntil === 'string' ? acc.activeUntil : '';
  let days = -1, active = false;
  if (until) {
    const t = Date.parse(until);
    if (!Number.isNaN(t)) {
      days = Math.ceil((t - Date.now()) / 86400000);
      active = t > Date.now();
    }
  }
  if (state === 'expired' || state === 'none') active = false;
  if (a.banned === true) active = false;
  return { state, activeUntil: until, daysLeft: days, active };
}

function configInfo() {
  const cfg = readJson(CONFIG);
  return {
    enabled: cfg.enabled !== false,
    mode: cfg.mode || 'auto',
    baseUrl: cfg.baseUrl || '',
    model: cfg.model || '',
    hasKey: !!cfg.apiKey,
    maskedKey: maskKey(cfg.apiKey || ''),
  };
}

const DEFAULT_ITEMS = ['kW', 'Pro', 'AW', '徽章', 'send', '翻译', '上报'].map((id) => ({ id, ok: false }));
function patchItems(L) {
  let gate = null, app = null, tr = null, tele = null;
  try { gate = findGateBundle(L.assets); } catch {}
  try { app = findAppBundle(L.assets); } catch {}
  try { tr = findTranslationTarget(L); } catch {}
  try { tele = findTelemetryTarget(L); } catch {}
  const gs = gate ? gate.src : '', as = app ? app.src : '', cs = tr ? tr.src : '', ms = tele ? tele.src : '';
  return [
    { id: 'kW', ok: gs.includes('/*muyu:active*/') },
    { id: 'Pro', ok: gs.includes('/*muyu:pro*/') },
    { id: 'AW', ok: gs.includes('/*muyu:gate*/') },
    { id: '徽章', ok: as.includes('/*muyu:badge:') },
    { id: 'send', ok: cs.includes('async __muyuSend(e){') },
    { id: '翻译', ok: cs.includes('e.path==="/api/v1/translations"') || cs.includes('e.path===`/api/v1/translations`') },
    { id: '上报', ok: cs.includes('/*muyu:antiban*/') && ms.includes('/*muyu:notele*/') },
  ];
}

let stateCache = { t: 0, v: null };
async function getState(force) {
  const now = Date.now();
  if (!force && stateCache.v && now - stateCache.t < 2000) return stateCache.v;
  const info = appInfo();
  const installed = !!(info.appDir && info.L && fs.existsSync(info.L.asar));
  const version = info.version || '—';
  const compatible = SUPPORTED.includes(info.version) || (!!info.version && info.version.startsWith('2.0.'));
  const pids = installed ? await getPids() : [];
  const items = installed ? patchItems(info.L) : DEFAULT_ITEMS;
  const logTail = readText(LOG).split(/\r?\n/).filter(Boolean).slice(-6).join('\n');
  const st = {
    muyu: { installed, version, running: pids.length > 0, pids, supported: SUPPORTED, compatible },
    patch: { total: items.length, items },
    account: accountInfo(),
    config: configInfo(),
    logTail: logTail || '（暂无调用记录）',
    autoPatch: autoPatchEnabled(),
    self: { version: appVersion() },
  };
  stateCache = { t: Date.now(), v: st };
  return st;
}

// ------------------------------------------------------------------ 动作（异步 + 互斥锁，防连点并发损坏文件）
let opBusy = false;

async function runPatch(argsArr) {
  const { err, stdout, stderr } = await execFileAsync(process.execPath, [PATCH, ...argsArr], {
    encoding: 'utf8', timeout: 300000, windowsHide: true, cwd: REPO,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '0' },
  });
  const out = (stdout + stderr).trim();
  return { code: err ? (err.code == null ? 1 : err.code) : 0, out: out || (err ? String(err.message || err) : '') };
}

async function restartMuyu() {
  const { appDir } = appInfo();
  if (!appDir) return { ok: false, message: '未找到 Muyu 安装目录' };
  try {
    await execFileAsync('taskkill.exe', ['/F', '/IM', 'Muyu.exe'], { encoding: 'utf8', timeout: 6000, windowsHide: true });
  } catch {}
  await sleep(700);
  const exe = path.join(appDir, 'Muyu.exe');
  if (!fs.existsSync(exe)) return { ok: false, message: '找不到 ' + exe };
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  try {
    const p = spawn(exe, [], { cwd: appDir, env, detached: true, stdio: 'ignore' });
    p.unref();
  } catch (e) {
    return { ok: false, message: String(e && e.message || e) };
  }
  pidsCache.t = 0;
  appCache.t = 0;
  return { ok: true };
}

function loadProvider() {
  installProvider();
  const p = path.join(MUYU_DIR, 'translation-provider.js');
  const require = createRequire(import.meta.url);
  try { delete require.cache[require.resolve(p)]; } catch {}
  return require(p);
}

/** 按 mtime+size 缓存解析 provider.log 里的 CALL 行，避免轮询反复全量扫描 */
let callsCache = { mtimeMs: -1, size: -1, list: [] };
function readCalls(limit = 24) {
  let stat;
  try { stat = fs.statSync(LOG); } catch { return []; }
  if (stat.mtimeMs !== callsCache.mtimeMs || stat.size !== callsCache.size) {
    const lines = readText(LOG).split(/\r?\n/);
    const out = [];
    for (const line of lines) {
      const m = /^\S+\s+CALL\s+(\{.*\})\s*$/.exec(line);
      if (!m) continue;
      try {
        const c = JSON.parse(m[1]);
        if (c && typeof c === 'object') {
          out.push({
            at: Number(c.at) || 0,
            ok: c.ok !== false,
            ms: Number(c.ms) || 0,
            source: String(c.source || ''),
            result: String(c.result || ''),
            target: String(c.target || ''),
          });
        }
      } catch {}
    }
    callsCache = { mtimeMs: stat.mtimeMs, size: stat.size, list: out };
  }
  return callsCache.list.slice(-limit).reverse();
}

/** 用给定草稿配置测试翻译（不写入配置文件）；支持 AbortSignal 与 15s 快速超时 */
async function testTranslationDraft(draft, signal) {
  let provider;
  try { provider = loadProvider(); } catch (e) {
    return { ok: false, ms: 0, message: '✗ 无法加载翻译网关: ' + String(e && e.message || e) };
  }
  const saved = readJson(CONFIG);
  const merged = { ...saved, timeoutMs: 15000 };
  if (draft && typeof draft === 'object') {
    if (typeof draft.baseUrl === 'string' && draft.baseUrl.trim()) merged.baseUrl = draft.baseUrl.trim();
    if (typeof draft.model === 'string' && draft.model.trim()) merged.model = draft.model.trim();
    if (typeof draft.apiKey === 'string' && draft.apiKey.trim()) merged.apiKey = draft.apiKey.trim();
    if (typeof draft.mode === 'string' && draft.mode.trim()) merged.mode = draft.mode.trim();
    if (typeof draft.enabled === 'boolean') merged.enabled = draft.enabled;
  }
  if (merged.enabled === false) {
    return { ok: false, ms: 0, message: '✗ 翻译已停用（enabled=false）' };
  }
  const t0 = Date.now();
  let res;
  try {
    res = await provider.handle(
      { body: { text: 'Open src/index.ts and fix the failing test ⟦1⟧', source: 'en', target: 'zh-Hans', purpose: 'REPLY_FOR_READER' } },
      merged,
      { signal, noCache: true },
    );
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, message: '✗ ' + String(e && e.message || e) };
  }
  const ms = Date.now() - t0;
  if (!res) return { ok: false, ms, message: '✗ 翻译已停用（enabled=false）' };
  let outText = '';
  try { outText = await res.text(); } catch (e) { return { ok: false, ms: Date.now() - t0, message: '✗ ' + String(e && e.message || e) }; }
  const d = /event: done\ndata: ([^\n]+)/.exec(outText);
  const er = /event: error\ndata: ([^\n]+)/.exec(outText);
  if (d) {
    try { return { ok: true, ms: Date.now() - t0, message: '→ ' + JSON.parse(d[1]).text }; } catch {}
  }
  let msg = outText.slice(0, 200);
  if (er) { try { msg = JSON.parse(er[1]).message || msg; } catch {} }
  return { ok: false, ms: Date.now() - t0, message: '✗ ' + msg };
}

/** 助手面板/灵动岛的 /api/translate 用：把 provider 的 SSE 流转发给前端（客户端断开自动中止上游） */
async function handleTranslate(req, res) {
  const body = await readBody(req);
  const text = String((body && body.text) || '');
  if (!text.trim()) {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '文本为空' }));
    return;
  }
  let provider;
  try { provider = loadProvider(); } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '无法加载翻译网关: ' + String(e && e.message || e) }));
    return;
  }
  const ac = new AbortController();
  const onClose = () => { if (!res.writableEnded) ac.abort(); };
  res.on('close', onClose);
  let resp;
  try {
    resp = await provider.handle(
      {
        body: {
          text,
          source: typeof body.source === 'string' ? body.source : 'auto',
          target: typeof body.target === 'string' ? body.target : 'zh-Hans',
          purpose: typeof body.purpose === 'string' ? body.purpose : 'REPLY_FOR_READER',
          ...(Array.isArray(body.terms) ? { terms: body.terms.filter((t) => typeof t === 'string').slice(0, 200) } : {}),
        },
      },
      undefined,
      { signal: ac.signal },
    );
  } catch (e) {
    res.off('close', onClose);
    if (!res.writableEnded) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(e && e.message || e) }));
    }
    return;
  }
  if (!resp) {
    res.off('close', onClose);
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '翻译服务未启用或未配置（请在「服务」页填写并启用）' }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store' });
  try {
    const reader = resp.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done || ac.signal.aborted) break;
      res.write(Buffer.from(value));
    }
  } catch {}
  res.off('close', onClose);
  if (!res.writableEnded) res.end();
}

function listVersions() {
  const data = readJson(path.join(REPO, 'versions.json'));
  return Array.isArray(data.versions) ? data.versions : [];
}

function openPath(p) {
  try { spawn('explorer.exe', [p], { detached: true, stdio: 'ignore' }); } catch {}
}

// ------------------------------------------------------------------ GitHub 自动更新
const UPDATE_CACHE_MS = 5 * 60 * 1000;
const ISLAND_DIR = path.join(REPO, 'helper', 'island');
const ISLAND_EXE = path.join(ISLAND_DIR, 'release', 'muyu-island.exe');
let updateCache = { t: 0, v: null };
let updateBusy = false;

function parseVersion(v) {
  return String(v || '').trim().replace(/^v/i, '').split(/[^0-9]+/).filter(Boolean).slice(0, 3).map((n) => parseInt(n, 10) || 0);
}
function compareVersions(a, b) {
  const A = parseVersion(a), B = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    const x = A[i] || 0, y = B[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}
const normalizeTag = (t) => String(t || '').trim().replace(/^v/i, '');

async function fetchLatestTag() {
  // Uses the HTML /releases/latest redirect first: unlike api.github.com it isn't subject to the 60 req/h IP limit.
  const url = `https://github.com/${REPO_SLUG}/releases/latest`;
  const res = await fetch(url, {
    redirect: 'manual',
    headers: { 'User-Agent': 'muyu-plus-updater' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return null;
  const loc = res.headers.get('location') || '';
  const m = /\/releases\/tag\/([^/?#]+)/.exec(loc);
  if (m) return decodeURIComponent(m[1]);
  if (loc && /\/releases(?:[/?#]|$)/.test(loc)) return null; // 仓库还没有任何 Release
  if (res.status === 200) {
    const html = await res.text();
    const m2 = /\/releases\/tag\/([^"?#]+)/.exec(html);
    if (m2) return decodeURIComponent(m2[1]);
    return null;
  }
  if (res.status >= 300 && res.status < 400) return null;
  throw new Error(`GitHub Releases HTTP ${res.status}`);
}

async function fetchReleaseNotes(tag) {
  const fallback = { body: '', htmlUrl: `https://github.com/${REPO_SLUG}/releases/tag/${encodeURIComponent(tag)}`, publishedAt: '' };
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO_SLUG}/releases/tags/${encodeURIComponent(tag)}`, {
      headers: { 'User-Agent': 'muyu-plus-updater', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) return fallback;
    const rel = await res.json();
    return {
      body: String(rel.body || ''),
      htmlUrl: String(rel.html_url || fallback.htmlUrl),
      publishedAt: String(rel.published_at || ''),
    };
  } catch {
    return fallback;
  }
}

async function checkForUpdate(force = false) {
  if (!force && updateCache.v && Date.now() - updateCache.t < UPDATE_CACHE_MS) return updateCache.v;
  const current = appVersion();
  const tag = await fetchLatestTag();
  if (!tag) {
    const none = { hasUpdate: false, current, latest: current, tag: '', canInstall: false, assetName: '', assetUrl: '', notes: '', htmlUrl: `https://github.com/${REPO_SLUG}/releases`, publishedAt: '', message: '暂无已发布版本' };
    updateCache = { t: Date.now(), v: none };
    return none;
  }
  const latest = normalizeTag(tag);
  const hasUpdate = compareVersions(latest, current) > 0;
  const meta = hasUpdate ? await fetchReleaseNotes(tag) : { body: '', htmlUrl: `https://github.com/${REPO_SLUG}/releases/tag/${encodeURIComponent(tag)}`, publishedAt: '' };
  const info = {
    hasUpdate,
    current,
    latest,
    tag,
    canInstall: hasUpdate,
    assetName: hasUpdate ? RELEASE_ASSET : '',
    assetUrl: hasUpdate ? `https://github.com/${REPO_SLUG}/releases/download/${encodeURIComponent(tag)}/${RELEASE_ASSET}` : '',
    notes: meta.body.slice(0, 2000),
    htmlUrl: meta.htmlUrl,
    publishedAt: meta.publishedAt,
    message: hasUpdate ? `发现新版本 v${latest}` : `已是最新版本 v${current}`,
  };
  updateCache = { t: Date.now(), v: info };
  return info;
}

async function downloadUpdateZip(url, dest) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'muyu-plus-updater' },
    redirect: 'follow',
    signal: AbortSignal.timeout(180000),
  });
  if (!res.ok) throw new Error(`下载更新包失败 HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) throw new Error('下载的更新包为空');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  return buf.length;
}

async function extractUpdateZip(zipPath, dest) {
  fs.mkdirSync(dest, { recursive: true });
  let r = await execFileAsync('tar.exe', ['-xf', zipPath, '-C', dest], { windowsHide: true, timeout: 90000 });
  if (r.err) {
    const esc = (s) => String(s).replace(/'/g, "''");
    r = await execFileAsync('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -LiteralPath '${esc(zipPath)}' -DestinationPath '${esc(dest)}' -Force`,
    ], { windowsHide: true, timeout: 120000 });
  }
  if (r.err) throw new Error('解压更新包失败: ' + (r.stderr || r.err.message || '未知错误'));
}

function findExtractedRoot(dir) {
  if (fs.existsSync(path.join(dir, 'helper', 'island', 'release', 'muyu-island.exe'))) return dir;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const found = findExtractedRoot(path.join(dir, e.name));
    if (found) return found;
  }
  return null;
}

async function currentIslandPid() {
  try {
    const { stdout } = await execFileAsync(
      'tasklist.exe',
      ['/FI', 'IMAGENAME eq muyu-island.exe', '/FO', 'CSV', '/NH'],
      { encoding: 'utf8', timeout: 4000, windowsHide: true },
    );
    const m = /^"muyu-island\.exe","(\d+)"/im.exec(String(stdout || '').trim());
    if (m) return Number(m[1]);
  } catch {}
  return process.ppid || 0;
}

async function installUpdateNow() {
  if (updateBusy) throw new Error('更新正在进行中，请稍候');
  updateBusy = true;
  try {
    const info = await checkForUpdate(true);
    if (!info.hasUpdate) throw new Error(`已是最新版本 v${info.current}`);
    if (!info.assetUrl) throw new Error('最新 Release 缺少 Windows 更新包');
    const tmpRoot = path.join(os.tmpdir(), `muyu-plus-update-${Date.now()}`);
    const zipPath = path.join(tmpRoot, 'update.zip');
    const stageDir = path.join(tmpRoot, 'stage');
    fs.mkdirSync(stageDir, { recursive: true });
    await downloadUpdateZip(info.assetUrl, zipPath);
    await extractUpdateZip(zipPath, stageDir);
    const payloadRoot = findExtractedRoot(stageDir);
    if (!payloadRoot) throw new Error('更新包内容不完整（缺少 muyu-island.exe）');
    const pid = await currentIslandPid();
    const scriptPath = path.join(tmpRoot, 'apply-update.ps1');
    const ps1 = [
      'param([int]$WaitPid,[string]$Stage,[string]$Root,[string]$Launch)',
      "$ErrorActionPreference = 'SilentlyContinue'",
      '$deadline = (Get-Date).AddSeconds(120)',
      'if ($WaitPid -gt 0) {',
      "  while ((Get-Process -Id $WaitPid -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 250 }",
      '} else {',
      "  while ((Get-Process -Name 'muyu-island' -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 250 }",
      '}',
      'Start-Sleep -Milliseconds 600',
      "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*helper*windows*server.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
      'Start-Sleep -Milliseconds 300',
      'robocopy.exe $Stage $Root /E /IS /IT /R:3 /W:500 /NFL /NDL /NJH /NJS /NP | Out-Null',
      'if (Test-Path -LiteralPath $Launch) { Start-Process -FilePath $Launch -WorkingDirectory (Split-Path -Parent $Launch) | Out-Null }',
      "Remove-Item -LiteralPath (Split-Path -Parent $Stage) -Recurse -Force -ErrorAction SilentlyContinue",
    ].join('\r\n');
    fs.writeFileSync(scriptPath, ps1, 'utf8');
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', scriptPath,
      '-WaitPid', String(pid), '-Stage', payloadRoot, '-Root', REPO, '-Launch', ISLAND_EXE,
    ], { detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return info;
  } finally {
    updateBusy = false;
  }
}

async function handleCmd(body) {
  const cmd = body && body.cmd;
  switch (cmd) {
    case 'init':
      void maybeAutoPatch();
      return await getState(true);
    case 'refresh':
      return await getState();
    case 'apply': {
      if (opBusy) return { result: { id: 'apply', ok: false, toast: '另一个操作正在进行中，请稍候' }, state: await getState() };
      opBusy = true;
      try {
        const r = await runPatch([]);
        const ok = r.code === 0;
        if (ok) {
          setAutoPatch(true);
          await restartMuyu();
          await sleep(1800);
        }
        stateCache.t = 0;
        return {
          result: { id: 'apply', ok, message: r.out.trim(), toast: ok ? '已解锁并重启 Muyu' : '解锁失败' },
          state: await getState(true),
        };
      } finally { opBusy = false; }
    }
    case 'revert': {
      if (opBusy) return { result: { id: 'revert', ok: false, toast: '另一个操作正在进行中，请稍候' }, state: await getState() };
      opBusy = true;
      try {
        const r = await runPatch(['--revert']);
        const ok = r.code === 0;
        if (ok) {
          setAutoPatch(false);
          await restartMuyu();
          await sleep(1800);
        }
        stateCache.t = 0;
        return {
          result: { id: 'revert', ok, message: r.out.trim(), toast: ok ? '已还原官方（已关闭自动修复）' : '恢复失败' },
          state: await getState(true),
        };
      } finally { opBusy = false; }
    }
    case 'restart': {
      if (opBusy) return { result: { id: 'restart', ok: false, toast: '另一个操作正在进行中，请稍候' }, state: await getState() };
      opBusy = true;
      try {
        const rr = await restartMuyu();
        await sleep(1800);
        stateCache.t = 0;
        return {
          result: { id: 'restart', ok: rr.ok, toast: rr.ok ? '已重启 Muyu' : ('重启失败: ' + (rr.message || '')) },
          state: await getState(true),
        };
      } finally { opBusy = false; }
    }
    case 'setAutoPatch':
      setAutoPatch(body.enabled !== false);
      stateCache.t = 0;
      return { result: { id: 'setAutoPatch', ok: true, toast: body.enabled !== false ? '已开启自动修复' : '已关闭自动修复' }, state: await getState(true) };
    case 'saveConfig': {
      const cfg = readJson(CONFIG);
      if (typeof body.baseUrl === 'string') {
        const trimmed = body.baseUrl.trim();
        if (trimmed) {
          let parsed;
          try { parsed = new URL(trimmed); } catch {
            return { result: { id: 'save', ok: false, message: 'Base URL 格式无效（需以 http:// 或 https:// 开头）' }, state: await getState() };
          }
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return { result: { id: 'save', ok: false, message: 'Base URL 协议仅支持 http:// 或 https://' }, state: await getState() };
          }
        }
        cfg.baseUrl = trimmed;
      }
      if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
      if (typeof body.mode === 'string') cfg.mode = body.mode;
      if (typeof body.model === 'string') cfg.model = body.model.trim();
      if (typeof body.apiKey === 'string' && body.apiKey.trim()) cfg.apiKey = body.apiKey.trim();
      if (cfg.temperature === undefined) cfg.temperature = 0.2;
      if (cfg.stream === undefined) cfg.stream = true;
      writeJson(CONFIG, cfg);
      installProvider();
      stateCache.t = 0;
      return { result: { id: 'save', ok: true, toast: '配置已保存' }, state: await getState(true) };
    }
    case 'test': {
      const r = await testTranslationDraft();
      return { result: { id: 'test', ok: r.ok, message: r.message, ms: r.ms }, state: await getState(true) };
    }
    case 'listVersions':
      return listVersions();
    case 'downloadVersion':
      return { result: { id: 'download', ok: false, message: 'Windows 版助手暂不支持归档下载（归档包均为 macOS arm64）', toast: '暂不支持' }, state: await getState() };
    case 'cancelDownload':
      return { result: { id: 'download', ok: false, message: '已取消' }, state: await getState() };
    case 'checkUpdate': {
      try {
        const info = await checkForUpdate(body.force === true);
        return { result: { id: 'update', ok: true, ...info }, state: await getState() };
      } catch (e) {
        return { result: { id: 'update', ok: false, message: '检查更新失败: ' + String(e && e.message || e), canInstall: false }, state: await getState() };
      }
    }
    case 'installUpdate': {
      try {
        const info = await installUpdateNow();
        return {
          result: { id: 'install', ok: true, message: `已下载 v${info.latest}，正在准备重启更新`, toast: '即将重启完成更新', latest: info.latest },
          state: await getState(),
        };
      } catch (e) {
        return { result: { id: 'install', ok: false, message: '更新失败: ' + String(e && e.message || e), toast: '更新失败' }, state: await getState() };
      }
    }
    case 'openConfigDir':
      fs.mkdirSync(MUYU_DIR, { recursive: true });
      openPath(MUYU_DIR);
      return { result: { id: 'openConfigDir', ok: true, toast: '已打开配置目录' }, state: await getState() };
    case 'openLog':
      if (!fs.existsSync(LOG)) { try { fs.mkdirSync(MUYU_DIR, { recursive: true }); fs.writeFileSync(LOG, '', 'utf8'); } catch {} }
      openPath(LOG);
      return { result: { id: 'openLog', ok: true, toast: '已打开日志' }, state: await getState() };
    case 'clearLog':
      try {
        fs.mkdirSync(MUYU_DIR, { recursive: true });
        fs.writeFileSync(LOG, '', 'utf8');
        callsCache = { mtimeMs: -1, size: -1, list: [] };
        stateCache.t = 0;
        return { result: { id: 'clearLog', ok: true, toast: '日志已清空' }, state: await getState(true) };
      } catch (e) {
        return { result: { id: 'clearLog', ok: false, message: '清空日志失败: ' + String(e && e.message || e) }, state: await getState() };
      }
    case 'openUrl': {
      const url = String(body.url || '');
      if (url.startsWith('file://')) {
        const p = decodeURIComponent(url.slice(7));
        if (fs.existsSync(p)) openPath(p);
      } else if (/^https?:\/\//i.test(url)) {
        spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true });
      }
      return { result: { id: 'openUrl', ok: true }, state: await getState() };
    }
    case 'quit':
      setTimeout(() => process.exit(0), 150);
      return { result: { id: 'quit', ok: true, toast: '已退出助手' }, state: await getState() };
    default:
      return { result: { id: cmd || 'unknown', ok: false, toast: '未知命令' }, state: await getState() };
  }
}

// ------------------------------------------------------------------ 自动修复
let autoAttempted = false;
async function maybeAutoPatch() {
  if (autoAttempted || opBusy) return;
  autoAttempted = true;
  if (!autoPatchEnabled()) return;
  let st;
  try { st = await getState(true); } catch { return; }
  if (!st.muyu.installed || !st.muyu.compatible) return;
  if (st.patch.items.filter((i) => i.ok).length === st.patch.total) return;
  opBusy = true;
  try {
    const r = await runPatch([]);
    if (r.code === 0) {
      setAutoPatch(true);
      await restartMuyu();
      pidsCache.t = 0;
      stateCache.t = 0;
    }
  } finally { opBusy = false; }
}

// ------------------------------------------------------------------ 窗口/服务
function findBrowser() {
  const cands = [];
  if (process.env.LOCALAPPDATA) cands.push(path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  if (process.env['ProgramFiles']) cands.push(path.join(process.env['ProgramFiles'], 'Google', 'Chrome', 'Application', 'chrome.exe'));
  if (process.env['ProgramFiles(x86)']) cands.push(path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  if (process.env['ProgramFiles']) cands.push(path.join(process.env['ProgramFiles'], 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  for (const c of cands) { try { if (fs.existsSync(c)) return c; } catch {} }
  return null;
}

function openWindow() {
  const url = 'http://127.0.0.1:' + PORT + '/';
  const browser = findBrowser();
  if (!browser) {
    try { spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }); } catch {}
    return;
  }
  const profileDir = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'MuyuPlusHelper', 'browser-profile');
  try { fs.mkdirSync(profileDir, { recursive: true }); } catch {}
  const args = [
    '--app=' + url,
    '--window-size=520,800',
    '--user-data-dir=' + profileDir,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=Translate',
    '--disable-background-networking',
  ];
  try {
    const p = spawn(browser, args, { detached: true, stdio: 'ignore', windowsHide: false });
    p.unref();
  } catch (e) {
    console.error('无法打开窗口:', e && e.message || e);
  }
}

function injectIndex(html) {
  const tag = '<script src="app.js"></script>';
  const withBridge = '<script src="bridge.js"></script>\n' + tag;
  return html.includes(tag) ? html.replace(tag, withBridge) : html.replace('</body>', '<script src="bridge.js"></script>\n</body>');
}

const STATIC = {
  '/': { file: path.join(UI_DIR, 'index.html'), type: 'text/html; charset=utf-8', inject: true },
  '/index.html': { file: path.join(UI_DIR, 'index.html'), type: 'text/html; charset=utf-8', inject: true },
  '/style.css': { file: path.join(UI_DIR, 'style.css'), type: 'text/css; charset=utf-8' },
  '/app.js': { file: path.join(UI_DIR, 'app.js'), type: 'text/javascript; charset=utf-8' },
  '/bridge.js': { file: path.join(HERE, 'bridge.js'), type: 'text/javascript; charset=utf-8' },
};

function readBody(req) {
  return new Promise((resolve) => {
    let d = '';
    req.on('data', (c) => { d += c; if (d.length > 2 * 1024 * 1024) { req.destroy(); } });
    req.on('end', () => { try { resolve(JSON.parse(d || '{}')); } catch { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

const server = http.createServer(async (req, res) => {
  try {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'GET' && STATIC[u.pathname]) {
      const s = STATIC[u.pathname];
      let body = fs.readFileSync(s.file, 'utf8');
      if (s.inject) body = injectIndex(body);
      res.writeHead(200, { 'Content-Type': s.type, 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/ping') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ app: 'muyu-plus', version: appVersion() }));
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/state') {
      const st = await getState();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ __muyu: 1, state: st }));
      return;
    }
    if (req.method === 'GET' && u.pathname === '/api/calls') {
      const rawLimit = Number(u.searchParams.get('limit') || 24);
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(200, Math.floor(rawLimit))) : 24;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ __muyu: 1, calls: readCalls(limit) }));
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/test') {
      const body = await readBody(req);
      const ac = new AbortController();
      const onClose = () => { if (!res.writableEnded) ac.abort(); };
      res.on('close', onClose);
      let r;
      try { r = await testTranslationDraft(body && body.service, ac.signal); }
      catch (e) { r = { ok: false, ms: 0, message: '✗ ' + String(e && e.message || e) }; }
      res.off('close', onClose);
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ __muyu: 1, ...r }));
      }
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/translate') {
      await handleTranslate(req, res);
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/cmd') {
      const body = await readBody(req);
      let payload;
      try {
        payload = await handleCmd(body);
      } catch (e) {
        payload = { result: { id: (body && body.cmd) || 'error', ok: false, toast: '操作失败: ' + (e && e.message || e) }, state: await getState(true) };
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ __muyu: 1, payload }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
  } catch (e) {
    try {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ __muyu: 1, error: String(e && e.message || e) }));
    } catch {}
  }
});

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.log('muyu-plus 助手已在运行：http://127.0.0.1:' + PORT + '/');
    if (OPEN) openWindow();
    process.exit(0);
  }
  console.error(err);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('muyu-plus 助手服务已启动：http://127.0.0.1:' + PORT + '/');
  try { installProvider(); } catch {}
  if (OPEN) openWindow();
  setTimeout(() => { void maybeAutoPatch(); }, 1200);
});
