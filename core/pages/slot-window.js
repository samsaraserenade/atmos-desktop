/**
 * A taskbar slot's small panel (slot.html): the plugin's popup.js in its
 * frame, as wide as it asked and as tall as what it draws. The main process
 * lists that plugin alone, and closes this page with the flyout.
 */
import { followLook } from './look.js';

const asked = new URLSearchParams(location.search);
followLook();
const [{ mountSlotPopup }, { listInstalledPlugins, listInstalledServices }] = await Promise.all([
  import('../plugins/plugin-frame-host.js'), import('../plugins/plugin-list.js'),
]);
mountSlotPopup({
  plugins: await listInstalledPlugins(), services: await listInstalledServices(),
  ref: asked.get('ext'), captured: asked.get('captured') === '1', container: document.body,
  onSize: height => { void window.atmosCore?.slotPopup?.size(height); },
});
