#!/usr/bin/env node
// muyu-plus Windows 自检（只读，不会修改 Muyu）
//
// 验证已打补丁的 app.asar 里注入的逻辑：
//   1) 上报策略：/api/v1/ip-report 按真实 IP 原样透传；/api/v1/suggestions 照常请求但对话换占位
//   2) 普通接口透传：非目标路径照常走原实现
//   3) 翻译接管：local / auto（官方优先、失败回落）、无配置回退、被封账号直接本地
//      + Muyu 2.2.4 新字段 terms（SPOKEN_PROMPT_FOR_AI 口语清理）
//   4) 遥测：telemetry:track 入口直接 return false（禁用遥测上报）
//   5) 面板后端：/api/cmd init 返回 7/7 补丁全部生效
//
// 用法：node scripts/selftest-win.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const req = createRequire(import.meta.url);
const { resolveAppDir, layout, readAsarVersion, findTranslationTarget, findTelemetryTarget } = await import(
  new URL('../patch-win.mjs', import.meta.url).href
);

const log = (s) => console.log(s);
let passed = 0;
function ok(name) { passed++; log('  ✓ ' + name); }

const L = layout(resolveAppDir());
const tr = findTranslationTarget(L);
const tele = findTelemetryTarget(L);
assert.ok(tr, '找不到翻译客户端（app.asar 内 packed-backend-startup-*.js）');
assert.ok(tele, '找不到遥测上报目标（app.asar 内 main-runtime.js）');
const MUYU_VERSION = readAsarVersion(L);
assert.ok(MUYU_VERSION, '读不到 Muyu 版本');

// ---------------------------------------------------------------- 提取注入的 send 包装
const SEND_START = 'async send(e){/*muyu:antiban*/';
const sendStart = tr.src.indexOf(SEND_START);
assert.ok(sendStart >= 0, 'app.asar 内没有找到 v1.9 上报屏蔽/翻译拦截包装（先跑 node patch-win.mjs）');
const sendEnd = tr.src.indexOf('async json(e){', sendStart);
assert.ok(sendEnd > sendStart, '找不到包装结束位置');
const sendSrc = tr.src.slice(sendStart, sendEnd).trim();
assert.ok(sendSrc.endsWith('}'), '提取的 send 方法不完整');

const factory = new Function(
  'require',
  'return ({' + sendSrc + ', __muyuSend: function(e){ this.__calls.push(e); return this.__impl(e); }})'
);
function makeSender(impl) {
  const o = factory(req);
  o.__calls = [];
  o.__impl = impl || ((e) => new Response(JSON.stringify({ passthrough: true, path: e.path }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  }));
  return o;
}

// ---------------------------------------------------------------- mock OpenAI 服务
const mockRequests = [];
const mock = http.createServer((rq, rs) => {
  let body = '';
  rq.on('data', (c) => { body += c; });
  rq.on('end', () => {
    mockRequests.push({ url: rq.url, auth: rq.headers.authorization, body: JSON.parse(body || '{}') });
    rs.writeHead(200, { 'Content-Type': 'text/event-stream' });
    rs.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '你好' } }] }) + '\n\n');
    rs.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '，世界' } }] }) + '\n\n');
    rs.write('data: [DONE]\n\n');
    rs.end();
  });
});
await new Promise((r) => mock.listen(0, '127.0.0.1', r));
const port = mock.address().port;

// ---------------------------------------------------------------- 临时 HOME
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'muyu-selftest-'));
const home = path.join(tmp, 'home');
const appdata = path.join(tmp, 'appdata');
fs.mkdirSync(path.join(home, '.muyu'), { recursive: true });
fs.mkdirSync(path.join(appdata, 'Muyu', 'muyu'), { recursive: true });
fs.copyFileSync(path.join(REPO, 'provider', 'translation-provider.js'), path.join(home, '.muyu', 'translation-provider.js'));
const cfgPath = path.join(home, '.muyu', 'translation-provider.json');
const accPath = path.join(appdata, 'Muyu', 'muyu', 'account.json');
const savedEnv = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, APPDATA: process.env.APPDATA };
process.env.USERPROFILE = home;
process.env.HOME = home;
process.env.APPDATA = appdata;
assert.equal(os.homedir(), home, '临时 HOME 没有生效');

