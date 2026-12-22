/**
 * js/core/appearance.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Core-owned, app-wide APPEARANCE SERVICE -- not a single feature but a
 * small registry of "how the app looks" settings that all share one state
 * namespace. Its controls mount on the Settings menu's About page (see
 * js/core/settings-menu.js's _renderHome()) rather than inside any one
 * plugin's section: font/theme are a
 * Core-owned, app-wide concern, not a per-plugin preference, and the
 * Settings menu is Core's own dedicated home for exactly that kind of
 * control (its own file header explains the same distinction for
 * Panels/Plugins/Services). Today that includes font, theme, and plugin-owned
 * panel-background blur/opacity; the shape is meant to take more without
 * redesign (accent color, density, etc. would each just be another
 * exported registry + apply step here):
 *
 *   Appearance service
 *     ├── font   (APP_FONTS / getAllAppFonts / setAppFont / importAppFont)
 *     ├── theme  (APP_THEMES and your own / setAppTheme / setThemeColours):
 *     │           the whole look -- its colours (Background, Text, Tint, Positive, Negative,
 *     │           Neutral), its blur, its font and its windows' corners (setWindowCorners)
 *     └── surfaces (surfaces.js: each one's opacity and tint, the shadows; surfaceLook)
 *
 * A theme is the look as a whole (22 Oct, you: "having themes + tints and
 * glass and everything together feels weird… when you're on a default
 * theme and you edit something it makes a new theme for it"): Atmos's own
 * themes stay as they are, and a change to one -- a colour, the
 * blur, the font, the corners (27 Oct: "Font should be apart of
 * the theme too") -- makes a copy of yours with it, chosen. How see-through
 * each surface is, how much of the accent tints it and its shadow are apart
 * from the theme (surfaces.js): the same on every one.
 *
 * Font: one CSS custom property (--app-font-family) is set on <html>;
 * nearly every other font-family declaration in Core and in every plugin
 * already reads `inherit` rather than hardcoding its own stack, so
 * changing this single property re-skins the whole app's text live, with
 * no per-plugin wiring needed. The small handful of places that didn't
 * inherit (a few SVG chart-label spots, a couple of plugin-local hardcoded
 * stacks) were switched over to `inherit` / var(--app-font-family)
 * alongside this file landing.
 *
 * Theme: two CSS custom properties -- --ink-rgb (the R,G,B triplet behind
 * virtually every text/border/hover-overlay color in Core and plugins,
 * which are almost universally expressed as rgba(255,255,255,X))
 * and --surface-rgb (the triplet behind the handful of actual panel/menu
 * background colors: #settings-drawer, #ctx-menu, plugins' own dropdown
 * surfaces). A theme is just a { ink, surface } pair of "R,G,B" strings --
 * adding Atmos Light was adding one entry to APP_THEMES, not touching any
 * of the ~800 individual color declarations those two variables now stand
 * in for. AMOLED also uses a root theme attribute for opaque surfaces.
 *
 * Imported fonts apply to the whole app: font-face registration happens
 * once, here, and framed extensions are told the active font and load it
 * themselves. This is for ordinary UI text (accordion labels, rows,
 * buttons -- everything using `inherit`).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import { registerCoreStateNamespace, scheduleSave, onStateLoaded, saveAsset, loadAsset, deleteAsset } from '../persist.js';
import { escapeHtml } from './escape-html.js';
import { provideSemanticColors, semanticColorsChanged } from './semantic-colors.js';
import { linuxFontEntries, familyFromId, systemFontStack, SYSTEM_SANS_ID } from './font-list.js';
import { mountColourPicker } from './colour-picker.js';
import { mountFontPicker } from './font-picker.js';
import { surfaces, isSurface, percent, shadowsOf, WINDOWS_OPACITY } from './surfaces.js';

const APP_FONTS = Object.freeze([
  { id: 'default',   label: 'System Default', stack: `'Segoe UI',Roboto,Helvetica,sans-serif` },
  { id: 'arial',      label: 'Arial',          stack: `Arial,'Segoe UI',sans-serif` },
  { id: 'verdana',    label: 'Verdana',        stack: `Verdana,'Segoe UI',sans-serif` },
  { id: 'tahoma',     label: 'Tahoma',         stack: `Tahoma,'Segoe UI',sans-serif` },
  { id: 'trebuchet',  label: 'Trebuchet MS',   stack: `'Trebuchet MS','Segoe UI',sans-serif` },
  { id: 'georgia',    label: 'Georgia',        stack: `Georgia,'Segoe UI',serif` },
  { id: 'consolas',   label: 'Consolas',       stack: `Consolas,'Courier New',monospace` },
]);
const DEFAULT_APP_FONT_ID = 'default';

// Linux lists the fonts installed (fontconfig, through Core: font-list.js)
// in place of APP_FONTS, which are Windows's; Default there is JetBrains
// Mono when it's installed, else fontconfig's sans-serif. js/boot/theme.js
// applies the same before paint.
const IS_LINUX = typeof window !== 'undefined' && typeof window.atmosCore?.systemFonts === 'function';
let _systemFonts = null;
// Asked in Atmos's own page only (index.html): a panel's window loads this module too, and may not ask.
const _systemFontsReady = IS_LINUX && /\/index\.html$/.test(location.pathname)
  ? Promise.resolve(window.atmosCore.systemFonts()).catch(() => null).then(list => { _systemFonts = list; })
  : Promise.resolve();

// Each theme is just an { ink, surface } pair of "R,G,B" strings (no
// leading "rgb"/alpha -- callers wrap them in rgba(var(--x-rgb),alpha) or
// rgb(var(--x-rgb)) same as any other CSS custom property triplet). ink
// stands in for the ~800 rgba(255,255,255,X) / #fff-family text, border,
// and hover-overlay declarations across Core and plugins; surface stands in
// for the much smaller set of actual opaque/translucent panel and menu
// backgrounds (#settings-drawer, #ctx-menu, plugins' dropdown surfaces).
// Each theme's colours too: Positive, Negative and Neutral (gains, losses, what's neither: --color-positive…
// everywhere) and its Tint, the accent, each '#rrggbb'.
const SEMANTIC = Object.freeze({ positive: '#34d399', negative: '#f87171', neutral: '#9ca3af' });
// Windows' corners (27 Oct: "Could you add a slider for window roundness"): every window's radius in px, the theme's
// (main.js tells Hyprland, hyprland.lua atmosCorners; Atmos's own windows draw theirs with --window-radius). 10 was
// every window's until then.
const DEFAULT_CORNERS = 6;
const MAX_CORNERS = 24;
// Each of Atmos's themes the font Atmos starts with and its corners (a theme of yours: its own, as you set them).
const LOOK = Object.freeze({ font: DEFAULT_APP_FONT_ID, corners: DEFAULT_CORNERS });
const APP_THEMES = Object.freeze([
  // workspace: what's behind everything with no wallpaper (removed, or not
  // loaded yet); panelTint: what a panel's glass is over the wallpaper.
  { id: 'atmos-dark',  label: 'Atmos Dark',  ink: '255,255,255', surface: '22,22,24',   workspace: '5,5,6',       panelTint: '0,0,0', ...SEMANTIC, tint: '#080807', ...LOOK },
  { id: 'amoled',      label: 'AMOLED Black', ink: '255,255,255', surface: '0,0,0',      workspace: '0,0,0',       panelTint: '0,0,0', ...SEMANTIC, tint: '#080807', ...LOOK },
  { id: 'atmos-light', label: 'Atmos Light', ink: '15,15,18',    surface: '255,255,255', workspace: '228,229,233', panelTint: '250,250,252', ...SEMANTIC, tint: '#6d5bd0', ...LOOK },
]);
const DEFAULT_APP_THEME_ID = 'atmos-dark';
// Themes of your own (19 Oct: "make everything that's currently hardcoded … adjustable"): a copy of one, its
// colours yours to pick, light or dark by its ink. As many as MAX_CUSTOM_THEMES. Since 22 Oct a theme is the
// whole look: its blur too (`glass`: { glass: { blur } }; one that says none has surfaces.js's). Its colours are its
// Background (`surface`; the workspace and the panels' under their glass worked out from it) and Text (`ink`), as
// r,g,b, and
// THEME_HEXES. Since
// 27 Oct its font (`font`, a font's id: until then one for every theme, _fontIntoThemes) and its windows' corners
// (`corners`, px) too. A copy of AMOLED Black is `black`: drawn as it is (data-app-theme="amoled", solid black), its
// font and corners yours.
const CUSTOM_THEME_ID = /^custom-theme-\d{1,4}$/;
const TRIPLET = /^\d{1,3},\d{1,3},\d{1,3}$/;
const THEME_COLOURS = Object.freeze(['ink', 'surface', 'workspace', 'panelTint']);
const THEME_HEXES = Object.freeze(['positive', 'negative', 'neutral', 'tint']);
const MAX_CUSTOM_THEMES = 16;
/** '#rrggbb' as CSS's 'r,g,b'. */
const tripletOf = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)).join(',');
const _luminance = triplet => triplet.split(',').reduce((sum, part, index) => sum + Number(part) * [0.2126, 0.7152, 0.0722][index], 0) / 255;
/** Light or dark: Chromium's colour scheme for a theme (and rev/theme light / dark); one of your own by its ink. */
// (By its Background since 29 Oct, its Text until then: Settings sets the font's colour now, never the background,
// and a darker font on a dark theme is a dark theme still.)
const _schemeOf = theme => (theme.id === 'atmos-light' || (theme.custom && _luminance(theme.surface) >= 0.5) ? 'light' : 'dark');
const DEFAULT_SHELL_BLUR = 16;
const DEFAULT_PANEL_BLUR = 0;
const HEX_COLOUR = /^#[0-9a-f]{6}$/i;

