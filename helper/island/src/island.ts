import { h } from './dom';
import { applySystemPrefs, onCovered, onCursorInside, onToggleIsland, setHitRect, setPlacement } from './host';
import { TABS } from './panes';
import type { Activity, OrbState, Store, Tab } from './store';

const APP_NAME = 'Muyu Plus';
const HOVER_OPEN_MS = 140;
const HOVER_CLOSE_MS = 500;
/** How long the cursor must rest on the tucked line, so reaching for a browser tab does not open it. */
const PEEK_MS = 150;
const LINE = { w: 96, h: 3 };
/** The line is thinner than the area that reacts to the cursor. */
const LINE_HIT = { w: 160, h: 5 };
/** Extra pixels around the island that still count as "on it", so its edge is easy to hit. */
const HIT_SLOP = 4;

const WAVE = 'M0 6 Q12.5 0 25 6 T50 6 T75 6 T100 6 T125 6 T150 6 T175 6 T200 6 V120 H0 Z';

function createOrb() {
  const orb = h('div', { className: 'orb', 'aria-hidden': 'true' });
  orb.innerHTML = `
    <span class="liquid">
      <svg viewBox="0 0 200 120" preserveAspectRatio="none"><path d="${WAVE}"/></svg>
      <svg viewBox="0 0 200 120" preserveAspectRatio="none"><path d="${WAVE}"/></svg>
    </span>
    <svg class="mark" viewBox="0 0 24 24"><path class="tick" d="M7 12.5l3.4 3.4L17 9"/><path class="bang" d="M12 7v6M12 16.6v.1"/></svg>`;
  return orb;
}

