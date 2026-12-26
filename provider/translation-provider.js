'use strict';
// Muyu 翻译接管：把 /api/v1/translations 转到任意 OpenAI 兼容接口
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const http = require('node:http');

const CONFIG_PATH = path.join(os.homedir(), '.muyu', 'translation-provider.json');
const LOG = path.join(os.homedir(), '.muyu', 'provider.log');

const LANGS = {
  en: 'English', 'zh-Hans': 'Simplified Chinese', 'zh-Hant': 'Traditional Chinese',
  ja: 'Japanese', ko: 'Korean', es: 'Spanish', fr: 'French', de: 'German',
  pt: 'Portuguese', it: 'Italian', ru: 'Russian', uk: 'Ukrainian', pl: 'Polish',
  nl: 'Dutch', tr: 'Turkish', ar: 'Arabic', he: 'Hebrew', hi: 'Hindi',
  th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay', sv: 'Swedish',
  da: 'Danish', nb: 'Norwegian', fi: 'Finnish', cs: 'Czech', sk: 'Slovak',
  hu: 'Hungarian', ro: 'Romanian', bg: 'Bulgarian', el: 'Greek', fa: 'Persian',
  ur: 'Urdu', bn: 'Bengali', ta: 'Tamil', te: 'Telugu', mr: 'Marathi',
  gu: 'Gujarati', kn: 'Kannada', ml: 'Malayalam', sw: 'Swahili', fil: 'Filipino',
};
const lang = (c, d) => LANGS[c] || LANGS[String(c || '').split('-')[0]] || d || 'the target language';

function logLine(t) {
  try { fs.appendFileSync(LOG, `${new Date().toISOString()} ${t}\n`); } catch {}
}

/** 记录一次翻译调用（供助手「概览」读取最近调用历史），只保留摘要 */
function recordCall(call) {
  const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  logLine(`CALL ${JSON.stringify({
    at: call.at, ok: !!call.ok, ms: Math.max(0, Math.round(call.ms || 0)),
    target: clip(call.target, 24), source: clip(call.source, 140), result: clip(call.result, 140),
  })}`);
}

/** 把网关返回的 JSON 错误体转成简短可读文本，避免把整段 JSON 甩到界面上 */
function formatHttpError(statusCode, rawBody) {
  const trimmed = String(rawBody || '').trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed);
      const msg = parsed?.error?.message || parsed?.message || parsed?.error;
      if (typeof msg === 'string' && msg.trim()) {
        return `HTTP ${statusCode}：${msg.trim().slice(0, 180)}`;
      }
    } catch {}
    return `HTTP ${statusCode}：${trimmed.replace(/\s+/g, ' ').slice(0, 140)}`;
  }
  return `HTTP ${statusCode}`;
}

function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('配置为空');
  if (raw.enabled === false) return null;
  const baseUrl = String(raw.baseUrl || '').trim().replace(/\/+$/, '');
  const apiKey = String(raw.apiKey || '').trim();
  const model = String(raw.model || '').trim();
  if (!baseUrl || !apiKey || !model) throw new Error('配置缺少 baseUrl / apiKey / model');
  let parsedUrl;
  try { parsedUrl = new URL(baseUrl); } catch { throw new Error('Base URL 格式无效（需以 http:// 或 https:// 开头）'); }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('Base URL 协议仅支持 http:// 或 https://');
  }
  const timeoutMs = Number(raw.timeoutMs);
  return {
    baseUrl,
    apiKey,
    model,
    temperature: typeof raw.temperature === 'number' ? raw.temperature : 0.2,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, 180000) : 60000,
    stream: raw.stream !== false,
    extraHeaders: raw.extraHeaders || {},
  };
}

