'use strict';

const $ = (id) => document.getElementById(id);
const bridge = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.native;

function call(cmd, payload = {}) {
  if (!bridge) { console.log('no bridge', cmd, payload); return; }
  bridge.postMessage(Object.assign({ cmd }, payload));
}

// ---------------- native → js ----------------

window.__onState = (s) => {
  render(s);
  $('foot-time').textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });
};

window.__onVersions = (list) => {
  versionsData = list || [];
  renderVersions();
};

window.__onProgress = (p) => {
  $('dl-card').classList.remove('hidden');
  $('dl-title').textContent = `Muyu ${p.version} 下载中`;
  $('dl-pct').textContent = Math.round((p.percent || 0) * 100) + '%';
  $('dl-bar').style.width = ((p.percent || 0) * 100) + '%';
  $('dl-msg').textContent = p.message || '';
};

window.__onResult = (r) => {
  const { id, ok, message } = r;
  if (id === 'test') {
    const st = $('test-status');
    $('testout').classList.remove('hidden');
    st.textContent = ok ? '✓ 通过' : '✗ 失败';
    st.className = ok ? 'ok' : 'bad';
    $('test-text').textContent = message || '';
  }
  if (id === 'update') {
    const box = $('update-box');
    box.classList.remove('hidden');
    $('update-title').textContent = ok ? '发现新版本' : '已是最新版本';
    $('update-body').textContent = message || '';
    $('btn-install').classList.toggle('hidden', !(ok && r.canInstall));
  }
  if (id === 'install') {
    $('update-title').textContent = ok ? '更新完成' : '更新失败';
    $('update-body').textContent = message || '';
  }
  if (id === 'download') {
    $('dl-card').classList.remove('hidden');
    $('dl-pct').textContent = ok ? '100%' : '—';
    $('dl-bar').style.width = ok ? '100%' : '0%';
    $('dl-msg').textContent = message || '';
    $('dl-title').textContent = ok ? '下载完成' : '下载中断';
    if (ok && r.path) lastDownload = r.path;
  }
  if (r.toast) toast(r.toast, ok);
};

// ---------------- render ----------------

const PATCH_NAMES = ['kW', 'Pro', 'AW', '徽章', 'send', '翻译'];

let versionsData = [];
let lastDownload = null;

