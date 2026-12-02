'use strict';
/**
 * Alt+Tab, as on Windows: hold Alt, Tab
 * moves on (Shift+Tab back) as do the arrows, Alt coming up or Enter
 * chooses, Esc lets go. Hyprland's binds say each (hyprland.lua →
 * atmos-control → main.js), wherever the keyboard is. The keyboard never
 * moves: it stays with the window you're in until you choose. Alt+` in
 * Atmos's window holds the same one (task-view.js).
 *
 * What it lists: every window, on every workspace (another's marked: games
 * have a workspace of their own, and Alt+Tab from one must reach the rest),
 * and the minimised ones, most recently used first; Atmos's own window as
 * its open panels, the one showing first, and not at all with none open
 * (it's the desktop, which Windows doesn't list either: you, 9 October).
 *
 * Task View (Super+Tab, or a mouse button: hyprland.lua), as Windows'
 * Win+Tab: every window, on every workspace, as tiles that stay until one is
 * clicked (it comes to the front) or it's let go (Esc, the same key again).
 * It has the keyboard while it's open. The same list, the same window.
 *
 * The pure parts, tested on their own: the list, one hold, one Task View.
 */
const { MINIMISED, SHELL_TITLES, DESKTOP_TITLE } = require('./shell-windows.cjs');

const SHELL = new Set(Object.values(SHELL_TITLES));

/**
 * The entries for `windows` (the window model's list) and `panels` (the
 * desktop window's open panels: [{ id, label, icon, active, community }]):
 * [{ kind: 'panel', id, label, icon, community } | { kind: 'window', address, label, icon, minimised, community }].
 * `community`: a sandboxed extension's panel, or its panel's window (Core's
 * record of it: main.js _withIcons, the desktop page's registry), marked
 * on its tile (Q22); never a native app's window.
 */
/** A window's width over its height, within what a tile can show (a sliver of a window as wide as the screen, or as tall). */
function aspectOf(size) {
  if (!Array.isArray(size) || !(size[0] > 0) || !(size[1] > 0)) return null;
  return Math.round(Math.max(0.25, Math.min(4, size[0] / size[1])) * 1000) / 1000;
}

function switcherEntries({ windows = [], panels = [], selfPid, everywhere = false }) {
  const ours = window => window.kind === 'atmos' && window.pid === selfPid;
  const listed = windows.filter(window => window.mapped !== false && !(ours(window) && SHELL.has(window.title)));
  const byRecent = [...listed].sort((a, b) => (a.focusHistoryID ?? 99) - (b.focusHistoryID ?? 99));
  const current = byRecent.find(window => window.workspace?.name !== MINIMISED)?.workspace?.id;
  const entries = [];
  for (const window of byRecent) {
    const minimised = window.workspace?.name === MINIMISED;
    if (!everywhere && !minimised && window.workspace?.id !== current) continue;
    if (ours(window) && window.title === DESKTOP_TITLE) {
      const open = Array.isArray(panels) ? panels : [];
      // No panel open in it: it's the desktop, not an app, so not listed.
      for (const panel of [...open.filter(item => item.active), ...open.filter(item => !item.active)]) {
        entries.push({ kind: 'panel', id: panel.id, label: panel.label, icon: panel.icon || '', community: panel.community === true });
      }
      continue;
    }
    // Atmos's pop-ups and other windows of its own: not listed; a panel's window is an app's (step 5).
    if (window.kind !== 'native' && window.kind !== 'panel') continue;
    entries.push({
      kind: 'window', address: window.address, label: window.title || window.app || window.class || 'Window', icon: window.icon || null, minimised,
      // Its picture (window-previews.cjs) by this; its tile the window's shape.
      stableId: typeof window.stableId === 'string' ? window.stableId : null,
      ...(aspectOf(window.size) ? { aspect: aspectOf(window.size) } : {}),
      // An Atmos app's window: its icon is Atmos's own, monochrome (drawn in the text colour).
      mono: window.kind === 'panel',
      community: window.kind === 'panel' && window.community === true,
      // Task View says where each is when it isn't here.
      ...(everywhere && !minimised && window.workspace?.id !== current && Number.isInteger(window.workspace?.id) ? { workspace: window.workspace.id } : {}),
    });
  }
  return entries;
}