export function mountIsland(stage: HTMLElement, store: Store) {
  const orb = createOrb();
  const label = h('span', { className: 'label' });
  const detail = h('span', { className: 'detail num' });
  const main = h('button', { className: 'pill-main', 'aria-expanded': 'false', 'aria-controls': 'panel' }, label, detail);
  const action = h('button', { className: 'pill-action' });
  const pill = h('div', { className: 'pill' }, main, action);

  const title = h('b', {}, APP_NAME);
  const subtitle = h('span', { className: 'dim' });
  const marker = h('i', { className: 'marker' });
  const tabs = TABS.map((t) =>
    h('button', {
      role: 'tab',
      id: `tab-${t.id}`,
      'aria-controls': `pane-${t.id}`,
      onclick: () => store.set({ tab: t.id }),
    }, t.label),
  );
  const nav = h('div', { className: 'tabs', role: 'tablist', 'aria-label': '页面' }, marker, ...tabs);
  const panes = TABS.map((t) => {
    const pane = t.create(store);
    pane.el.id = `pane-${t.id}`;
    pane.el.setAttribute('role', 'tabpanel');
    pane.el.setAttribute('aria-labelledby', `tab-${t.id}`);
    return pane;
  });
  const panel = h(
    'section',
    { className: 'panel', id: 'panel', 'aria-label': APP_NAME },
    h('header', {}, h('div', { className: 'status' }, title, subtitle), nav),
    ...panes.map((p) => p.el),
  );
  const live = h('div', { className: 'sr-only', role: 'status' });
  const island = h('div', { className: 'island', 'data-expanded': 'false' }, h('div', { className: 'clip' }, pill, panel, orb));
  stage.append(island, live);

  // ---------------------------------------------------------------- content

  const resting = (): Activity => ({
    orb: 'calm',
    label: store.active?.name ?? APP_NAME,
    detail: store.median === null ? undefined : `${store.median} ms`,
  });

  let shownTab: Tab | null = null;
  let announced = '';
  let hover = false;
  let peek = false;
  let tucked = false;

  const hides = () => {
    const { hide } = store.settings;
    return hide === 'always' || (hide === 'covered' && store.covered);
  };

  function render() {
    const now = store.activity ?? resting();
    const { expanded } = store;
    const notable = !!store.activity && (store.activity.orb !== 'busy' || !!store.activity.action);
    tucked = hides() && !expanded && !peek && !notable;

    orb.dataset.state = now.orb satisfies OrbState;
    label.textContent = now.label;
    detail.textContent = now.detail ?? '';
    detail.hidden = !now.detail;
    action.textContent = now.action?.label ?? '';
    action.hidden = !now.action;
    action.onclick = now.action?.run ?? null;
    main.setAttribute('aria-expanded', String(expanded));

    subtitle.textContent = store.activity
      ? store.activity.label
      : store.connected
        ? (store.active?.name ?? '')
        : '未连接本地助手';

    const spoken = store.activity?.label ?? '';
    if (spoken !== announced) live.textContent = announced = spoken;

    TABS.forEach((t, i) => {
      const on = t.id === store.tab;
      tabs[i].setAttribute('aria-selected', String(on));
      tabs[i].tabIndex = on ? 0 : -1;
      panes[i].el.hidden = !on;
      panes[i].update?.();
      if (on && shownTab !== t.id) {
        marker.style.transform = `translateX(${tabs[i].offsetLeft}px)`;
        marker.style.width = `${tabs[i].offsetWidth}px`;
        shownTab = t.id;
      }
    });

    island.dataset.expanded = String(expanded);
    island.dataset.tucked = String(tucked);
    island.dataset.state = now.orb;
    pill.inert = expanded || tucked;
    panel.inert = !expanded;
    resize();
  }

  // ---------------------------------------------------------------- geometry

  let lastSize = '';

  function resize() {
    const source = store.expanded ? panel : pill;
    const w = tucked ? LINE.w : source.offsetWidth;
    const height = tucked ? LINE.h : source.offsetHeight;
    const key = [w, height, stage.dataset.shape, stage.clientWidth, hides(), tucked].join();
    if (!w || key === lastSize) return;
    lastSize = key;
    island.style.width = `${w}px`;
    island.style.height = `${height}px`;
    const top = parseFloat(getComputedStyle(stage).paddingTop);
    // The window is moved to the anchor by the shell; inside it the island is always centred.
    const left = (stage.clientWidth - w) / 2;
    if (tucked) return setHitRect((stage.clientWidth - LINE_HIT.w) / 2, 0, LINE_HIT.w, LINE_HIT.h, true);
    // Coming from the tucked line the cursor is at the very top, above a floating pill.
    const y = hides() ? 0 : Math.max(0, top - HIT_SLOP);
    setHitRect(left - HIT_SLOP, y, w + HIT_SLOP * 2, top + height + HIT_SLOP - y, false);
  }

  const observer = new ResizeObserver(resize);
  for (const el of [pill, panel, stage]) observer.observe(el);

  // ---------------------------------------------------------------- behaviour

  let hoverTimer = 0;

  const open = (viaKeyboard = false) => {
    store.set({ expanded: true });
    if (viaKeyboard) tabs.find((t) => t.tabIndex === 0)?.focus();
  };
  const close = () => {
    if (!store.expanded) return;
    peek = hover;
    const restoreFocus = panel.contains(document.activeElement);
    store.set({ expanded: false });
    if (restoreFocus) main.focus({ preventScroll: true });
  };

  // `detail` is 0 for clicks synthesised by Enter / Space.
  main.onclick = (e) => open(e.detail === 0);

  onCursorInside(island, (inside) => {
    hover = inside;
    island.dataset.hover = String(inside);
    clearTimeout(hoverTimer);
    const { openOnHover } = store.settings;
    if (inside && tucked) {
      hoverTimer = window.setTimeout(() => {
        peek = true;
        if (openOnHover) open();
        else render();
      }, PEEK_MS);
    } else if (inside && openOnHover && !store.expanded) {
      hoverTimer = window.setTimeout(open, HOVER_OPEN_MS);
    } else if (!inside) {
      hoverTimer = window.setTimeout(() => {
        peek = false;
        const typing = document.activeElement?.matches('textarea, select, input:not([type=radio], [type=checkbox])');
        const menuOpen = !!document.querySelector('.dropdown[data-open="true"]');
        if (openOnHover && !typing && !menuOpen) close();
        render();
      }, HOVER_CLOSE_MS);
    }
  });
  onCovered((covered) => covered !== store.covered && store.set({ covered }));
  onToggleIsland(() => {
    if (store.expanded) close();
    else open(true);
  });

  nav.onkeydown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    const next = (TABS.findIndex((t) => t.id === store.tab) + step + TABS.length) % TABS.length;
    store.set({ tab: TABS[next].id });
    tabs[next].focus();
  };
  document.addEventListener('keydown', (e) => e.key === 'Escape' && close());
  document.addEventListener('pointerdown', (e) => {
    const el = e.target as Element;
    if (!island.contains(el) && !el.closest('[data-keep-open]')) close();
  });
  window.addEventListener('blur', close);

  // ---------------------------------------------------------------- settings

  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const applySettings = () => {
    const { theme, shape, anchor, reduceMotion } = store.settings;
    const root = document.documentElement;
    root.dataset.theme = theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : theme;
    root.toggleAttribute('data-still', reduceMotion);
    stage.dataset.shape = shape;
    stage.dataset.anchor = anchor;
    setPlacement(store.settings);
    applySystemPrefs({ stopHelperOnQuit: store.settings.stopHelperOnQuit });
  };
  systemDark.addEventListener('change', applySettings);
  store.addEventListener('settings', applySettings);
  store.addEventListener('change', render);
  applySettings();
  render();
}
