/**
 * The taskbar's pure parts (js/shell/taskbar.js), tested on their own.
 */

/**
 * The shell taskbar's entries for other apps' windows, as on Windows: one
 * per app (its windows' class, any case), in the order its first window
 * opened, its windows in the order they opened. `order` is the addresses in
 * opening order so far (kept between calls; the new one is returned).
 * A window with no class is an app of its own. A group is lit when one of
 * its windows has the keyboard, dim when all of them are minimised.
 */
export function groupWindows(windows, order = [], minimised = 'special:atmos-minimised') {
  // Apps' windows: another program's, or a panel's (step 5), each panel an app of its own.
  const now = (Array.isArray(windows) ? windows : []).filter(window => (window?.kind === 'native' || window?.kind === 'panel') && typeof window.address === 'string');
  const byAddress = new Map(now.map(window => [window.address, window]));
  const next = order.filter(address => byAddress.has(address));
  for (const window of now) if (!next.includes(window.address)) next.push(window.address);
  const groups = new Map();
  for (const address of next) {
    const window = byAddress.get(address);
    const key = window.kind === 'panel' && typeof window.panel === 'string' ? `panel:${window.panel}`
      : typeof window.class === 'string' && window.class ? `class:${window.class.toLowerCase()}` : `window:${address}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(window);
  }
  return {
    order: next,
    groups: [...groups].map(([key, members]) => {
      const first = members[0];
      const name = (typeof first.app === 'string' && first.app) || first.class || 'Window';
      return {
        key,
        windows: members,
        active: members.some(window => window.active),
        minimised: members.every(window => window.workspace?.name === minimised),
        icon: members.map(window => window.icon).find(icon => typeof icon === 'string' && icon) || null,
        // An Atmos app's windows (Music's, say): its icon is Atmos's own, monochrome, drawn in the text colour.
        kind: first.kind,
        // A sandboxed extension's panel's window (main.js's record of it, Q22): its entry marked. Never another program's.
        community: first.kind === 'panel' && members.some(window => window.community === true),
        // One window: its title, as Windows shows it; several: the app, and how many.
        label: members.length === 1 ? (first.title || name) : `${name} · ${members.length} windows`,
      };
    }),
  };
}

/**
 * The apps' entries in your order (the taskbar's, taskbar-apps.cjs): those
 * whose key `order` has, as it has them; the rest after, as they came (an
 * app opened since: at the end, as on Windows). Each entry is { key, … }.
 */
export function arrangeEntries(entries, order = []) {
  const list = Array.isArray(entries) ? entries : [];
  const at = new Map((Array.isArray(order) ? order : []).map((key, index) => [key, index]));
  const known = list.filter(entry => at.has(entry.key)).sort((a, b) => at.get(a.key) - at.get(b.key));
  return [...known, ...list.filter(entry => !at.has(entry.key))];
}

/**
 * Where a dragged entry goes (as on Windows: past the middle of the next
 * one): `centres` the entries' middles as drawn, `from` the dragged one's
 * place, `centre` its middle now. Returns its new place.
 */
export function dropIndex(centres, from, centre) {
  let to = 0;
  centres.forEach((other, index) => { if (index !== from && other < centre) to += 1; });
  return to;
}

/** `keys` with `key` moved to `to` (its place once it's out). */
export function moveKey(keys, key, to) {
  const rest = keys.filter(item => item !== key);
  rest.splice(Math.max(0, Math.min(rest.length, to)), 0, key);
  return rest;
}