function render(s) {
  // header
  $('sub').textContent = s.muyu.running ? `运行中 · pid ${s.muyu.pids[0] || ''}` : 'Muyu 未运行';
  if (s.self?.version) $('self-version').textContent = `v${s.self.version}`;

  // version alert
  const alert = $('ver-alert');
  if (!s.muyu.installed) {
    alert.classList.remove('hidden');
    $('ver-alert-title').textContent = '未检测到 Muyu';
    $('ver-alert-body').textContent = '请先安装 Muyu（/Applications/Muyu.app）。';
  } else if (!s.muyu.compatible) {
    alert.classList.remove('hidden');
    $('ver-alert-title').textContent = `Muyu ${s.muyu.version} 未经验证`;
    $('ver-alert-body').textContent = `本工具已验证 ${s.muyu.supported.join(' / ')}。当前版本可能修复失败或效果不佳，修复后请务必点「测试翻译」验证。`;
  } else {
    alert.classList.add('hidden');
  }

  // hero
  $('muyu-version').textContent = s.muyu.installed ? `v${s.muyu.version}` : '未安装';
  $('muyu-meta').textContent = s.muyu.installed
    ? (s.muyu.running ? '进程运行中' : '进程未运行')
    : '—';
  const b = $('compat-badge');
  if (!s.muyu.installed) { b.textContent = '未安装'; b.className = 'badge bad'; }
  else if (s.muyu.compatible) { b.textContent = '已验证'; b.className = 'badge'; }
  else { b.textContent = '未验证'; b.className = 'badge warn'; }

  // patch
  const patched = s.patch.items.filter((i) => i.ok).length;
  $('patch-pill').textContent = `${patched}/${s.patch.total}`;
  $('patch-pill').className = 'pill ' + (patched === s.patch.total ? 'ok' : 'bad');
  $('patch-row').innerHTML = s.patch.items
    .map((it, i) => `<div class="patch-dot ${it.ok ? 'on' : 'off'}" title="${it.id}">${PATCH_NAMES[i] || ''}</div>`)
    .join('');
  if ($('auto-patch')) $('auto-patch').checked = s.autoPatch !== false;

  // network
  const net = s.net || {};
  const pill = $('net-pill');
  if (net.conflict) { pill.textContent = '检测到冲突'; pill.className = 'pill warn'; }
  else if (net.patched) { pill.textContent = '已走代理'; pill.className = 'pill ok'; }
  else { pill.textContent = '正常'; pill.className = 'pill'; }
  for (const b of document.querySelectorAll('#net-seg button')) {
    b.classList.toggle('active', b.dataset.net === (net.mode || 'auto'));
  }
  const hints = {
    auto: net.conflict
      ? '检测到 Clash fake-ip 与 Muyu 强制直连冲突，这会导致「无法连接 Muyu」。点「走代理」或保持自动即可修复。'
      : '自动检测：只有发现 fake-ip 冲突时才把 Muyu 服务器流量切到代理。',
    direct: '保持 Muyu 原生行为：自家服务器强制直连（不用代理的网络环境选这个）。',
    proxy: 'Muyu 自家服务器也走系统代理（Clash fake-ip 环境选这个）。网络监控仍正常工作。',
  };
  $('net-hint').textContent = hints[net.mode || 'auto'];

  // account
  const acc = s.account;
  $('pro-state').textContent = acc.active ? 'Muyu Pro' : '已过期';
  $('pro-state').style.color = acc.active ? 'var(--green)' : 'var(--red)';
  $('pro-sub').textContent = acc.activeUntil
    ? (acc.daysLeft >= 0 ? `剩余 ${acc.daysLeft} 天` : '已到期')
    : (acc.state || '未登录');

  // running
  $('run-state').textContent = s.muyu.running ? '运行中' : '未运行';
  $('run-state').style.color = s.muyu.running ? 'var(--green)' : 'var(--dim)';
  $('run-sub').textContent = s.muyu.running ? `pid ${s.muyu.pids.join(', ')}` : '—';

  // translation config
  if (!window.__cfgLoaded) {
    $('enabled').checked = s.config.enabled !== false;
    $('baseUrl').value = s.config.baseUrl || '';
    $('model').value = s.config.model || '';
    $('apiKey').placeholder = s.config.hasKey ? `已保存 ${s.config.maskedKey}（留空不改）` : 'sk-…';
    setMode(s.config.mode || 'auto');
    window.__cfgLoaded = true;
  }

  // log tail
  if (s.logTail) $('logbox').textContent = s.logTail;

  // versions list
  $('verlist').innerHTML = s.muyu.supported
    .map((v) => `<li class="${v === s.muyu.version ? 'ok' : ''}"><span>Muyu ${v}</span><b>${v === s.muyu.version ? '当前版本' : '已验证'}</b></li>`)
    .join('');
}

function fmtSize(bytes) {
  if (!bytes) return '—';
  const mb = bytes / 1024 / 1024;
  return mb >= 1024 ? (mb / 1024).toFixed(2) + ' GB' : mb.toFixed(1) + ' MB';
}

