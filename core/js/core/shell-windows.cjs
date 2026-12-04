'use strict';
/**
 * The shell's windows: Atmos's taskbar,
 * command bar and Alt+Tab as windows of their own over Hyprland, in the
 * Atmos session. The pure parts, tested on their own: what each window is
 * called (linux/hyprland.lua's rules find them by it), where it goes, what a
 * click on a taskbar entry does, and the messages the shell's windows and
 * Atmos's desktop window may pass each other through the main process.
 */

/** Each shell window's title: Atmos sets it, hyprland.lua's rules match it (floating, no border); nothing more is given by title (own-windows.cjs). */
const SHELL_TITLES = Object.freeze({ taskbar: 'Atmos Taskbar', bar: 'Atmos Command Bar', switcher: 'Atmos Switcher', flyout: 'Atmos Flyout', snap: 'Atmos Snap', snip: 'Atmos Snip', effects: 'Atmos Effects', inspector: 'Atmos Inspector' });
/**
 * The shell windows Atmos pins (on every workspace, over every other window): all but the snap preview, drawn under the window dragged.
 * The effects window (extensions' effects, SDK 1.12) is pinned too, but kept under the other pinned ones (hyprland.lua atmosEffects).
 */
const PINNED_SURFACES = Object.freeze(['taskbar', 'bar', 'switcher', 'flyout', 'snip', 'effects', 'inspector']);
const SURFACES = Object.freeze(Object.keys(SHELL_TITLES));
const DESKTOP_TITLE = 'ATMOS';
const TASKBAR_HEIGHT = 54;
/** What stays on screen of an auto-hidden taskbar: the bottom edge, which brings it back. */
const REVEAL_STRIP = 2;
/** Where a hidden window goes: well below the screen (never unmapped). */
const OFF_SCREEN = 4000;
const MAX_GROW = 600;
const MINIMISED = 'special:atmos-minimised';
const { SNAP_ZONES } = require('./hypr.cjs');
const { isEntryKey } = require('./taskbar-apps.cjs');
const { isToneGrid } = require('./edge-light-presets.cjs');

/**
 * The taskbar's place on a screen `screen` ({ width, height }, in layout
 * points): along the bottom, 54 tall; grown upwards to `grow` while a tray
 * popover is open; only its bottom edge showing while auto-hidden and not
 * revealed; off the screen while a fullscreen window has the keyboard. `fill`:
 * the whole screen, for the shutdown animation (js/shell/intro.js).
 */
function taskbarPlace(screen, { autohide = false, revealed = false, fullscreen = false, grow = 0, fill = false } = {}) {
  const width = Math.max(1, Math.round(screen.width));
  const bottom = Math.round(screen.height);
  const extra = Math.max(0, Math.min(MAX_GROW, Math.round(grow) || 0));
  const height = TASKBAR_HEIGHT + extra;
  if (fullscreen) return { x: 0, y: bottom + OFF_SCREEN, width, height };
  if (fill) return { x: 0, y: 0, width, height: bottom };
  if (autohide && !revealed && !extra) return { x: 0, y: bottom - REVEAL_STRIP, width, height };
  return { x: 0, y: bottom - height, width, height };
}

/**
 * The command bar's window: above the taskbar, from its left (as Windows'
 * Start), 560 wide and as tall as what it draws (its field, the list above
 * it), 480 at most. Every shell window is the size of what it draws:
 * Hyprland blurs a window's whole rectangle.
 */
const BAR_SIZE = Object.freeze({ width: 560, height: 480 });
const BAR_FIELD = TASKBAR_HEIGHT;
const BAR_MARGIN = 8;
const fit = (value, low, high) => Math.max(low, Math.min(high, Math.round(Number(value) || 0)));

/**
 * The launcher's place on `screen` ({ width, height }): shown, at the screen's
 * bottom left, its field in the taskbar's row (over the taskbar's left end, or
 * on the screen's edge while the taskbar is away) and its list above that,
 * `height` tall (what it draws); hidden, well below the screen (never unmapped).
 */
