'use strict';
/**
 * Atmos's theme to everyone else's apps (6 Dec: "Accent options are not
 * compatible with any non atmos app"): light or dark and the accent, written
 * where Linux keeps them, GNOME's org.gnome.desktop.interface.
 *
 *   color-scheme  prefer-dark | default: GTK 4 / libadwaita and Qt 6 (both
 *                 read it from the Settings portal, which xdg-desktop-portal-gtk
 *                 serves from this key as org.freedesktop.appearance), Chromium
 *                 and Firefox.
 *   gtk-theme     Adwaita-dark | Adwaita: GTK 3 apps, at once on Wayland. Only
 *                 when it's one of those two now (or unset): a theme you chose
 *                 yourself stays.
 *   accent-color  the nearest of GNOME's nine named accents to Atmos's (a
 *                 grey or white one, as Atmos's white ink is: slate).
 *
 * Plumbing only: gsettings, as cursor-theme.cjs uses it, by its fixed path,
 * errors swallowed. A key is written only when its value changes (read first,
 * then remembered), and a burst of changes (a slider dragged) writes only the
 * last.
 */

const SCHEMA = 'org.gnome.desktop.interface';

/** GNOME's accents (libadwaita's colours for them): the names accent-color takes. */
const GNOME_ACCENTS = Object.freeze({
  blue: '#3584e4', teal: '#2190a4', green: '#3a944a', yellow: '#c88800', orange: '#ed5b00',
  red: '#e62d42', pink: '#d56199', purple: '#9141ac', slate: '#6f8396',
});

/** #rrggbb → { h (0–360), s, l (0–1) }, or null. */
function hexToHsl(hex) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!match) return null;
  const [r, g, b] = [0, 2, 4].map(at => parseInt(match[1].slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (d === 0) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

/** Under this saturation, or this near white or black, a colour reads as grey: slate. */
const GREY_SATURATION = 0.18;
const GREY_LIGHTNESS = { min: 0.08, max: 0.92 };

/** The GNOME accent name nearest `hex` (#rrggbb) by hue; slate for a grey, white or black; null for no colour. */
function nearestGnomeAccent(hex) {
  const hsl = hexToHsl(hex);
  if (!hsl) return null;
  if (hsl.s < GREY_SATURATION || hsl.l < GREY_LIGHTNESS.min || hsl.l > GREY_LIGHTNESS.max) return 'slate';
  let best = null, bestDistance = Infinity;
  for (const [name, colour] of Object.entries(GNOME_ACCENTS)) {
    if (name === 'slate') continue;
    const distance = Math.abs(((hexToHsl(colour).h - hsl.h + 540) % 360) - 180);
    if (distance < bestDistance) { best = name; bestDistance = distance; }
  }
  return best;
}

/** What Atmos's look asks of the keys: { 'color-scheme', 'gtk-theme', 'accent-color'? }. */
function wantedKeys({ scheme, accent } = {}) {
  const dark = scheme !== 'light';
  const keys = { 'color-scheme': dark ? 'prefer-dark' : 'default', 'gtk-theme': dark ? 'Adwaita-dark' : 'Adwaita' };
  const named = nearestGnomeAccent(accent);
  if (named) keys['accent-color'] = named;
  return keys;
}

/** gsettings get's answer ("'prefer-dark'\n") as the plain string. */
const unquote = text => String(text ?? '').trim().replace(/^'(.*)'$/, '$1');

/** The GTK 3 themes Atmos may switch between: any other is yours and stays. */
const OURS = new Set(['', 'Adwaita', 'Adwaita-dark']);

/**
 * run(file, args) → Promise<{ code, stdout, stderr }>.
 *   apply({ scheme: 'dark'|'light', accent: '#rrggbb'? }) → Promise of the keys written ({ key: value }).
 */
function createAppLook({ run, gsettings = '/usr/bin/gsettings' }) {
  const known = new Map(); // key → the value last read or written
  let latest = null, running = null;

  async function current(key) {
    if (known.has(key)) return known.get(key);
    const answer = await run(gsettings, ['get', SCHEMA, key]).catch(() => ({ code: 1 }));
    // No such key (older schemas have no accent-color) or no gsettings: null, and not written.
    const value = answer.code === 0 ? unquote(answer.stdout) : null;
    known.set(key, value);
    return value;
  }

  async function write(look) {
    const written = {};
    for (const [key, value] of Object.entries(wantedKeys(look))) {
      const now = await current(key);
      if (now === null || now === value) continue;
      if (key === 'gtk-theme' && !OURS.has(now)) continue;
      const answer = await run(gsettings, ['set', SCHEMA, key, value]).catch(() => ({ code: 1 }));
      if (answer.code === 0) { known.set(key, value); written[key] = value; } else known.delete(key);
    }
    return written;
  }

  return {
    apply(look) {
      latest = { scheme: look?.scheme === 'light' ? 'light' : 'dark', accent: look?.accent };
      // One at a time; what came meanwhile is written after, only the newest.
      running ??= (async () => {
        const all = {};
        try {
          while (latest) { const next = latest; latest = null; Object.assign(all, await write(next)); }
        } catch { /* swallowed: apps keep their look */ } finally { running = null; }
        return all;
      })();
      return running;
    },
  };
}

module.exports = { GNOME_ACCENTS, hexToHsl, nearestGnomeAccent, wantedKeys, createAppLook };
