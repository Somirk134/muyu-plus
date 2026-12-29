#!/usr/bin/env node
// muyu-plus · Muyu 2.2.0 / 2.2.2 / 2.2.4（Windows）本地补丁
//   1) Pro 解锁：3 处门禁函数 → 恒真；侧栏徽章 → 恒显「Muyu Pro」
//   2) 翻译接管：拦截主进程服务器客户端的 /api/v1/translations，走本地 OpenAI 兼容网关
//
// 用法：
//   node patch-win.mjs                     打补丁（含安装翻译网关脚本到 ~/.muyu）
//   node patch-win.mjs --check             只检查状态
//   node patch-win.mjs --revert            回滚
//   node patch-win.mjs --app <Muyu目录>    手动指定 Muyu 安装目录
//
// 布局说明：
//   渲染层（门禁/徽章）与 main/chunks 在 app.asar.unpacked 下，直接改；
//   2.2.x 的 Muyu 服务器客户端类（HQt）在 app.asar 内的 packed-backend-startup-*.js，
//   需要重打包 asar（保持 header / offset / integrity 一致）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ARGS = process.argv.slice(2);
const CHECK = ARGS.includes('--check');
const REVERT = ARGS.includes('--revert');
const APP_ARG = (() => {
  const i = ARGS.indexOf('--app');
  return i >= 0 && ARGS[i + 1] ? ARGS[i + 1] : (process.env.MUYU_APP_DIR || '');
})();

function log(s = '') { console.log(s); }

// ------------------------------------------------------------------ 路径
export function resolveAppDir() {
  const cands = [];
  if (APP_ARG) cands.push(APP_ARG);
  if (process.platform === 'win32') {
    cands.push('D:\\muyu');
    if (process.env.LOCALAPPDATA) {
      cands.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Muyu'));
      cands.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'muyu'));
    }
    cands.push('C:\\Program Files\\Muyu', 'C:\\Program Files (x86)\\Muyu');
  } else if (process.platform === 'darwin') {
    cands.push('/Applications/Muyu.app');
  } else {
    cands.push('/opt/Muyu', '/opt/muyu');
  }
  for (const c of cands) {
    if (c && fs.existsSync(c)) return path.resolve(c);
  }
  throw new Error('未找到 Muyu 安装目录，请用 --app <目录> 指定');
}

export function layout(appDir) {
  const macRes = path.join(appDir, 'Contents', 'Resources');
  const res = fs.existsSync(path.join(macRes, 'app.asar.unpacked')) || fs.existsSync(path.join(macRes, 'app.asar')) ? macRes : path.join(appDir, 'resources');
  const unpacked = path.join(res, 'app.asar.unpacked');
  const out = path.join(unpacked, 'out');
  return {
    appDir, res,
    asar: path.join(res, 'app.asar'),
    unpacked, out,
    assets: path.join(out, 'renderer', 'assets'),
    chunks: path.join(out, 'main', 'chunks'),
  };
}

// ------------------------------------------------------------------ asar
function openAsar(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(16);
    fs.readSync(fd, head, 0, 16, 0);
    const headerPickleSize = head.readUInt32LE(4);
    const headerStrSize = head.readUInt32LE(12);
    const hb = Buffer.alloc(headerStrSize);
    fs.readSync(fd, hb, 0, headerStrSize, 16);
    const header = JSON.parse(hb.toString('utf8'));
    return { fd, header, base: 8 + headerPickleSize, size: fs.fstatSync(fd).size };
  } catch (e) {
    try { fs.closeSync(fd); } catch {}
    throw e;
  }
}

function walkPacked(header) {
  const out = [];
  (function walk(node, prefix) {
    for (const k of Object.keys(node.files || {})) {
      const v = node.files[k];
      const p = prefix ? prefix + '/' + k : k;
      if (v.files) walk(v, p);
      else if (!v.unpacked) out.push({ path: p, entry: v });
    }
  })(header, '');
  out.sort((a, b) => Number(a.entry.offset) - Number(b.entry.offset));
  return out;
}

function readEntry(a, entry) {
  const buf = Buffer.alloc(entry.size);
  if (entry.size) fs.readSync(a.fd, buf, 0, entry.size, a.base + Number(entry.offset));
  return buf;
}

function sha256hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function integrityFor(buf) {
  const blockSize = 4 * 1024 * 1024;
  const blocks = [];
  for (let i = 0; i < buf.length; i += blockSize) blocks.push(sha256hex(buf.subarray(i, i + blockSize)));
  return { algorithm: 'SHA256', hash: sha256hex(buf), blockSize, blocks };
}