function barPlace(screen, { shown = false, height: drawn = BAR_FIELD } = {}) {
  const width = Math.min(BAR_SIZE.width, Math.max(1, Math.round(screen.width)));
  const height = Math.min(fit(drawn, BAR_FIELD, BAR_SIZE.height), Math.max(1, Math.round(screen.height)));
  const bottom = Math.round(screen.height);
  if (!shown) return { x: 0, y: bottom + OFF_SCREEN, width, height };
  return { x: 0, y: bottom - height, width, height };
}

/** Alt+Tab's and the workspaces' window: in the middle of the screen, the size of its row or tiles, 1600×900 at most. */
const SWITCHER_SIZE = Object.freeze({ width: 1600, height: 900 });

/** Alt+Tab's window on `screen`: centred while shown, `width`×`height` (what it draws); below the screen otherwise. */
function switcherPlace(screen, { shown = false, width: drawnWidth = 160, height: drawnHeight = 160 } = {}) {
  const width = Math.min(fit(drawnWidth, 1, SWITCHER_SIZE.width), Math.max(1, Math.round(screen.width) - 64));
  const height = Math.min(fit(drawnHeight, 1, SWITCHER_SIZE.height), Math.max(1, Math.round(screen.height) - 64));
  const x = Math.round((screen.width - width) / 2);
  if (!shown) return { x, y: Math.round(screen.height) + OFF_SCREEN, width, height };
  return { x, y: Math.round((screen.height - height) / 2), width, height };
}

/** A taskbar flyout (an app's windows, its menu): 600×700 at most. */
const FLYOUT_MAX = Object.freeze({ width: 600, height: 700 });

/**
 * A flyout's place on `screen`: 8 points above the taskbar (or the screen's
 * edge while it's away), its right edge at `anchor` (a tray button's right
 * edge) or, `align: 'left'`, its left edge there (an app's entry); within
 * the screen; `width`×`height`, what it draws. Below the screen when not shown.
 */
function flyoutPlace(screen, { shown = false, anchor = 0, align = 'right', width: drawnWidth = 240, height: drawnHeight = 120, taskbarShown = true } = {}) {
  const width = Math.min(fit(drawnWidth, 1, FLYOUT_MAX.width), Math.max(1, Math.round(screen.width) - 2 * BAR_MARGIN));
  const height = Math.min(fit(drawnHeight, 1, FLYOUT_MAX.height), Math.max(1, Math.round(screen.height) - TASKBAR_HEIGHT - 2 * BAR_MARGIN));
  const wanted = align === 'left' ? Math.round(anchor) : Math.round(anchor) - width;
  const x = Math.max(BAR_MARGIN, Math.min(Math.round(screen.width) - BAR_MARGIN - width, wanted));
  const bottom = Math.round(screen.height);
  if (!shown) return { x, y: bottom + OFF_SCREEN, width, height };
  return { x, y: bottom - (taskbarShown ? TASKBAR_HEIGHT : 0) - BAR_MARGIN - height, width, height };
}

/**
 * The snipping tool's overlay (snip.cjs; js/shell/snip.js): the whole
 * screen while you choose (the frozen frame it draws), well below it
 * otherwise, at the same size (never drawn again at another).
 */
function snipPlace(screen, { shown = false } = {}) {
  const width = Math.max(1, Math.round(screen.width)), height = Math.max(1, Math.round(screen.height));
  return { x: 0, y: shown ? 0 : height + OFF_SCREEN, width, height };
}

/**
 * The effects window (extensions' effects, SDK 1.12; js/core/effects-layer.js):
 * the work area (`area`: above the taskbar; else the
 * screen), over the apps and under the taskbar, never taking
 * a click or a key. Never behind their glass: drawn there, it would have
 * Hyprland blur it again every frame. Below the screen while a fullscreen
 * window has the keyboard (as the taskbar goes), at the same size.
 */
function effectsPlace(screen, { shown = false, fullscreen = false, area = null } = {}) {
  const whole = { x: 0, y: 0, width: Math.max(1, Math.round(screen.width)), height: Math.max(1, Math.round(screen.height)) };
  const box = area && area.width > 0 && area.height > 0
    ? { x: Math.round(area.x), y: Math.round(area.y), width: Math.round(area.width), height: Math.round(area.height) }
    : whole;
  return shown && !fullscreen ? box : { ...box, y: whole.height + OFF_SCREEN };
}

