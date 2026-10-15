/**
 * The taskbar tray's pure parts (taskbar-tray.js), tested on their own.
 */

/** The first day of the week for a locale: 1 Monday … 7 Sunday (Intl's weekInfo), Monday if unknown. */
export function firstDayOfWeek(locale) {
  try {
    const info = new Intl.Locale(locale);
    const week = typeof info.getWeekInfo === 'function' ? info.getWeekInfo() : info.weekInfo;
    if (week?.firstDay >= 1 && week.firstDay <= 7) return week.firstDay;
  } catch { /* an odd locale */ }
  return 1;
}

/**
 * A month as the calendar draws it: six weeks of { date, inMonth, today },
 * from the locale's first day of the week, and the weekday names to head it.
 */
export function calendarMonth(year, month, today, locale = undefined) {
  const first = firstDayOfWeek(locale ?? Intl.DateTimeFormat().resolvedOptions().locale);
  const start = new Date(year, month, 1);
  // JS days: 0 Sunday … 6 Saturday; ISO: 1 Monday … 7 Sunday.
  const offset = ((start.getDay() || 7) - first + 7) % 7;
  const days = [];
  for (let i = 0; i < 42; i++) {
    const day = new Date(year, month, 1 - offset + i);
    days.push({
      date: day.getDate(),
      inMonth: day.getMonth() === month,
      today: day.getFullYear() === today.getFullYear() && day.getMonth() === today.getMonth() && day.getDate() === today.getDate(),
    });
  }
  const names = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  // 2024-01-01 was a Monday: day n of the ISO week is 2024-01-0n.
  const weekdays = Array.from({ length: 7 }, (_, i) => names.format(new Date(2024, 0, ((first - 1 + i) % 7) + 1)));
  return { days, weekdays };
}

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
        // A community extension's panel's window (main.js's record of it, Q22): its entry marked. Never another program's.
        community: first.kind === 'panel' && members.some(window => window.community === true),
        // One window: its title, as Windows shows it; several: the app, and how many.
        label: members.length === 1 ? (first.title || name) : `${name} · ${members.length} windows`,
      };
    }),
  };
}
