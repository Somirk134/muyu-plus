import type { ProviderMode, Service } from './backend';
import { dropdown, h, segmented, toggle } from './dom';
import { inTauri, openStartupSettings, quit } from './host';
import type { HotkeyPreset } from './settings';
import { message, type Store, type Tab } from './store';

export interface Pane {
  el: HTMLElement;
  update?(): void;
}

const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });

function overview(store: Store): Pane {
  const clientCell = h('b');
  const patchCell = h('b');
  const accountCell = h('b');
  const patchRow = h('div', { className: 'patches', role: 'list', 'aria-label': '补丁状态' });
  const apply = h('button', { className: 'btn primary cta', onclick: () => void store.applyPatch() }, '一键解锁');
  const revert = h('button', { className: 'btn outline cta', onclick: () => void store.revertPatch() }, '一键恢复');
  const auto = toggle(true, (on) => void store.setAutoPatch(on));
  const autoLabel = h('label', { className: 'toggle-label' }, auto, h('span', {}, '自动修复'));

  const client = h('span', { className: 'client' });
  const restart = h('button', { className: 'btn', onclick: () => void store.restart() });
  const test = h('button', {
    className: 'btn',
    onclick: () => store.active && store.test(store.active).catch(() => {}),
  }, '测试连接');

  let patchSignature = '';

  return {
    el: h(
      'div',
      { className: 'pane' },
      h(
        'div',
        { className: 'status-grid' },
        h('div', { className: 'stat' }, h('span', {}, 'Muyu 客户端'), clientCell),
        h('div', { className: 'stat' }, h('span', {}, '补丁状态'), patchCell),
        h('div', { className: 'stat' }, h('span', {}, '账号'), accountCell),
      ),
      patchRow,
      h('div', { className: 'actions' }, apply, revert, autoLabel),
      h('div', { className: 'actions overview-foot' }, client, restart, h('span', { className: 'grow' }), test),
    ),
    update() {
      const { state } = store;

      // 状态区
      clientCell.textContent = store.stateText;
      clientCell.classList.toggle('bad', !!state && (!state.muyu.installed || !state.muyu.compatible));
      clientCell.title = state && !state.muyu.compatible
        ? `Muyu ${state.muyu.version} 未经验证（已验证：${state.muyu.supported.join(' / ')}）`
        : '';
      patchCell.textContent = state ? `${store.patched}/${store.totalPatches}` : '—';
      patchCell.classList.toggle('bad', !!state && !store.allPatched);
      patchCell.title = state ? state.patch.items.filter((i) => i.ok).map((i) => i.id).join(' / ') : '';
      accountCell.textContent = store.accountText;
      accountCell.classList.toggle('bad', !!state && !store.unlocked && !state.account.active);
      accountCell.title = state?.account.activeUntil
        ? (store.unlocked
            ? `补丁已永久解锁（真实账号到期：${state.account.activeUntil.slice(0, 10)}，剩 ${state.account.daysLeft} 天）`
            : `账号到期：${state.account.activeUntil.slice(0, 10)}`)
        : '';

      if (state) {
        const sig = state.patch.items.map((i) => `${i.id}:${i.ok ? 1 : 0}`).join('|');
        if (sig !== patchSignature) {
          patchSignature = sig;
          patchRow.replaceChildren(
            ...state.patch.items.map((it) =>
              h('span', { className: `patch ${it.ok ? 'on' : 'off'}`, title: it.ok ? `${it.id} 已生效` : `${it.id} 未生效`, role: 'listitem' }, it.id),
            ),
          );
        }
      }

      const busy = store.applying || store.reverting || store.muyu === 'restarting';
      const installed = !!state?.muyu.installed;
      apply.disabled = busy || !installed;
      apply.textContent = store.applying ? '正在解锁…' : '一键解锁';
      revert.disabled = busy || !installed;
      revert.textContent = store.reverting ? '正在还原…' : '一键恢复';
      auto.checked = state ? state.autoPatch !== false : false;
      auto.disabled = !state;

      client.dataset.state = store.muyu;
      client.textContent = `Muyu 客户端${{ running: '运行中', stopped: '未运行', restarting: '启动中' }[store.muyu]}`;
      restart.textContent = store.muyu === 'stopped' ? '启动' : '重启';
      restart.disabled = store.muyu === 'restarting';
      test.textContent = store.testing ? '测试中…' : '测试连接';
      test.disabled = store.testing || store.applying || store.reverting || !store.active?.baseUrl || !store.active?.model;
    },
  };
}

