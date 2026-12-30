'use strict';
/**
 * Whether anyone can see the wallpaper (a video one is paused while nobody
 * can), in the Atmos session on Hyprland, from the window model
 * (windows.cjs) and what Atmos knows besides:
 *
 *   - the screen is locked (atmos-lock says so; Atmos looks again until
 *     the locker has gone);
 *   - a fullscreen window has the keyboard (a game, a video: the taskbar
 *     goes away for it too);
 *   - another workspace is shown (Atmos's desktop window isn't on it);
 *   - a window covers the whole work area (maximised, or as big): the
 *     wallpaper shows only blurred under the taskbar's glass
 *     then, and a still frame there looks the same.
 *
 * Returns why it's hidden, in words, or null when it can be seen.
 */

const MINIMISED = 'special:atmos-minimised';

function wallpaperHidden({ list = [], active = null, desktopTitle = 'ATMOS', selfPid = null, area = null, locked = false } = {}) {
  if (locked) return 'the screen is locked';
  const windows = Array.isArray(list) ? list : [];
  const ours = window => window?.kind === 'atmos' && (selfPid === null || window.pid === selfPid);
  const desktop = windows.find(window => ours(window) && window.title === desktopTitle) || null;
  // The one with the keyboard on another screen covers nothing here.
  const chosen = windows.find(window => window.address === active) || null;
  const focused = chosen && desktop && Number.isInteger(chosen.monitor) && Number.isInteger(desktop.monitor) && chosen.monitor !== desktop.monitor ? null : chosen;
  if (focused && focused.fullscreen === 2 && !ours(focused)) return `a fullscreen window has the keyboard (${String(focused.class || '?').slice(0, 40)})`;
  // The workspace on screen is the focused window's; with none, the desktop's own.
  const shown = focused?.workspace?.id ?? desktop?.workspace?.id ?? null;
  if (desktop && shown !== null && desktop.workspace?.id !== shown && focused?.workspace?.name !== MINIMISED) return `workspace ${shown} is shown`;
  if (area && area.width > 0 && area.height > 0) {
    for (const window of windows) {
      if (ours(window) && (window.title === desktopTitle || !window.title)) continue;
      if (window.kind === 'atmos') continue; // the shell's own windows (taskbar, overlays)
      if (window.workspace?.name === MINIMISED || window.workspace?.id !== (desktop?.workspace?.id ?? shown) || window.hidden === true || window.mapped === false) continue;
      const [x, y] = Array.isArray(window.at) ? window.at : [NaN, NaN];
      const [width, height] = Array.isArray(window.size) ? window.size : [NaN, NaN];
      if (![x, y, width, height].every(Number.isFinite)) continue;
      const covers = x <= area.x + 1 && y <= area.y + 1 && x + width >= area.x + area.width - 1 && y + height >= area.y + area.height - 1;
      if (covers) return `covered by "${String(window.title || window.class || '?').slice(0, 60)}"`;
    }
  }
  return null;
}

module.exports = { wallpaperHidden };