function normalizeShellBlur(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(0, Math.min(60, value)))
    : DEFAULT_SHELL_BLUR;
}

function normalizePanelBlur(value) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.round(Math.max(0, Math.min(60, value)))
    : DEFAULT_PANEL_BLUR;
}

/** Windows' corners: a whole number of px, 0 (square) to MAX_CORNERS; undefined for anything else. */
function normalizeCorners(value) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(0, Math.min(MAX_CORNERS, value))) : undefined;
}
/** A theme's font: a font's id (one of Atmos's, an installed family's, one you imported), or undefined. */
const _fontIdOf = value => (typeof value === 'string' && value.length > 0 && value.length <= 120 ? value : undefined);

/** The blur a theme says ({ glass: { blur } }), or none ({}). */
function normalizeThemeGlass(value) {
  const blur = value?.glass?.blur;
  return typeof blur === 'number' && Number.isFinite(blur) ? { glass: { blur: normalizeShellBlur(blur) } } : {};
}

function normalizeCustomThemes(value) {
  const themes = [];
  for (const theme of Array.isArray(value) ? value : []) {
    if (!theme || !CUSTOM_THEME_ID.test(theme.id) || themes.some(other => other.id === theme.id)) continue;
    if (!THEME_COLOURS.every(name => typeof theme[name] === 'string' && TRIPLET.test(theme[name]) && theme[name].split(',').every(part => Number(part) <= 255))) continue;
    // Its own semantic colours and tint (a theme from before 22 Oct: Atmos Dark's, until the migration gives it yours).
    const base = _schemeOf({ custom: true, surface: theme.surface }) === 'light' ? APP_THEMES[2] : APP_THEMES[0];
    themes.push({ id: theme.id, label: (typeof theme.label === 'string' && theme.label.trim() ? theme.label.trim() : 'My theme').slice(0, 40),
      ...Object.fromEntries(THEME_COLOURS.map(name => [name, theme[name]])),
      ...Object.fromEntries(THEME_HEXES.map(name => [name, typeof theme[name] === 'string' && HEX_COLOUR.test(theme[name]) ? theme[name].toLowerCase() : base[name]])),
      font: _fontIdOf(theme.font) ?? DEFAULT_APP_FONT_ID, corners: normalizeCorners(theme.corners) ?? DEFAULT_CORNERS,
      ...(theme.black === true ? { black: true } : {}),
      glass: normalizeThemeGlass(theme.glass), custom: true });
    if (themes.length >= MAX_CUSTOM_THEMES) break;
  }
  return themes;
}
/** Atmos's themes, then yours. */
const _allThemes = () => [...APP_THEMES, ...(appearanceState?.customThemes || [])];
/** The theme showing. */
function _themeNow() {
  return _allThemes().find(theme => theme.id === appearanceState?.theme) || APP_THEMES[0];
}
/** AMOLED Black, or a copy of it: solid black, its colours and glass Atmos's (its name, font and corners yours). */
const _isBlack = theme => theme?.id === 'amoled' || theme?.black === true;
const _hexOf = triplet => `#${triplet.split(',').map(part => Number(part).toString(16).padStart(2, '0')).join('')}`;

/** The theme's colour `name` as '#rrggbb' (an r,g,b one converted). */
const _themeHex = name => { const theme = _themeNow(); const value = theme[name]; return TRIPLET.test(String(value)) ? _hexOf(value) : value; };
// The theme's colours as Settings sets them, by their names there.
const THEME_SOURCES = Object.freeze([
  { id: 'background', key: 'surface', label: 'Background' },
  { id: 'text', key: 'ink', label: 'Text' },
  { id: 'tint', key: 'tint', label: 'Tint' },
  { id: 'positive', key: 'positive', label: 'Positive' },
  { id: 'negative', key: 'negative', label: 'Negative' },
  { id: 'neutral', key: 'neutral', label: 'Neutral' },
]);

/**
 * The semantic colours from before 22 Oct (one set for every theme, semantic-colors.js's own): each of your themes
 * has them; on one of Atmos's, chosen, they're a copy of it, yours.
 */
function _semanticIntoThemes(data, saved) {
  const own = Object.fromEntries(Object.keys(SEMANTIC).filter(role => typeof saved?.[role] === 'string' && HEX_COLOUR.test(saved[role])).map(role => [role, saved[role].toLowerCase()]));
  if (!Object.entries(own).some(([role, hex]) => hex !== SEMANTIC[role])) return;
  const themes = (Array.isArray(data.customThemes) ? data.customThemes : []).map(theme => ({ ...theme, ...own }));
  const chosen = typeof data.theme === 'string' ? data.theme : DEFAULT_APP_THEME_ID;
  const base = APP_THEMES.find(theme => theme.id === chosen);
  if (base && themes.length < MAX_CUSTOM_THEMES) {
    let n = themes.length + 1;
    while (themes.some(theme => theme.id === `custom-theme-${n}`)) n++;
    themes.push({ ...base, id: `custom-theme-${n}`, label: `${base.label} (mine)`, ...own, glass: {}, custom: true });
    data.theme = `custom-theme-${n}`;
  }
  data.customThemes = themes;
}

/**
 * The font from before 27 Oct (one for every theme, `fontFamily`): each of your themes has it; on one of Atmos's,
 * chosen, it's a copy of it, yours (as _semanticIntoThemes does with the colours; AMOLED Black's copy black).
 */
function _fontIntoThemes(data) {
  const font = _fontIdOf(data.fontFamily) ?? DEFAULT_APP_FONT_ID;
  delete data.fontFamily;
  const themes = (Array.isArray(data.customThemes) ? data.customThemes : []).map(theme => (theme && typeof theme === 'object' ? { ...theme, font } : theme));
  const chosen = typeof data.theme === 'string' ? data.theme : DEFAULT_APP_THEME_ID;
  const base = APP_THEMES.find(theme => theme.id === chosen);
  if (font !== DEFAULT_APP_FONT_ID && base && themes.length < MAX_CUSTOM_THEMES) {
    let n = themes.length + 1;
    while (themes.some(theme => theme?.id === `custom-theme-${n}`)) n++;
    themes.push({ ...base, id: `custom-theme-${n}`, label: `${base.label} (mine)`, font, glass: {}, custom: true, ...(base.id === 'amoled' ? { black: true } : {}) });
    data.theme = `custom-theme-${n}`;
  }
  data.customThemes = themes;
}

const _isWindow = id => id === 'settings' || id.startsWith('panel:');
/** Atmos's windows: Settings', and each panel's that's been seen (open or not). */
const windowSurfaces = () => ['settings', ...Object.keys(surfaces.opacity).filter(id => id.startsWith('panel:'))];
const _ids = targets => (Array.isArray(targets) ? targets : [targets]).filter(isSurface);