/**
 * Snapping's zones (step 8): each a part of the work area (the screen above
 * the taskbar), as hyprland.lua's atmosSnap.rect
 * makes them (hyprland.test.cjs checks the two agree): a half, a quarter,
 * or "top", all of it (maximised).
 */
function snapRect(zone, area) {
  if (!SNAP_ZONES.includes(zone) || !area) return null;
  const halfWidth = Math.floor(area.width / 2), halfHeight = Math.floor(area.height / 2);
  const columns = { left: { x: area.x, width: halfWidth }, right: { x: area.x + halfWidth, width: area.width - halfWidth }, whole: { x: area.x, width: area.width } };
  const rows = { top: { y: area.y, height: halfHeight }, bottom: { y: area.y + halfHeight, height: area.height - halfHeight }, tall: { y: area.y, height: area.height } };
  const [column, row] = {
    left: ['left', 'tall'], right: ['right', 'tall'], top: ['whole', 'tall'], 'top-half': ['whole', 'top'], 'bottom-half': ['whole', 'bottom'],
    'top-left': ['left', 'top'], 'top-right': ['right', 'top'], 'bottom-left': ['left', 'bottom'], 'bottom-right': ['right', 'bottom'],
  }[zone];
  return { x: columns[column].x, y: rows[row].y, width: columns[column].width, height: rows[row].height };
}

/** How far inside its zone the snap preview is drawn, as Windows does. */
const SNAP_INSET = 8;
/**
 * The snap preview's window on `screen`: over its zone's part of `area`,
 * a little inside it, while a dragged window is at the screen's edge
 * (`zone`); otherwise below the screen at the size it last had (`last`),
 * so it isn't drawn again at another size as it goes.
 */
function snapPreviewPlace(screen, { zone = null, area = null, last = null } = {}) {
  const rect = zone ? snapRect(zone, area) : null;
  if (rect) {
    const inset = Math.min(SNAP_INSET, Math.floor(rect.width / 4), Math.floor(rect.height / 4));
    return { x: rect.x + inset, y: rect.y + inset, width: Math.max(1, rect.width - 2 * inset), height: Math.max(1, rect.height - 2 * inset) };
  }
  const size = last && last.width >= 1 && last.height >= 1 ? last : { width: 640, height: 400 };
  return { x: Math.round(last?.x ?? 0), y: Math.round(screen.height) + OFF_SCREEN, width: Math.round(size.width), height: Math.round(size.height) };
}

/**
 * The snap layouts flyout of an Atmos window's maximise button (step 8):
 * today's split layouts (panel-state.js PANEL_LAYOUTS, without Full and
 * Freeform), each part a zone on a 2×2 grid (column, row, and how many of
 * each it spans) that a click snaps the window to. The flyout's page draws
 * them from this; the main process takes back only a zone's name.
 */
const SNAP_LAYOUTS = Object.freeze([
  { id: 'columns', label: 'Left / Right', zones: [{ zone: 'left', label: 'Left', at: [1, 1, 1, 2] }, { zone: 'right', label: 'Right', at: [2, 1, 1, 2] }] },
  { id: 'rows', label: 'Top / Bottom', zones: [{ zone: 'top-half', label: 'Top', at: [1, 1, 2, 1] }, { zone: 'bottom-half', label: 'Bottom', at: [1, 2, 2, 1] }] },
  { id: 'right-stack', label: 'Left + Right Stack', zones: [{ zone: 'left', label: 'Left', at: [1, 1, 1, 2] }, { zone: 'top-right', label: 'Top right', at: [2, 1, 1, 1] }, { zone: 'bottom-right', label: 'Bottom right', at: [2, 2, 1, 1] }] },
  { id: 'left-stack', label: 'Left Stack + Right', zones: [{ zone: 'top-left', label: 'Top left', at: [1, 1, 1, 1] }, { zone: 'bottom-left', label: 'Bottom left', at: [1, 2, 1, 1] }, { zone: 'right', label: 'Right', at: [2, 1, 1, 2] }] },
  { id: 'quad', label: 'Four Way', zones: [{ zone: 'top-left', label: 'Top left', at: [1, 1, 1, 1] }, { zone: 'top-right', label: 'Top right', at: [2, 1, 1, 1] }, { zone: 'bottom-left', label: 'Bottom left', at: [1, 2, 1, 1] }, { zone: 'bottom-right', label: 'Bottom right', at: [2, 2, 1, 1] }] },
].map(layout => Object.freeze({ ...layout, zones: Object.freeze(layout.zones.map(zone => Object.freeze({ ...zone, at: Object.freeze(zone.at) }))) })));

