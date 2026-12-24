/**
 * The desktop's right-click menu, in the Atmos session (15 Nov: "could you add more controls to the right click ctx
 * menu when u right click the desktop"). It had the wallpaper and Settings; these are the desktop's own controls,
 * each with the key that does the same, in groups:
 *
 *   Show all windows   Super+A         every window of the canvas in view (zoomed out as far as that takes)
 *   Workspaces         Super+Tab
 *   Show desktop       Super+D         the windows put away; again, back
 *   Snap to grid       On, when it is   at the size Settings → Desktop last had
 *   ─
 *   Wallpaper…                         (the wallpaper's own: system/wallpaper/boot.js)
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
  workspaces: svg('<rect x="2" y="6" width="9" height="12" rx="1"/><rect x="13" y="6" width="9" height="12" rx="1"/>'),
  grid: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>'),
  desktop: svg('<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>'),
};

/** The items, in order; `core` is the page's bridge to the main process (window.atmosCore). */
export function desktopMenuItems(core) {
  const ask = word => () => core.desktopDo(word);
  let snapping = false; // Settings changes it too: read as the menu opens
  return [
    ['desktop.fit', { order: -300, label: 'Show all windows', keys: 'Super+A', icon: ICONS.fit, run: ask('fit') }],
    ['desktop.workspaces', { order: -290, label: 'Workspaces', keys: 'Super+Tab', icon: ICONS.workspaces, run: ask('workspaces') }],
    ['desktop.show', { order: -280, label: 'Show desktop', keys: 'Super+D', icon: ICONS.desktop, run: ask('show-desktop') }],
    ['desktop.grid', { order: -270, label: 'Snap to grid', icon: ICONS.grid, get keys() { return snapping ? 'On' : ''; },
      refresh: async () => { snapping = (await core.desktopDo('grid')) === true; }, run: () => core.desktopDo(snapping ? 'grid-off' : 'grid-on') }],
    ['desktop.sep-windows', { order: -200, type: 'separator' }],
    // Then the wallpaper's row, at -100, and Settings.
  ];
}

export async function startDesktopMenu({ core = globalThis.atmosCore, register = registerContextMenuItem } = {}) {
  if (typeof core?.desktopDo !== 'function') return () => {};
  let available = false;
  try { available = (await core.desktopDo('available')) === true; } catch { available = false; }
  if (!available) return () => {};
  const undo = desktopMenuItems(core).map(([id, def]) => register(id, def));
  return () => { for (const remove of undo) remove(); };
}
