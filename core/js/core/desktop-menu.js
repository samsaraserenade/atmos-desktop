/**
 * The desktop's right-click menu, in the Atmos session (15 Nov: "could you add more controls to the right click ctx
 * menu when u right click the desktop"). It had Set Wallpaper… and Settings; these are the desktop's own controls,
 * each with the key that does the same, in groups:
 *
 *   Show all windows   Super+A         every window of the canvas in view (zoomed out as far as that takes)
 *   Task View          Super+Tab
 *   Show desktop       Super+D         the windows put away; again, back
 *   ─
 *   Set Wallpaper…, Next wallpaper     (the wallpaper's own: system/wallpaper/boot.js)
 *   ─
 *   Screenshot         Super+Shift+S   an area or a window
 *   Lock               Super+L
 *   ─
 *   Settings                           (index.html)
 *
 * Only where the main process says it is the session (desktop:do "available"): elsewhere none of them could do
 * anything, and the menu stays as it was.
 *
 *   startDesktopMenu({ core, register }) → Promise<stop()>
 */
import { registerContextMenuItem } from './context-menu-registry.js';

const svg = body => `<svg class="ctx-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const ICONS = {
  fit: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="9" y="9" width="6" height="6" rx="1"/>'),
  taskView: svg('<rect x="3" y="4" width="8" height="7" rx="1"/><rect x="13" y="4" width="8" height="7" rx="1"/><rect x="3" y="13" width="8" height="7" rx="1"/><rect x="13" y="13" width="8" height="7" rx="1"/>'),
  desktop: svg('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>'),
  screenshot: svg('<path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2"/><circle cx="12" cy="12" r="2.5"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>'),
};

/** The items, in order; `core` is the page's bridge to the main process (window.atmosCore). */
export function desktopMenuItems(core) {
  const ask = word => () => core.desktopDo(word);
  const items = [
    ['desktop.fit', { order: -300, label: 'Show all windows', keys: 'Super+A', icon: ICONS.fit, run: ask('fit') }],
    ['desktop.task-view', { order: -290, label: 'Task View', keys: 'Super+Tab', icon: ICONS.taskView, run: ask('task-view') }],
    ['desktop.show', { order: -280, label: 'Show desktop', keys: 'Super+D', icon: ICONS.desktop, run: ask('show-desktop') }],
    ['desktop.sep-windows', { order: -200, type: 'separator' }],
    // The wallpaper's rows are at -100 and -90.
    ['desktop.sep-wallpaper', { order: -50, type: 'separator' }],
  ];
  if (typeof core.snip?.run === 'function') {
    items.push(['desktop.screenshot', { order: -40, label: 'Screenshot', keys: 'Super+Shift+S', icon: ICONS.screenshot, run: () => core.snip.run('region') }]);
  }
  if (typeof core.power === 'function') {
    items.push(['desktop.lock', { order: -30, label: 'Lock', keys: 'Super+L', icon: ICONS.lock, run: () => core.power('lock') }]);
  }
  items.push(['desktop.sep-settings', { order: 1000, type: 'separator' }]);
  return items;
}

export async function startDesktopMenu({ core = globalThis.atmosCore, register = registerContextMenuItem } = {}) {
  if (typeof core?.desktopDo !== 'function') return () => {};
  let available = false;
  try { available = (await core.desktopDo('available')) === true; } catch { available = false; }
  if (!available) return () => {};
  const undo = desktopMenuItems(core).map(([id, def]) => register(id, def));
  return () => { for (const remove of undo) remove(); };
}