/**
 * The snap layouts flyout on `screen`: just below the maximise button
 * (`anchor`: the middle of its bottom edge, in layout points), centred on
 * it and kept on the screen; `width`×`height`, what it draws. Below the
 * screen when not shown.
 */
function snapLayoutsPlace(screen, { shown = false, anchor = { x: 0, y: 0 }, width: drawnWidth = 480, height: drawnHeight = 120 } = {}) {
  const width = Math.min(fit(drawnWidth, 1, FLYOUT_MAX.width), Math.max(1, Math.round(screen.width) - 2 * BAR_MARGIN));
  const height = Math.min(fit(drawnHeight, 1, FLYOUT_MAX.height), Math.max(1, Math.round(screen.height) - 2 * BAR_MARGIN));
  const x = Math.max(BAR_MARGIN, Math.min(Math.round(screen.width) - BAR_MARGIN - width, Math.round(anchor.x - width / 2)));
  if (!shown) return { x, y: Math.round(screen.height) + OFF_SCREEN, width, height };
  const below = Math.round(anchor.y) + 4;
  const y = below + height <= Math.round(screen.height) - BAR_MARGIN ? below : Math.max(BAR_MARGIN, Math.round(screen.height) - BAR_MARGIN - height);
  return { x, y, width, height };
}

/**
 * The inspector (Super and a right-click: look-inspector.js, the desktop page's own window) beside the point clicked,
 * `at`: to its right and below, else to its left or up as far as the screen needs, a margin from its edges and above
 * the taskbar (never over it: it may be what's inspected); its size what it draws. Below the screen while it isn't shown.
 */
function inspectorPlace(screen, { shown = false, at = { x: 0, y: 0 }, width: drawnWidth = 320, height: drawnHeight = 240 } = {}) {
  const bottom = Math.round(screen.height) - TASKBAR_HEIGHT - BAR_MARGIN;
  const width = Math.min(fit(drawnWidth, 1, FLYOUT_MAX.width), Math.max(1, Math.round(screen.width) - 2 * BAR_MARGIN));
  const height = Math.min(fit(drawnHeight, 1, FLYOUT_MAX.height), Math.max(1, bottom - BAR_MARGIN));
  if (!shown) return { x: 0, y: Math.round(screen.height) + OFF_SCREEN, width, height };
  const gap = 14;
  const right = Math.round(at.x) + gap;
  const x = right + width <= Math.round(screen.width) - BAR_MARGIN ? right : Math.max(BAR_MARGIN, Math.round(at.x) - gap - width);
  const y = Math.max(BAR_MARGIN, Math.min(bottom - height, Math.round(at.y) + gap));
  return { x, y, width, height };
}

/**
 * What a click on a native window's taskbar entry does, as on Windows:
 * focused → minimise; minimised → put back; otherwise → bring to the front.
 */
function taskbarClick(window, { active = null } = {}) {
  if (!window) return null;
  if (window.workspace?.name === MINIMISED) return 'restore';
  if (window.address === active) return 'minimise';
  return 'focus';
}

/**
 * Messages between the shell's windows and the desktop window, passed on by
 * the main process: only these topics, each with the shape it checks. Both
 * ends are Atmos's own pages, but a message is still data.
 */
