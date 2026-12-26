import './preview.css';
import { SAMPLE_TEXT } from './backend';
import { h } from './dom';
import type { Store } from './store';

/** Browser-only quick actions (npm run dev); the desktop shell hides this bar. */
export function mountPreview(store: Store) {
  document.body.classList.add('preview');
  document.body.append(
    h(
      'div',
      { className: 'demo', 'data-keep-open': '' },
      h('span', {}, '操作'),
      h('button', { onclick: () => void store.translate(SAMPLE_TEXT, 'zh-Hans', () => {}).catch(() => {}) }, '翻译示例'),
      h('button', { onclick: () => void store.applyPatch() }, '一键解锁'),
      h('button', { onclick: () => void store.revertPatch() }, '一键恢复'),
      h('button', { onclick: () => store.set({ covered: !store.covered }) }, '窗口盖住 / 移开'),
      h('button', { onclick: () => void store.restart() }, '重启 Muyu'),
    ),
  );
}