function translate(store: Store): Pane {
  const input = h('textarea', {
    rows: 3,
    spellcheck: false,
    'aria-label': '原文',
    placeholder: '输入或粘贴要翻译的内容',
  });
  const target = dropdown<'zh-Hans' | 'en' | 'ja' | 'ko'>(
    '目标语言',
    [
      { value: 'zh-Hans', label: '简体中文' },
      { value: 'en', label: 'English' },
      { value: 'ja', label: '日本語' },
      { value: 'ko', label: '한국어' },
    ],
    'zh-Hans',
    { compact: true },
  );
  const output = h('p', { className: 'output', 'aria-live': 'polite' }, '译文会显示在这里');
  output.dataset.empty = '';
  const copy = h('button', { className: 'btn quiet', disabled: true }, '复制译文');
  const go = h('button', { className: 'btn primary', title: 'Ctrl + Enter' }, '翻译');
  let running = false;

  copy.onclick = async () => {
    const done = await navigator.clipboard.writeText(output.textContent ?? '').then(() => true, () => false);
    copy.textContent = done ? '已复制' : '复制失败';
    setTimeout(() => (copy.textContent = '复制译文'), 1500);
  };

  const run = async () => {
    const text = input.value.trim();
    if (!text || running) return;
    running = true;
    go.disabled = copy.disabled = true;
    delete output.dataset.empty;
    delete output.dataset.bad;
    output.textContent = '…';
    try {
      output.textContent = await store.translate(text, target.value, (t) => (output.textContent = t));
      copy.disabled = false;
    } catch (e) {
      output.dataset.bad = '';
      output.textContent = `${message(e)}。检查「服务」里的地址与配置，再试一次。`;
    } finally {
      running = false;
      go.disabled = false;
    }
  };
  go.onclick = run;
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void run();
  };

  return {
    el: h(
      'div',
      { className: 'pane' },
      input,
      h('div', { className: 'bar' }, h('span', { className: 'dim' }, '翻译成'), target.el, go),
      output,
      h('div', { className: 'actions end' }, copy),
    ),
    update() {
      if (!store.expanded || store.tab !== 'translate') return;
      const pending = store.takePendingText();
      if (pending !== null) {
        input.value = pending;
        void run();
      }
    },
  };
}

