'use strict';
// muyu-plus Windows 桥接：把 helper/ui/app.js 里的
//   window.webkit.messageHandlers.native.postMessage({cmd, ...})
// 转成对本地 helper 服务（server.mjs）的 /api/cmd 请求。
// macOS 原生 WKWebView 已有该桥时直接跳过，不影响原版。
(function () {
  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.native) return;

  async function post(msg) {
    const cmd = (msg && msg.cmd) || '';
    try {
      const res = await fetch('/api/cmd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg || {}),
      });
      const data = await res.json();
      const payload = data && data.payload;
      if (cmd === 'listVersions') {
        if (typeof window.__onVersions === 'function') window.__onVersions(payload || []);
        return;
      }
      if (cmd === 'init' || cmd === 'refresh') {
        if (payload && typeof window.__onState === 'function') window.__onState(payload);
        return;
      }
      if (payload && payload.result && typeof window.__onResult === 'function') window.__onResult(payload.result);
      if (payload && payload.state && typeof window.__onState === 'function') window.__onState(payload.state);
      if (cmd === 'quit') {
        try { window.close(); } catch (e) {}
      }
    } catch (e) {
      // 助手服务已退出时静默（窗口可能还开着）
      console.error('[muyu-plus bridge]', cmd, e);
    }
  }

  window.webkit = window.webkit || {};
  window.webkit.messageHandlers = window.webkit.messageHandlers || {};
  window.webkit.messageHandlers.native = { postMessage: post };

  // 定期刷新状态（等价于 macOS helper 的定时 pushState）
  window.addEventListener('load', function () {
    setInterval(function () { post({ cmd: 'refresh' }); }, 3000);
  });
})();