/** A surface's opacity (0–100): solid for a panel not seen yet. */
export const surfaceOpacity = target => surfaces.opacity[target] ?? 100;
/** How much of the accent a surface takes (0–100). */
export const surfaceTint = target => surfaces.tint[target] ?? 0;
/** `targets` (one, or several) at `opacity`. */
export function setSurfaceOpacity(targets, opacity) {
  _setSurfaces({ opacity: { ...surfaces.opacity, ...Object.fromEntries(_ids(targets).map(id => [id, percent(Number(opacity))])) } });
}
/** `targets` (one, or several) taking `level` (0–100) of the accent; 0: their own colour. */
export function setSurfaceTint(targets, level) {
  _setSurfaces({ tint: { ...surfaces.tint, ...Object.fromEntries(_ids(targets).map(id => [id, percent(Number(level))])) } });
}
function _setSurfaces(change) {
  Object.assign(surfaces, change);
  scheduleSave();
  // A slider's every step: who follows is told only if something drawn changed.
  applyAppearance({ quiet: true });
}

// A panel seen for the first time takes the opacity and tint most of those before it have, once the saved state's in.
const _panels = new Set();
/** A panel is here (panel-registry.js). */
export function seePanel(id) {
  if (!isSurface(`panel:${id}`)) return;
  _panels.add(`panel:${id}`);
  if (_stateIn && _seePanels()) applyAppearance({ quiet: true });
}
function _seePanels() {
  const fresh = [..._panels].filter(id => surfaces.opacity[id] === undefined);
  for (const id of fresh) {
    const others = windowSurfaces().slice(1);
    // On a tie, one with glass or a tint over one with none.
    surfaces.opacity[id] = _mostOf(others.map(surfaceOpacity).sort((a, b) => (a === 100) - (b === 100))) ?? WINDOWS_OPACITY;
    surfaces.tint[id] = _mostOf(others.map(surfaceTint).sort((a, b) => (a === 0) - (b === 0))) ?? 0;
  }
  if (fresh.length) scheduleSave();
  return fresh.length > 0;
}

/** What most of the windows have (Settings' on a tie). */
export function windowsOpacity() {
  const counts = new Map();
  for (const id of windowSurfaces()) counts.set(surfaceOpacity(id), (counts.get(surfaceOpacity(id)) || 0) + (id === 'settings' ? 1.5 : 1));
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}
/** Every window at the windows' opacity now to `opacity`; one set otherwise keeps its own. */
export function setWindowsOpacity(opacity) {
  const was = windowsOpacity();
  setSurfaceOpacity(windowSurfaces().filter(id => surfaceOpacity(id) === was), opacity);
}

// What Atmos draws (29 Oct: "maybe we should just control three things. The shell (taskbar, sidebar)… then the window
// headers and the window backgrounds", then "make them the same as the bars… Just a slider for windows and shell"),
// each one opacity and one tint for all it holds: Bars (the taskbar, menus, and every title bar: they
// draw with the menus' glass, --shell-*) and Windows (Atmos's windows: Settings', each panel's). A window set
// otherwise (on its inspector, until 17 Dec) keeps its own. `keywords`: what the search finds it by.
export const LOOK_GROUPS = Object.freeze([
  Object.freeze({ id: 'bars', label: 'Bars', keywords: 'taskbar menus title bars headers shell glass backdrop' }),
  Object.freeze({ id: 'windows', label: 'Windows', keywords: 'glass apps backdrop' }),
]);
const _groupSurfaces = id => (id === 'windows' ? windowSurfaces() : ['taskbar', 'menus']);
/** The value most of `values` have (the first on a tie), or null for none. */
function _mostOf(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  let best = null;
  for (const [value, count] of counts) if (best === null || count > counts.get(best)) best = value;
  return best;
}
/** A group's opacity (0–100): what most of what it holds has. */
export const groupOpacity = id => (id === 'windows' ? windowsOpacity() : _mostOf(_groupSurfaces(id).map(surfaceOpacity)));
/** A group to `opacity`: the windows at the windows' opacity, one set otherwise keeping its own. */
export function setGroupOpacity(id, opacity) {
  if (id === 'windows') setWindowsOpacity(opacity);
  else setSurfaceOpacity(_groupSurfaces(id), opacity);
}
/** A group's tint (0–100 of the accent): what most of what it holds has. */
export const groupTint = id => _mostOf(_groupSurfaces(id).map(surfaceTint));
/**
 * A group's Backdrop Shadow (29 Oct: "allow backdrop shadows on windows too"): Bars' the taskbar's, Windows' every
 * window's (Atmos's and apps'; hyprland.lua atmosShadow).
 */
const _shadowOf = id => (id === 'windows' ? 'windows' : 'taskbar');
export const groupShadow = id => surfaces.shadow.includes(_shadowOf(id));
export const setGroupShadow = (id, on) => setShadowTargets([...surfaces.shadow.filter(target => target !== _shadowOf(id)), ...(on ? [_shadowOf(id)] : [])]);

/** A group's tint to `level`: the windows at the windows' tint, one set otherwise keeping its own. */
export function setGroupTint(id, level) {
  const now = groupTint(id);
  setSurfaceTint(id === 'windows' ? _groupSurfaces(id).filter(target => surfaceTint(target) === now) : _groupSurfaces(id), level);
}

// Limits for imported fonts.
const MAX_CUSTOM_FONTS = 8;
const MAX_CUSTOM_FONT_BYTES = 10 * 1024 * 1024; // 10MB source file (~13.4MB once base64-encoded)
const MAX_CUSTOM_FONTS_TOTAL_BYTES = 30 * 1024 * 1024;
const _dataUrlBytes = dataUrl => Math.floor(String(dataUrl || '').replace(/^[^,]*,/, '').length * 3 / 4);
const CUSTOM_FONT_EXTENSIONS = /\.(ttf|otf|woff2?|ttc)$/i;
const _customFontFaces = new Map(); // id -> FontFace registered with document.fonts this session
// An imported font's file lives in IndexedDB (persist.js saveAsset, under
// fontAsset(id)), not in the shell state: that blob is copied, stringified
// and written whole at every save, and fonts made it tens of MB. In the state
// a font is { id, label, bytes }; it carries its dataUrl there only until
// IndexedDB has it (a font imported before 21 Oct, or a write that failed).
// The file read back is kept here for the session.
const _fontData = new Map(); // id -> data URL
const _fontReads = new Map(); // id -> Promise<data URL | null>
const fontAsset = id => `app-font:${id}`;
const _fontBytes = font => (Number.isFinite(font?.bytes) ? font.bytes : _dataUrlBytes(font?.dataUrl));
const _fontDataOf = font => (typeof font?.dataUrl === 'string' ? font.dataUrl : _fontData.get(font?.id) ?? null);

export const appearanceState = registerCoreStateNamespace('appearance', {
  version: 4,
  defaults: {
    customFonts: [], // { id, label, bytes } (and dataUrl until IndexedDB has the file, see fontAsset)
    theme: DEFAULT_APP_THEME_ID,
    customThemes: [],
    defaultPanelBlur: DEFAULT_PANEL_BLUR,
  },
  // Version 2 (22 Oct): the semantic colours the same on every theme; now each theme's (_semanticIntoThemes).
  // Version 3 (until 27 Oct): one font for every theme; now each theme's (_fontIntoThemes).
  migrate(data, from, _to, blob) {
    if (from < 3) _semanticIntoThemes(data, blob?.coreState?.['semantic-colors']?.data);
    if (from < 4) _fontIntoThemes(data);
    return data;
  },
  hydrate(state, saved) {
    state.customFonts = (Array.isArray(saved.customFonts) ? saved.customFonts : [])
      .filter(font => typeof font?.id === 'string' && typeof font.label === 'string')
      .map(font => ({
        id: font.id, label: font.label, bytes: _fontBytes(font),
        ...(typeof font.dataUrl === 'string' ? { dataUrl: font.dataUrl } : {}),
      }));
    // Added after v1 shipped -- old saved state simply won't have this key,
    // same reasoning as customFonts's own fallback above, so no version
    // bump/migrate() needed for what's just a new optional field.
    state.theme = typeof saved.theme === 'string' ? saved.theme : DEFAULT_APP_THEME_ID;
    state.customThemes = normalizeCustomThemes(saved.customThemes);
    state.defaultPanelBlur = normalizePanelBlur(saved.defaultPanelBlur);
  },
});

