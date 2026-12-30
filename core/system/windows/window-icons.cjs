'use strict';
/**
 * The window list as the pages get it (windows:list, windows:changed): each
 * icon (a data: URL, up to 256 KB: desktop-entries.cjs) by an id, sent once.
 * A title or the focus changing was every icon again to every shell window;
 * now it's the icons that list has that weren't sent before. `all`: every
 * icon the list has (a page just started asks so). The preload puts them
 * back on each window (preload.js windows), so the pages see `icon` as ever.
 *
 *   createWindowIcons() → forPages(list, { all }) → { list: [{ ...window, iconId }], icons: { id: icon } }
 */
const MAX_ICONS = 500;

function createWindowIcons({ maxIcons = MAX_ICONS } = {}) {
  let ids = new Map(); // icon -> id
  let sent = new Set();
  let made = 0;
  let round = 0;
  return function forPages(list, { all = false } = {}) {
    // Never more than maxIcons known: past it, all forgotten and new ids made (the pages' copies then go unused).
    if (ids.size >= maxIcons) { ids = new Map(); sent = new Set(); round += 1; }
    const icons = {};
    const entries = (Array.isArray(list) ? list : []).map(window => {
      if (!window || typeof window.icon !== 'string' || !window.icon) return window;
      let id = ids.get(window.icon);
      if (!id) { made += 1; id = `${round}.${made}`; ids.set(window.icon, id); }
      if (all || !sent.has(id)) { icons[id] = window.icon; sent.add(id); }
      const { icon: _icon, ...rest } = window;
      return { ...rest, iconId: id };
    });
    return { list: entries, icons };
  };
}

module.exports = { createWindowIcons };