function renderVersions() {
  const box = $('ver-list');
  if (!versionsData.length) {
    box.innerHTML = '<div class="hint">暂无归档版本（检查网络后点刷新）</div>';
    return;
  }
  box.innerHTML = versionsData
    .map((v) => {
      const size = fmtSize(v.size);
      const parts = v.parts || 1;
      return `<div class="veritem">
        <div class="v-main">
          <div class="v-ver">Muyu ${v.version} <span style="color:var(--dim);font-weight:400">· ${v.arch || 'arm64'}</span></div>
          <div class="v-meta">${v.date || ''} · ${size} · ${parts} 个分片${v.notes ? ' · ' + v.notes : ''}</div>
        </div>
        <div class="v-actions">
          <button class="btn primary small" data-dl="${v.version}">下载</button>
        </div>
      </div>`;
    })
    .join('');

  for (const b of box.querySelectorAll('[data-dl]')) {
    b.onclick = () => {
      $('dl-card').classList.remove('hidden');
      $('dl-title').textContent = `Muyu ${b.dataset.dl} 下载中`;
      $('dl-pct').textContent = '0%';
      $('dl-bar').style.width = '0%';
      $('dl-msg').textContent = '准备中…';
      call('downloadVersion', { version: b.dataset.dl });
    };
  }
}

function setMode(m) {
  for (const btn of document.querySelectorAll('#mode-seg button')) {
    btn.classList.toggle('active', btn.dataset.mode === m);
  }
  const hint = {
    auto: '官方 Pro 有效时优先官方，失效或失败自动回落本地。',
    official: '永远走官方翻译，本地配置不生效。',
    local: '永远走本地接口，不管官方 Pro 是否有效。',
  };
  $('mode-hint').textContent = hint[m] || '';
  window.__mode = m;
}

function toast(text, ok) {
  // 简单反馈：临时改 footer
  const f = $('foot-time');
  const old = f.textContent;
  f.textContent = (ok ? '✓ ' : '✗ ') + text;
  f.style.color = ok ? 'var(--green)' : 'var(--red)';
  setTimeout(() => { f.textContent = old; f.style.color = ''; }, 3000);
}

// ---------------- events ----------------

document.addEventListener('DOMContentLoaded', () => {
  for (const t of document.querySelectorAll('.tab')) {
    t.onclick = () => {
      document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
      document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === 'pane-' + t.dataset.tab));
    };
  }

  $('btn-refresh').onclick = () => call('refresh');
  $('btn-settings').onclick = () => {
    document.querySelector('.tab[data-tab="trans"]').click();
  };
  $('btn-reveal').onclick = () => call('openConfigDir');

  $('btn-fix').onclick = () => call('apply');
  $('btn-restore').onclick = () => call('revert');
  $('btn-restart').onclick = () => call('restart');

  for (const btn of document.querySelectorAll('#mode-seg button')) {
    btn.onclick = () => {
      setMode(btn.dataset.mode);
      call('saveConfig', {
        enabled: $('enabled').checked,
        mode: btn.dataset.mode,
        baseUrl: $('baseUrl').value.trim(),
        model: $('model').value.trim(),
      });
    };
  }

  $('btn-save').onclick = () => {
    const payload = {
      enabled: $('enabled').checked,
      mode: window.__mode || 'auto',
      baseUrl: $('baseUrl').value.trim(),
      model: $('model').value.trim(),
    };
    const key = $('apiKey').value.trim();
    if (key) payload.apiKey = key;
    call('saveConfig', payload);
  };

  for (const b of document.querySelectorAll('#net-seg button')) {
    b.onclick = () => call('setNetMode', { mode: b.dataset.net });
  }

  $('btn-test').onclick = () => call('test');
  $('btn-log').onclick = () => call('openLog');

  $('btn-reload-versions').onclick = () => {
    $('ver-list').innerHTML = '<div class="hint">加载中…</div>';
    call('listVersions');
  };
  $('btn-dl-cancel').onclick = () => { call('cancelDownload'); $('dl-msg').textContent = '正在取消…'; };
  $('btn-dl-open').onclick = () => { if (lastDownload) call('openUrl', { url: 'file://' + lastDownload }); };
  $('auto-patch').onchange = () => call('setAutoPatch', { enabled: $('auto-patch').checked });
  $('btn-check-update').onclick = () => call('checkUpdate');
  $('btn-install').onclick = () => call('installUpdate');
  $('btn-open-repo').onclick = () => call('openUrl', { url: 'https://gitee.com/lancemorii-git/muyu-plus' });

  $('btn-quit').onclick = () => call('quit');

  call('init');
  call('listVersions');
});
