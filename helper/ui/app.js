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
  if (r.toast) toast(r.toast, ok);
};

// ---------------- render ----------------

const PATCH_NAMES = ['kW', 'Pro', 'AW', '徽章', 'send', '翻译'];

function render(s) {
  // header
  $('sub').textContent = s.muyu.running ? `运行中 · pid ${s.muyu.pids[0] || ''}` : 'Muyu 未运行';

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

  $('btn-test').onclick = () => call('test');
  $('btn-log').onclick = () => call('openLog');

  $('btn-check-update').onclick = () => call('checkUpdate');
  $('btn-install').onclick = () => call('installUpdate');
  $('btn-open-repo').onclick = () => call('openUrl', { url: 'https://gitee.com/lancemorii-git/muyu-plus' });

  $('btn-quit').onclick = () => call('quit');

  call('init');
});