function _slugifyFontLabel(label) {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-+|-+$)/g, '').slice(0, 40) || 'font';
}

function _uniqueCustomFontId(baseSlug) {
  const suffix = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `custom-${baseSlug}-${suffix}`;
}

function _readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('Could not read the font file'));
    reader.readAsDataURL(file);
  });
}

function _registerCustomFont(font) {
  if (_customFontFaces.has(font.id)) return _customFontFaces.get(font.id);
  const dataUrl = _fontDataOf(font);
  if (!dataUrl) return null; // not read back from IndexedDB yet (_settleCustomFonts registers it then)
  try {
    const face = new FontFace(font.label, `url(${dataUrl})`);
    _customFontFaces.set(font.id, face);
    document.fonts?.add(face);
    face.load().catch(error => {
      console.warn('[appearance] custom app font failed to load:', font.label, error?.message);
    });
    return face;
  } catch (error) {
    console.warn('[appearance] could not register custom app font:', font.label, error?.message);
    return null;
  }
}

// Re-registers every persisted custom font's FontFace -- document.fonts
// doesn't survive a reload.
function _registerAllCustomFonts() {
  for (const font of appearanceState.customFonts ?? []) _registerCustomFont(font);
}

/** An imported font's file as a data URL: in memory, else read back from IndexedDB once (null if it isn't there). */
function _readFontData(id) {
  if (_fontData.has(id)) return Promise.resolve(_fontData.get(id));
  if (!_fontReads.has(id)) {
    _fontReads.set(id, loadAsset(fontAsset(id), null).then(dataUrl => {
      _fontReads.delete(id);
      if (typeof dataUrl !== 'string') return null;
      _fontData.set(id, dataUrl);
      return dataUrl;
    }));
  }
  return _fontReads.get(id);
}

/** Moves a font's file out of the state into IndexedDB; the state keeps it until IndexedDB has it. */
async function _storeFontData(font) {
  const dataUrl = font.dataUrl;
  if (typeof dataUrl !== 'string' || !(await saveAsset(fontAsset(font.id), dataUrl))) return false;
  _fontData.set(font.id, dataUrl);
  const entry = (appearanceState.customFonts ?? []).find(each => each.id === font.id);
  if (entry && entry.dataUrl === dataUrl) {
    delete entry.dataUrl;
    scheduleSave();
  }
  return true;
}

/** After a load: each imported font's file moved to IndexedDB (saved before 21 Oct) or read back from it, then drawn. */
async function _settleCustomFonts() {
  const fonts = [...(appearanceState.customFonts ?? [])];
  await Promise.all(fonts.map(font => (typeof font.dataUrl === 'string' ? _storeFontData(font) : _readFontData(font.id))));
  if (fonts.some(font => !_customFontFaces.has(font.id) && _fontDataOf(font))) applyAppearance();
}

/** The active imported font's file as a data URL, for a frame registering it (waits for IndexedDB's read). */
export async function importedFontData(id) {
  const font = (appearanceState.customFonts ?? []).find(each => each.id === id);
  if (!font) return null;
  return _fontDataOf(font) ?? _readFontData(id);
}

// An imported font's family as a quoted CSS string. Its name is its file's,
// so anything can be in it: a backslash and a quote are escaped as
// cssFamily() (font-list.js) escapes them, and a control character as a CSS
// escape (a line end would end the string, and the rest be read as CSS).
// The name stays the one its FontFace has.
function _importedFamily(label) {
  const text = String(label).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `'${text.replace(/[\x00-\x1f\x7f]/g, char => `\\${char.charCodeAt(0).toString(16)} `)}'`;
}

/** Built-ins (on Linux, the installed fonts) plus whatever's been
 *  imported, in the shape both the picker and applyAppearance() expect. */
function getAllAppFonts() {
  const custom = (appearanceState.customFonts ?? []).map(font => ({
    id: font.id,
    label: font.label,
    stack: `${_importedFamily(font.label)},${IS_LINUX ? '' : `'Segoe UI',`}sans-serif`,
  }));
  return IS_LINUX ? linuxFontEntries(_systemFonts, custom) : [...APP_FONTS, ...custom];
}

// The font an id names: one listed, or on Linux an installed family saved
// earlier while the list is still coming.
function _appFontFor(id) {
  const all = getAllAppFonts();
  const listed = all.find(font => font.id === id);
  if (listed) return listed;
  if (!IS_LINUX || _systemFonts) return null;
  if (id === SYSTEM_SANS_ID) return { id, label: 'System Sans-serif', stack: 'sans-serif' };
  const stack = systemFontStack(familyFromId(id));
  return stack ? { id, label: familyFromId(id), stack } : null;
}

/** The themes, for rev/theme: [{ id, label, dark }]. */
export function listAppThemes() {
  return _allThemes().map(theme => ({ id: theme.id, label: theme.label, dark: _schemeOf(theme) === 'dark' }));
}

/**
 * The fonts Settings offers, for rev/font: [{ id, label, group }] (on Linux
 * the installed ones, once fontconfig has answered; then the imported ones).
 */
export async function listAppFonts() {
  await _systemFontsReady;
  return getAllAppFonts().map(font => ({ id: font.id, label: font.label, group: font.group || null }));
}

/** Currently active theme id (e.g. 'atmos-dark'). Read through here
 *  rather than appearanceState.theme directly -- same convention every
 *  other module's persisted state is meant to be consumed through. */
export function getAppTheme() {
  return _themeNow().id;
}

/** Currently active app font id (e.g. 'default', or a 'custom-...' id).
 *  See getAllAppFonts() for the full font descriptor if you need the
 *  label/stack rather than just the id. */
/** The font the theme showing has (its id). */
export function getAppFont() {
  return _themeNow().font || DEFAULT_APP_FONT_ID;
}
/** The windows' corners now (px), the theme's. */
export const getWindowCorners = () => _themeNow().corners ?? DEFAULT_CORNERS;

/** The one blur (px): the theme's, else yours for them all. Hyprland blurs every see-through window alike with it. */
export const getBlur = () => _themeNow().glass?.glass?.blur ?? surfaces.blur;

/** What `target` ('taskbar', 'menus', 'settings', 'panel:<id>') is drawn with now: { opacity (0–100), blur (px), colour (#rrggbb) }. */
function surfaceLook(target) {
  const opacity = surfaceOpacity(target);
  return {
    opacity,
    blur: opacity < 100 ? getBlur() : 0,
    colour: _mixHex(_themeHex(_isWindow(target) ? 'panelTint' : 'surface'), _themeHex('tint'), surfaceTint(target) / 100),
  };
}
/** Two '#rrggbb' mixed, `t` of the way from one to the other. */
const _mixHex = (from, to, t) => `#${[1, 3, 5].map(at => {
  const a = parseInt(from.slice(at, at + 2), 16), b = parseInt(to.slice(at, at + 2), 16);
  return Math.round(a + (b - a) * t).toString(16).padStart(2, '0');
}).join('')}`;
/** A surface's custom properties on <html>: `--<name>-opacity`, `--<name>-blur` and its colour's, `rgb`. */
function _surfaceCss(target, name, rgb) {
  const look = surfaceLook(target);
  return { [`--${name}-opacity`]: (look.opacity / 100).toFixed(2), [`--${name}-blur`]: `${look.blur}px`, [rgb]: tripletOf(look.colour) };
}

/** A panel's look: { blur (px), opacity (0–100), rgb ("r,g,b"), glass: whether anything shows through it }. */
export function getPanelAppearance(id) {
  const look = surfaceLook(`panel:${id}`);
  return Object.freeze({ blur: look.blur, opacity: look.opacity, rgb: tripletOf(look.colour), glass: look.opacity < 100 });
}

