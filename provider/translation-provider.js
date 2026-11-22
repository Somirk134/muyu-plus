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

function loadConfig() {
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  if (raw.enabled === false) return null;
  if (!raw.baseUrl || !raw.apiKey || !raw.model) throw new Error('配置缺少 baseUrl / apiKey / model');
  return {
    baseUrl: String(raw.baseUrl).replace(/\/+$/, ''),
    apiKey: String(raw.apiKey),
    model: String(raw.model),
    temperature: typeof raw.temperature === 'number' ? raw.temperature : 0.2,
    timeoutMs: raw.timeoutMs || 120000,
    stream: raw.stream !== false,
    extraHeaders: raw.extraHeaders || {},
  };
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
    const lines = body.context.filter(c => c && c.text).slice(-6)
      .map(c => `${c.speaker === 'USER' ? 'Developer' : 'Assistant'}: ${c.text}`);
    if (lines.length) parts.push('Earlier conversation (do NOT translate):', lines.join('\n'), '');
  }
  parts.push('Text to translate:', '<<<', String(body.text ?? ''), '>>>');
  return [{ role: 'system', content: rules.join('\n') }, { role: 'user', content: parts.join('\n') }];
}

function post(cfg, payload, onDelta) {
  return new Promise((resolve, reject) => {
    const url = new URL(completionUrl(cfg.baseUrl));
    const isTls = url.protocol === 'https:';
    const lib = isTls ? https : http;
    const body = JSON.stringify(payload);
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
        let d = ''; res.setEncoding('utf8');
        res.on('data', c => d += c);
        res.on('end', () => reject(new Error(`HTTP ${res.statusCode} ${d.slice(0, 200)}`)));
        return;
      }
      const ctype = String(res.headers['content-type'] || '');
      res.setEncoding('utf8');
      if (!cfg.stream || !ctype.includes('event-stream')) {
        let raw = '';
        res.on('data', c => raw += c);
        res.on('end', () => {
          try {
            const t = JSON.parse(raw)?.choices?.[0]?.message?.content ?? '';
            if (!t) return reject(new Error('返回空结果'));
            onDelta(t, true); resolve(t);
          } catch (e) { reject(e); }
        });
        return;
      }
      let buf = '', acc = '', n = 0, last = 0;
      res.on('data', chunk => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          const s = line.slice(5).trim();
          if (!s || s === '[DONE]') continue;
          let j; try { j = JSON.parse(s); } catch { continue; }
          if (j.error) return reject(new Error(j.error.message || 'provider error'));
          const d = j.choices?.[0]?.delta?.content ?? '';
          if (!d) continue;
          acc += d; n++;
          const now = Date.now();
          if (n % 4 === 0 || now - last > 90) { last = now; onDelta(acc, false); }
        }
      });
      res.on('end', () => acc.trim() ? resolve(acc) : reject(new Error('返回空结果')));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.write(body); req.end();
  });
}

function sseError(msg) {
  const body = `event: error\ndata: ${JSON.stringify({ code: 'unavailable', message: msg })}\n\n`;
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

async function handle(request) {
  let cfg;
  try { cfg = loadConfig(); } catch (e) { return sseError(`翻译配置有问题: ${e.message}`); }
  if (!cfg) return null;

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const push = (ev, data) => {
        if (closed) return;
        try { controller.enqueue(enc.encode(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`)); } catch { closed = true; }
      };
      try {
        const body = request?.body ?? {};
        const text = String(body.text ?? '');
        if (!text.trim()) { push('done', { text }); return; }
        const payload = {
          model: cfg.model, messages: buildMessages(cfg, body),
          temperature: cfg.temperature, stream: cfg.stream,
        };
        logLine(`→ ${completionUrl(cfg.baseUrl)} model=${cfg.model} len=${text.length}`);
        const out = await post(cfg, payload, (partial, final) => { if (!final) push('snapshot', { text: partial }); });
        logLine(`← ok ${out.length} chars`);
        push('done', { text: out.trim() });
      } catch (e) {
        logLine(`✗ ${e.message}`);
        push('error', { code: 'unavailable', message: String(e.message || e) });
      } finally {
        if (!closed) { try { controller.close(); } catch {} }
      }
    },
  });
  return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

module.exports = { handle, loadConfig, CONFIG_PATH };