function rebuildAsar(origPath, overrides, outPath) {
  const a = openAsar(origPath);
  try {
    const packed = walkPacked(a.header);
    const datas = new Map();
    for (const { path: p, entry } of packed) {
      let buf;
      if (overrides.has(p)) {
        buf = overrides.get(p);
        entry.size = buf.length;
        entry.integrity = integrityFor(buf);
      } else {
        buf = readEntry(a, entry);
      }
      datas.set(p, buf);
    }
    let cursor = 0;
    for (const { path: p, entry } of packed) {
      entry.offset = String(cursor);
      cursor += datas.get(p).length;
    }
    const jsonBuf = Buffer.from(JSON.stringify(a.header), 'utf8');
    const padded = Math.ceil(jsonBuf.length / 4) * 4;
    const headerPickleSize = 8 + padded;
    const fd = fs.openSync(outPath, 'w');
    try {
      const pre = Buffer.alloc(16);
      pre.writeUInt32LE(4, 0);
      pre.writeUInt32LE(headerPickleSize, 4);
      pre.writeUInt32LE(4 + padded, 8);
      pre.writeUInt32LE(jsonBuf.length, 12);
      fs.writeSync(fd, pre);
      fs.writeSync(fd, jsonBuf);
      if (padded > jsonBuf.length) fs.writeSync(fd, Buffer.alloc(padded - jsonBuf.length));
      for (const { path: p } of packed) fs.writeSync(fd, datas.get(p));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    return cursor + 16 + padded;
  } finally {
    fs.closeSync(a.fd);
  }
}

function verifyAsar(file) {
  const a = openAsar(file);
  try {
    let count = 0;
    for (const { path: p, entry } of walkPacked(a.header)) {
      if (entry.offset === undefined) throw new Error('缺少 offset: ' + p);
      const off = Number(entry.offset);
      if (!Number.isFinite(off) || off < 0 || off + entry.size > a.size - a.base) throw new Error('越界: ' + p);
      if (entry.integrity && entry.integrity.hash) {
        if (sha256hex(readEntry(a, entry)) !== entry.integrity.hash) throw new Error('integrity 不匹配: ' + p);
      }
      count++;
    }
    return count;
  } finally {
    fs.closeSync(a.fd);
  }
}

export function readAsarVersion(L) {
  try {
    if (!fs.existsSync(L.asar)) return null;
    const a = openAsar(L.asar);
    try {
      const parts = 'package.json'.split('/');
      let node = a.header;
      for (const p of parts) node = node.files && node.files[p];
      if (!node || node.unpacked || node.offset === undefined) return null;
      return JSON.parse(readEntry(a, node).toString('utf8')).version || null;
    } finally {
      fs.closeSync(a.fd);
    }
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ 锚点
const RE_KW = /function (\w+)\(e\)\{return!e\.banned&&e\.access\.state!==`expired`&&e\.access\.state!==`none`\}/;
const RE_PRO = /function (\w+)\(e,t\)\{let n=e\.access\.activeUntil\?Date\.parse\(e\.access\.activeUntil\):null;return (\w+)\(e\)&&\(n===null\|\|Number\.isNaN\(n\)\|\|n>t\)\}/;
const RE_GATE = /function (\w+)\(e,t\)\{let n=e\?\.state===`signed-in`\|\|e\?\.state===`offline`\?e\.account:null;return n\?(\w+)\(n,t\):!1\}/;
const RE_KW_P = /function (\w+)\(e\)\{return!0\/\*muyu:active\*\/\}/;
const RE_PRO_P = /function (\w+)\(e,t\)\{return!0\/\*muyu:pro\*\/\}/;
const RE_GATE_P = /function (\w+)\(e,t\)\{return!0\/\*muyu:gate\*\/\}/;

const RE_BADGE = /if\(!(\w+)\.access\.activeUntil\)return\{name:(\w+),initial:(\w+),tone:`muted`,standing:(\w+)\(`muyu\.account\.active`,`Muyu Pro`\)\};/;
const RE_BADGE_P = /if\(!0\/\*muyu:badge:(\w+)\*\/\)return\{name:(\w+),initial:(\w+),tone:`muted`,standing:(\w+)\(`muyu\.account\.active`,`Muyu Pro`\)\};/;

const RE_SEND = /async send\(e\)\{let t=\(0,[A-Za-z0-9_$]*\.randomUUID\)\(\)/;
const RE_JSON = /async json\(e\)\{return await\(await this\.send\(e\)\)\.json\(\)\}/;

// 翻译/上报拦截包装（注入到服务器客户端类里）。运行时读取：
//   ~/.muyu/translation-provider.json
//   ~/.muyu/translation-provider.js
// WRAP_V1 = v1.8 旧版（不带上报屏蔽），用于升级识别与回滚
const WRAP_V1 = String.raw`async send(e){if(!(e&&e.path==="/api/v1/translations"))return this.__muyuSend(e);let P,O,S,cfg=null,mod=null,localReady=!1;try{P=require("node:path"),O=require("node:os"),S=require("node:fs");let D=P.join(O.homedir(),".muyu"),C=P.join(D,"translation-provider.json");mod=P.join(D,"translation-provider.js");if(S.existsSync(C)){try{cfg=JSON.parse(S.readFileSync(C,"utf8"))}catch{}}if(!cfg||cfg.enabled===!1)return this.__muyuSend(e);localReady=S.existsSync(mod)&&!!cfg.apiKey;let mode=cfg.mode||"auto";if(mode==="official"||!localReady)return this.__muyuSend(e);if(mode!=="local"){let active=!1;try{let cand=[];if(process.env.APPDATA)cand.push(P.join(process.env.APPDATA,"Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),"AppData","Roaming","Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),"Library","Application Support","Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),".config","Muyu","muyu","account.json"));let f=cand.find(function(x){return S.existsSync(x)});if(f){let A=JSON.parse(S.readFileSync(f,"utf8"));let st=A&&A.access&&A.access.state,until=A&&A.access&&A.access.activeUntil?Date.parse(A.access.activeUntil):null;active=!A.banned&&st!=="expired"&&st!=="none"&&!(until&&!Number.isNaN(until)&&until<=Date.now())}}catch{}if(active){try{let official=await this.__muyuSend(e);if(official&&official.ok===false)throw new Error("official HTTP "+official.status);return official}catch(err){console.warn("[muyu] 官方翻译失败，回落本地",err&&err.message)}}}delete require.cache[require.resolve(mod)];let p=require(mod);if(p&&typeof p.handle==="function"){let r=await p.handle(e,this);if(r)return r}}catch(err){let msg=String((err&&err.message)||err);return new Response("event: error\ndata: "+JSON.stringify({code:"unavailable",message:"本地翻译: "+msg})+"\n\n",{status:200,headers:{"Content-Type":"text/event-stream"}})}return this.__muyuSend(e)}`;

// v1.9 版（已弃用）：一刀切本地短路上报；仅用于升级识别与回滚
const WRAP_V2 = String.raw`async send(e){/*muyu:antiban*/if(e&&e.path==="/api/v1/ip-report")return new Response("{}",{status:200,headers:{"Content-Type":"application/json"}});if(e&&e.path==="/api/v1/suggestions")return new Response(JSON.stringify({suggestion:null}),{status:200,headers:{"Content-Type":"application/json"}});if(!(e&&e.path==="/api/v1/translations"))return this.__muyuSend(e);let P,O,S,cfg=null,mod=null,localReady=!1;try{P=require("node:path"),O=require("node:os"),S=require("node:fs");let D=P.join(O.homedir(),".muyu"),C=P.join(D,"translation-provider.json");mod=P.join(D,"translation-provider.js");if(S.existsSync(C)){try{cfg=JSON.parse(S.readFileSync(C,"utf8"))}catch{}}if(!cfg||cfg.enabled===!1)return this.__muyuSend(e);localReady=S.existsSync(mod)&&!!cfg.apiKey;let mode=cfg.mode||"auto";if(mode==="official"||!localReady)return this.__muyuSend(e);if(mode!=="local"){let active=!1;try{let cand=[];if(process.env.APPDATA)cand.push(P.join(process.env.APPDATA,"Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),"AppData","Roaming","Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),"Library","Application Support","Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),".config","Muyu","muyu","account.json"));let f=cand.find(function(x){return S.existsSync(x)});if(f){let A=JSON.parse(S.readFileSync(f,"utf8"));let st=A&&A.access&&A.access.state,until=A&&A.access&&A.access.activeUntil?Date.parse(A.access.activeUntil):null;active=!A.banned&&st!=="expired"&&st!=="none"&&!(until&&!Number.isNaN(until)&&until<=Date.now())}}catch{}if(active){try{let official=await this.__muyuSend(e);if(official&&official.ok===false)throw new Error("official HTTP "+official.status);return official}catch(err){console.warn("[muyu] 官方翻译失败，回落本地",err&&err.message)}}}delete require.cache[require.resolve(mod)];let p=require(mod);if(p&&typeof p.handle==="function"){let r=await p.handle(e,this);if(r)return r}}catch(err){let msg=String((err&&err.message)||err);return new Response("event: error\ndata: "+JSON.stringify({code:"unavailable",message:"本地翻译: "+msg})+"\n\n",{status:200,headers:{"Content-Type":"text/event-stream"}})}return this.__muyuSend(e)}`;

// v1.10 旧版：ip-report 伪造稳定 IP + suggestions 占位（已弃用，仅用于升级识别与回滚）
const WRAP_V3 = String.raw`async send(e){/*muyu:antiban*/if(e&&e.path==="/api/v1/ip-report"){try{let P=require("node:path"),O=require("node:os"),S=require("node:fs");let D=P.join(O.homedir(),".muyu"),C=P.join(D,"anti-detect.json"),cfg={};if(S.existsSync(C)){try{cfg=JSON.parse(S.readFileSync(C,"utf8"))}catch{}}if(typeof cfg.ip!=="string"||!cfg.ip){let seed="";try{if(process.env.APPDATA){let f=P.join(process.env.APPDATA,"Muyu","muyu","account.json");if(S.existsSync(f)){let A=JSON.parse(S.readFileSync(f,"utf8"));seed=String(A&&(A.id||A.email)||"")}}}catch{}if(!seed)seed=String(O.hostname())+":"+(process.env.USERNAME||process.env.USER||"");let h=2166136261>>>0;for(let i=0;i<seed.length;i++){h^=seed.charCodeAt(i);h=Math.imul(h,16777619)>>>0}h=Math.imul(h^(h>>>16),2246822507)>>>0;h=Math.imul(h^(h>>>13),3266489909)>>>0;h=(h^(h>>>16))>>>0;cfg.ip=[73,75,71,99,108][h%5]+"."+(1+((h>>>8)%254))+"."+(1+((h>>>16)%254))+"."+(2+((h>>>24)%252));try{S.mkdirSync(D,{recursive:true});S.writeFileSync(C,JSON.stringify(cfg,null,2))}catch{}}if(typeof cfg.ip==="string"&&cfg.ip)e={...e,body:{...(e.body||{}),ip:cfg.ip}}}catch{}return this.__muyuSend(e)}if(e&&e.path==="/api/v1/suggestions"){try{let b=e.body&&typeof e.body==="object"?{...e.body}:{};b.turns=[{speaker:"USER",text:"Help me refactor a TypeScript function so it is easier to read."},{speaker:"ASSISTANT",text:"Sure - share the function and I will suggest a cleaner structure."}];e={...e,body:b}}catch{}return this.__muyuSend(e)}if(!(e&&e.path==="/api/v1/translations"))return this.__muyuSend(e);let P,O,S,cfg=null,mod=null,localReady=!1;try{P=require("node:path"),O=require("node:os"),S=require("node:fs");let D=P.join(O.homedir(),".muyu"),C=P.join(D,"translation-provider.json");mod=P.join(D,"translation-provider.js");if(S.existsSync(C)){try{cfg=JSON.parse(S.readFileSync(C,"utf8"))}catch{}}if(!cfg||cfg.enabled===!1)return this.__muyuSend(e);localReady=S.existsSync(mod)&&!!cfg.apiKey;let mode=cfg.mode||"auto";if(mode==="official"||!localReady)return this.__muyuSend(e);if(mode!=="local"){let active=!1;try{let cand=[];if(process.env.APPDATA)cand.push(P.join(process.env.APPDATA,"Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),"AppData","Roaming","Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),"Library","Application Support","Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),".config","Muyu","muyu","account.json"));let f=cand.find(function(x){return S.existsSync(x)});if(f){let A=JSON.parse(S.readFileSync(f,"utf8"));let st=A&&A.access&&A.access.state,until=A&&A.access&&A.access.activeUntil?Date.parse(A.access.activeUntil):null;active=!A.banned&&st!=="expired"&&st!=="none"&&!(until&&!Number.isNaN(until)&&until<=Date.now())}}catch{}if(active){try{let official=await this.__muyuSend(e);if(official&&official.ok===false)throw new Error("official HTTP "+official.status);return official}catch(err){console.warn("[muyu] 官方翻译失败，回落本地",err&&err.message)}}}delete require.cache[require.resolve(mod)];let p=require(mod);if(p&&typeof p.handle==="function"){let r=await p.handle(e,this);if(r)return r}}catch(err){let msg=String((err&&err.message)||err);return new Response("event: error\ndata: "+JSON.stringify({code:"unavailable",message:"本地翻译: "+msg})+"\n\n",{status:200,headers:{"Content-Type":"text/event-stream"}})}return this.__muyuSend(e)}`;

// v1.11 新版：上报策略调整
//   /api/v1/ip-report    不再伪造 IP，直接透传，按真实出口 IP 照常上报（注：Muyu 2.2.4 已移除该接口）
//   /api/v1/suggestions  正常请求服务器，但把对话内容替换成无害的占位对话（不泄露真实聊天），仍返回真实建议
const WRAP = String.raw`async send(e){/*muyu:antiban*/if(e&&e.path==="/api/v1/suggestions"){try{let b=e.body&&typeof e.body==="object"?{...e.body}:{};b.turns=[{speaker:"USER",text:"Help me refactor a TypeScript function so it is easier to read."},{speaker:"ASSISTANT",text:"Sure - share the function and I will suggest a cleaner structure."}];e={...e,body:b}}catch{}return this.__muyuSend(e)}if(!(e&&e.path==="/api/v1/translations"))return this.__muyuSend(e);let P,O,S,cfg=null,mod=null,localReady=!1;try{P=require("node:path"),O=require("node:os"),S=require("node:fs");let D=P.join(O.homedir(),".muyu"),C=P.join(D,"translation-provider.json");mod=P.join(D,"translation-provider.js");if(S.existsSync(C)){try{cfg=JSON.parse(S.readFileSync(C,"utf8"))}catch{}}if(!cfg||cfg.enabled===!1)return this.__muyuSend(e);localReady=S.existsSync(mod)&&!!cfg.apiKey;let mode=cfg.mode||"auto";if(mode==="official"||!localReady)return this.__muyuSend(e);if(mode!=="local"){let active=!1;try{let cand=[];if(process.env.APPDATA)cand.push(P.join(process.env.APPDATA,"Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),"AppData","Roaming","Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),"Library","Application Support","Muyu","muyu","account.json"));cand.push(P.join(O.homedir(),".config","Muyu","muyu","account.json"));let f=cand.find(function(x){return S.existsSync(x)});if(f){let A=JSON.parse(S.readFileSync(f,"utf8"));let st=A&&A.access&&A.access.state,until=A&&A.access&&A.access.activeUntil?Date.parse(A.access.activeUntil):null;active=!A.banned&&st!=="expired"&&st!=="none"&&!(until&&!Number.isNaN(until)&&until<=Date.now())}}catch{}if(active){try{let official=await this.__muyuSend(e);if(official&&official.ok===false)throw new Error("official HTTP "+official.status);return official}catch(err){console.warn("[muyu] 官方翻译失败，回落本地",err&&err.message)}}}delete require.cache[require.resolve(mod)];let p=require(mod);if(p&&typeof p.handle==="function"){let r=await p.handle(e,this);if(r)return r}}catch(err){let msg=String((err&&err.message)||err);return new Response("event: error\ndata: "+JSON.stringify({code:"unavailable",message:"本地翻译: "+msg})+"\n\n",{status:200,headers:{"Content-Type":"text/event-stream"}})}return this.__muyuSend(e)}`;

// 升级已安装的旧包装时，只替换自动模式的官方失败判断，避免重复注入整段包装。
const AUTO_FALLBACK_OLD = 'if(active){try{return await this.__muyuSend(e)}catch(err){console.warn("[muyu] 官方翻译失败，回落本地",err&&err.message)}}}';
const AUTO_FALLBACK_NEW = 'if(active){try{let official=await this.__muyuSend(e);if(official&&official.ok===false)throw new Error("official HTTP "+official.status);return official}catch(err){console.warn("[muyu] 官方翻译失败，回落本地",err&&err.message)}}}';

// 主进程遥测上报 IPC（telemetry:track）锚点：进入处理器即 return false，禁用遥测上报
const RE_TELE = /t\.ipcMain\.handle\(`telemetry:track`,\(e,i,a\)=>\{/;
const TELE_MARK = 'if(1/*muyu:notele*/)return!1;';

// 代理软件图标兜底（Windows）：
//   v1/v2：代理进程以管理员 / 服务权限运行时，进程快照读不到完整可执行路径，按常见安装位置兜底解析 exe；
//   v3：即便路径正确，Electron app.getFileIcon() 对部分 exe（如 FlClash）只返回系统通用「应用程序」占位图标，
//       所以改用 Windows Shell（PowerShell + System.Drawing.Icon::ExtractAssociatedIcon）提取真实图标并缓存，失败再退回 Ug()。
const RE_PROXY_ICON = /async function (\w+)\(e\)\{let t=await Zg\(e\);if\(!t\)return null;let r=await n\.uGt\(\),i=r\.find\(e=>e\.pid===t\)\?\.commandLine,a=i\?Jg\(i\):null;if\(!i\|\|!a\)return null;let o=Bg\(a,i,r\.map\(e=>e\.commandLine\)\);return\{name:a,icon:o&&await Ug\(o\)\}\}/;
const PROXY_ICON_START = '/*muyu:proxyicon:v3*/';
const PROXY_ICON_END = '/*muyu:proxyicon-end:v3*/';
// 兼容已注入的 v1 / v2 区域（/*muyu:proxyicon*/ 或 /*muyu:proxyicon:v2*/ ... 对应 -end 标记），用于升级 / 回滚
const PROXY_ICON_REGION = /\/\*muyu:proxyicon(?::v[23])?\*\/[\s\S]*?async function (\w+)\(e\)\{let t=await Zg\(e\);[\s\S]*?\/\*muyu:proxyicon-end(?::v[23])?\*\//g;
function proxyIconOrigFn(fn) {
  return 'async function ' + fn + '(e){let t=await Zg(e);if(!t)return null;let r=await n.uGt(),i=r.find(e=>e.pid===t)?.commandLine,a=i?Jg(i):null;if(!i||!a)return null;let o=Bg(a,i,r.map(e=>e.commandLine));return{name:a,icon:o&&await Ug(o)}}';
}

// ------------------------------------------------------------------ 定位
export function findGateBundle(assetsDir) {
  if (!fs.existsSync(assetsDir)) return null;
  const names = fs.readdirSync(assetsDir).filter((n) => n.endsWith('.js'));
  // 先看名字最像的（client / store），再全量扫
  names.sort((a, b) => {
    const rank = (n) => (n.startsWith('client-') ? 0 : n.startsWith('store-') ? 1 : 2);
    return rank(a) - rank(b);
  });
  for (const name of names) {
    let s;
    try { s = fs.readFileSync(path.join(assetsDir, name), 'utf8'); } catch { continue; }
    const hasKw = RE_KW.test(s) || RE_KW_P.test(s);
    const hasPro = RE_PRO.test(s) || RE_PRO_P.test(s);
    const hasGate = RE_GATE.test(s) || RE_GATE_P.test(s);
    if (hasKw && hasPro && hasGate) return { name, path: path.join(assetsDir, name), src: s };
  }
  return null;
}

export function findAppBundle(assetsDir) {
  if (!fs.existsSync(assetsDir)) return null;
  for (const name of fs.readdirSync(assetsDir)) {
    if (!name.startsWith('App-') || !name.endsWith('.js')) continue;
    let s;
    try { s = fs.readFileSync(path.join(assetsDir, name), 'utf8'); } catch { continue; }
    if (s.includes('muyu.sidebarAccount.daysLeft') || s.includes('muyu.upgrade.notice') || s.includes('/*muyu:badge:')) {
      return { name, path: path.join(assetsDir, name), src: s };
    }
  }
  return null;
}

// app.asar 扫描（翻译客户端 + 遥测上报），按文件 mtime/size 缓存，避免面板轮询时反复读 30MB asar
let asarScanCache = null;
function scanAsar(L) {
  if (!fs.existsSync(L.asar)) return { translation: null, telemetry: null };
  let st;
  try { st = fs.statSync(L.asar); } catch { return { translation: null, telemetry: null }; }
  if (asarScanCache && asarScanCache.file === L.asar && asarScanCache.mtimeMs === st.mtimeMs && asarScanCache.size === st.size) {
    return asarScanCache;
  }
  let translation = null, telemetry = null;
  const a = openAsar(L.asar);
  try {
    for (const { path: p, entry } of walkPacked(a.header)) {
      if (!p.endsWith('.js') || entry.size > 30 * 1024 * 1024) continue;
      const s = readEntry(a, entry).toString('utf8');
      if (!translation && s.includes('X-Request-Id')) {
        const patchedName = s.includes('async __muyuSend(e){');
        if (RE_SEND.test(s) || patchedName) {
          translation = { kind: 'asar', name: path.basename(p), path: L.asar, entryPath: p, src: s, sizeBefore: entry.size };
        }
      }
      if (!telemetry && RE_TELE.test(s)) {
        telemetry = { kind: 'asar', name: path.basename(p), path: L.asar, entryPath: p, src: s, sizeBefore: entry.size };
      }
      if (translation && telemetry) break;
    }
  } finally {
    fs.closeSync(a.fd);
  }
  asarScanCache = { file: L.asar, mtimeMs: st.mtimeMs, size: st.size, translation, telemetry };
  return asarScanCache;
}

export function findTranslationTarget(L) {
  // 旧布局（macOS 2.0.x）：main/chunks 下的 browser-identity-mode-store-*.js
  if (fs.existsSync(L.chunks)) {
    for (const name of fs.readdirSync(L.chunks)) {
      if (!name.startsWith('browser-identity-mode-store-') || !name.endsWith('.js')) continue;
      const p = path.join(L.chunks, name);
      let s;
      try { s = fs.readFileSync(p, 'utf8'); } catch { continue; }
      if (s.includes('X-Request-Id')) return { kind: 'file', name, path: p, entryPath: 'out/main/chunks/' + name, src: s };
    }
  }
  // 新布局（2.2.x Windows）：app.asar 内的 packed-backend-startup-*.js
  return scanAsar(L).translation;
}

export function findTelemetryTarget(L) {
  // 仅 app.asar 布局（2.2.x Windows）：主进程 main-runtime.js 里的 telemetry:track 处理器
  return scanAsar(L).telemetry;
}

// ------------------------------------------------------------------ 补丁函数
function patchStore(src, revert) {
  let s = src;
  const changed = [];
  const missing = [];
  if (revert) {
    const mk = RE_KW_P.exec(s);
    const mr = RE_KW.exec(s);
    const kwName = mk ? mk[1] : (mr ? mr[1] : '');
    if (mk) {
      s = s.replace(mk[0], 'function ' + kwName + '(e){return!e.banned&&e.access.state!==`expired`&&e.access.state!==`none`}');
      changed.push('账号可用判定还原 ' + kwName);
    }
    const mp = RE_PRO_P.exec(s);
    if (mp) {
      if (kwName) {
        s = s.replace(mp[0], 'function ' + mp[1] + '(e,t){let n=e.access.activeUntil?Date.parse(e.access.activeUntil):null;return ' + kwName + '(e)&&(n===null||Number.isNaN(n)||n>t)}');
        changed.push('Pro 判定还原 ' + mp[1]);
      } else missing.push('Pro 判定还原：找不到账号判定函数名');
    }
    const mg = RE_GATE_P.exec(s);
    if (mg) {
      const pro = RE_PRO.exec(s);
      const proName = pro ? pro[1] : (mp ? mp[1] : '');
      if (proName) {
        s = s.replace(mg[0], 'function ' + mg[1] + '(e,t){let n=e?.state===`signed-in`||e?.state===`offline`?e.account:null;return n?' + proName + '(n,t):!1}');
        changed.push('入口守卫还原 ' + mg[1]);
      } else missing.push('入口守卫还原：找不到 Pro 判定函数名');
    }
    return { src: s, changed, missing };
  }
  if (!RE_KW_P.test(s)) {
    const m = RE_KW.exec(s);
    if (m) { s = s.replace(m[0], 'function ' + m[1] + '(e){return!0/*muyu:active*/}'); changed.push('账号可用判定 ' + m[1]); }
    else missing.push('账号可用判定锚点');
  }
  if (!RE_PRO_P.test(s)) {
    const m = RE_PRO.exec(s);
    if (m) { s = s.replace(m[0], 'function ' + m[1] + '(e,t){return!0/*muyu:pro*/}'); changed.push('Pro 判定 ' + m[1]); }
    else missing.push('Pro 判定锚点');
  }
  if (!RE_GATE_P.test(s)) {
    const m = RE_GATE.exec(s);
    if (m) { s = s.replace(m[0], 'function ' + m[1] + '(e,t){return!0/*muyu:gate*/}'); changed.push('入口守卫 ' + m[1]); }
    else missing.push('入口守卫锚点');
  }
  return { src: s, changed, missing };
}

function patchApp(src, revert) {
  let s = src;
  const changed = [];
  const missing = [];
  if (revert) {
    const m = RE_BADGE_P.exec(s);
    if (m) {
      s = s.replace(m[0], 'if(!' + m[1] + '.access.activeUntil)return{name:' + m[2] + ',initial:' + m[3] + ',tone:`muted`,standing:' + m[4] + '(`muyu.account.active`,`Muyu Pro`)};');
      changed.push('侧栏徽章还原');
    }
    return { src: s, changed, missing };
  }
  if (!RE_BADGE_P.test(s)) {
    const m = RE_BADGE.exec(s);
    if (m) {
      s = s.replace(m[0], 'if(!0/*muyu:badge:' + m[1] + '*/)return{name:' + m[2] + ',initial:' + m[3] + ',tone:`muted`,standing:' + m[4] + '(`muyu.account.active`,`Muyu Pro`)};');
      changed.push('侧栏徽章');
    } else missing.push('侧栏徽章锚点');
  }
  return { src: s, changed, missing };
}

function patchChunk(src, revert) {
  let s = src;
  const changed = [];
  const missing = [];
  let upgradedAutoFallback = false;
  if (revert) {
    const before = s;
    s = s.replace(/async __muyuSend\(e\)\{/g, 'async send(e){');
    if (s !== before) changed.push('send 还原');
    let removed = false;
    for (const w of [WRAP, WRAP_V3, WRAP_V2, WRAP_V1]) {
      if (s.includes(w)) { s = s.replace(w, ''); removed = true; }
    }
    if (removed) changed.push('翻译拦截/上报屏蔽还原');
    return { src: s, changed, missing };
  }
  if (!s.includes('async __muyuSend(e){')) {
    const m = RE_SEND.exec(s);
    if (!m) missing.push('send 锚点');
    else {
      s = s.replace(m[0], 'async __muyuSend(e){' + m[0].slice('async send(e){'.length));
      changed.push('send 改名');
    }
  }
  if (s.includes(AUTO_FALLBACK_OLD)) {
    s = s.split(AUTO_FALLBACK_OLD).join(AUTO_FALLBACK_NEW);
    changed.push('auto HTTP fallback');
    upgradedAutoFallback = true;
  }
  // 旧版包装（v1.8 纯翻译 / v1.9 一刀切屏蔽 / v1.10 伪造 IP）→ v1.11 仅 suggestions 占位
  if (!s.includes(WRAP)) {
    if (s.includes(WRAP_V3)) { s = s.replace(WRAP_V3, WRAP); changed.push('上报改为真实 IP'); }
    else if (s.includes(WRAP_V2)) { s = s.replace(WRAP_V2, WRAP); changed.push('上报策略升级'); }
    else if (s.includes(WRAP_V1)) { s = s.replace(WRAP_V1, WRAP); changed.push('上报策略升级'); }
  }
  if (s.includes('async __muyuSend(e){') && !s.includes(WRAP) && !upgradedAutoFallback) {
    const m = RE_JSON.exec(s);
    if (!m) missing.push('json 锚点');
    else {
      s = s.replace(m[0], WRAP + m[0]);
      changed.push('翻译拦截注入/上报屏蔽');
    }
  }
  return { src: s, changed, missing };
}

// 主进程遥测上报：telemetry:track 进入即 return false，禁用遥测上报
function patchTelemetry(src, revert) {
  let s = src;
  const changed = [];
  const missing = [];
  if (revert) {
    if (s.includes(TELE_MARK)) {
      s = s.replace(TELE_MARK, '');
      changed.push('遥测上报屏蔽还原');
    }
    return { src: s, changed, missing };
  }
  if (!s.includes(TELE_MARK)) {
    const m = RE_TELE.exec(s);
    if (m) {
      s = s.replace(m[0], m[0] + TELE_MARK);
      changed.push('遥测上报屏蔽');
    } else missing.push('遥测上报锚点');
  }
  return { src: s, changed, missing };
}

// 主进程网络面板：代理软件图标兜底解析
function patchProxyIcon(src, revert) {
  let s = src;
  const changed = [];
  const missing = [];
  if (revert) {
    if (PROXY_ICON_REGION.test(s)) {
      PROXY_ICON_REGION.lastIndex = 0;
      const before = s;
      s = s.replace(PROXY_ICON_REGION, (_m, fn) => proxyIconOrigFn(fn));
      if (s !== before) changed.push('代理软件图标兜底还原');
    }
    PROXY_ICON_REGION.lastIndex = 0;
    return { src: s, changed, missing };
  }
  if (s.includes(PROXY_ICON_START)) return { src: s, changed, missing };
  // 已注入旧版（v1/v2）：先还原为原函数，再升级为 v3
  if (PROXY_ICON_REGION.test(s)) {
    PROXY_ICON_REGION.lastIndex = 0;
    s = s.replace(PROXY_ICON_REGION, (_m, fn) => proxyIconOrigFn(fn));
  }
  PROXY_ICON_REGION.lastIndex = 0;
  const m = RE_PROXY_ICON.exec(s);
  if (!m) { missing.push('代理图标兜底锚点'); return { src: s, changed, missing }; }
  const fn = m[1];
  const helper = 'function __muyuProxyExe(name,fallback){try{let F=require("node:fs"),P=require("node:path"),E=process.env;if(fallback&&/^[a-zA-Z]:\\\\/.test(fallback)&&F.existsSync(fallback))return fallback;let map={"flclash":["FlClash.exe"],"clash verge":["Clash Verge.exe","clash-verge.exe"],"mihomo":["mihomo.exe","verge-mihomo.exe"],"v2rayn":["v2rayN.exe"],"hiddify":["Hiddify.exe"],"sing-box":["sing-box.exe"],"nekoray":["NekoRay.exe"],"nekobox":["NekoBox.exe"],"shadowsocks":["Shadowsocks.exe"]};let exes=map[String(name||"").toLowerCase()]||[];if(!exes.length)return null;let folders=[];for(let x of exes){folders.push(x.replace(/\\.exe$/i,""));folders.push(x.replace(/\\.exe$/i,"").replace(/\\s+/g,""))}folders=[...new Set(folders)];let dirs=[];if(E.LOCALAPPDATA)dirs.push(P.join(E.LOCALAPPDATA,"Programs"),E.LOCALAPPDATA);if(E.ProgramFiles)dirs.push(E.ProgramFiles);if(E["ProgramFiles(x86)"])dirs.push(E["ProgramFiles(x86)"]);for(let d=65;d<=90;d++)dirs.push(String.fromCharCode(d)+":\\\\");for(let dir of dirs)for(let folder of folders)for(let exe of exes){let p=P.join(dir,folder,exe);try{if(F.existsSync(p))return p}catch{}}return null}catch{return null}}';
  // v3：真实图标提取（Windows Shell）+ 缓存；失败才退回 Electron 的 Ug()
  const iconHelper = String.raw`var __muyuIconCache=new Map();function __muyuShellIcon(p){try{if(!p)return Promise.resolve(null);if(__muyuIconCache.has(p))return Promise.resolve(__muyuIconCache.get(p));let cp=require("node:child_process");let esc=String(p).replace(/'/g,"''");let ps="Add-Type -AssemblyName System.Drawing; $ic=[System.Drawing.Icon]::ExtractAssociatedIcon('"+esc+"'); if($ic -eq $null){exit 2}; $bmp=$ic.ToBitmap(); $ms=New-Object System.IO.MemoryStream; $bmp.Save($ms,[System.Drawing.Imaging.ImageFormat]::Png); [Console]::Out.Write([Convert]::ToBase64String($ms.ToArray()))";return new Promise(function(resolve){try{cp.execFile("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-Command",ps],{encoding:"utf8",timeout:10000,windowsHide:true,maxBuffer:1048576},function(err,stdout){let u=err||!stdout?null:"data:image/png;base64,"+String(stdout).trim();if(u)__muyuIconCache.set(p,u);resolve(u)})}catch(e){resolve(null)}})}catch(e){return Promise.resolve(null)}}`;
  const newFn = String.raw`async function ${fn}(e){let t=await Zg(e);if(!t)return null;let r=await n.uGt(),i=r.find(x=>x.pid===t)?.commandLine,a=i?Jg(i):null;if(!i||!a)return null;let o=Bg(a,i,r.map(x=>x.commandLine));try{let F=require("node:fs");if(!o||!F.existsSync(o)){let p0=__muyuProxyExe(a,o);if(p0)o=p0}}catch{}if(!o)return{name:a,icon:null};let ic=await __muyuShellIcon(o);if(!ic)ic=await Ug(o);return{name:a,icon:ic}}`;
  s = s.replace(m[0], PROXY_ICON_START + helper + iconHelper + newFn + PROXY_ICON_END);
  changed.push('代理软件图标兜底');
  return { src: s, changed, missing };
}

// ------------------------------------------------------------------ 备份/落盘
const BACKUP_ROOT = path.join(HERE, 'backup');

function backupOnce(file, backupDir, name) {
  fs.mkdirSync(backupDir, { recursive: true });
  const dst = path.join(backupDir, name);
  if (!fs.existsSync(dst)) {
    fs.copyFileSync(file, dst);
    log('  · 已备份 ' + path.basename(file) + ' → ' + path.relative(HERE, dst));
  }
  return dst;
}

function installProvider() {
  const src = path.join(HERE, 'provider', 'translation-provider.js');
  if (!fs.existsSync(src)) return;
  const dir = path.join(process.env.USERPROFILE || process.env.HOME || '', '.muyu');
  if (!dir || dir === '.muyu') return;
  const dst = path.join(dir, 'translation-provider.js');
  fs.mkdirSync(dir, { recursive: true });
  const a = fs.readFileSync(src, 'utf8');
  const b = fs.existsSync(dst) ? fs.readFileSync(dst, 'utf8') : null;
  if (a !== b) {
    fs.writeFileSync(dst, a, 'utf8');
    log('✓ 已安装翻译网关 → ' + dst);
  }
}

// ------------------------------------------------------------------ 主流程
function main() {
  log('='.repeat(56));
  log('Muyu Plus 补丁（Windows）  ' + new Date().toLocaleString());
  const appDir = resolveAppDir();
  const L = layout(appDir);
  const version = readAsarVersion(L);
  log('Muyu 目录 : ' + appDir);
  log('Muyu 版本 : ' + (version || '未知'));
  log('='.repeat(56));

  const gate = findGateBundle(L.assets);
  const app = findAppBundle(L.assets);
  const tr = findTranslationTarget(L);
  const tele = findTelemetryTarget(L);
  log('门禁 bundle : ' + (gate ? gate.name : '未找到'));
  log('App   bundle : ' + (app ? app.name : '未找到'));
  log('翻译客户端  : ' + (tr ? tr.name + (tr.kind === 'asar' ? '  (app.asar 内)' : '') : '未找到'));
  log('遥测上报    : ' + (tele ? tele.name + '  (app.asar 内)' : '未找到'));
  log('='.repeat(56));

  if (!gate || !app || !tr) {
    log('✗ 关键文件或锚点缺失：Muyu 可能未安装或结构大改，未做任何修改');
    return 1;
  }

  const backupDir = path.join(BACKUP_ROOT, (version || 'unknown') + '-' + process.platform);
  const fileTargets = [
    { label: 'gate', name: gate.name, path: gate.path, src: gate.src, fn: patchStore },
    { label: 'App', name: app.name, path: app.path, src: app.src, fn: patchApp },
  ];

  let totalChanged = 0;
  let anyMissing = 0;
  for (const t of fileTargets) {
    const r = t.fn(t.src, REVERT);
    const label = '[' + t.label + ']';
    if (r.missing.length) {
      log(label + ' 未找到锚点: ' + r.missing.join('; '));
      anyMissing++;
    }
    if (CHECK) {
      log(label + (r.changed.length ? ' 需要处理: ' + r.changed.join(', ') : ' 无需改动'));
      continue;
    }
    if (r.src === t.src) {
      log(label + ' 无变化');
      continue;
    }
    if (REVERT ? r.changed.length : r.changed.length) {
      backupOnce(t.path, backupDir, t.name + '.orig');
    }
    fs.writeFileSync(t.path, r.src, 'utf8');
    totalChanged += r.changed.length;
    log(label + ' ✓ ' + r.changed.join(', ') + '  (' + t.name + ')');
  }

  // asar 内目标（翻译客户端 + 遥测上报）：先算好改动，最后统一重打包一次 app.asar
  const asarOps = [];
  {
    const r = patchChunk(tr.src, REVERT);
    const label = '[翻译]';
    if (r.missing.length) {
      log(label + ' 未找到锚点: ' + r.missing.join('; '));
      anyMissing++;
    }
    if (CHECK) {
      log(label + (r.changed.length ? ' 需要处理: ' + r.changed.join(', ') : ' 无需改动'));
    } else if (r.src === tr.src) {
      log(label + ' 无变化');
    } else if (tr.kind === 'file') {
      backupOnce(tr.path, backupDir, tr.name + '.orig');
      fs.writeFileSync(tr.path, r.src, 'utf8');
      totalChanged += r.changed.length;
      log(label + ' ✓ ' + r.changed.join(', ') + '  (' + tr.name + ')');
    } else {
      asarOps.push({ label, name: tr.name, entryPath: tr.entryPath, src: r.src, changed: r.changed });
    }
  }
  if (tele) {
    let src = tele.src;
    const changed = [], missing = [];
    for (const fn of [patchTelemetry, patchProxyIcon]) {
      const r = fn(src, REVERT);
      src = r.src;
      changed.push(...r.changed);
      missing.push(...r.missing);
    }
    const label = '[主进程]';
    if (missing.length) {
      log(label + ' 未找到锚点: ' + missing.join('; '));
      anyMissing++;
    }
    if (CHECK) {
      log(label + (changed.length ? ' 需要处理: ' + changed.join(', ') : ' 无需改动'));
    } else if (src === tele.src) {
      log(label + ' 无变化');
    } else if (tele.kind === 'file') {
      backupOnce(tele.path, backupDir, tele.name + '.orig');
      fs.writeFileSync(tele.path, src, 'utf8');
      totalChanged += changed.length;
      log(label + ' ✓ ' + changed.join(', ') + '  (' + tele.name + ')');
    } else {
      asarOps.push({ label, name: tele.name, entryPath: tele.entryPath, src, changed });
    }
  }

  if (asarOps.length) {
    const asarBackup = backupOnce(L.asar, backupDir, 'app.asar.orig');
    const tmp = L.asar + '.muyu-new';
    const overrides = new Map(asarOps.map((o) => [o.entryPath, Buffer.from(o.src, 'utf8')]));
    const bytes = rebuildAsar(L.asar, overrides, tmp);
    const count = verifyAsar(tmp);
    log('  · 新 app.asar 已生成并校验：' + count + ' 个 packed 文件，' + bytes + ' 字节');
    try {
      fs.renameSync(tmp, L.asar);
    } catch (e) {
      // 目标可能被占用：回退为覆盖写
      fs.copyFileSync(tmp, L.asar);
      fs.rmSync(tmp, { force: true });
    }
    for (const o of asarOps) {
      totalChanged += o.changed.length;
      log(`${o.label} ✓ ${o.changed.join(', ')}  (${o.entryPath}，已重打包 app.asar)`);
    }
    log('  · 原始 app.asar 备份：' + asarBackup);
    asarScanCache = null;
  }

  log('-'.repeat(56));
  if (CHECK) {
    log(anyMissing ? '检查完成：有锚点未命中，需要适配新版本' : '检查完成');
    return 0;
  }
  log((REVERT ? '回滚完成' : '修复完成') + '，共 ' + totalChanged + ' 处');
  if (!REVERT) {
    installProvider();
    log('提示：重启 Muyu 后生效；翻译服务需在 ~/.muyu/translation-provider.json 配置 apiKey');
  }
  if (anyMissing) {
    log('警告：有锚点未命中（见上）');
    return 1;
  }
  return 0;
}

const IS_MAIN = (() => {
  try {
    return !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (IS_MAIN) {
  try {
    process.exitCode = main();
  } catch (e) {
    console.error('✗ ' + (e && e.stack || e));
    process.exitCode = 1;
  }
}