/** Each panel's look that's been seen: { id: { opacity (0–1), rgb, blur } } (a panel's window, shell-link.js). */
export const panelGlasses = () => Object.fromEntries(windowSurfaces().slice(1).map(id => [id.slice(6), surfaceGlass(id)]));

/** A surface's look as CSS has it: { opacity (0–1), rgb ("r,g,b"), blur (px) } (shell-link.js: the taskbar's own window). */
export function surfaceGlass(target) {
  const look = surfaceLook(target);
  return { opacity: look.opacity / 100, rgb: tripletOf(look.colour), blur: look.blur };
}

// Anything outside this module that displays something theme/font-
// dependent beyond ordinary CSS (e.g. a flat wordmark PNG with no
// currentColor equivalent -- see settings-menu.js's _renderHome()) needs
// to know a setting actually changed, not just read it once at mount
// time. CSS custom properties alone don't give a JS-side hook for that,
// so applyAppearance() below notifies this tiny listener set every time
// it runs.
const _changeListeners = new Set();
let _schemeTold = null; // the colour scheme and workspace colour the main process was last told

/** Subscribe to any Appearance-service change (font OR theme) -- fires
 *  whenever applyAppearance() does: on initial state hydration and after
 *  every setAppFont()/setAppTheme()/removeAppFont() call. Returns an
 *  unsubscribe function. */
export function onAppearanceChange(fn) {
  _changeListeners.add(fn);
  return () => _changeListeners.delete(fn);
}

// A panel's own window (panel.html) draws with the desktop window's look (js/shell/look.js), never with
// Appearance's state as that window loads it (the defaults): applied over the look as it loaded and as
// the installed fonts came, it put the theme's own tints back in every app's window opened after a
// restart (12 Oct).
const _followsDesktopLook = typeof location !== 'undefined' && ['/panel.html', '/slot.html'].includes(location.pathname);

// What applyAppearance() last put on <html> (each property and attribute), so a value that changed elsewhere (a
// panel seen, a slider back where it was) writes nothing and tells no one when nothing here did.
const _drawn = new Map();
/** Applies every current Appearance-service setting -- font AND theme --
 *  as CSS custom properties on <html>. Wired to run once state has
 *  hydrated (see onStateLoaded below), and again any time a setting
 *  changes. Kept as one function (not split per sub-setting) since both
 *  are cheap, idempotent, and "apply everything Appearance owns" is the
 *  one thing every setter below needs to trigger. `quiet`: its listeners
 *  told only if something drawn changed (a surface's slider). */
export function applyAppearance({ quiet = false } = {}) {
  if (_followsDesktopLook) return;
  // The font is the theme's: worked out again unless it's only a surface that changed.
  const theme = _themeNow();
  const fontId = theme.font || DEFAULT_APP_FONT_ID;
  let fontStack = _drawn.get('--app-font-family');
  if (!quiet || fontStack === undefined || _drawn.get('font-id') !== fontId) {
    _registerAllCustomFonts();
    fontStack = (_appFontFor(fontId) || getAllAppFonts()[0]).stack;
    _drawn.set('font-id', fontId);
  }
  const scheme = _schemeOf(theme);
  const properties = {
    '--app-font-family': fontStack,
    '--ink-rgb': theme.ink,
    '--workspace-rgb': theme.workspace,
    // The theme's semantic colours (everything's gains and losses; semantic-colors.js tells who listens).
    '--color-positive': theme.positive, '--color-negative': theme.negative, '--color-neutral': theme.neutral,
    // The accent (29 Oct): what marks a choice -- the page you're on, a switch on, a focused field.
    '--accent': theme.tint || '',
    // Every window's corners (Atmos's own draw them: panel.css, css/shell.css), then each surface's glass and colour.
    '--window-radius': `${getWindowCorners()}px`,
    ..._surfaceCss('menus', 'shell', '--surface-rgb'),
    ..._surfaceCss('taskbar', 'taskbar', '--taskbar-rgb'),
    ..._surfaceCss('settings', 'default-panel', '--panel-tint-rgb'),
  };
  const attributes = {
    // Each panel's own glass decides now (a panel's window says data-glass for itself, look.js); on for the rest.
    glass: 'on',
    // A copy of AMOLED Black is drawn as it is (solid black: index.html, the shell's and the panels' windows).
    appTheme: theme.black ? 'amoled' : theme.id,
    // Backdrop Shadow: Atmos's own surfaces that cast it, for their own CSS (html[data-shadow~="taskbar"]).
    shadow: shownShadowTargets().filter(id => !id.startsWith('app:')).join(' '),
    // Light or dark, whichever theme (one of your own too): for what draws differently on each (the wordmark).
    appScheme: scheme,
  };
  const root = document.documentElement;
  let changed = false;
  for (const [name, value] of Object.entries(properties)) {
    if (_drawn.get(name) === value && root.style.getPropertyValue?.(name) !== '') continue;
    _drawn.set(name, value);
    root.style.setProperty(name, value);
    changed = true;
  }
  for (const [name, value] of Object.entries(attributes)) {
    if (_drawn.get(`data:${name}`) === value && root.dataset[name] === value) continue;
    _drawn.set(`data:${name}`, value);
    root.dataset[name] = value;
    changed = true;
  }
  if (root.style.colorScheme !== scheme) { root.style.colorScheme = scheme; changed = true; }
  // What the shell's and the panels' windows are told that isn't on <html> (shell-link.js): Backdrop Shadow on
  // apps' windows, and each panel's own glass. A change to either is a change.
  const told = JSON.stringify([shownShadowTargets(), panelGlasses()]);
  if (_drawn.get('told') !== told) { _drawn.set('told', told); changed = true; }
  // Web pages and everything else Chromium draws follow the theme too, and
  // the window's own background is the workspace colour. Told only when one
  // of them changes, not on every step of a blur or opacity slider.
  const schemeNow = `${root.style.colorScheme}|${theme.workspace}`;
  if (schemeNow !== _schemeTold) {
    _schemeTold = schemeNow;
    window.atmosCore?.setColorScheme?.(root.style.colorScheme, theme.workspace);
  }

  if (quiet && !changed) return;
  semanticColorsChanged();
  for (const listener of _changeListeners) {
    try { listener(); } catch (error) { console.warn('[appearance] onAppearanceChange listener failed:', error?.message); }
  }
}

/** The font, the theme's (27 Oct): on one of Atmos's, a copy of yours with it, as any change to the look. */
export function setAppFont(id) {
  const match = _appFontFor(id);
  const next = match ? match.id : DEFAULT_APP_FONT_ID;
  if (next === getAppFont()) return;
  _changeLook(theme => { theme.font = next; return theme; });
}

/** The windows' corners (px, 0 to MAX_CORNERS), the theme's: on one of Atmos's, a copy of yours with them. */
export function setWindowCorners(px) {
  const next = normalizeCorners(Number(px));
  if (next === undefined || next === (_themeNow().corners ?? DEFAULT_CORNERS)) return;
  _changeLook(theme => { theme.corners = next; return theme; });
}

/** The theme you chose. */
export function setAppTheme(id) {
  const match = _allThemes().find(theme => theme.id === id);
  appearanceState.theme = match ? match.id : DEFAULT_APP_THEME_ID;
  scheduleSave();
  applyAppearance();
}

// Dark, light or AMOLED (29 Oct: the themes' names out of Settings; a change to one of Atmos's still makes a copy of
// yours, kept for that mode).
const _modeOf = theme => (_isBlack(theme) ? 'amoled' : _schemeOf(theme));
const MODE_THEMES = Object.freeze({ dark: 'atmos-dark', light: 'atmos-light', amoled: 'amoled' });
/** 'dark', 'light' or 'amoled': the theme showing's. */
export const getMode = () => _modeOf(_themeNow());
/** A mode: your own theme of it if you have one (the first), else Atmos's. */
export function setMode(mode) {
  if (!Object.hasOwn(MODE_THEMES, mode) || getMode() === mode) return;
  const own = (appearanceState.customThemes || []).find(theme => _modeOf(theme) === mode);
  setAppTheme(own?.id || MODE_THEMES[mode]);
}

/**
 * A theme's colours as #rrggbb (background, text, tint, positive, negative, neutral), its name, and whether it's one
 * of your own: for Settings.
 */
