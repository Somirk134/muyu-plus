type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Tiny element builder. Text always goes through text nodes, so user content is never parsed as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value as EventListener);
    else if (key in el && !key.includes('-')) Object.assign(el, { [key]: value });
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

export function segmented<T extends string>(
  label: string,
  options: [T, string][],
  value: T,
  onChange: (value: T) => void,
) {
  const name = `seg-${label}`;
  return h(
    'div',
    { className: 'seg', role: 'radiogroup', 'aria-label': label },
    ...options.map(([v, text]) =>
      h(
        'label',
        {},
        h('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => onChange(v) }),
        h('span', {}, text),
      ),
    ),
  );
}

export function toggle(checked: boolean, onChange: (on: boolean) => void) {
  const input = h('input', { type: 'checkbox', role: 'switch', className: 'switch', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return input;
}

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  desc?: string;
}

export interface DropdownHandle<T extends string> {
  el: HTMLElement;
  value: T;
  disabled: boolean;
}

function svgIcon(path: string, className: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  svg.append(p);
  return svg;
}

/** Custom styled listbox dropdown matching the island's visual language (replaces raw native <select>). */
export function dropdown<T extends string>(
  label: string,
  options: SelectOption<T>[],
  initial: T,
  opts: {
    compact?: boolean;
    direction?: 'down' | 'up';
    onChange?: (value: T) => void;
  } = {},
): DropdownHandle<T> {
  let current: T = options.some((o) => o.value === initial) ? initial : options[0].value;
  let open = false;
  let activeIdx = Math.max(0, options.findIndex((o) => o.value === current));
  let isDisabled = false;

  const valueLabel = h('span', { className: 'dd-label' });
  const valueDesc = h('span', { className: 'dd-desc', hidden: true });
  const chevron = svgIcon('M4.5 6.25L8 9.75l3.5-3.5', 'dd-chevron');
  const trigger = h(
    'button',
    {
      type: 'button',
      className: 'dd-trigger',
      'aria-label': label,
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
    },
    h('span', { className: 'dd-value' }, valueLabel, valueDesc),
    chevron,
  );

  const items = options.map((opt, idx) => {
    const check = svgIcon('M3.5 8.5l2.8 2.8L12.5 5', 'dd-check');
    const item = h(
      'button',
      {
        type: 'button',
        role: 'option',
        className: opt.desc ? 'dd-item has-desc' : 'dd-item',
        'aria-selected': 'false',
        tabIndex: -1,
        onclick: () => {
          selectValue(opt.value, true);
          close(true);
        },
        onpointerenter: () => setActive(idx),
      },
      h('span', { className: 'dd-item-text' }, h('b', {}, opt.label), opt.desc && h('span', {}, opt.desc)),
      check,
    );
    return item;
  });

  const menu = h('div', { className: 'dd-menu', role: 'listbox', 'aria-label': label }, ...items);
  menu.hidden = true;

  const root = h(
    'div',
    {
      className: opts.compact ? 'dropdown compact' : 'dropdown',
      'data-open': 'false',
      'data-dir': opts.direction ?? 'down',
    },
    trigger,
    menu,
  );

  function setActive(idx: number) {
    activeIdx = (idx + options.length) % options.length;
    items.forEach((el, i) => el.classList.toggle('active', i === activeIdx));
  }

  function sync() {
    const chosen = options.find((o) => o.value === current) ?? options[0];
    valueLabel.textContent = chosen.label;
    if (chosen.desc) {
      valueDesc.textContent = chosen.desc;
      valueDesc.hidden = false;
    } else {
      valueDesc.textContent = '';
      valueDesc.hidden = true;
    }
    items.forEach((el, i) => el.setAttribute('aria-selected', String(options[i].value === current)));
  }

  function selectValue(next: T, emit: boolean) {
    if (!options.some((o) => o.value === next)) return;
    const changed = next !== current;
    current = next;
    sync();
    if (emit && changed) opts.onChange?.(current);
  }

  function close(restoreFocus = false) {
    if (!open) return;
    open = false;
    root.dataset.open = 'false';
    trigger.setAttribute('aria-expanded', 'false');
    menu.hidden = true;
    if (restoreFocus) trigger.focus({ preventScroll: true });
  }

  function show() {
    if (open || isDisabled) return;
    // Close any other open dropdown first.
    document.dispatchEvent(new CustomEvent('muyu-dd-open', { detail: root }));
    open = true;
    menu.hidden = false;
    root.dataset.open = 'true';
    trigger.setAttribute('aria-expanded', 'true');
    setActive(Math.max(0, options.findIndex((o) => o.value === current)));
    items[activeIdx]?.focus({ preventScroll: true });
  }

  trigger.onclick = () => (open ? close(false) : show());
  trigger.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      show();
    }
  };
  menu.onkeydown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(activeIdx + 1);
      items[activeIdx]?.focus({ preventScroll: true });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(activeIdx - 1);
      items[activeIdx]?.focus({ preventScroll: true });
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
      items[activeIdx]?.focus({ preventScroll: true });
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(options.length - 1);
      items[activeIdx]?.focus({ preventScroll: true });
    } else if (e.key === 'Tab') {
      close(false);
    }
  };

  document.addEventListener(
    'keydown',
    (e) => {
      if (open && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(true);
      }
    },
    true,
  );
  document.addEventListener('pointerdown', (e) => {
    if (open && !root.contains(e.target as Node)) close(false);
  });
  document.addEventListener('muyu-dd-open', (e) => {
    if (open && (e as CustomEvent).detail !== root) close(false);
  });
  window.addEventListener('blur', () => close(false));

  sync();

  return {
    el: root,
    get value() {
      return current;
    },
    set value(v: T) {
      selectValue(v, false);
    },
    get disabled() {
      return isDisabled;
    },
    set disabled(b: boolean) {
      isDisabled = b;
      trigger.disabled = b;
      if (b) close(false);
    },
  };
}
