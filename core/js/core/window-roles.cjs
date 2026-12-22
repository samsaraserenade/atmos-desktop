'use strict';
/**
 * Which Atmos window is which. The main process gives every window of
 * Atmos's own page a role when it makes the window, and asks the role, never
 * the page, what a message from that window may do: which IPC channels it
 * may call (ipc-gate.cjs `gated`) and which extensions it may speak for (the
 * caller its frame bridge stamps on an extension's calls).
 *
 * Today there is one role, `desktop`: Atmos's one window, with every right it
 * has always had. The Linux session's shell adds the
 * taskbar, overlays, the sidebar, panel windows, Settings and the hidden
 * background host, each with less. A window is known by its webContents id;
 * an unknown window (a web page's pop-up, a page that
 * isn't Atmos's) has no role and may do nothing.
 *
 * Pure: main.js passes `fromAtmosPage` (ipc-gate.cjs, with the browser's
 * sessions), and window-roles.test.cjs drives it with fake contents.
 */

const ROLE = Object.freeze({
  /** Atmos's one window (Windows, macOS, Atmos as an app on Linux), and its desktop window in the shell. */
  desktop: 'desktop',
  /** The shell's own windows in the Atmos session on Hyprland: the taskbar, the command bar, Alt+Tab (shell-host.cjs). They speak for no extension. */
  shell: 'shell',
  /** The hidden window holding the boot frames and the hubs in the Atmos session with the shell's windows. It speaks for the extensions whose boot frames it holds. */
  background: 'background',
  /** A panel's own window in the Atmos session with the shell's windows: Core's title bar and one panel, Core's Terminal or an extension's. It speaks for that extension alone. */
  panel: 'panel',
});
/**
 * A panel's id (panel-registry.js; an extension's panel is its surface id).
 * A sandboxed extension's panel window is "community:<its panel's id>", a
 * namespace of its own: never one of Core's windows ("terminal", "files"…).
 * A taskbar slot's small panel is "slot:<its extension's id>".
 */
const PANEL_ID = /^(community:|settings:|slot:)?[a-z0-9][a-z0-9-]{0,63}$/;
const ROLES = new Set(Object.values(ROLE));

/** "plugin:<id>" / "service:<id>", with the catalog's id rule (extension-catalog.cjs VALID_ID). */
const EXTENSION_REF = /^(plugin|service):[a-z0-9][a-z0-9-]*$/;

function createWindowRoles({ fromAtmosPage }) {
  if (typeof fromAtmosPage !== 'function') throw new TypeError('window-roles: fromAtmosPage is required');
  const windows = new Map(); // webContents id -> { role, extensions: '*' | Set<ref>, panel, contents }

  /**
   * Give a window of Atmos's page its role, once, as main creates it.
   * `extensions`: '*' (any) or the refs it may speak for; `panel`: a panel
   * window's panel (role `panel` only).
   */
  function assign(contents, { role, extensions = '*', panel = null } = {}) {
    if (!ROLES.has(role)) throw new TypeError(`window-roles: unknown role '${role}'`);
    if (!contents || typeof contents.id !== 'number') throw new TypeError('window-roles: a webContents is required');
    if (windows.has(contents.id)) throw new Error(`window-roles: window ${contents.id} already has a role`);
    let may;
    if (extensions === '*') may = '*';
    else if (Array.isArray(extensions) || extensions instanceof Set) {
      may = new Set();
      for (const ref of extensions) {
        if (typeof ref !== 'string' || !EXTENSION_REF.test(ref)) throw new TypeError(`window-roles: '${ref}' is not an extension`);
        may.add(ref);
      }
    } else throw new TypeError('window-roles: extensions must be \'*\' or a list');
    if (role === ROLE.panel ? typeof panel !== 'string' || !PANEL_ID.test(panel) || may === '*' : panel !== null) {
      throw new TypeError('window-roles: a panel window names its panel, and speaks for its own extension only');
    }
    windows.set(contents.id, { role, extensions: may, panel, contents });
    contents.once?.('destroyed', () => windows.delete(contents.id));
    return role;
  }

  /** The record for a message's sender: Atmos's page in a window with a role, or null. */
  function of(event) {
    if (!fromAtmosPage(event)) return null;
    const id = event?.sender?.id;
    return typeof id === 'number' ? windows.get(id) || null : null;
  }

  /** The record for a window's contents (not a message): the role, if its page is still Atmos's. */
  function ofContents(contents, isAppUrl) {
    if (!contents || typeof contents.id !== 'number') return null;
    const record = windows.get(contents.id);
    if (!record) return null;
    try {
      if (contents.isDestroyed?.()) return null;
      if (typeof isAppUrl === 'function' && !isAppUrl(contents.getURL())) return null;
    } catch {
      return null;
    }
    return record;
  }

  /** Whether a message's sender has one of `roles`. */
  function allows(event, roles) {
    const record = of(event);
    return !!record && roles.includes(record.role);
  }

  /** Whether a message's sender may speak for the extension `ref`. */
  function actsFor(event, ref) {
    const record = of(event);
    if (!record || typeof ref !== 'string' || !EXTENSION_REF.test(ref)) return false;
    return record.extensions === '*' || record.extensions.has(ref);
  }

  /** The live contents of every window with one of `roles` (for broadcasts). */
  function contentsOf(roles) {
    const out = [];
    for (const record of windows.values()) {
      if (!roles.includes(record.role)) continue;
      try { if (!record.contents.isDestroyed?.()) out.push(record.contents); } catch { /* gone */ }
    }
    return out;
  }

  return { assign, of, ofContents, allows, actsFor, contentsOf };
}

module.exports = { ROLE, ROLES, EXTENSION_REF, PANEL_ID, createWindowRoles };