export function getThemeColours(id = getAppTheme()) {
  const theme = _allThemes().find(item => item.id === id);
  if (!theme) return null;
  return { id: theme.id, label: theme.label, custom: !!theme.custom, ...(theme.black ? { black: true } : {}), background: _hexOf(theme.surface), text: _hexOf(theme.ink),
    ...Object.fromEntries(THEME_HEXES.map(name => [name, theme[name]])) };
}
/**
 * What a Background makes of a theme: it, and the colours worked out from it -- the workspace (behind everything
 * with no wallpaper) and the panels' under their glass -- darker on a dark one, a shade off a light one, as
 * Atmos's own have them.
 */
function _fromBackground(hex) {
  const triplet = tripletOf(hex);
  const dark = _luminance(triplet) < 0.5;
  const scaled = k => triplet.split(',').map(part => Math.round(Number(part) * k)).join(',');
  return { surface: triplet, workspace: scaled(dark ? 0.25 : 0.9), panelTint: scaled(dark ? 0 : 0.98) };
}
// The semantic colours are the theme's (semantic-colors.js asks here); set, the theme's too.
provideSemanticColors({
  get: () => { const theme = _themeNow(); return { positive: theme.positive, negative: theme.negative, neutral: theme.neutral }; },
  set: (role, hex) => setThemeColours(getAppTheme(), { [role]: hex }),
});

/** A copy of `from`, yours, chosen, without telling anyone yet. Its id, or null at the most there can be. */
function _copyTheme(from) {
  const themes = appearanceState.customThemes || [];
  if (themes.length >= MAX_CUSTOM_THEMES) return null;
  const base = _allThemes().find(theme => theme.id === from) || APP_THEMES[0];
  let n = themes.length + 1;
  while (themes.some(theme => theme.id === `custom-theme-${n}`)) n++;
  const id = `custom-theme-${n}`;
  appearanceState.customThemes = normalizeCustomThemes([...themes, { ...base, id, label: `${base.label}${base.custom ? ' (copy)' : ' (mine)'}`, glass: { ...(base.glass || {}) },
    // AMOLED Black's copy stays black (a copy of a copy too: `...base`).
    ...(base.id === 'amoled' ? { black: true } : {}) }]);
  appearanceState.theme = id;
  return id;
}

/**
 * A change to the look -- `change(theme)` on a copy of the theme, returned changed -- made on the theme showing
 * if it's yours, else on a copy of it, yours and chosen: Atmos's own themes stay as they are (22 Oct). Returns
 * whether it was made.
 */
function _changeLook(change) {
  let theme = _themeNow();
  if (!theme.custom) {
    const id = _copyTheme(theme.id);
    if (!id) return false;
    theme = _allThemes().find(item => item.id === id);
  }
  appearanceState.customThemes = normalizeCustomThemes((appearanceState.customThemes || []).map(item => (item.id === theme.id
    ? change({ ...item, glass: { ...(item.glass || {}) } }) || item : item)));
  scheduleSave();
  applyAppearance();
  return true;
}

/**
 * A theme's name or a colour (#rrggbb) of background, text, tint, positive, negative, neutral. One of Atmos's own:
 * the change is a copy of it, yours, chosen (only the one showing).
 */
const EDITABLE_COLOURS = Object.freeze(['background', 'text', ...THEME_HEXES]);
export function setThemeColours(id, change = {}) {
  for (const name of EDITABLE_COLOURS) {
    if (change[name] !== undefined && (typeof change[name] !== 'string' || !HEX_COLOUR.test(change[name]))) throw new TypeError('appearance: a colour is #rrggbb');
  }
  const theme = _allThemes().find(item => item.id === id);
  // AMOLED Black (and a copy) keeps its background and text (drawn solid black whatever they are); its accent and
  // the rest are yours (11 Nov: "fix amoled so I can change the tint").
  if (_isBlack(theme)) { const { background: _background, text: _text, ...rest } = change; change = rest; }
  const now = theme && getThemeColours(id);
  if (!theme || (!(typeof change.label === 'string' && change.label.trim() && change.label.trim() !== theme.label)
    && EDITABLE_COLOURS.every(name => change[name] === undefined || change[name].toLowerCase() === now[name]))) return;
  const apply = theme => {
    if (typeof change.label === 'string' && change.label.trim()) theme.label = change.label.trim().slice(0, 40);
    if (change.background !== undefined) Object.assign(theme, _fromBackground(change.background));
    if (change.text !== undefined) theme.ink = tripletOf(change.text);
    for (const name of THEME_HEXES) if (change[name] !== undefined) theme[name] = change[name].toLowerCase();
    return theme;
  };
  if (!CUSTOM_THEME_ID.test(String(id))) {
    if (id === getAppTheme()) _changeLook(apply);
    return;
  }
  appearanceState.customThemes = normalizeCustomThemes((appearanceState.customThemes || []).map(theme => (theme.id === id ? apply({ ...theme }) : theme)));
  scheduleSave();
  applyAppearance();
}

/** What casts a shadow: 'taskbar', 'windows' (every window), 'app:<class>'. */
export const getShadowTargets = () => [...surfaces.shadow];
export const setShadowTargets = ids => _setSurfaces({ shadow: shadowsOf(ids) });
/** What casts a shadow now: none on AMOLED Black or a copy (17 Dec: AMOLED the minimal, fastest look, its edge light
 *  kept), your choice kept for the other modes. */
export const shownShadowTargets = () => (_isBlack(_themeNow()) ? [] : getShadowTargets());

// Set once the saved state is in: a panel seen before then waits for it (_seePanels).
let _stateIn = false;

/** A colour of the theme's, by its name ('tint', 'positive'…; THEME_SOURCES): the theme's, as setThemeColours. */
export function setThemeColour(source, hex) {
  if (THEME_SOURCES.some(item => item.id === source)) setThemeColours(getAppTheme(), { [source]: hex });
}

/** The blur (px), the theme's: on one of Atmos's, a copy of yours with it. AMOLED Black is solid: none there. */
export function setBlur(px) {
  const blur = normalizeShellBlur(Number(px));
  if (_isBlack(_themeNow()) || blur === getBlur()) return;
  _changeLook(theme => { theme.glass = { glass: { blur } }; return theme; });
}

/**
 * Loads a user-supplied .ttf/.otf/.woff/.woff2 file as a new App Font
 * choice: registers it with the page's FontFaceSet right away and persists
 * it (as a data URL) so it survives a reload. Awaiting FontFace.load()
 * before persisting means a corrupt/unsupported file rejects here instead
 * of silently saving a choice that would never actually render. Doesn't
 * switch the active font itself -- pair with setAppFont(id) to select it.
 *
 * @param {File} file
 * @returns {Promise<{id: string, label: string}>}
 */
export async function importAppFont(file) {
  if (!file) throw new Error('No file selected');
  if (!CUSTOM_FONT_EXTENSIONS.test(file.name || '')) {
    throw new Error('Choose a .ttf, .otf, .woff, or .woff2 file');
  }
  if (file.size > MAX_CUSTOM_FONT_BYTES) {
    throw new Error(`Font file is too large (max ${MAX_CUSTOM_FONT_BYTES / (1024 * 1024)}MB)`);
  }
  const existing = appearanceState.customFonts ?? [];
  if (existing.length >= MAX_CUSTOM_FONTS) {
    throw new Error(`Remove an imported font first (max ${MAX_CUSTOM_FONTS})`);
  }
  const used = existing.reduce((total, font) => total + _fontBytes(font), 0);
  if (used + file.size > MAX_CUSTOM_FONTS_TOTAL_BYTES) {
    throw new Error(`Imported fonts can take ${MAX_CUSTOM_FONTS_TOTAL_BYTES / (1024 * 1024)}MB together: remove one first`);
  }

  const dataUrl = await _readFileAsDataUrl(file);
  const label = (file.name || 'Custom Font').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 40) || 'Custom Font';
  const id = _uniqueCustomFontId(_slugifyFontLabel(label));

  const face = new FontFace(label, `url(${dataUrl})`);
  try {
    await face.load();
  } catch (error) {
    throw new Error(`Not a valid font (${error?.message || 'failed to parse'})`);
  }
  _customFontFaces.set(id, face);
  document.fonts?.add(face);

  const font = { id, label, bytes: _dataUrlBytes(dataUrl), dataUrl };
  appearanceState.customFonts = [...existing, font];
  if (!(await _storeFontData(font))) scheduleSave(); // IndexedDB refused: kept in the state, as before
  return { id, label };
}