/**
 * What the switcher's window is sent of each entry (it draws them; addresses
 * and ids stay here): its kind, label, icon, whether that icon is Atmos's
 * monochrome one (drawn in the text colour), minimised, whether it's a
 * sandboxed extension's (its tile marked), Task View's workspace, and the
 * window's shape (its picture's tile).
 */
function shownEntries(entries) {
  return entries.map(entry => ({
    kind: entry.kind, label: String(entry.label || '').slice(0, 120), icon: typeof entry.icon === 'string' ? entry.icon : '', mono: entry.mono === true,
    minimised: entry.minimised === true, community: entry.community === true, ...(Number.isInteger(entry.workspace) ? { workspace: entry.workspace } : {}),
    ...(Number.isFinite(entry.aspect) ? { aspect: Math.max(0.25, Math.min(4, entry.aspect)) } : {}),
  }));
}

/**
 * One hold of Alt at a time. `list()` makes the entries as it opens;
 * `show({ entries, index })`, `hide()` and `choose(entry)` act. A hold left
 * open (Alt's release missed) lets go by itself after `idleMs`.
 */
function createSwitcher({ list, show, hide, choose, drop = () => {}, idleMs = 30000, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let entries = null; // open: the entries; closed: null
  let index = 0;
  let idle = null;

  const close = () => { entries = null; clearTimer(idle); idle = null; hide(); };
  const keepOpen = () => { clearTimer(idle); idle = setTimer(close, idleMs); idle?.unref?.(); };

  function step(by) {
    if (!entries) {
      entries = [...list()]; // its own: a tile closed takes it out (remove)
      if (!entries.length) { entries = null; return null; }
      // The first Tab: the one before the one you're in (or back from the end).
      index = by > 0 ? Math.min(1, entries.length - 1) : entries.length - 1;
    } else {
      index = (index + by + entries.length) % entries.length;
    }
    keepOpen();
    show({ entries, index });
    return entries[index];
  }

  return {
    next: () => step(1),
    previous: () => step(-1),
    /** Alt came up: the one chosen, if open. */
    commit() {
      if (!entries) return null;
      const chosen = entries[index];
      close();
      choose(chosen);
      return chosen;
    },
    /** One chosen with the mouse. */
    pick(at) {
      if (!entries || !Number.isInteger(at) || at < 0 || at >= entries.length) return null;
      index = at;
      return this.commit();
    },
    /**
     * One closed with the middle button (main.js closes it): out of the list, the rest still open with the same one
     * lit (the next, if it was that one), `drop({ at, entries, index })`; gone with the last. The one taken out.
     */
    remove(at) {
      if (!entries || !Number.isInteger(at) || at < 0 || at >= entries.length) return null;
      const [gone] = entries.splice(at, 1);
      if (!entries.length) { close(); return gone; }
      if (at < index) index -= 1;
      index = Math.min(index, entries.length - 1);
      keepOpen();
      drop({ at, entries, index });
      return gone;
    },
    cancel() { if (entries) close(); },
    state: () => (entries ? { entries, index } : null),
  };
}

/**
 * Task View: opened (shown with the keyboard), and then a tile picked (it
 * comes to the front: `choose`), or let go (`hide`, the keyboard back where
 * it was). The same key while open lets go.
 */
function createTaskView({ list, show, hide, choose, drop = () => {} }) {
  let entries = null;
  return {
    toggle() {
      if (entries) { entries = null; hide({ chosen: false }); return null; }
      entries = [...list()];
      show({ entries, index: 0 });
      return entries;
    },
    pick(at) {
      if (!entries || !Number.isInteger(at) || at < 0 || at >= entries.length) return null;
      const chosen = entries[at];
      entries = null;
      hide({ chosen: true });
      choose(chosen);
      return chosen;
    },
    /** One closed with the middle button: out of the list, `drop({ at, entries })`; let go with the last. The one taken out. */
    remove(at) {
      if (!entries || !Number.isInteger(at) || at < 0 || at >= entries.length) return null;
      const [gone] = entries.splice(at, 1);
      if (!entries.length) { entries = null; hide({ chosen: false }); return gone; }
      drop({ at, entries });
      return gone;
    },
    cancel() { if (entries) { entries = null; hide({ chosen: false }); } },
    isOpen: () => !!entries,
  };
}

module.exports = { switcherEntries, shownEntries, createSwitcher, createTaskView };
