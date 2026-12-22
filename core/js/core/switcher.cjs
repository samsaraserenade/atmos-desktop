'use strict';
/**
 * Alt+Tab, as on Windows: hold Alt, Tab
 * moves on (Shift+Tab back) as do the arrows, Alt coming up or Enter
 * chooses, Esc lets go. Hyprland's binds say each (hyprland.lua →
 * atmos-control → main.js), wherever the keyboard is. The keyboard never
 * moves: it stays with the window you're in until you choose. Alt+` in
 * Atmos's window holds the same one (window-keys.js).
 *
 * What it lists: every window, on every workspace (another's marked: games
 * have a workspace of their own, and Alt+Tab from one must reach the rest),
 * and the minimised ones, most recently used first; Atmos's own window as
 * its open panels, the one showing first, and not at all with none open
 * (it's the desktop, which Windows doesn't list either: you, 9 October).
 *
 * The workspaces (Super+Tab, or a mouse button: hyprland.lua; 4 Dec, in
 * place of Task View's every window as tiles: "super tab should show the
 * workspaces"): each workspace as a small picture of the screen, its windows
 * where they are, open until one is clicked (you go there) or it's let go
 * (Esc, the same key again). It has the keyboard while it's open. The same
 * window as Alt+Tab's.
 *
 * The pure parts, tested on their own: the lists, one hold, one workspaces view.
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
      // Alt+Tab says where each is when it isn't here (every workspace's, so a game's reaches the rest).
      ...(everywhere && !minimised && window.workspace?.id !== current && Number.isInteger(window.workspace?.id) ? { workspace: window.workspace.id } : {}),
    });
  }
  return entries;
}

/**
 * What the switcher's window is sent of each entry (it draws them; addresses
 * and ids stay here): its kind, label, icon, whether that icon is Atmos's
 * monochrome one (drawn in the text colour), minimised, whether it's a
 * sandboxed extension's (its tile marked), its workspace when it isn't this one, and the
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
 * open (Alt's release missed) lets go by itself after `idleMs`. Opened to stay (`open`: a mouse button of yours,
 * nothing held), it waits for you: `show` says `stays`, and `hide({ giveBack })` whether the keyboard it took goes back.
 */