function loadConfig() {
  return normalizeConfig(JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
}

function completionUrl(base) {
  if (/\/chat\/completions$/i.test(base)) return base;
  if (/\/v\d+$/i.test(base)) return `${base}/chat/completions`;
  return `${base}/v1/chat/completions`;
}

function buildMessages(cfg, body) {
  const target = lang(body.target);
  const source = lang(body.source, 'the source language');
  const rules = [
    'You are a translation engine embedded in a developer tool.',
    `Translate the text from ${source} into ${target}.`,
    'Output ONLY the translation. No preamble, no explanation, no surrounding quotes.',
    'Reproduce the input structure exactly: line breaks, indentation, list markers.',
    'Never translate or alter: inline code, fenced code, URLs, file paths, CLI flags, identifiers, numbers.',
    'Keep every placeholder written as ⟦N⟧ byte-for-byte, in the same order.',
    'If the text is already in the target language, return it unchanged.',
  ];
  if (body.purpose === 'PROMPT_FOR_AI') rules.push('- The text is a developer instructing an AI assistant; keep it idiomatic as an instruction.');
  if (body.purpose === 'REPLY_FOR_READER') rules.push("- The text is an AI assistant's reply; keep technical terms accurate.");

  const parts = [];
  if (Array.isArray(body.context) && body.context.length) {
    const lines = body.context.filter((c) => c && c.text).slice(-6)
      .map((c) => `${c.speaker === 'USER' ? 'Developer' : 'Assistant'}: ${c.text}`);
    if (lines.length) parts.push('Earlier conversation (do NOT translate):', lines.join('\n'), '');
  }
  parts.push('Text to translate:', '<<<', String(body.text ?? ''), '>>>');
  return [{ role: 'system', content: rules.join('\n') }, { role: 'user', content: parts.join('\n') }];
}

function post(cfg, payload, onDelta, signal) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let url;
    try { url = new URL(completionUrl(cfg.baseUrl)); } catch (e) { reject(e); return; }
    const isTls = url.protocol === 'https:';
    const lib = isTls ? https : http;
    const body = JSON.stringify(payload);
    let deadlineTimer = null;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(val);
    };

    const req = lib.request({
      protocol: url.protocol, hostname: url.hostname,
      port: url.port || (isTls ? 443 : 80),
      path: url.pathname + url.search, method: 'POST', family: 4,
      agent: isTls ? new https.Agent({ keepAlive: false }) : new http.Agent({ keepAlive: false }),
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: cfg.stream ? 'text/event-stream' : 'application/json',
        ...cfg.extraHeaders,
      },
      timeout: cfg.timeoutMs,
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        let d = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { if (d.length < 4096) d += c; });
        res.on('end', () => finish(new Error(formatHttpError(res.statusCode, d))));
        res.on('error', (e) => finish(e));
        return;
      }
      const ctype = String(res.headers['content-type'] || '');
      res.setEncoding('utf8');
      if (!cfg.stream || !ctype.includes('event-stream')) {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try {
            const j = JSON.parse(raw);
            if (j?.error) return finish(new Error(j.error.message || '网关返回错误'));
            const t = j?.choices?.[0]?.message?.content ?? '';
            if (!t) return finish(new Error('返回空结果'));
            onDelta(t, true);
            finish(null, t);
          } catch (e) { finish(e); }
        });
        res.on('error', (e) => finish(e));
        return;
      }
      let buf = '', acc = '', n = 0, last = 0;
      res.on('data', (chunk) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).replace(/\r$/, '');
          buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          const s = line.slice(5).trim();
          if (!s || s === '[DONE]') continue;
          let j; try { j = JSON.parse(s); } catch { continue; }
          if (j.error) return finish(new Error(j.error.message || 'provider error'));
          const d = j.choices?.[0]?.delta?.content ?? '';
          if (!d) continue;
          acc += d; n++;
          const now = Date.now();
          if (n % 4 === 0 || now - last > 90) { last = now; onDelta(acc, false); }
        }
      });
      res.on('end', () => (acc.trim() ? finish(null, acc) : finish(new Error('返回空结果'))));
      res.on('error', (e) => finish(e));
    });

    const onAbort = () => {
      const err = new Error('请求已取消');
      err.name = 'AbortError';
      req.destroy(err);
      finish(err);
    };
    if (signal) {
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    // 硬性总超时，防止慢速滴流连接永久挂死
    deadlineTimer = setTimeout(() => {
      const err = new Error(`请求超时（超过 ${Math.round(cfg.timeoutMs / 1000)} 秒）`);
      req.destroy(err);
      finish(err);
    }, cfg.timeoutMs + 1000);

    req.on('timeout', () => {
      const err = new Error(`连接超时（超过 ${Math.round(cfg.timeoutMs / 1000)} 秒）`);
      req.destroy(err);
      finish(err);
    });
    req.on('error', (e) => finish(e));
    req.write(body);
    req.end();
  });
}

function sseError(msg) {
  const body = `event: error\ndata: ${JSON.stringify({ code: 'unavailable', message: msg })}\n\n`;
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

async function handle(request, override, opts) {
  let cfg;
  try {
    // 兼容旧版注入包装调用 p.handle(req, this)：第二个参数是服务器客户端实例时忽略它
    const isOverride = override && typeof override === 'object'
      && ('baseUrl' in override || 'model' in override || 'apiKey' in override || 'enabled' in override);
    cfg = isOverride ? normalizeConfig(override) : loadConfig();
  } catch (e) { return sseError(`翻译配置有问题: ${e.message}`); }
  if (!cfg) return null;

  const signal = opts && opts.signal;
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const push = (ev, data) => {
        if (closed) return;
        try { controller.enqueue(enc.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { closed = true; }
      };
      const startedAt = Date.now();
      const body = request?.body ?? {};
      const text = String(body.text ?? '');
      try {
        if (!text.trim()) { push('done', { text }); return; }
        const payload = {
          model: cfg.model, messages: buildMessages(cfg, body),
          temperature: cfg.temperature, stream: cfg.stream,
        };
        logLine(`→ ${completionUrl(cfg.baseUrl)} model=${cfg.model} len=${text.length}`);
        const t0 = Date.now();
        const out = await post(cfg, payload, (partial, final) => { if (!final) push('snapshot', { text: partial }); }, signal);
        const ms = Date.now() - t0;
        logLine(`← ok ${out.length} chars ${ms}ms`);
        recordCall({ at: startedAt, ok: true, ms, source: text, result: out, target: body.target });
        push('done', { text: out.trim() });
      } catch (e) {
        const msg = String(e?.message || e);
        if (e?.name !== 'AbortError') {
          logLine(`✗ ${msg}`);
          recordCall({ at: startedAt, ok: false, ms: Date.now() - startedAt, source: text, result: msg, target: body.target });
        }
        push('error', { code: 'unavailable', message: msg });
      } finally {
        if (!closed) { try { controller.close(); } catch {} }
      }
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

module.exports = { handle, loadConfig, normalizeConfig, formatHttpError, CONFIG_PATH, LOG };