const plainId = value => typeof value === 'string' && /^[a-z0-9][a-z0-9:._-]{0,127}$/i.test(value);
const text = (value, max) => typeof value === 'string' && value.length <= max;
const caret = (value, of) => Number.isInteger(value) && value >= 0 && value <= (of?.length ?? 0);
const rev = value => Number.isInteger(value) && value >= 0;
const bool = value => value === undefined || typeof value === 'boolean';
const BAR_KEYS = ['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'];
// What's typed and done in the command bar's window (js/shell/bar.js), for
// the bar's logic in the desktop window (command-bar.js, mode 'window').
const BAR_INPUT = Object.freeze({
  input: p => text(p.value, 2000) && caret(p.caret, p.value) && rev(p.rev) && (p.handed === undefined || text(p.handed, 2000)),
  key: p => BAR_KEYS.includes(p.key) && bool(p.shift) && bool(p.alt) && rev(p.rev),
  click: p => Number.isInteger(p.index) && p.index >= 0 && p.index < 1000 && bool(p.shift) && bool(p.alt),
  chip: p => plainId(p.id) && (p.value === null || text(p.value, 200)),
  option: p => plainId(p.id) && text(p.value, 200),
  'option-key': p => ['Enter', 'Escape'].includes(p.key) && bool(p.shift) && bool(p.alt),
  blur: () => true,
  dismiss: () => true,
});
// What the bar's logic tells its window: open, the text it set, the list (as
// data: the window draws it, command-bar-view.js), keys typed in an
// extension's field before the window had the keyboard, close, a flash.
const BAR_ROW = row => !!row && typeof row === 'object'
  && ['heading', 'note', 'title', 'hint', 'sub', 'source', 'action', 'glyph'].every(key => row[key] === undefined || row[key] === null || text(row[key], 600))
  && (row.icon === undefined || row.icon === null || text(row.icon, 300 * 1024)) && (row.mark === undefined || row.mark === null || text(row.mark, 64 * 1024)) && bool(row.danger) && bool(row.stale) && bool(row.community);
const BAR_STATE = state => !!state && typeof state === 'object'
  && Array.isArray(state.rows) && state.rows.length <= 400 && state.rows.every(BAR_ROW)
  && Number.isInteger(state.activeIndex) && state.activeIndex >= -1
  && (state.status === null || (text(state.status?.text, 600) && bool(state.status?.error))) && bool(state.busy)
  && Array.isArray(state.options) && state.options.length <= 20
  && !!state.userOptions && typeof state.userOptions === 'object' && !Array.isArray(state.userOptions);
const BAR_FOCUS = ['back', 'desktop', 'none'];
const BAR = Object.freeze({
  open: p => text(p.value, 2000) && caret(p.caret, p.value),
  value: p => text(p.value, 2000) && caret(p.caret, p.value) && rev(p.base),
  list: p => BAR_STATE(p.state),
  follow: p => text(p.handed, 2000) && text(p.next, 2000),
  close: p => BAR_FOCUS.includes(p.focus),
  flash: p => text(p.text, 600) && Number.isInteger(p.ms) && p.ms > 0 && p.ms <= 10000,
});
const byType = table => payload => !!payload && typeof payload === 'object' && typeof payload.type === 'string'
  && Object.prototype.hasOwnProperty.call(table, payload.type) && table[payload.type](payload);

const TO_DESKTOP = Object.freeze({
  'panel-activate': payload => plainId(payload?.id),
  'panel-close': payload => plainId(payload?.id),
  'open-settings': payload => payload === null || payload === undefined || plainId(payload?.page),
  'command-bar': () => true,
  'bar-input': byType(BAR_INPUT),
});
/**
 * Topics for the desktop that bring it to the front: a panel shown in it (the
 * taskbar sends panel-activate only for those). Not Settings (its own window,
 * step 7b) nor the command bar's (its own window has the keyboard).
 */
const RAISES_DESKTOP = Object.freeze(['panel-activate']);
// What Backdrop Shadow can go on (bindings.js targets, hyprland.lua atmosShadow): the shell's windows by role, and
// every other window (Windows, 29 Oct).
const SHADOW_ROLES = Object.freeze(['taskbar', 'windows']);
// The shell's windows with a glass of their own (Settings' board; look.js).
const GLASS_SURFACES = Object.freeze(['taskbar']);
// An app's window class, as bindings.js takes it for a target ('app:<class>') and hypr.cjs puts it in Lua.
const APP_CLASS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