function createSwitcher({ list, show, hide, choose, drop = () => {}, idleMs = 30000, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let entries = null; // open: the entries; closed: null
  let index = 0;
  let idle = null;
  let stays = false;      // opened to stay
  let hasKeyboard = false; // it was, at some point in this opening

  const close = ({ chosen = false } = {}) => {
    const giveBack = hasKeyboard && !chosen;
    entries = null; stays = false; hasKeyboard = false;
    clearTimer(idle); idle = null;
    hide({ giveBack });
  };
  const keepOpen = () => { clearTimer(idle); idle = stays ? null : setTimer(() => close(), idleMs); idle?.unref?.(); };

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
    show({ entries, index, stays });
    return entries[index];
  }

  return {
    // Alt+Tab, held from now on even if it was opened to stay: Alt coming up chooses.
    next: () => { stays = false; return step(1); },
    previous: () => { stays = false; return step(-1); },
    /** An arrow while it's open: held or not, as it was. */
    move: by => (entries ? step(by) : null),
    /** Opened to stay, the window before the one you're in lit; open already: let go. */
    open() {
      if (entries) { close(); return null; }
      stays = true; hasKeyboard = true;
      const lit = step(1);
      if (!entries) stays = hasKeyboard = false;
      return lit;
    },
    /** Alt came up: the one chosen, if open. */
    commit() {
      if (!entries) return null;
      const chosen = entries[index];
      close({ chosen: true });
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

/** Shown always, empty or not: Atmos's own (Super+1) and the second (Super+2). Any other only with a window on it. */
const ALWAYS = [1, 2];
const GAMES = 3;
const NAMES = { [GAMES]: 'Games' };

/**
 * The workspaces view's entries: [{ id, label, current, windows: [{ stableId, label, icon, mono, x, y, w, h }] }], in
 * order of their numbers, and the desktop's picture (`backdrop`: Atmos's desktop window, the wallpaper and what's on it,
 * the same behind every workspace). Each window's place is a share of the screen (`screen`: { x, y, width, height }, in
 * the compositor's points), so the page draws it at any size; one partly off the screen (the canvas) is cut there, one
 * wholly off it is left out. Bottom first, so the most recently used is drawn on top. Minimised windows, Atmos's own
 * shell windows and pop-ups, and the hidden workspaces (named, special) aren't shown.
 */
function workspaceEntries({ windows = [], selfPid, current = null, screen }) {
  const ours = window => window.kind === 'atmos' && window.pid === selfPid;
  const backdrop = windows.find(window => ours(window) && window.title === DESKTOP_TITLE)?.stableId;
  const ids = new Set(ALWAYS);
  if (Number.isInteger(current) && current > 0) ids.add(current);
  const shown = windows.filter(window => window.mapped !== false && (window.kind === 'native' || window.kind === 'panel') && Number.isInteger(window.workspace?.id) && window.workspace.id > 0);
  for (const window of shown) ids.add(window.workspace.id);
  const width = Number(screen?.width) > 0 ? Number(screen.width) : 1;
  const height = Number(screen?.height) > 0 ? Number(screen.height) : 1;
  const left = Number(screen?.x) || 0;
  const top = Number(screen?.y) || 0;
  const share = value => Math.round(value * 10000) / 10000;
  const entries = [...ids].sort((a, b) => a - b).map(id => ({
    // The desktop goes under every workspace but the games' (hyprland.lua atmosDesktopFollows).
    id, label: NAMES[id] || `Workspace ${id}`, current: id === current, desktop: id !== GAMES,
    windows: shown
      .filter(window => window.workspace.id === id && Array.isArray(window.at) && Array.isArray(window.size))
      .sort((a, b) => (b.focusHistoryID ?? 99) - (a.focusHistoryID ?? 99))
      .map(window => ({
        stableId: typeof window.stableId === 'string' ? window.stableId : null,
        label: window.title || window.app || window.class || 'Window', icon: window.icon || null, mono: window.kind === 'panel',
        x: share((window.at[0] - left) / width), y: share((window.at[1] - top) / height),
        w: share(window.size[0] / width), h: share(window.size[1] / height),
      }))
      .filter(window => window.w > 0 && window.h > 0 && window.x < 1 && window.y < 1 && window.x + window.w > 0 && window.y + window.h > 0),
  }));
  return { entries, backdrop: typeof backdrop === 'string' ? backdrop : null };
}

/**
 * What the switcher's window is sent of each workspace (it draws them; stableIds stay here). Pictures go by number:
 * `shots` lists the stableIds in that order (the desktop first, as 0, if there is one), each window carrying its own.
 * Each window that can be named carries a number of its own (`ref`) too, for a drag onto another workspace: `refs`
 * lists their stableIds in that order.
 */
function shownWorkspaces({ entries, backdrop }) {
  const shots = backdrop ? [backdrop] : [];
  const refs = [];
  const shown = entries.map(entry => ({
    id: entry.id, label: String(entry.label).slice(0, 60), current: entry.current === true, desktop: entry.desktop !== false,
    windows: entry.windows.map(window => {
      const shot = window.stableId ? shots.push(window.stableId) - 1 : null;
      const ref = window.stableId ? refs.push(window.stableId) - 1 : null;
      return {
        label: String(window.label || '').slice(0, 120), icon: typeof window.icon === 'string' ? window.icon : '', mono: window.mono === true,
        x: window.x, y: window.y, w: window.w, h: window.h, ...(shot === null ? {} : { shot }), ...(ref === null ? {} : { ref }),
      };
    }),
  }));
  return { shown, shots, refs, backdrop: backdrop ? 0 : null };
}

/**
 * The workspaces view: opened (shown with the keyboard), and then one picked (you go there: `choose`), or let go
 * (`hide`, the keyboard back where it was). The same key while open lets go.
 */
function createWorkspaceView({ list, show, hide, choose }) {
  let entries = null;
  return {
    toggle() {
      if (entries) { entries = null; hide({ chosen: false }); return null; }
      entries = [...list()];
      if (!entries.length) { entries = null; return null; }
      show({ entries, index: Math.max(0, entries.findIndex(entry => entry.current)) });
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
    cancel() { if (entries) { entries = null; hide({ chosen: false }); } },
    isOpen: () => !!entries,
    /** The workspace shown at `at` while open (a window dragged onto its tile), or null. */
    at: at => (entries && Number.isInteger(at) && at >= 0 && at < entries.length ? entries[at] : null),
  };
}

/**
 * Super held over the workspaces (hyprland.lua atmosSpaces), as Alt is over Alt+Tab: what each word says to their page
 * (js/shell/switcher.js press): Tab again a step on, round to the first after the last; Shift+Tab back; Super coming
 * up goes to the one lit.
 */
const WORKSPACE_HOLD_KEYS = Object.freeze({ 'workspaces-next': 'Tab', 'workspaces-previous': 'Shift+Tab', 'workspaces-commit': 'Enter' });

module.exports = { switcherEntries, shownEntries, createSwitcher, workspaceEntries, shownWorkspaces, createWorkspaceView, WORKSPACE_HOLD_KEYS };
