'use strict';
/**
 * The window model: every window Hyprland manages, Atmos's and native apps'
 * alike, as the main process mirrors it. Hyprland is the source of truth;
 * this follows it from the event socket (hypr-events.cjs) and re-reads it
 * whole (`hyprctl clients -j`) when it starts, after the socket reconnects,
 * and shortly after any event that changes more than a title or the focus.
 * The shell reads it: the taskbar, Alt+Tab.
 *
 *   readClients() → Promise<array>  `hyprctl clients -j`, parsed
 *   selfPid                         Atmos's own process: its windows are kind 'atmos'
 *   panelOf(title) → id | null      which of Atmos's windows is a panel's window
 *                                   (step 5), by the title main gave it: kind
 *                                   'panel', with `panel`, an app as the
 *                                   taskbar and Alt+Tab see it
 *
 * A window: { address, kind: 'atmos'|'panel'|'native', panel?, title, class, workspace:
 * { id, name }, floating, fullscreen (0 none, 1 maximised, 2 fullscreen),
 * pinned, hidden, pid, at: [x, y], size: [width, height] }. Titles and classes are data, cleaned
 * (hypr-events.cjs cleanText); a window is named by its address. `list()`
 * is most recently focused first.
 */
const { cleanText } = require('./hypr-events.cjs');

const ADDRESS = /^0x[0-9a-f]{1,16}$/;
const RESYNC_DELAY_MS = 60;

function windowFrom(client, selfPid) {
  if (!client || typeof client !== 'object' || typeof client.address !== 'string' || !ADDRESS.test(client.address)) return null;
  if (client.mapped === false) return null;
  const pid = Number.isInteger(client.pid) ? client.pid : null;
  const id = Number.isInteger(client.workspace?.id) ? client.workspace.id : null;
  return {
    address: client.address,
    kind: pid !== null && pid === selfPid ? 'atmos' : 'native',
    title: cleanText(client.title),
    class: cleanText(client.class),
    workspace: { id, name: cleanText(client.workspace?.name) },
    floating: client.floating === true,
    fullscreen: [0, 1, 2].includes(client.fullscreen) ? client.fullscreen : 0,
    pinned: client.pinned === true,
    at: Array.isArray(client.at) && client.at.length === 2 && client.at.every(Number.isFinite) ? [client.at[0], client.at[1]] : null,
    size: Array.isArray(client.size) && client.size.length === 2 && client.size.every(Number.isFinite) ? [client.size[0], client.size[1]] : null,
    hidden: client.hidden === true,
    pid,
    focus: Number.isInteger(client.focusHistoryID) ? client.focusHistoryID : Infinity,
  };
}

function createWindowModel({ readClients, selfPid = process.pid, panelOf = () => null, warn = console.warn, setTimer = setTimeout, clearTimer = clearTimeout, resyncDelayMs = RESYNC_DELAY_MS }) {
  let windows = new Map();   // address -> window
  let order = [];            // addresses, most recently focused first
  let active = null;
  let timer = null;
  let reading = null;
  let again = false;
  const listeners = new Set();

  function emit() {
    const snapshot = list();
    for (const fn of [...listeners]) { try { fn(snapshot); } catch (error) { warn('[windows] a listener failed:', error.message); } }
  }

  /** One of Atmos's windows that is a panel's: kind 'panel' (and back, if its title says otherwise). */
  function classify(window) {
    if (window.kind !== 'atmos' && window.kind !== 'panel') return window;
    let panel = null;
    try { panel = panelOf(window.title) || null; } catch { panel = null; }
    window.kind = panel ? 'panel' : 'atmos';
    if (panel) window.panel = panel; else delete window.panel;
    return window;
  }

  function focusFront(address) {
    order = [address, ...order.filter(other => other !== address)];
  }

  /** Re-read every window from Hyprland. One read at a time; a request meanwhile reads again after. */
  async function resync() {
    if (reading) { again = true; return reading; }
    reading = (async () => {
      try {
        const clients = await readClients();
        if (!Array.isArray(clients)) throw new Error('not a list');
        const next = new Map();
        for (const client of clients) {
          const window = windowFrom(client, selfPid);
          if (window) next.set(window.address, classify(window));
        }
        windows = next;
        order = [...next.values()].sort((a, b) => a.focus - b.focus).map(window => window.address);
        // Hyprland's focus history says which window has the focus (0); without
        // one (a list read mid-change), the last event's, if it's still there.
        const first = order.length ? windows.get(order[0]) : null;
        if (first && first.focus === 0) active = first.address;
        else if (active && !windows.has(active)) active = null;
        emit();
      } catch (error) {
        warn('[windows] could not read Hyprland\'s windows:', error.message);
      }
    })();
    try { await reading; } finally {
      reading = null;
      if (again) { again = false; await resync(); }
    }
  }

  function scheduleResync() {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => { timer = null; void resync(); }, resyncDelayMs);
    timer?.unref?.();
  }

  /** One event from hypr-events.cjs. */
  function onEvent(event) {
    switch (event?.type) {
      case 'active':
        active = event.address;
        if (event.address) focusFront(event.address);
        if (event.address && !windows.has(event.address)) scheduleResync(); // not seen yet
        emit();
        return;
      case 'title': {
        const window = windows.get(event.address);
        if (!window) { scheduleResync(); return; }
        // Hyprland repeats a title as it is (a terminal redrawing it, a page
        // setting the same one): nothing to tell the taskbar.
        if (window.title === event.title) return;
        window.title = event.title;
        classify(window);
        emit();
        return;
      }
      case 'close':
        if (windows.delete(event.address)) {
          order = order.filter(other => other !== event.address);
          if (active === event.address) active = null;
          emit();
        }
        return;
      case 'open': case 'move': case 'floating': case 'pin': case 'fullscreen': case 'workspace': case 'urgent':
        scheduleResync();
        return;
      default:
    }
  }

  function list() {
    return order.filter(address => windows.has(address)).map(address => {
      const { focus, ...window } = windows.get(address);
      return { ...window, workspace: { ...window.workspace }, at: window.at && [...window.at], size: window.size && [...window.size], active: address === active };
    });
  }

  return {
    resync,
    onEvent,
    list,
    active: () => active,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    stop() { if (timer !== null) clearTimer(timer); listeners.clear(); },
  };
}

module.exports = { createWindowModel, windowFrom };