const TO_SHELL = Object.freeze({
  bar: byType(BAR),
  // The open panels, for the taskbar and Alt+Tab: [{ id, label, icon (Core's own markup), active, community (a sandboxed extension's: marked) }].
  panels: payload => Array.isArray(payload?.list) && payload.list.length <= 64
    && payload.list.every(item => plainId(item?.id) && typeof item.label === 'string' && item.label.length <= 120 && typeof item.icon === 'string' && item.icon.length <= 8192 && bool(item.community)),
  // Settings' dot: an approval or failure ('attention'), a newer Atmos ('update'), or none.
  // The wallpaper's average colour (core/system/wallpaper/tone.js); none with no wallpaper.
  // …and (`grid`, optional) its colours across the screen as lights, for the ambient edge light (edge-light-presets.cjs isToneGrid).
  'wallpaper-tone': payload => (payload?.rgb === null || (Array.isArray(payload?.rgb) && payload.rgb.length === 3 && payload.rgb.every(value => Number.isInteger(value) && value >= 0 && value <= 255)))
    && (payload.grid === undefined || payload.grid === null || isToneGrid(payload.grid)),
  'settings-dot': payload => [null, 'attention', 'update'].includes(payload?.state ?? null) && (payload?.said === undefined || text(payload.said, 600)),
  // The theme as the desktop window draws it: its colours (r,g,b), light or dark, the font, the glass.
  appearance: payload => {
    const rgb = value => typeof value === 'string' && /^\d{1,3},\d{1,3},\d{1,3}$/.test(value);
    const tokens = payload?.tokens;
    return plainId(payload?.theme) && ['light', 'dark'].includes(payload?.scheme)
      && !!tokens && ['ink', 'surface', 'workspace', 'panelTint'].every(name => rgb(tokens[name]))
      && typeof payload.font === 'string' && payload.font.length <= 400 && /^[A-Za-z0-9 ,'"._\-]*$/.test(payload.font)
      && Number.isFinite(payload.shellOpacity) && payload.shellOpacity >= 0 && payload.shellOpacity <= 1
      && Number.isFinite(payload.shellBlur) && payload.shellBlur >= 0 && payload.shellBlur <= 60
      // The accent, #rrggbb.
      && (payload.accent === undefined || (typeof payload.accent === 'string' && /^#[0-9a-f]{6}$/i.test(payload.accent)))
      // Every window's corners: whole px, 0 (square) to 24 (appearance.js MAX_CORNERS).
      && (payload.corners === undefined || (Number.isInteger(payload.corners) && payload.corners >= 0 && payload.corners <= 24))
      // Backdrop Shadow's surfaces: the shell's windows Hyprland can shadow by role, and 'windows' (bindings.js), each once.
      && (payload.shadow === undefined || (Array.isArray(payload.shadow) && payload.shadow.length <= SHADOW_ROLES.length
        && payload.shadow.every(role => SHADOW_ROLES.includes(role)) && new Set(payload.shadow).size === payload.shadow.length))
      // …and the apps that cast it, by window class (bindings.js 'app:<class>': plain characters only, as Lua gets them).
      && (payload.shadowApps === undefined || (Array.isArray(payload.shadowApps) && payload.shadowApps.length <= 64
        && payload.shadowApps.every(name => typeof name === 'string' && APP_CLASS.test(name)) && new Set(payload.shadowApps).size === payload.shadowApps.length))
      // The semantic colours (positive, negative, neutral), each #rrggbb.
      && (payload.semantic === undefined || (!!payload.semantic && typeof payload.semantic === 'object' && !Array.isArray(payload.semantic)
        && Object.keys(payload.semantic).every(name => ['positive', 'negative', 'neutral'].includes(name))
        && Object.values(payload.semantic).every(value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value))))
      // Panel Opacity, and a panel's own (by its id, 64 at most): what apps show in their windows.
      && (payload.panelOpacity === undefined || (Number.isFinite(payload.panelOpacity) && payload.panelOpacity >= 0 && payload.panelOpacity <= 1))
      && (payload.panelOpacities === undefined || (!!payload.panelOpacities && typeof payload.panelOpacities === 'object' && !Array.isArray(payload.panelOpacities)
        && Object.keys(payload.panelOpacities).length <= 64
        && Object.entries(payload.panelOpacities).every(([id, value]) => plainId(id) && Number.isFinite(value) && value >= 0 && value <= 1)))
      // …and its colour (r,g,b), where its own glass has one.
      && (payload.panelTints === undefined || (!!payload.panelTints && typeof payload.panelTints === 'object' && !Array.isArray(payload.panelTints)
        && Object.keys(payload.panelTints).length <= 64 && Object.entries(payload.panelTints).every(([id, value]) => plainId(id) && rgb(value))))
      // The shell's surfaces' own glass (the taskbar's): its opacity and colour.
      && (payload.surfaces === undefined || (!!payload.surfaces && typeof payload.surfaces === 'object' && !Array.isArray(payload.surfaces)
        && Object.keys(payload.surfaces).every(name => GLASS_SURFACES.includes(name))
        && Object.values(payload.surfaces).every(glass => !!glass && Number.isFinite(glass.opacity) && glass.opacity >= 0 && glass.opacity <= 1 && rgb(glass.rgb))));
  },
});

// The command bar's list carries apps' icons (each a data: URL up to 256 KB).
const MAX_CHARS = Object.freeze({ bar: 4 * 1024 * 1024 });

// A taskbar flyout the taskbar's window asks for (flyout:open): which, where,
// for an app's menu (Quit; what closing it does) which app, and for an app's windows, the windows (labels and icons are drawn as text
// and data: URLs only; the main process checks the addresses before acting).
const FLYOUT_KINDS = Object.freeze(['windows', 'app']);
const ADDRESS = /^0x[0-9a-f]{1,16}$/;
function checkFlyout(payload) {
  try {
    const copy = JSON.parse(JSON.stringify(payload ?? null));
    if (!copy || typeof copy !== 'object' || !FLYOUT_KINDS.includes(copy.kind)) return null;
    if (!Number.isFinite(copy.anchor) || copy.anchor < -10000 || copy.anchor > 100000) return null;
    if (!['left', 'right'].includes(copy.align ?? 'right')) return null;
    // An app's menu (step 6; pinning, 22 Oct): which app, by its key (taskbar-apps.cjs); what it shows, the main process says.
    if (copy.kind === 'app') return isEntryKey(copy.data?.key) ? { kind: 'app', anchor: copy.anchor, align: copy.align ?? 'right', data: { key: copy.data.key } } : null;
    const data = copy.data;
    const window = item => !!item && ADDRESS.test(item.address) && text(item.label, 200) && (item.icon === null || text(item.icon, 300 * 1024)) && bool(item.active) && bool(item.minimised) && bool(item.mono);
    if (!data || !text(data.title, 200) || !Array.isArray(data.windows) || !data.windows.length || data.windows.length > 64 || !data.windows.every(window)) return null;
    if (JSON.stringify(data).length > 4 * 1024 * 1024) return null;
    return { kind: 'windows', anchor: copy.anchor, align: copy.align ?? 'right', data };
  } catch {
    return null;
  }
}

/** The message, cleaned, or null when it isn't one the other side takes. */
function checkMessage(table, topic, payload) {
  if (typeof topic !== 'string' || !Object.prototype.hasOwnProperty.call(table, topic)) return null;
  try {
    const json = payload === undefined ? null : JSON.stringify(payload);
    const copy = json === null ? null : JSON.parse(json);
    if (copy !== null && json.length > (MAX_CHARS[topic] || 256 * 1024)) return null;
    return table[topic](copy) ? { topic, payload: copy } : null;
  } catch {
    return null;
  }
}

module.exports = {
  SHELL_TITLES, SURFACES, PINNED_SURFACES, snipPlace, effectsPlace, inspectorPlace, SNAP_ZONES, SNAP_LAYOUTS, snapRect, snapPreviewPlace, snapLayoutsPlace, DESKTOP_TITLE, TASKBAR_HEIGHT, OFF_SCREEN, MINIMISED, BAR_SIZE,
  checkFlyout, taskbarPlace, barPlace, switcherPlace, flyoutPlace, taskbarClick, TO_DESKTOP, TO_SHELL, RAISES_DESKTOP, checkMessage,
};