function services(store: Store): Pane {
  const field = (label: string, props: Record<string, unknown>) => {
    const input = h('input', { spellcheck: false, autocomplete: 'off', ...props });
    return { input, row: h('label', { className: 'field' }, h('span', {}, label), input) };
  };
  const url = field('Base URL', { type: 'url', placeholder: 'https://api.deepseek.com/v1' });
  const key = field('API Key', { type: 'password', placeholder: 'sk-…' });
  const model = field('模型', { type: 'text', placeholder: 'deepseek-chat' });

  const presets: [string, string, string][] = [
    ['DeepSeek', 'https://api.deepseek.com/v1', 'deepseek-chat'],
    ['Ollama', 'http://127.0.0.1:11434/v1', 'qwen3:8b'],
    ['自定义', '', ''],
  ];
  const presetRow = h(
    'div',
    { className: 'presets' },
    ...presets.map(([name, u, m]) =>
      h('button', {
        className: 'btn quiet',
        onclick: () => {
          url.input.value = u;
          model.input.value = m;
          if (!u) url.input.focus();
        },
      }, name),
    ),
  );

  const modeSelect = dropdown<ProviderMode>(
    '翻译通道模式',
    [
      { value: 'auto', label: '自动', desc: '官方优先，失败回落本地' },
      { value: 'official', label: '仅官方', desc: '始终使用 Muyu 官方通道' },
      { value: 'local', label: '仅本地', desc: '始终走上方自定义网关' },
    ],
    'auto',
    { direction: 'up' },
  );
  const modeRow = h('div', { className: 'field' }, h('span', {}, '模式'), modeSelect.el);
  const modeHelp = h('p', { className: 'mode-help' }, '自动模式会先请求 Muyu 官方服务，仅在请求失败时回落到本地网关。测试连接只检查本地网关。');
  const enabledToggle = toggle(true, () => {});
  const enabledRow = h('label', { className: 'setting' }, h('span', {}, '启用翻译接管'), enabledToggle);

  const note = h('p', { className: 'service-note', role: 'status', hidden: true });
  const save = h('button', { className: 'btn primary' }, '保存');
  const test = h('button', { className: 'btn' }, '测试连接');
  const openDir = h('button', { className: 'btn quiet', onclick: () => void store.openConfigDir() }, '打开配置目录');
  const openLog = h('button', { className: 'btn quiet', onclick: () => void store.openLog() }, '打开日志');
  let shown = '';

  const draft = (): Service => ({
    ...(store.active ?? {
      id: 'provider', name: '翻译服务', baseUrl: '', model: '', apiKey: '',
      mode: 'auto', enabled: true, hasKey: false, maskedKey: '',
    }),
    baseUrl: url.input.value.trim(),
    apiKey: key.input.value.trim(),
    model: model.input.value.trim(),
    mode: modeSelect.value as ProviderMode,
    enabled: enabledToggle.checked,
  });
  const say = (text: string, bad = false) => {
    note.textContent = text;
    note.title = text;
    note.hidden = !text;
    note.classList.toggle('bad', bad);
  };
  const validateDraft = (d: Service, requireKey: boolean): string | null => {
    if (!d.baseUrl) return '请先填写 Base URL';
    try {
      const u = new URL(d.baseUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'Base URL 仅支持 http:// 或 https://';
    } catch {
      return 'Base URL 格式无效（需以 http:// 或 https:// 开头）';
    }
    if (!d.model) return '请先填写模型名称';
    if (requireKey && !d.apiKey && !d.hasKey) return '请先填写 API Key（本机服务可填任意值）';
    return null;
  };

  save.onclick = async () => {
    if (store.saving) return;
    const next = draft();
    const invalid = validateDraft(next, false);
    if (invalid) { say(invalid, true); return; }
    try {
      await store.saveService(next);
      key.input.value = '';
      say('已保存');
    } catch (e) {
      say(message(e), true);
    }
  };
  test.onclick = async () => {
    if (store.testing) return;
    const next = draft();
    const invalid = validateDraft(next, true);
    if (invalid) { say(invalid, true); return; }
    say('正在连接…');
    try {
      say(await store.test(next));
    } catch (e) {
      say(message(e), true);
    }
  };

  const formEl = h(
    'div',
    { className: 'pane' },
    presetRow,
    url.row,
    key.row,
    model.row,
    modeRow,
    modeHelp,
    enabledRow,
    h('div', { className: 'actions' }, save, test, h('span', { className: 'grow' }), openDir, openLog),
    note,
  );

  return {
    el: formEl,
    update() {
      save.disabled = store.saving;
      save.textContent = store.saving ? '保存中…' : '保存';
      test.disabled = store.testing;
      test.textContent = store.testing ? '测试中…' : '测试连接';

      const { active, state } = store;
      if (!active) return;
      const signature = JSON.stringify(state?.config ?? active);
      const editing = formEl.contains(document.activeElement) && document.activeElement?.matches('input');
      if (signature === shown || (shown && editing)) return;
      shown = signature;
      url.input.value = active.baseUrl;
      key.input.value = '';
      key.input.placeholder = active.hasKey ? `已保存 ${active.maskedKey}（留空不改）` : 'sk-…（本机服务可填任意值）';
      model.input.value = active.model;
      modeSelect.value = active.mode;
      enabledToggle.checked = active.enabled;
    },
  };
}

function settings(store: Store): Pane {
  const s = store.settings;
  let section: 'ui' | 'system' = 'ui';
  const row = (label: string, control: HTMLElement, wrap: 'label' | 'div' = 'div') =>
    h(wrap, { className: 'setting' }, h('span', {}, label), control);
  const flag = (
    label: string,
    key: 'openOnHover' | 'clipboardHint' | 'hideFullscreen' | 'followCursor' | 'reduceMotion' | 'silentStart' | 'launchMuyuOnStart' | 'stopHelperOnQuit',
  ) => row(label, toggle(s[key], (on) => store.setSettings({ [key]: on })), 'label');

  const uiGroup = h(
    'div',
    { className: 'settings-group' },
    row('外观', segmented('外观', [['system', '跟随系统'], ['dark', '深色'], ['light', '浅色']], s.theme, (theme) => store.setSettings({ theme }))),
    row('形态', segmented('形态', [['float', '悬浮'], ['notch', '刘海']], s.shape, (shape) => store.setSettings({ shape }))),
    row('贴边隐藏', segmented('贴边隐藏', [['always', '一直'], ['covered', '挡住窗口时'], ['never', '从不']], s.hide, (hide) => store.setSettings({ hide }))),
    row('位置', segmented('位置', [['left', '左'], ['center', '中'], ['right', '右']], s.anchor, (anchor) => store.setSettings({ anchor }))),
    flag('鼠标悬停时展开', 'openOnHover'),
    flag('复制外文后提示翻译', 'clipboardHint'),
    flag('全屏应用运行时隐藏', 'hideFullscreen'),
    flag('跟随鼠标所在的屏幕', 'followCursor'),
    flag('减少动画', 'reduceMotion'),
  );

  const autostartToggle = toggle(store.system.autostart, (on) => void store.setAutostart(on));
  const autostartNote = h('p', { className: 'setting-note bad', hidden: true });
  const hotkeySelect = dropdown<HotkeyPreset>(
    '全局唤出快捷键',
    [
      { value: 'off', label: '关闭' },
      { value: 'alt+space', label: 'Alt + Space' },
      { value: 'ctrl+alt+m', label: 'Ctrl + Alt + M' },
      { value: 'ctrl+shift+m', label: 'Ctrl + Shift + M' },
    ],
    store.settings.hotkey,
    {
      compact: true,
      direction: 'up',
      onChange: (next) => void store.setHotkey(next),
    },
  );
  const hotkeyNote = h('p', { className: 'setting-note', hidden: true });
  const openStartupBtn = h('button', { className: 'btn quiet', onclick: () => openStartupSettings() }, '打开启动项设置');
  const shortcutBtn = h('button', { className: 'btn quiet', onclick: () => void store.createShortcuts() }, '创建桌面快捷方式');
  const restartHelperBtn = h('button', { className: 'btn quiet', onclick: () => void store.restartHelper() }, '重启后台服务');
  const previewNote = h('p', { className: 'setting-note', hidden: inTauri }, '浏览器预览模式：系统启动项与全局快捷键需在桌面应用中生效');

  const systemGroup = h(
    'div',
    { className: 'settings-group', hidden: true },
    row('开机自动启动', autostartToggle, 'label'),
    autostartNote,
    flag('静默启动（不弹提示）', 'silentStart'),
    flag('启动时拉起 Muyu', 'launchMuyuOnStart'),
    flag('退出时停止后台服务', 'stopHelperOnQuit'),
    row('全局唤出快捷键', hotkeySelect.el),
    hotkeyNote,
    h('div', { className: 'actions sys-actions' }, openStartupBtn, shortcutBtn, restartHelperBtn),
    previewNote,
  );

  const subSwitch = segmented('设置分组', [['ui', '界面'], ['system', '系统']], section, (next) => {
    section = next;
    uiGroup.hidden = section !== 'ui';
    systemGroup.hidden = section !== 'system';
    if (section === 'system') void store.refreshSystem();
  });
  const footer = h('span', { className: 'dim' });
  const updateBtn = h('button', {
    className: 'btn quiet',
    onclick: () => void (store.update?.hasUpdate ? store.installUpdate() : store.checkUpdate()),
  }, '检查更新');

  return {
    el: h(
      'div',
      { className: 'pane tight' },
      h('div', { className: 'settings-switch' }, subSwitch),
      uiGroup,
      systemGroup,
      h(
        'div',
        { className: 'actions foot' },
        footer,
        updateBtn,
        inTauri && h('button', { className: 'btn quiet', onclick: quit }, '退出'),
      ),
    ),
    update() {
      const sys = store.system;
      autostartToggle.checked = sys.autostart;
      autostartToggle.disabled = !inTauri || store.systemBusy;
      autostartNote.hidden = !sys.autostartBlockedByOs;
      autostartNote.textContent = '已在 Windows 任务管理器中禁用，重新开启可恢复';

      hotkeySelect.value = store.settings.hotkey;
      hotkeySelect.disabled = !inTauri;
      if (sys.hotkeyError) {
        hotkeyNote.hidden = false;
        hotkeyNote.className = 'setting-note bad';
        hotkeyNote.textContent = sys.hotkeyError;
      } else if (sys.hotkeyActive && store.settings.hotkey !== 'off') {
        hotkeyNote.hidden = false;
        hotkeyNote.className = 'setting-note';
        hotkeyNote.textContent = '已注册，按快捷键可随时展开或收起灵动岛';
      } else {
        hotkeyNote.hidden = true;
      }

      openStartupBtn.disabled = !inTauri;
      shortcutBtn.disabled = !inTauri || store.systemBusy;
      shortcutBtn.textContent = sys.shortcutsExist ? '修复快捷方式' : '创建桌面快捷方式';
      restartHelperBtn.disabled = !inTauri || store.systemBusy;

      const u = store.update;
      if (store.updateInstalling) {
        updateBtn.textContent = '正在更新…';
        updateBtn.disabled = true;
      } else if (store.updateChecking) {
        updateBtn.textContent = '检查中…';
        updateBtn.disabled = true;
      } else if (u?.hasUpdate) {
        updateBtn.textContent = `更新到 v${u.latest}`;
        updateBtn.disabled = false;
      } else {
        updateBtn.textContent = '检查更新';
        updateBtn.disabled = !store.connected;
      }
      updateBtn.classList.toggle('primary', !!u?.hasUpdate && !store.updateInstalling && !store.updateChecking);
      updateBtn.title = u?.notes || store.updateError || '从 GitHub Releases 检查更新';

      footer.textContent = store.connected
        ? `muyu-plus v${store.state?.self.version ?? '—'} · 已连接本地助手`
        : '未连接本地助手（请重启 Muyu Plus）';
      footer.classList.toggle('bad', !store.connected);
      footer.title = store.updateError || '';
    },
  };
}

function logs(store: Store): Pane {
  let filter: 'all' | 'ok' | 'bad' = 'all';
  let lastSig = '';
  let lastTabOpen = false;
  const stats = h('span', { className: 'dim log-stats' });
  const list = h('ul', { className: 'calls log-list' });
  const clearBtn = h('button', {
    className: 'btn quiet',
    onclick: () => void store.clearLog(),
  }, '清空');
  const openBtn = h('button', {
    className: 'btn quiet',
    onclick: () => void store.openLog(),
  }, '打开文件');

  const filterSeg = segmented('日志筛选', [['all', '全部'], ['ok', '成功'], ['bad', '失败']], filter, (next) => {
    filter = next;
    lastSig = '';
    renderList();
  });

  const renderList = () => {
    const all = store.calls;
    const okCount = all.filter((c) => c.ok).length;
    const badCount = all.length - okCount;
    const filtered = filter === 'all' ? all : filter === 'ok' ? all.filter((c) => c.ok) : all.filter((c) => !c.ok);
    stats.textContent = all.length ? `共 ${all.length} 条 · 成功 ${okCount} · 失败 ${badCount}` : '暂无调用记录';
    clearBtn.disabled = all.length === 0;

    list.replaceChildren(
      ...(filtered.length
        ? filtered.map((c) =>
            h(
              'li',
              {
                className: c.ok ? 'log-row' : 'log-row is-bad',
                title: `${time.format(c.at)}  ${c.ok ? `${c.ms} ms` : '失败'}\n${c.result}\n${c.source}\n（点击复制）`,
                onclick: async () => {
                  const text = `${c.result}\n${c.source}`;
                  const copied = await navigator.clipboard.writeText(text).then(() => true, () => false);
                  if (copied) store.show({ orb: 'calm', label: '已复制该条日志' }, 1400);
                },
              },
              h('time', {}, time.format(c.at)),
              h('span', { className: 'pair' }, h('b', {}, c.result), h('span', {}, c.source)),
              h('span', { className: c.ok ? 'num' : 'num bad' }, c.ok ? `${c.ms} ms` : '失败'),
            ),
          )
        : [
            h(
              'li',
              { className: 'empty' },
              filter === 'bad' ? '没有失败记录' : filter === 'ok' ? '没有成功记录' : '在「翻译」页翻译或点击「测试连接」后，这里会记录每次调用',
            ),
          ]),
    );
  };

  return {
    el: h(
      'div',
      { className: 'pane' },
      h('div', { className: 'actions log-bar' }, filterSeg, h('span', { className: 'grow' }), clearBtn, openBtn),
      stats,
      list,
    ),
    update() {
      const isOpen = store.expanded && store.tab === 'logs';
      if (isOpen && !lastTabOpen) void store.refreshCalls();
      lastTabOpen = isOpen;
      const sig = `${filter}|${store.calls.length}|${store.calls[0]?.at ?? 0}|${store.calls[0]?.ok ?? ''}`;
      if (sig === lastSig) return;
      lastSig = sig;
      renderList();
    },
  };
}

export const TABS: { id: Tab; label: string; create(store: Store): Pane }[] = [
  { id: 'overview', label: '概览', create: overview },
  { id: 'translate', label: '翻译', create: translate },
  { id: 'services', label: '服务', create: services },
  { id: 'logs', label: '日志', create: logs },
  { id: 'settings', label: '设置', create: settings },
];
