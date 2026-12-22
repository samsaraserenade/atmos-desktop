/**
 * A taskbar slot's small panel (slot.html): the extension's popup.js in its
 * frame, as wide as it asked and as tall as what it draws. The main process
 * lists that extension alone, and closes this page with the flyout.
 */
import { followLook } from '../shell/look.js';

followLook();
const [{ mountSlotPopup }, { listInstalledPlugins, listInstalledServices }] = await Promise.all([
  import('../core/extension-frame-host.js'), import('../core/extension-list.js'),
]);
mountSlotPopup({
  plugins: await listInstalledPlugins(), services: await listInstalledServices(),
  ref: new URLSearchParams(location.search).get('ext'), container: document.body,
  onSize: height => { void window.atmosCore?.slotPopup?.size(height); },
});