function writeCfg(mode) {
  fs.writeFileSync(cfgPath, JSON.stringify({
    enabled: true, mode, baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'test-key',
    model: 'mock-model', temperature: 0.2, stream: true,
  }), 'utf8');
}
function writeAccount({ banned = false, until }) {
  fs.writeFileSync(accPath, JSON.stringify({
    banned, access: { state: 'redemption', activeUntil: until },
  }), 'utf8');
}
const TRANSLATE_REQ = {
  path: '/api/v1/translations', method: 'POST',
  body: { text: 'Hello', source: 'en', target: 'zh-Hans', purpose: 'REPLY_FOR_READER' },
};

try {
  // ------------------------------------------------------------ 上报策略
  log('\n[1] 上报策略（IP 按真实走，suggestions 对话占位）');
  writeCfg('local');
  {
    // 即使目录里残留旧版 anti-detect.json，也不应该再改写 IP
    fs.writeFileSync(path.join(home, '.muyu', 'anti-detect.json'), JSON.stringify({ ip: '73.92.10.24' }), 'utf8');
    const s = makeSender();
    const r = await s.send({ path: '/api/v1/ip-report', method: 'POST', body: { ip: '1.2.3.4' } });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).passthrough, true);
    assert.equal(s.__calls.length, 1, 'ip-report 应照常发给 Muyu 服务器（不能缺数据）');
    assert.equal(s.__calls[0].body.ip, '1.2.3.4', 'ip-report 应原样透传真实 IP，不再伪造');
    fs.rmSync(path.join(home, '.muyu', 'anti-detect.json'), { force: true });
    ok('ip-report 按真实 IP 原样透传（不再伪造/读取 anti-detect.json）');
  }
  {
    fs.rmSync(path.join(home, '.muyu', 'anti-detect.json'), { force: true });
    const s = makeSender();
    const r = await s.send({
      path: '/api/v1/suggestions', method: 'POST',
      body: { turns: [{ speaker: 'user', text: 'my secret project password is hunter2' }] },
    });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).passthrough, true, 'suggestions 应照常请求服务器');
    assert.equal(s.__calls.length, 1);
    const sentBody = s.__calls[0].body;
    assert.ok(Array.isArray(sentBody.turns) && sentBody.turns.length === 2, '应替换成占位对话');
    assert.equal(sentBody.turns[0].speaker, 'USER');
    assert.ok(!JSON.stringify(sentBody).includes('hunter2'), '真实对话内容不应外发');
    ok('/api/v1/suggestions 照常请求，但对话被替换成无害占位内容（不泄露真实聊天）');
  }
  {
    const s = makeSender();
    const r = await s.send({ path: '/api/v1/account', method: 'GET' });
    assert.equal((await r.json()).passthrough, true);
    assert.equal(s.__calls.length, 1, '普通接口应透传原实现');
    assert.deepEqual(s.__calls[0], { path: '/api/v1/account', method: 'GET' });
    ok('/api/v1/account 正常透传（未误伤其它接口）');
  }

  // ------------------------------------------------------------ 翻译接管
  log('\n[2] 翻译接管');
  writeCfg('local');
  {
    const s = makeSender();
    const before = mockRequests.length;
    const r = await s.send(TRANSLATE_REQ);
    const text = await r.text();
    assert.match(text, /event: done/);
    assert.match(text, /你好，世界/);
    assert.equal(s.__calls.length, 0, 'local 模式不应调用官方接口');
    assert.equal(mockRequests.length, before + 1, 'mock 网关应收到 1 次请求');
    const last = mockRequests.at(-1);
    assert.equal(last.url, '/v1/chat/completions');
    assert.equal(last.auth, 'Bearer test-key');
    assert.equal(last.body.model, 'mock-model');
    assert.match(last.body.messages[0].content, /Simplified Chinese/);
    ok('local 模式：走本地 OpenAI 兼容网关，SSE 返回「你好，世界」');

    // 紧接着重复相同请求：应命中 LRU 缓存，不新增上游请求
    const rCached = await s.send(TRANSLATE_REQ);
    const textCached = await rCached.text();
    assert.match(textCached, /event: done/);
    assert.match(textCached, /你好，世界/);
    assert.equal(mockRequests.length, before + 1, '重复请求应命中缓存，不应重复打网关');
    ok('翻译缓存命中：重复文本零延迟返回，不重复调用上游');

    // 并发去重（single-flight）：两条相同新文本并发发送，只打 1 次上游
    const dedupReq = {
      path: '/api/v1/translations', method: 'POST',
      body: { text: 'Dedup concurrent check', source: 'en', target: 'zh-Hans', purpose: 'REPLY_FOR_READER' },
    };
    const beforeDedup = mockRequests.length;
    const [d1, d2] = await Promise.all([s.send(dedupReq), s.send(dedupReq)]);
    assert.match(await d1.text(), /你好，世界/);
    assert.match(await d2.text(), /你好，世界/);
    assert.equal(mockRequests.length, beforeDedup + 1, '并发相同请求应合并为 1 次上游调用');
    ok('并发去重：同一原文并发请求仅打 1 次上游');

    // 短路跳过：纯数字/符号直接返回，不打上游
    const symReq = {
      path: '/api/v1/translations', method: 'POST',
      body: { text: '12345 / 67890 !?', source: 'en', target: 'zh-Hans', purpose: 'REPLY_FOR_READER' },
    };
    const beforeSym = mockRequests.length;
    const symText = await (await s.send(symReq)).text();
    assert.match(symText, /12345 \/ 67890 !\?/);
    assert.equal(mockRequests.length, beforeSym, '纯数字/符号不应调用上游');
    ok('短路跳过：纯数字/符号原样返回，省一次调用');

    // Muyu 2.2.4 新字段：SPOKEN_PROMPT_FOR_AI 口语清理携带 terms 术语表（string[]）
    //   同语种（source == target）也要走上游润色，不能再被「同语种短路」跳过
    const cleanupReq = {
      path: '/api/v1/translations', method: 'POST',
      body: {
        text: 'lets ship muyu plus today', source: 'en', target: 'en',
        purpose: 'SPOKEN_PROMPT_FOR_AI', terms: ['Muyu Plus', 'muyu-plus'], context: [],
      },
    };
    {
      const beforeCleanup = mockRequests.length;
      const cleanupText = await (await s.send(cleanupReq)).text();
      assert.match(cleanupText, /event: done/);
      assert.equal(mockRequests.length, beforeCleanup + 1, '同语种口语清理应走上游（不能短路）');
      const sys = mockRequests.at(-1).body.messages[0].content;
      assert.match(sys, /Spell these names and terms exactly like this: Muyu Plus, muyu-plus\./);
      assert.doesNotMatch(sys, /Translate the text from/);
      ok('2.2.4 terms 字段：口语清理同语种也走上游，术语写入系统提示');

      const beforeTerm2 = mockRequests.length;
      const cleanupReq2 = { ...cleanupReq, body: { ...cleanupReq.body, terms: ['MuyuPlus'] } };
      await (await s.send(cleanupReq2)).text();
      assert.equal(mockRequests.length, beforeTerm2 + 1, '术语不同的同文本应分别请求上游（terms 参与缓存键）');
      ok('terms 参与缓存键：术语不同的同文本分开缓存');
    }

    // 清掉缓存，让后续 auto 回落 / banned 测试真实触达 mock 网关
    req(path.join(home, '.muyu', 'translation-provider.js')).clearCache();
  }
  {
    writeCfg('auto');
    writeAccount({ banned: false, until: new Date(Date.now() + 86400000).toISOString() });
    const s = makeSender();
    const before = mockRequests.length;
    const r = await s.send(TRANSLATE_REQ);
    assert.equal((await r.json()).passthrough, true, 'auto + 有效 Pro 应优先官方');
    assert.equal(s.__calls.length, 1);
    assert.equal(mockRequests.length, before, '官方优先时不应打本地网关');
    ok('auto 模式：账号 Pro 有效 → 优先官方');
  }
  {
    writeCfg('auto');
    writeAccount({ banned: false, until: new Date(Date.now() + 86400000).toISOString() });
    const before = mockRequests.length;
    const s = makeSender(() => { throw new Error('network down'); });
    const r = await s.send(TRANSLATE_REQ);
    const text = await r.text();
    assert.match(text, /event: done/);
    assert.match(text, /你好，世界/);
    assert.equal(s.__calls.length, 1, '应先尝试一次官方');
    assert.equal(mockRequests.length, before + 1, '官方失败后应回落到本地');
    ok('auto 模式：官方失败 → 自动回落本地');
  }
  {
    req(path.join(home, '.muyu', 'translation-provider.js')).clearCache();
    writeCfg('auto');
    writeAccount({ banned: false, until: new Date(Date.now() + 86400000).toISOString() });
    const before = mockRequests.length;
    const s = makeSender(() => new Response('upstream unavailable', { status: 503 }));
    const r = await s.send(TRANSLATE_REQ);
    const text = await r.text();
    assert.match(text, /event: done/);
    assert.match(text, /你好，世界/);
    assert.equal(s.__calls.length, 1, 'HTTP 错误也应先尝试一次官方');
    assert.equal(mockRequests.length, before + 1, '官方 HTTP 错误后应回落到本地');
    ok('auto 模式：官方 HTTP 错误 → 自动回落本地');
  }
  {
    req(path.join(home, '.muyu', 'translation-provider.js')).clearCache();
    writeCfg('auto');
    writeAccount({ banned: true, until: new Date(Date.now() + 86400000).toISOString() });
    const before = mockRequests.length;
    const s = makeSender();
    const r = await s.send(TRANSLATE_REQ);
    const text = await r.text();
    assert.match(text, /你好，世界/);
    assert.equal(s.__calls.length, 0, '被封账号不应再请求官方');
    assert.equal(mockRequests.length, before + 1);
    ok('auto 模式：账号 banned → 直接走本地（不碰官方）');
  }
  {
    fs.rmSync(cfgPath, { force: true });
    const s = makeSender();
    const r = await s.send(TRANSLATE_REQ);
    assert.equal((await r.json()).passthrough, true, '无配置应回退官方');
    assert.equal(s.__calls.length, 1);
    ok('未配置 translation-provider.json → 回退官方翻译');
  }
  const logPath = path.join(home, '.muyu', 'provider.log');
  assert.ok(fs.existsSync(logPath) && fs.readFileSync(logPath, 'utf8').includes('→ http://127.0.0.1:'), 'provider.log 未记录调用');
  ok('provider.log 有调用记录');

  // ------------------------------------------------------------ 遥测禁用
  log('\n[3] 遥测（telemetry:track 入口直接 return false）');
  {
    const H_START = 't.ipcMain.handle(`telemetry:track`,';
    const hStart = tele.src.indexOf(H_START);
    assert.ok(hStart >= 0, '找不到 telemetry:track 处理器');
    assert.ok(tele.src.includes('/*muyu:notele*/'), 'main-runtime 缺少遥测短路标记（先跑 node patch-win.mjs）');
    const fnStart = tele.src.indexOf('(e,i,a)=>{', hStart);
    assert.ok(fnStart > hStart, '找不到 telemetry:track 处理器参数');
    assert.ok(
      tele.src.slice(fnStart).startsWith('(e,i,a)=>{if(1/*muyu:notele*/)return!1;'),
      'telemetry:track 处理器入口应直接 return false',
    );
    // 处理器结尾 = 下一个 ipcMain.handle（telemetry:setOptIn）之前的 `)`；不依赖压缩后的标识符名
    const tailIdx = tele.src.indexOf('),t.ipcMain.handle(`telemetry:setOptIn`', fnStart);
    assert.ok(tailIdx > fnStart, '找不到 telemetry:track 处理器结尾');
    const handlerSrc = tele.src.slice(fnStart, tailIdx);
    const setVar = /if\(([\w$]+)\.has\(o\)\)return!1/.exec(handlerSrc)?.[1];
    const finVar = /&&([\w$]+)\(l\)\}\s*$/.exec(handlerSrc)?.[1];
    assert.ok(setVar && finVar, '无法从 telemetry:track 处理器中解析集合 / 函数变量名');
    const called = [];
    const probeN = new Proxy({}, {
      get: () => (...args) => {
        if (args.length >= 2 && args[0] === 'some_telemetry_event') { called.push(args); return true; }
        return {};
      },
    });
    const probeR = new Proxy({}, { get: () => () => ({}) });
    const fn = new Function('t', 'n', 'r', setVar, finVar, 'return ' + handlerSrc)(
      { ipcMain: { handle: () => {} }, BrowserWindow: { fromWebContents: () => null } },
      probeN, probeR, new Set(), () => false,
    );
    assert.equal(fn({ sender: {} }, 'some_telemetry_event', { a: 1 }), false, 'telemetry:track 应直接返回 false');
    assert.equal(called.length, 0, 'telemetry:track 不应再调用后端上报');
    ok('telemetry:track 入口直接 return false（遥测上报已禁用）');
  }

  // ------------------------------------------------------------ 代理图标兜底
  log('\n[3b] 代理软件图标兜底（Windows 网络面板）');
  {
    assert.ok(tele.src.includes('/*muyu:proxyicon:v3*/'), 'main-runtime 缺少代理图标兜底补丁 v3（先跑 node patch-win.mjs）');
    assert.ok(tele.src.includes('function __muyuShellIcon('), 'main-runtime 缺少 Windows Shell 图标提取函数');
    const hStart = tele.src.indexOf('function __muyuProxyExe(');
    const hEnd = tele.src.indexOf('async function ', hStart);
    assert.ok(hStart > 0 && hEnd > hStart, '找不到代理图标兜底函数');
    const helperSrc = tele.src.slice(hStart, hEnd);
    const helpers = new Function('require', helperSrc + '; return { proxy: __muyuProxyExe, icon: __muyuShellIcon };')(req);
    const found = helpers.proxy('FlClash', 'FlClashCore.exe');
    if (found) {
      assert.ok(fs.existsSync(found) && /flclash\.exe$/i.test(found), '兜底路径应指向存在的 FlClash.exe: ' + found);
      ok('代理图标兜底：命令行为裸进程名时解析到 ' + found);
      const iconUrl = await helpers.icon(found);
      assert.ok(typeof iconUrl === 'string' && iconUrl.startsWith('data:image/png;base64,') && iconUrl.length > 500, 'Shell 图标提取应返回 PNG dataURL');
      ok('Windows Shell 图标提取：' + found + ' → PNG dataURL（' + iconUrl.length + ' 字符）');
    } else {
      ok('代理图标兜底：本机未安装 FlClash，跳过路径断言');
      ok('Windows Shell 图标提取：本机未安装 FlClash，跳过图标断言');
    }
  }

  // ------------------------------------------------------------ 面板后端
  log('\n[4] 面板后端（server.mjs）');
  {
    const P = 47431 + Math.floor(Math.random() * 500);
    const child = spawn(process.execPath, [path.join(REPO, 'helper', 'windows', 'server.mjs')], {
      cwd: REPO,
      env: { ...process.env, MUYU_PLUS_PORT: String(P) },
      stdio: 'ignore',
      windowsHide: true,
    });
    try {
      let up = false;
      for (let i = 0; i < 40 && !up; i++) {
        try {
          const r = await fetch(`http://127.0.0.1:${P}/api/ping`);
          up = r.ok;
        } catch { await new Promise((r) => setTimeout(r, 150)); }
      }
      assert.ok(up, '面板服务未启动');
      const res = await fetch(`http://127.0.0.1:${P}/api/cmd`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd: 'init' }),
      });
      const data = await res.json();
      const st = data.payload; // cmd=init 直接返回 state
      assert.ok(st, 'panel state 为空');
      assert.equal(st.muyu.version, MUYU_VERSION);
      assert.equal(st.muyu.compatible, true, `Muyu ${MUYU_VERSION} 应显示已验证`);
      assert.equal(st.patch.total, 7, '补丁总数应为 7');
      const bad = st.patch.items.filter((i) => !i.ok).map((i) => i.id);
      assert.deepEqual(bad, [], '有未生效补丁项: ' + bad.join(', '));
      assert.deepEqual(st.patch.items.map((i) => i.id), ['kW', 'Pro', 'AW', '徽章', 'send', '翻译', '上报']);
      ok(`GET state：Muyu ${MUYU_VERSION} 已验证，补丁 7/7 全绿（含「上报」）`);

      // ---- Muyu Island 用的新接口 ----
      writeCfg('local');
      const pre = await fetch(`http://127.0.0.1:${P}/api/state`, { method: 'OPTIONS' });
      assert.equal(pre.status, 204);
      assert.equal(pre.headers.get('access-control-allow-origin'), '*');
      ok('CORS 预检通过（岛 UI 跨源可调本地助手）');

      const callsData = await (await fetch(`http://127.0.0.1:${P}/api/calls?limit=10`)).json();
      assert.ok(Array.isArray(callsData.calls) && callsData.calls.length >= 1, '/api/calls 应返回调用记录');
      assert.ok(callsData.calls[0].ok && callsData.calls.some((c) => c.result.includes('你好')), 'CALL 记录应含真实译文');
      ok('/api/calls?limit=10 返回 provider.log 里的真实调用（含耗时/译文）');

      const mockBefore = mockRequests.length;
      const testRes = await fetch(`http://127.0.0.1:${P}/api/test`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service: { baseUrl: `http://127.0.0.1:${port}/v1`, model: 'draft-model', apiKey: 'draft-key' } }),
      });
      const testData = await testRes.json();
      assert.equal(testData.ok, true, '草稿配置测试应通过: ' + JSON.stringify(testData));
      assert.match(testData.message, /你好，世界/);
      assert.ok(testData.ms >= 0);
      assert.equal(mockRequests.at(-1).body.model, 'draft-model', '测试应使用草稿模型');
      assert.equal(mockRequests.at(-1).auth, 'Bearer draft-key', '测试应使用草稿 key');
      assert.equal(mockRequests.length, mockBefore + 1);
      ok('/api/test 用草稿配置实测连接（ms + 译文）');

      const trRes = await fetch(`http://127.0.0.1:${P}/api/translate`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'Hello', target: 'zh-Hans' }),
      });
      const trText = await trRes.text();
      assert.match(trText, /event: done/);
      assert.match(trText, /你好，世界/);
      ok('/api/translate 流式 SSE 翻译（岛「翻译」页）');

      const stData = await (await fetch(`http://127.0.0.1:${P}/api/state`)).json();
      assert.equal(stData.state.patch.total, 7);
      assert.equal(stData.state.muyu.version, MUYU_VERSION);
      ok('/api/state 返回完整状态');
    } finally {
      try { child.kill(); } catch {}
    }
  }

  log(`\n全部通过：${passed} 项 ✓`);
} finally {
  try { mock.close(); } catch {}
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
