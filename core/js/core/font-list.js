/**
 * Appearance's fonts on Linux (appearance.js): the ones installed, as
 * fontconfig lists them (system-fonts.cjs), grouped, searchable, each set in
 * its own face. Default is JetBrains Mono when it's installed (else the
 * system's sans-serif: the stack skips a family that isn't there), and
 * "System Sans-serif" is fontconfig's. Pure, tested on its own. Windows
 * keeps appearance.js's own list.
 */

export const SYSTEM_PREFIX = 'system:';
export const GROUP_LABELS = Object.freeze({
  default: 'Atmos', sans: 'Sans-serif', serif: 'Serif', mono: 'Monospace',
  symbols: 'Symbols', other: 'Other scripts', imported: 'Imported',
});
/** Linux's Default, the same before the list comes (js/boot/theme.js repeats it). */
export const LINUX_DEFAULT_STACK = "'JetBrains Mono', 'JetBrainsMono Nerd Font', sans-serif";
export const SYSTEM_SANS_ID = 'system-sans';
const JETBRAINS = ['JetBrains Mono', 'JetBrainsMono Nerd Font'];
const GENERIC = Object.freeze({ sans: 'sans-serif', serif: 'serif', mono: 'monospace', symbols: 'sans-serif', other: 'sans-serif' });

/** A family name as a quoted CSS string, or null when it isn't plain text. */
export function cssFamily(name) {
  const text = String(name ?? '').trim();
  if (!/^[\p{L}\p{N} ._&+'(),-]{1,80}$/u.test(text)) return null;
  return `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/** The family a "system:<family>" id names, or null. */
export function familyFromId(id) {
  return typeof id === 'string' && id.startsWith(SYSTEM_PREFIX) ? id.slice(SYSTEM_PREFIX.length) : null;
}

/**
 * A system font's stack: its family, then the kind it is. Works before the
 * list has come (a saved choice applied at start), the kind then sans-serif.
 */
export function systemFontStack(family, group = 'sans') {
  const quoted = cssFamily(family);
  return quoted ? `${quoted}, ${GENERIC[group] || 'sans-serif'}` : null;
}

/**
 * Linux's entries: Default (JetBrains Mono, or with it missing the system's
 * sans-serif, named), System Sans-serif beside JetBrains, every family
 * installed, then the imported ones; each { id, label, stack, group }.
 */
export function linuxFontEntries(system, imported = []) {
  const named = kind => system?.defaultSans ? `${kind} (${system.defaultSans})` : kind;
  const jetBrains = (system?.fonts || []).some(font => JETBRAINS.includes(font.family));
  const entries = jetBrains ? [
    { id: 'default', label: 'Default (JetBrains Mono)', stack: LINUX_DEFAULT_STACK, group: 'default' },
    { id: SYSTEM_SANS_ID, label: named('System Sans-serif'), stack: 'sans-serif', group: 'default' },
  ] : [{ id: 'default', label: system ? named('System Default') : 'Default', stack: LINUX_DEFAULT_STACK, group: 'default' }];
  for (const font of system?.fonts || []) {
    const stack = systemFontStack(font.family, font.group);
    if (stack) entries.push({ id: `${SYSTEM_PREFIX}${font.family}`, label: font.family, stack, group: font.group });
  }
  for (const font of imported) entries.push({ ...font, group: 'imported' });
  return entries;
}

/** The entries whose name has `query` in it (any case), in their groups' order. */
export function filterFonts(entries, query) {
  const text = String(query || '').trim().toLowerCase();
  return text ? entries.filter(entry => entry.label.toLowerCase().includes(text)) : entries;
}

/** Entries as groups to draw: [{ group, label, entries }], empty ones left out. */
export function groupFonts(entries) {
  const groups = [];
  for (const entry of entries) {
    if (groups.at(-1)?.group !== entry.group) groups.push({ group: entry.group, label: GROUP_LABELS[entry.group] || entry.group, entries: [] });
    groups.at(-1).entries.push(entry);
  }
  return groups;
}
