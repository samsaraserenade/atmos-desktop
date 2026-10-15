/**
 * The fonts installed on Linux, from fontconfig, for Settings → Appearance
 * → Font (font-list.js draws them). Windows keeps Atmos's own list.
 *
 *   fc-list --format '%{family[0]}\t%{spacing}\n'   every family, and whether it's fixed-width
 *   fc-list :lang=en --format '%{family[0]}\n'      the ones that write English
 *   fc-match sans-serif --format '%{family[0]}'     what "System Default" is
 *
 * main.js also gives the Atmos window fontconfig's generic families
 * (defaultFamilies), so CSS's sans-serif is the system's, not Liberation.
 *
 * Grouped: Sans-serif, Serif, Monospace (fixed-width by fontconfig, or
 * "Mono" in its name: a Nerd Font's wide icons make fontconfig call it
 * proportional), Symbols (emoji, music, maths), Other scripts (no English:
 * Noto's Arabic, Devanagari…). A family's name is only ever used inside a
 * quoted CSS string, and a name that isn't plain text is left out.
 */
'use strict';

const FC_LIST = '/usr/bin/fc-list';
const FC_MATCH = '/usr/bin/fc-match';
const GROUPS = Object.freeze(['sans', 'serif', 'mono', 'symbols', 'other']);

/** A family name that's plain text: letters, digits, spaces and a few marks, at most 80. */
function plainFamily(name) {
  const text = String(name || '').trim();
  return /^[\p{L}\p{N} ._&+'(),-]{1,80}$/u.test(text) ? text : null;
}

function groupOf(family, { fixed, english }) {
  if (/emoji|symbol|icons?\b|math|music|musical|dingbat|notation/i.test(family)) return 'symbols';
  if (fixed || /mono/i.test(family)) return 'mono';
  if (!english) return 'other';
  if (/serif/i.test(family) && !/sans/i.test(family)) return 'serif';
  if (/\b(times|georgia|garamond|baskerville|caslon|merriweather|playfair|bodoni|palatino|book antiqua)\b/i.test(family)) return 'serif';
  return 'sans';
}

/**
 * fc-list's two outputs as [{ family, group }], one each, by group then
 * name. `all`: "family\tspacing" lines; `english`: family lines.
 */
function readFontList(all, english = '') {
  const writesEnglish = new Set(String(english).split('\n').map(plainFamily).filter(Boolean));
  const families = new Map(); // family -> fixed-width (any face of it)
  for (const line of String(all).split('\n')) {
    const [name, spacing] = line.split('\t');
    const family = plainFamily(name);
    if (!family) continue;
    const fixed = Number(spacing) >= 90; // 100 mono, 90 dual-width
    families.set(family, (families.get(family) || false) || fixed);
  }
  return [...families].map(([family, fixed]) => ({ family, group: groupOf(family, { fixed, english: writesEnglish.has(family) }) }))
    .sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group) || a.family.localeCompare(b.family));
}

/** run(file, args) → Promise<{ code, stdout }>: { defaultSans, fonts }. */
async function listSystemFonts(run) {
  const [all, english, sans] = await Promise.all([
    run(FC_LIST, ['--format', '%{family[0]}\\t%{spacing}\\n']),
    run(FC_LIST, [':lang=en', '--format', '%{family[0]}\\n']),
    run(FC_MATCH, ['sans-serif', '--format', '%{family[0]}']),
  ]);
  if (all.code !== 0) return { defaultSans: null, fonts: [] };
  return {
    defaultSans: sans.code === 0 ? plainFamily(sans.stdout) : null,
    fonts: readFontList(all.stdout, english.code === 0 ? english.stdout : ''),
  };
}

/**
 * fontconfig's sans-serif, serif and monospace, for the Atmos window's own
 * generic families (webPreferences.defaultFontFamily): Chromium's are
 * Arial, Times New Roman and Monospace, which fontconfig turns into
 * Liberation's, whatever the system's choice is. Only names it gave.
 */
async function defaultFamilies(run) {
  const kinds = { sansSerif: 'sans-serif', serif: 'serif', monospace: 'monospace' };
  const answers = await Promise.all(Object.values(kinds).map(kind =>
    run(FC_MATCH, [kind, '--format', '%{family[0]}']).catch(() => ({ code: 1, stdout: '' }))));
  const families = {};
  Object.keys(kinds).forEach((key, index) => {
    const family = answers[index].code === 0 ? plainFamily(answers[index].stdout) : null;
    if (family) families[key] = family;
  });
  if (families.sansSerif) families.standard = families.sansSerif;
  return families;
}

module.exports = { GROUPS, plainFamily, readFontList, listSystemFonts, defaultFamilies };