/** Removes a previously imported font. A theme of yours that had it has
 *  System Default instead. */
function removeAppFont(id) {
  const existing = appearanceState.customFonts ?? [];
  if (!existing.some(font => font.id === id)) return;
  appearanceState.customFonts = existing.filter(font => font.id !== id);
  const face = _customFontFaces.get(id);
  if (face) { document.fonts?.delete(face); _customFontFaces.delete(id); }
  _fontData.delete(id);
  void deleteAsset(fontAsset(id));
  appearanceState.customThemes = normalizeCustomThemes((appearanceState.customThemes || []).map(theme => (theme.font === id ? { ...theme, font: DEFAULT_APP_FONT_ID } : theme)));
  scheduleSave();
  applyAppearance();
}

onStateLoaded(() => {
  _stateIn = true;
  _seePanels();
  // The theme and the surfaces as saved: the page is drawn, and who follows it told.
  applyAppearance();
  if (!_followsDesktopLook) void _settleCustomFonts();
});
// The installed fonts come after start: apply the saved one by its own kind
// (mono, serif), and draw the list for whoever is showing it.
const _fontListListeners = new Set();
_systemFontsReady.then(() => {
  if (!IS_LINUX) return;
  // Before the saved state is in, the defaults would replace what boot/theme.js put there from it (the saved
  // font): applied once it's in (onStateLoaded) instead.
  if (_stateIn) applyAppearance();
  for (const listener of _fontListListeners) listener();
});

// ── Picker UI: mountLookControls() ──────────────────────────────────────────
// A plain mount(body, context) function (same signature a registry
// section's own mount gets) rather than a registerSection() call of its
// own, so a host page can drop it into a larger layout instead of owning a
// whole accordion section. Its host is Settings → Appearance
// (js/core/settings-menu.js's _renderPages()) -- font/theme are Core-owned,
// app-wide settings, not any one plugin's preference, so they live on
// Core's own settings surface rather than borrowing a plugin's
// section (which is where this used to live, merged into the background
// plugin's "Appearance" section, before the Settings menu became the
// better fit).


/* The Appearance page is built from a few shared pieces (styles in
 * index.html under "Settings' pages"): titled sections (.sa-section) holding
 * their rows (.sa-card), each row its label on the left and its control on the
 * right (.sa-row), sliders with their value beside them (.sa-slider). Services
 * that add a section here (Wallpaper) use the same classes, so every row on the
 * page has the same shape. 29 Oct: no hints under labels, no notes under
 * sections -- the settings say what they are. */

/** A row: its label and its control. */
const _row = (label, controlHtml) => `<div class="sa-row"><span class="sa-label">${escapeHtml(label)}</span><span class="sa-control">${controlHtml}</span></div>`;

/** A slider row: the value is written into the <output> by the sync code. */
function _sliderRow(label, id, min, max, options = {}) {
  return _row(label, `<span class="sa-slider"><input id="${id}" class="crange" type="range" min="${min}" max="${max}" step="1" aria-label="${escapeHtml(options.aria || label)}"><output id="${id}-value" for="${id}"></output></span>`);
}

/** A section: its heading over its rows; `card` names it (settings-menu.js), `keywords` the search finds it by too. */
function _section(title, bodyHtml, { card = '', keywords = '' } = {}) {
  const data = `${card ? ` data-card="${escapeHtml(card)}"` : ''}${keywords ? ` data-keywords="${escapeHtml(keywords)}"` : ''}`;
  return `<section class="sa-section"${data}><div class="sa-heading">${escapeHtml(title)}</div><div class="sa-card">${bodyHtml}</div></section>`;
}

/** An on/off switch (.sm-toggle). */
const _switch = (id, label) => `<label class="sm-toggle"><input type="checkbox" id="${id}" aria-label="${escapeHtml(label)}"><span class="sm-toggle-track"><span class="sm-toggle-thumb"></span></span></label>`;
// The session (data-session on Atmos's page): where Hyprland draws every window's shadow.
const IN_SESSION = typeof document !== 'undefined' && document.documentElement?.dataset.session !== undefined;

/** One strip of choices (.sa-segmented): [value, label] each. */
const _segmented = (id, label, options) => `<span class="sa-segmented" id="${id}" role="radiogroup" aria-label="${escapeHtml(label)}">${
  options.map(([value, text]) => `<button type="button" role="radio" data-value="${escapeHtml(value)}">${escapeHtml(text)}</button>`).join('')}</span>`;
/** Its choice `value` pressed. */
function _pressSegmented(group, value) {
  for (const button of group.querySelectorAll('button')) {
    const on = button.dataset.value === value;
    button.classList.toggle('active', on);
    button.setAttribute('aria-checked', String(on));
  }
}

/** Registers `fn` to re-run whenever persisted state (re)loads, and wires
 *  its unsubscribe into `context.onCleanup` -- the two-line
 *  onStateLoaded()+onCleanup() pair every synced control below needs. */
function _syncOnStateLoaded(context, fn) {
  const stop = onStateLoaded(fn);
  if (typeof stop === 'function') context.onCleanup(stop);
}

// The theme's colours every app reads, under the accent (29 Oct: "bring them back. Font Color, Positive, Negative
// only"): the text, gains, losses. Each its own colour, and back to its mode's (Atmos's theme of it) once changed.
// The accent is one of them since 17 Dec ("color picker* just like the rest"), its swatches gone.
const THEME_COLOUR_ROWS = Object.freeze([['tint', 'Accent'], ['text', 'Font colour'], ['positive', 'Positive'], ['negative', 'Negative']]);
// Back to the mode's.
const RESET_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8a4.8 4.8 0 1 0 1.4-3.4M3.2 2.4v2.8H6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const _colourRow = (id, label) => _row(label, `<button type="button" class="sa-colour-reset" id="app-colour-${id}-reset" title="Reset" aria-label="Reset ${escapeHtml(label.toLowerCase())}" hidden>${RESET_ICON}</button>
  <span class="sa-colour-hex" id="app-colour-${id}-value"></span>
  <label class="sa-colour"><input type="color" id="app-colour-${id}" aria-label="${escapeHtml(label)}"></label>`);
/** A colour row's colour (THEME_SOURCES id) as the mode's own theme of Atmos's has it. */
const _modeColour = id => {
  const key = THEME_SOURCES.find(source => source.id === id).key;
  const value = APP_THEMES.find(theme => theme.id === MODE_THEMES[getMode()])[key];
  return TRIPLET.test(String(value)) ? _hexOf(value) : value;
};

/**
 * Settings → Appearance (29 Oct: "I don't think atmos should show the configuration, that can be app specific"):
 * the Theme -- the mode, the accent, the font, the Blur -- then what Atmos draws, each its opacity and how much of
 * the accent tints it: Bars (the taskbar, menus, title bars) and Windows (and their corners). The
 * wallpaper's section is Atmos's too (settings-menu.js); what one app's window has is its own.
 *
 * @param {HTMLElement} body
 * @param {{listen: Function, onCleanup: Function}} context
 */
