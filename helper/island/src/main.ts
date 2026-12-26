import { realBackend } from './backend';
import { inTauri, onClipboardText } from './host';
import { mountIsland } from './island';
import { Store } from './store';

const store = new Store(realBackend);
const stage = document.getElementById('stage')!;

await Promise.all([store.load(), store.refreshSystem()]);
mountIsland(stage, store);
store.startPolling();
onClipboardText((text) => store.onClipboard(text));
if (store.settings.hotkey !== 'off') void store.setHotkey(store.settings.hotkey, true);
if (store.connected && store.settings.launchMuyuOnStart && store.muyu === 'stopped') {
  void store.restart();
}
if (
  store.connected &&
  store.settings.hide === 'always' &&
  !store.activity &&
  !store.settings.silentStart &&
  !store.system.startedAtLogin
) {
  store.show({ orb: 'calm', label: '鼠标移到屏幕顶边中间，就能叫我出来' }, 3500);
}
if (!inTauri) (await import('./preview')).mountPreview(store);