export function mountLookControls(body, context) {
  body.innerHTML = [
    _section('Theme', [
      _row('Mode', _segmented('app-mode', 'Mode', [['dark', 'Dark'], ['light', 'Light'], ['amoled', 'AMOLED']])),
      _colourRow('tint', 'Accent'),
      _row('Font', `
        ${IS_LINUX ? '<div id="app-font-picker"></div>' : '<select id="app-font-select" class="sa-select" aria-label="Font"></select>'}
        <button type="button" id="app-font-remove" class="sa-btn sa-btn-icon" title="Remove font" aria-label="Remove font" hidden>&times;</button>
        <button type="button" id="app-font-import" class="sa-btn sa-btn-icon" title="Import font" aria-label="Import font">+</button>
        <input type="file" id="app-font-file" accept=".ttf,.otf,.woff,.woff2" hidden>`),
      ...THEME_COLOUR_ROWS.filter(([id]) => id !== 'tint').map(([id, label]) => _colourRow(id, label)),
      _sliderRow('Blur', 'app-glass-blur', 0, 60),
    ].join(''), { card: 'theme', keywords: 'dark light amoled colour color text gains losses' }),
    ...LOOK_GROUPS.map(group => _section(group.label, [
      _sliderRow('Opacity', `app-${group.id}-opacity`, 0, 100, { aria: `${group.label} opacity` }),
      _sliderRow('Tint', `app-${group.id}-tint`, 0, 100, { aria: `${group.label} tint` }),
      // Bars' shadow anywhere; every window's only in the session.
      group.id === 'bars' || IN_SESSION ? _row('Shadow', _switch(`app-${group.id}-shadow`, `${group.label} shadow`)) : '',
      group.id === 'windows' ? _sliderRow('Corners', 'app-window-corners', 0, MAX_CORNERS) : '',
    ].join(''), { card: group.id, keywords: group.keywords })),
  ].join('');

  const doc = body.ownerDocument;
  const $ = selector => body.querySelector(selector);
  const mode = $('#app-mode');
  const blur = $('#app-glass-blur');
  const corners = $('#app-window-corners');
  const groups = LOOK_GROUPS.map(group => ({ id: group.id, opacity: $(`#app-${group.id}-opacity`), tint: $(`#app-${group.id}-tint`), shadow: $(`#app-${group.id}-shadow`) }));
  const colours = THEME_COLOUR_ROWS.map(([id]) => ({ id, key: THEME_SOURCES.find(source => source.id === id).key,
    input: $(`#app-colour-${id}`), value: $(`#app-colour-${id}-value`), reset: $(`#app-colour-${id}-reset`) }));
  // Its value beside it (found from the slider: settings-menu.js moves the sections into their columns).
  const show = (input, value, unit) => {
    if (doc.activeElement !== input) input.value = String(value);
    input.setAttribute('aria-valuetext', `${value}${unit}`);
    input.closest('.sa-slider').querySelector('output').textContent = `${value}${unit}`;
  };
  const sync = () => {
    const theme = _themeNow();
    // AMOLED Black is solid black: its background and text Atmos's, no opacity or blur.
    const black = _isBlack(theme);
    _pressSegmented(mode, getMode());
    for (const colour of colours) {
      const hex = String(_themeHex(colour.key) || '').toLowerCase();
      if (doc.activeElement !== colour.input && /^#[0-9a-f]{6}$/.test(hex)) colour.input.value = hex;
      colour.input.parentElement.style.setProperty('--swatch', hex);
      colour.value.textContent = hex.toUpperCase();
      // AMOLED's text is Atmos's (white on its black); its Positive and Negative are yours.
      const locked = black && colour.id === 'text';
      colour.input.disabled = colour.reset.disabled = locked;
      colour.reset.hidden = locked || hex === _modeColour(colour.id);
    }
    blur.disabled = black;
    show(blur, black ? 0 : getBlur(), 'px');
    for (const group of groups) {
      // AMOLED is solid (no opacity), but tinted as you like: black with as much of the accent in it as you give it.
      group.opacity.disabled = black;
      show(group.opacity, black ? 100 : groupOpacity(group.id), '%');
      show(group.tint, groupTint(group.id), '%');
      // None on AMOLED (shownShadowTargets): shown off and held there, yours again in the other modes.
      if (group.shadow) { group.shadow.checked = !black && groupShadow(group.id); group.shadow.disabled = black; }
    }
    show(corners, getWindowCorners(), 'px');
  };
  sync();
  context.listen(mode, 'click', event => {
    const button = event.target.closest('button[data-value]');
    if (button && !button.disabled) setMode(button.dataset.value);
  });
  for (const colour of colours) {
    mountColourPicker(colour.input, context);
    context.listen(colour.input, 'input', () => setThemeColour(colour.id, colour.input.value));
    context.listen(colour.reset, 'click', () => setThemeColour(colour.id, _modeColour(colour.id)));
  }
  context.listen(blur, 'input', () => {
    show(blur, Number(blur.value), 'px');
    setBlur(Number(blur.value));
  });
  for (const group of groups) {
    context.listen(group.opacity, 'input', () => {
      show(group.opacity, Number(group.opacity.value), '%');
      setGroupOpacity(group.id, Number(group.opacity.value));
    });
    context.listen(group.tint, 'input', () => {
      show(group.tint, Number(group.tint.value), '%');
      setGroupTint(group.id, Number(group.tint.value));
    });
    if (group.shadow) context.listen(group.shadow, 'change', () => setGroupShadow(group.id, group.shadow.checked));
  }
  context.listen(corners, 'input', () => {
    show(corners, Number(corners.value), 'px');
    setWindowCorners(Number(corners.value));
  });
  context.onCleanup(onAppearanceChange(sync));
  _syncOnStateLoaded(context, sync);
  _mountFont(body, context);
}

/** The Font row's picker, and importing a font of yours (or taking it off). */
function _mountFont(body, context) {
  const select = IS_LINUX ? _linuxFontSelect(body.querySelector('#app-font-picker'), context) : body.querySelector('#app-font-select');
  const removeBtn = body.querySelector('#app-font-remove');
  const importBtn = body.querySelector('#app-font-import');
  const fileInput = body.querySelector('#app-font-file');

  // Rebuilds the <select>'s options from built-ins + whatever's imported,
  // and shows the remove button only for an imported (custom-) font.
  let shownFont = null;
  const renderOptions = () => {
    select.innerHTML = getAllAppFonts()
      .map(font => `<option value="${escapeHtml(font.id)}">${escapeHtml(font.label)}</option>`)
      .join('');
    select.value = getAppFont();
    shownFont = select.value;
    removeBtn.hidden = !select.value.startsWith('custom-');
  };
  renderOptions();
  // The font is the theme's: another theme (or a wire choosing one) shows its own.
  context.onCleanup(onAppearanceChange(() => { if (getAppFont() !== shownFont) renderOptions(); }));

  const setImportFeedback = (message, isError) => {
    importBtn.textContent = isError ? '!' : '✓';
    importBtn.style.color = isError ? 'var(--color-negative, #f87171)' : 'var(--color-positive, #34d399)';
    importBtn.title = message;
    clearTimeout(importBtn._feedbackTimer);
    importBtn._feedbackTimer = setTimeout(() => {
      importBtn.textContent = '+';
      importBtn.style.color = '';
      importBtn.title = 'Import font';
    }, isError ? 4000 : 1200);
  };

  context.listen(select, 'change', () => {
    setAppFont(select.value);
    removeBtn.hidden = !select.value.startsWith('custom-');
  });
  context.listen(importBtn, 'click', () => { fileInput.value = ''; fileInput.click(); });
  context.listen(fileInput, 'change', async () => {
    const file = fileInput.files && fileInput.files[0];
    fileInput.value = ''; // let re-picking the same file re-fire 'change'
    if (!file) return;
    try {
      const { id } = await importAppFont(file);
      renderOptions();
      select.value = id;
      setAppFont(id);
      removeBtn.hidden = false;
      setImportFeedback('Imported', false);
    } catch (error) {
      setImportFeedback(error?.message || 'Import failed', true);
    }
  });
  context.listen(removeBtn, 'click', () => {
    removeAppFont(select.value);
    renderOptions();
  });

  _syncOnStateLoaded(context, renderOptions);

}

/**
 * Linux's font picker (font-picker.js) behind the little of a <select> the
 * Font row uses: .value, .innerHTML (redraws), 'change'.
 */
function _linuxFontSelect(host, context) {
  const changes = new Set();
  const picker = mountFontPicker(host, context, {
    entries: getAllAppFonts,
    current: getAppFont,
    choose: id => {
      setAppFont(id);
      picker.render();
      for (const handler of changes) handler();
    },
  });
  const redraw = () => picker.render();
  _fontListListeners.add(redraw);
  context.onCleanup(() => _fontListListeners.delete(redraw));
  return {
    get value() { return getAppFont(); },
    set value(_id) { picker.render(); },
    set innerHTML(_html) { picker.render(); },
    addEventListener: (event, handler) => { if (event === 'change') changes.add(handler); },
  };
}
