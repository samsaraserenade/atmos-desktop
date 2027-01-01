'use strict';
/**
 * Every piece of Lua Atmos hands Hyprland (`hyprctl eval`), built in one
 * place. Lua is code: a string that reaches it runs as Hyprland's own
 * configuration, with its `os` and `io`. So nothing from a window ever goes
 * in: not a title, not a class, not a workspace name. Native apps and web
 * pages choose their titles. What goes in is only:
 *
 *   - a window's address, checked (`0x` and hex digits), which Hyprland
 *     gives out and no app chooses;
 *   - integers, checked against a range;
 *   - names from the fixed tables below.
 *
 * Builders throw on anything else; hypr.test.cjs fuzzes them with titles
 * meant to break out. The text of Lua anywhere else in Core is a bug.
 */

const ADDRESS = /^0x[0-9a-f]{1,16}$/;
/** The workspaces Atmos moves windows to: numbered ones, and its own special one for minimised windows. */
const SPECIAL_WORKSPACES = Object.freeze({ minimised: 'special:atmos-minimised' });
const FULLSCREEN_MODES = Object.freeze(['fullscreen', 'maximized']);
const FULLSCREEN_ACTIONS = Object.freeze(['toggle', 'set', 'unset']);
/** The taskbar's height in points (taskbar.js; linux/hyprland.lua keeps it for it). */
const TASKBAR_HEIGHT = 54;
/**
 * The hyprctl Atmos runs: its compositor's own, beside it (compositor/, installed by the atmos-desktop package;
 * atmos-session starts the compositor from there). Never one through PATH. On a session from before it
 * (atmos-desktop 1.0 ran Arch's Hyprland), whose Atmos updated itself ahead of the package: that Hyprland's, so
 * the session is still reached and its hyprland.lua found older (hyprland-lua-check.cjs: the taskbar in Atmos's
 * window until the package is updated), rather than every call failing.
 */
const OWN_HYPRCTL = '/usr/lib/atmos/compositor/bin/hyprctl';
const OLDER_HYPRCTL = '/usr/bin/hyprctl';
const hyprctlOn = (exists = path => require('fs').existsSync(path)) => (exists(OWN_HYPRCTL) || !exists(OLDER_HYPRCTL) ? OWN_HYPRCTL : OLDER_HYPRCTL);
const HYPRCTL = hyprctlOn();

class HyprArgumentError extends Error {}

function address(value) {
  if (typeof value !== 'string' || !ADDRESS.test(value)) throw new HyprArgumentError('Not a window address');
  return value;
}

function integer(value, min, max, what = 'a number') {
  if (!Number.isInteger(value) || value < min || value > max) throw new HyprArgumentError(`Not ${what}`);
  return value;
}

/** A workspace: 1 to 99, or one of Atmos's special ones by its key. */
function workspace(value) {
  if (Number.isInteger(value)) return String(integer(value, 1, 99, 'a workspace'));
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(SPECIAL_WORKSPACES, value)) return `'${SPECIAL_WORKSPACES[value]}'`;
  throw new HyprArgumentError('Not a workspace');
}

function oneOf(value, list, what) {
  if (!list.includes(value)) throw new HyprArgumentError(`Not ${what}`);
  return value;
}

/** The window `addr` as `w`, or nothing done when it's gone. */
const withWindow = (addr, body) =>
  `local w; for _, c in ipairs(hl.get_windows()) do if c.address == '${address(addr)}' then w = c end end; if w then ${body} end`;

// ── The display (display-scale.cjs) ─────────────────────────────────────────

/** The main screen's scale, of `steps`/120: only an integer goes in. */
function scale(steps) {
  if (!Number.isInteger(steps) || steps < 120 || steps > 360) throw new HyprArgumentError('Not a scale');
  return `if atmosScreens then atmosScreens.set({ scale = ${steps}/120 }) end`;
}
/** The main screen, by its connector's name (DP-1): hyprland.lua atmosScreens puts it at 0,0, the taskbar's space on it. */
const SCREEN_NAME = /^[A-Za-z0-9-]{1,32}$/;
function screenName(name) {
  if (typeof name !== 'string' || !SCREEN_NAME.test(name)) throw new HyprArgumentError('Not a screen');
  return name;
}
const mainScreen = name => `if atmosScreens then atmosScreens.set({ main = "${screenName(name)}" }) end`;

/**
 * The mouse at a scale of `steps`/120: one count, one real pixel, as
 * hyprland.lua's pointerSensitivity does at login. The pointer moves in
 * layout pixels (Scale × real ones) and libinput's flat profile multiplies
 * by 1 + sensitivity, so 1/scale - 1 = 120/steps - 1. Set through eval,
 * Hyprland applies it to every mouse at once; nothing is reloaded.
 */
function pointer(steps, speed = 100) {
  return `hl.config({ input = { sensitivity = ${sensitivity(steps, speed)} } })`;
}
/** Lua for libinput's speed for the pointer at `speed` % of one count a real pixel, at a scale of `steps`/120 (-1 to 1). */
function sensitivity(steps, speed = 100) {
  if (!Number.isInteger(steps) || steps < 120 || steps > 360) throw new HyprArgumentError('Not a scale');
  if (!Number.isInteger(speed) || speed < 25 || speed > 200) throw new HyprArgumentError('Not a pointer speed');
  // Unasked: as it always was, exactly (hyprland.lua pointerSensitivity).
  return speed === 100 ? `120/${steps} - 1` : `math.max(-1, math.min(1, ${speed}*120/(100*${steps}) - 1))`;
}

/**
 * The mouse (mouse-settings.cjs, 17 Dec): its speed (a % of one count a real pixel, at a scale of `steps`/120),
 * acceleration or none, the wheel's speed (%) and direction, the buttons swapped; a touchpad's own direction and
 * tapping. Only integers and booleans go in.
 */
function mouse({ speed = 100, accel = false, scroll = 100, natural = false, leftHanded = false, touchpadNatural = false, touchpadTap = true } = {}, steps = 120) {
  if (!Number.isInteger(scroll) || scroll < 25 || scroll > 300) throw new HyprArgumentError('Not a scroll speed');
  const flag = value => (value === true ? 'true' : 'false');
  const factor = +(scroll / 100).toFixed(2);
  return `hl.config({ input = { accel_profile = "${accel === true ? 'adaptive' : 'flat'}", sensitivity = ${sensitivity(steps, speed)}, `
    + `scroll_factor = ${factor}, natural_scroll = ${flag(natural)}, left_handed = ${flag(leftHanded)}, `
    + `touchpad = { natural_scroll = ${flag(touchpadNatural)}, tap_to_click = ${flag(touchpadTap)}, scroll_factor = ${factor} } } })`;
}

// ── The keyboard (keyboard-layout.cjs) ──────────────────────────────────────

// An XKB layout's and variant's names as xkeyboard-config spells them
// (evdev.lst: `gb`, `latam`; `dvorak`, `alt-intl`): no quote, backslash or
// space can be in one. keyboard-layout.cjs also takes only names that
// xkeyboard-config lists, so these are names from a fixed table, the
// system's own.
const XKB_LAYOUT = /^[a-z0-9_]{1,32}$/;
const XKB_VARIANT = /^[A-Za-z0-9_-]{0,64}$/;
/**
 * The keyboard layout and its variant (empty: the layout's own), for every
 * keyboard at once: Hyprland makes the keymap again (its input refresh). The
 * options (a key to switch layouts, say) stay as the session started.
 */
function keyboard(layout, variant = '') {
  if (typeof layout !== 'string' || !XKB_LAYOUT.test(layout)) throw new HyprArgumentError('Not a keyboard layout');
  if (typeof variant !== 'string' || !XKB_VARIANT.test(variant)) throw new HyprArgumentError('Not a keyboard variant');
  return `hl.config({ input = { kb_layout = "${layout}", kb_variant = "${variant}" } })`;
}

/**
 * Each screen's kept space: the taskbar's along the bottom (all of it, or none
 * while it hides itself), so maximised and snapped windows stop above it. A
 * fullscreen window covers it. The sides are kept clear (0).
 */
function reserved(autohide) {
  return `if atmosScreens then atmosScreens.set({ autohide = ${autohide === true} }) end`;
}

/** A window's corners square, whatever its rule says (the launcher's: it stands on the taskbar). */
const squareWindow = addr => withWindow(addr, 'hl.dispatch(hl.dsp.window.set_prop({ prop = "rounding", value = "0", window = w }))');
// A window that draws less than its rectangle (the launcher's rail): Hyprland blurs the whole rectangle otherwise.
const noBlurWindow = addr => withWindow(addr, 'hl.dispatch(hl.dsp.window.set_prop({ prop = "no_blur", value = "1", window = w }))');
const blurWindow = addr => withWindow(addr, 'hl.dispatch(hl.dsp.window.set_prop({ prop = "no_blur", value = "0", window = w }))');

/** The cursor shown or hidden (the snipping tool hides it for a capture). */
const cursorVisible = visible => (visible === true
  // The snip's own hiding in the bind (hyprland.lua atmosSnip) over too.
  ? "hl.config({ cursor = { invisible = false } }); if atmosSnip and atmosSnip.shown then atmosSnip.shown() end"
  : 'hl.config({ cursor = { invisible = true } })');
/**
 * The running hyprland.lua's report (atmosLua: its contract, checksum and
 * path), raised as an error so `hyprctl eval` hands it back
 * (hyprland-lua-check.cjs). Fixed text: nothing goes in.
 */
const luaReport = () => 'local a = atmosLua; error(string.format("atmos-lua %d %s %s", a.contract, a.sum and string.format("%d", a.sum) or "-", a.path or "-"), 0)';
// ── Windows (the window model, the shell) ───────────────────────────────────

/** The pointer looked at again where it is: a window come under it while it's still hears the next press, not the one beneath. */
const pointerAgain = () => 'local at = hl.get_cursor_pos(); if at then hl.dispatch(hl.dsp.cursor.move({ x = at.x, y = at.y })) end';
const focusWindow = addr => withWindow(addr, 'hl.dispatch(hl.dsp.focus({ window = w }))');
/**
 * The desktop as a canvas: a press on the bare desktop, still held. hyprland.lua (atmosCanvas.grab) says which windows
 * move with the view, and the compositor moves them with the pointer until the button is let go. Fixed text.
 */
const canvasGrab = () => 'if atmosCanvas and atmosCanvas.grab then atmosCanvas.grab() end';
/** The wheel on the bare desktop: zoomed out (down) or back in (up) a notch around the pointer (hyprland.lua atmosCanvas.zoom). */
const canvasZoom = steps => `if atmosCanvas and atmosCanvas.zoom then atmosCanvas.zoom(${Number(steps) < 0 ? -1 : 1}) end`;
/**
 * The desktop's menu (desktop-menu.js): every window of the canvas in view (Super+A), and the desktop shown, its
 * windows put away and back (Super+D), as their keys in hyprland.lua do. Fixed text.
 */
const canvasFit = () => 'if atmosCanvas and atmosCanvas.fit then atmosCanvas.fit() end';
const showDesktop = () => 'if atmosSnap and atmosSnap.showDesktop then atmosSnap.showDesktop() end';
/**
 * Sort Windows (core/system/shell/order-windows.cjs; hyprland.lua atmosOrder): the windows read, raised as an error so
 * the answer comes back (as luaReport), glided to `places`, and put back. Checked addresses and whole numbers only.
 */
const orderRead = () => 'if atmosOrder then error(atmosOrder.windows(), 0) end';
const orderPlaces = places => `{ ${places.map(({ address: addr, x, y, width, height }) =>
  `{ '${address(addr)}', ${integer(x, -65535, 65535, 'a position')}, ${integer(y, -65535, 65535, 'a position')}, ${integer(width, 1, 65535, 'a width')}, ${integer(height, 1, 65535, 'a height')} }`).join(', ')} }`;
const orderGo = (places, { again = false } = {}) => `if atmosOrder then atmosOrder.go(${orderPlaces(places)}, ${again === true}) end`;
/** They're in order as they are: two of them can trade places. */
const orderKeep = places => `if atmosOrder and atmosOrder.keep then atmosOrder.keep(${orderPlaces(places)}) end`;
const orderUndo = () => 'if atmosOrder then error(atmosOrder.undo(), 0) end';
/**
 * What the launcher shows above the taskbar (its rail or list), in points, for the edge light along it and the taskbar
 * as one shape (the compositor's src/atmos/rim.cpp: hl.atmos.launcher); `join` null (closed): nothing. Whole
 * numbers, nothing else of the page's.
 */
const launcherShape = join => {
  const side = value => Math.max(0, Math.min(8192, Math.round(Number(value) || 0)));
  return `hl.atmos.launcher(${side(join?.width)}, ${side(join?.height)})`;
};
/**
 * To the top of the stack. A window covering its workspace (maximised by
 * Hyprland, or fullscreen) is also set so again when a floating window was
 * let over it (one given the keyboard meanwhile): Hyprland 0.56 keeps
 * drawing such a window over it until its fullscreen is set again, while
 * the keyboard and clicks go to it (8 October 2026). Not on the games'
 * workspace (3): a game resized under it draws in a corner.
 */
const GAMES_WORKSPACE = 3;
const raiseWindow = addr => withWindow(addr, [
  "local mode = w.fullscreen == 1 and 'maximized' or (w.fullscreen == 2 and 'fullscreen' or nil)",
  `if mode and not (w.workspace and w.workspace.id == ${GAMES_WORKSPACE}) then`,
  ' local over = false',
  ' for _, c in ipairs(hl.get_windows()) do if c.address ~= w.address and not c.pinned and c.allowed_over_fullscreen and c.workspace and w.workspace and c.workspace.id == w.workspace.id then over = true end end',
  " if over then hl.dispatch(hl.dsp.window.fullscreen({ mode = mode, action = 'unset', window = w })); hl.dispatch(hl.dsp.window.fullscreen({ mode = mode, action = 'set', window = w })) end",
  'end;',
  "hl.dispatch(hl.dsp.window.alter_zorder({ mode = 'top', window = w }))",
].join(' '));
/**
 * The glass's blur (the taskbar's, panel windows'): Settings → Appearance's
 * interface blur, in CSS pixels (0–60), as Hyprland's one blur for every
 * see-through window (size about a quarter of it: 30 px is 8, Atmos's own
 * from the start). 0 turns it off.
 */
function blur(px) {
  const value = integer(px, 0, 60, 'a blur');
  return `hl.config({ decoration = { blur = { enabled = ${value > 0 ? 'true' : 'false'}, size = ${Math.max(1, Math.round(value / 4))}, passes = 2 } } })`;
}
/**
 * Every window's corners (Settings → Appearance → Style, the theme's), in CSS pixels (0–24): hyprland.lua's
 * atmosCorners rounds each window by it from its next tick (square while maximised, snapped or tiled; the taskbar,
 * the snip square always).
 */
function corners(px) {
  return `if atmosCorners and atmosCorners.set then atmosCorners.set(${integer(px, 0, 24, 'a corner radius')}) end`;
}
const FONT_FAMILY = /^[A-Za-z0-9 ._-]{1,80}$/;
/**
 * Edge light's style (edge-light-presets.cjs edgeLightLook: { mode, colour "r,g,b", strength, reach, width, outer }) as
 * style{}'s light_* fields, each a number within the compositor's bounds; none without one.
 */
function lightFields(look, colour) {
  if (!look || typeof look !== 'object') return [];
  const within = (value, low, high, what) => {
    const number = Number(value);
    if (!Number.isFinite(number) || number < low || number > high) throw new HyprArgumentError(`Not ${what}`);
    return Math.round(number * 1000) / 1000;
  };
  // Ambient's colours (the wallpaper's, 24 of them), or none: a list either way, so a style without them clears them.
  const tones = Array.isArray(look.tones) ? look.tones : [];
  if (tones.length !== 0 && tones.length !== 24) throw new HyprArgumentError('Not a grid of tones');
  return [`light_mode = ${Math.round(within(look.mode, 0, 5, 'a light mode'))}`, `light_colour = ${colour(look.colour)}`,
    `light_strength = ${within(look.strength, 0.1, 4, 'a strength')}`, `light_reach = ${within(look.reach, 20, 1000, 'a reach')}`,
    `light_width = ${within(look.width, 0.5, 8, 'a width')}`, `light_outer = ${within(look.outer, 0, 64, 'an outer')}`,
    `light_tones = { ${tones.map(colour).join(', ')} }`];
}
/**
 * Atmos's look for the title bars its compositor puts on apps' windows
 * (compositor/hyprland/src/atmos, hl.atmos.style), from the appearance the
 * desktop window sends (shell-windows.cjs TO_SHELL.appearance): the ink and
 * the surface as integers, the interface's opacity in thousandths, whether
 * Glass Windows is off (solid) or the theme black (AMOLED), and the font's
 * families, each letters, digits, spaces and . _ - only (CSS's quotes
 * dropped; a family with anything else is left out).
 */
function barStyle({ ink, surface, opacity, solid = false, black = false, light = false, lightLook = null, font = '', still = false } = {}) {
  const colour = value => {
    const parts = /^(\d{1,3}),(\d{1,3}),(\d{1,3})$/.exec(typeof value === 'string' ? value : '');
    if (!parts || parts.slice(1).some(part => Number(part) > 255)) throw new HyprArgumentError('Not a colour');
    return (Number(parts[1]) << 16) | (Number(parts[2]) << 8) | Number(parts[3]);
  };
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new HyprArgumentError('Not an opacity');
  const families = String(typeof font === 'string' ? font : '').replace(/["']/g, '').split(',')
    .map(family => family.trim()).filter(family => FONT_FAMILY.test(family)).slice(0, 8).join(',');
  const fields = [`ink = ${colour(ink)}`, `surface = ${colour(surface)}`, `opacity = ${Math.round(opacity * 1000)}/1000`,
    `solid = ${solid === true}`, `black = ${black === true}`, `light = ${light === true}`, `still = ${still === true}`,
    ...lightFields(lightLook, colour), ...(families ? [`font = "${families}"`] : [])];
  return `hl.atmos.style({ ${fields.join(', ')} })`;
}
/** restack's part in Hyprland (hyprland.lua atmosShell.rescue): maximised Atmos's way, covering windows set again, edges and keys let go. */
const rescue = () => 'if atmosShell and atmosShell.rescue then atmosShell.rescue() end';
/** The shell's timers stopped while the screen is locked, and going again (hyprland.lua atmosShell.pause). */
const shellPaused = paused => `if atmosShell and atmosShell.pause then atmosShell.pause(${paused === true ? 'true' : 'false'}) end`;
/** Maximised or back, Atmos's way (hyprland.lua atmosMax): the work area, or where it was. */
const maximiseWindow = addr => withWindow(addr, 'if atmosMax and atmosMax.toggle then atmosMax.toggle(w) end');
/** The work area maximised windows fill (hyprland.lua atmosMax): the screen above the taskbar. */
function workArea({ x, y, width, height }) {
  return `if atmosMax and atmosMax.setArea then atmosMax.setArea(${integer(x, 0, 65535, 'a place')}, ${integer(y, 0, 65535, 'a place')}, ${integer(width, 1, 65535, 'a width')}, ${integer(height, 1, 65535, 'a height')}) end`;
}
/**
 * Snapped to a part of the work area (hyprland.lua atmosSnap: the same
 * names): a half, a quarter, or "top", maximised.
 */
const SNAP_ZONES = Object.freeze(['left', 'right', 'top', 'top-half', 'bottom-half', 'top-left', 'top-right', 'bottom-left', 'bottom-right']);
const closeWindow = addr => withWindow(addr, 'hl.dispatch(hl.dsp.window.close({ window = w }))');
/**
 * Paste in a window (clipboard history, Super+V: clipboard-history.cjs
 * pasteKeys): Hyprland sends it Ctrl+V, or Ctrl+Shift+V in a terminal.
 */
const PASTE_MODS = Object.freeze({ plain: 'CTRL', terminal: 'CTRL SHIFT' });
const paste = (addr, keys) => withWindow(addr, `hl.dispatch(hl.dsp.send_shortcut({ mods = '${PASTE_MODS[oneOf(keys, Object.keys(PASTE_MODS), 'paste keys')]}', key = 'V', window = w }))`);
/**
 * Pinned (on every workspace, over unpinned windows). `enable`, not a toggle: the shell's windows have no
 * other pin (hyprland.lua's rule goes by title, so it pins nothing), and one asked twice stays pinned.
 */
const pinWindow = addr => withWindow(addr, "hl.dispatch(hl.dsp.window.pin({ action = 'enable', window = w }))");

/**
 * What hyprland.lua knows each of Atmos's own windows as (its `atmosWindows`): the desktop window, or
 * one of the shell's (shell-windows.cjs SURFACES, the same names). Lua gives these what no app may have
 * (kept in place, spared by Super+Shift+Q, left be by maximise, snapping and Super+D), so it learns them
 * from Atmos alone, by address (own-windows.cjs), never by a title or class,
 * which any app chooses.
 */
const ATMOS_ROLES = Object.freeze(['desktop', 'taskbar', 'bar', 'switcher', 'flyout', 'snip', 'leave', 'wallpaper']);
/** One of Atmos's own windows, with its role: only while it's there (Lua forgets it as it closes). */
// …and its Backdrop Shadow as Settings has it for that role (hyprland.lua atmosShadow), as it becomes one.
// The other roles cast none, even where "every window" gave them one as they opened, before Atmos could say whose
// they are (3 Nov 2026: the launcher, after a restart). hyprland.lua's apply leaves them be, so it's put back here.
const NOT_LIT = 'if atmosShadow and atmosShadow.lit then atmosShadow.lit[w.address] = nil end hl.dispatch(hl.dsp.window.set_prop({ prop = "no_shadow", value = "1", window = w })) ';
const registerAtmos = (addr, role) => withWindow(addr, `if atmosWindows then atmosWindows[w.address] = '${oneOf(role, ATMOS_ROLES, 'a role')}' end ${SHADOW_ROLES.includes(role) ? '' : NOT_LIT}if atmosShadow and atmosShadow.apply then atmosShadow.apply(w) end`);

/**
 * Backdrop Shadow where Settings put it (surfaces.js): on the shell's windows by role
 * ('taskbar'), off on the rest; on every window that isn't one of the shell's (Atmos's panels' and Settings',
 * apps') with 'windows' among them; and on apps' windows by window class (plain characters only, as surfaces.js
 * takes them: anything else is left out, never put in the text). hyprland.lua atmosShadow; nothing where the
 * running hyprland.lua is older (one from before 29 Oct leaves 'windows' out).
 */
const SHADOW_ROLES = Object.freeze(['taskbar']);
const APP_CLASS = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
function shadow(roles, apps = []) {
  const on = new Set(Array.isArray(roles) ? roles : []);
  const classes = [...new Set((Array.isArray(apps) ? apps : []).filter(name => typeof name === 'string' && APP_CLASS.test(name)))].slice(0, 64);
  const byClass = classes.length ? `{ ${classes.map(name => `['${name}'] = true`).join(', ')} }` : '{}';
  return `if atmosShadow and atmosShadow.set then atmosShadow.set({ ${SHADOW_ROLES.map(role => `${role} = ${on.has(role)}`).join(', ')} }, ${byClass}${on.has('windows') ? ', true' : ''}) end`;
}
/** How dark that shadow is (the taskbar's and every window's: the compositor has one): hyprland.lua's own on dark, well under half on light. */
const shadowShade = light => `hl.config({ decoration = { shadow = { color = "rgba(000000${light ? '1f' : '4d'})", color_inactive = "rgba(000000${light ? '0f' : '26'})" } } })`;
/** No longer one of Atmos's own windows (gone from Atmos's window list), whether Hyprland still has it or not. */
const forgetAtmos = addr => `if atmosWindows then atmosWindows['${address(addr)}'] = nil end`;

/**
 * A shell window's place, kept by hyprland.lua (atmosShell.keep): if it's
 * ever moved or resized by anything but Atmos (a drag at its edge), it's
 * put back at once. `screen`: another than the main one, which it stays on. Nothing where hyprland.lua is older and has no keeper.
 */
function keepWindow(addr, { x, y, width, height, screen }) {
  const numbers = [integer(x, -65535, 65535, 'a position'), integer(y, -65535, 65535, 'a position'), integer(width, 1, 65535, 'a width'), integer(height, 1, 65535, 'a height')];
  return withWindow(addr, `if atmosShell and atmosShell.keep then atmosShell.keep(w, ${numbers.join(', ')}${screen ? `, '${screenName(screen)}'` : ''}) end`);
}

/** Another screen's wallpaper: under every window, and never given the keyboard (a click on it would bring it over them). */
const underAll = addr => withWindow(addr, "hl.dispatch(hl.dsp.window.set_prop({ prop = 'no_focus', value = '1', window = w })); hl.dispatch(hl.dsp.window.alter_zorder({ mode = 'bottom', window = w }))");

/** A shell popup with the keyboard (the command bar, a taskbar flyout) open or not: while one is, the keyboard doesn't move with the mouse (hyprland.lua atmosShell.barOpen; shell-host.cjs holdsKeyboard). */
const barOpen = open => `if atmosShell and atmosShell.barOpen then atmosShell.barOpen(${open === true ? 'true' : 'false'}) end`;
/**
 * Alt+Tab's keys (hyprland.lua atmosSwitcher.keys): Esc, Enter and the
 * arrows, on while it's open, so they work wherever the
 * keyboard is; `holding`: Alt+Tab held, so Alt coming up chooses.
 */
const switcherKeys = (on, { holding = false } = {}) => `if atmosSwitcher and atmosSwitcher.keys then atmosSwitcher.keys(${on === true ? 'true' : 'false'}, ${on === true && holding === true ? 'true' : 'false'}) end`;

/** The Ctrl+Alt+Delete screen is on the screen, or away (hyprland.lua atmosLeave: the key again logs out while it is). */
const leaveOpen = on => `if atmosLeave and atmosLeave.set then atmosLeave.set(${on === true ? 'true' : 'false'}) end`;

/** Size, then place (Hyprland 0.56's resize keeps a window's centre). */
function placeWindow(addr, { x, y, width, height }) {
  const parts = [];
  if (width !== undefined || height !== undefined) {
    parts.push(`hl.dispatch(hl.dsp.window.resize({ x = ${integer(width, 1, 65535, 'a width')}, y = ${integer(height, 1, 65535, 'a height')}, window = w }))`);
  }
  if (x !== undefined || y !== undefined) {
    parts.push(`hl.dispatch(hl.dsp.window.move({ x = ${integer(x, -65535, 65535, 'a position')}, y = ${integer(y, -65535, 65535, 'a position')}, window = w }))`);
  }
  if (!parts.length) throw new HyprArgumentError('Nothing to place');
  return withWindow(addr, parts.join('; '));
}

// Where Atmos's app windows go as they map, given to Hyprland ahead (run, not kept in hyprland.lua): a
// window.open hook (atmosShell.opened, wrapped) places a window titled so at once, maximised if it was, so it never shows where
// Hyprland first put it (12 Oct: Settings centred, then maximised). One hook a login; the places each time.
// By title, as it runs while the window maps, before Atmos can know its address (registerAtmos); and only a
// window of Atmos's own process (`pid`), which Hyprland has from the window's connection, not from the app: an
// app titled "Settings" with class atmos isn't placed. The pid is said with the places, as a new Atmos (a
// reload) has another.
const OPEN_TITLE = /^[A-Za-z0-9 ._-]{1,60}$/;
/** The highest process id Linux gives (pid_max at most 2^22). */
const PID_MAX = 4194304;
/** Each { title, x, y, width, height, maximised }: where a window of that title, from process `pid` (Atmos's), goes as it opens. */
function placeOnOpen(places, pid) {
  const self = integer(pid, 1, PID_MAX, 'a process id');
  const wanted = places.map(({ title, x, y, width, height, maximised }) => {
    if (typeof title !== 'string' || !OPEN_TITLE.test(title)) throw new HyprArgumentError('Not a title');
    return `['${title}'] = { x = ${integer(x, -65535, 65535, 'a position')}, y = ${integer(y, -65535, 65535, 'a position')}, width = ${integer(width, 1, 65535, 'a width')}, height = ${integer(height, 1, 65535, 'a height')}, max = ${maximised === true ? 'true' : 'false'} }`;
  });
  return 'if atmosShell and not atmosOpening then '
    + 'atmosOpening = { wanted = {}, done = {}, placed = {} }; '
    // The windows open now are placed already: only those that open from here on.
    + 'for _, c in ipairs(hl.get_windows()) do if c.address then atmosOpening.done[c.address] = true end end; '
    // Hyprland's window.open already calls atmosShell.opened (hyprland.lua): wrapped, not another listener.
    + 'local opened = atmosShell and atmosShell.opened; '
    + 'atmosShell.opened = function() if opened then opened() end; for _, c in ipairs(hl.get_windows()) do '
    + 'local p = c.address and c.class == "atmos" and c.pid == atmosOpening.pid and not atmosOpening.done[c.address] and atmosOpening.wanted[c.title]; '
    + 'if c.address then atmosOpening.done[c.address] = true end; '
    + 'if p then atmosOpening.placed[c.address] = true; if atmosScreens then atmosScreens.bring(c) end; hl.dispatch(hl.dsp.window.resize({ x = p.width, y = p.height, window = c })); hl.dispatch(hl.dsp.window.move({ x = p.x, y = p.y, window = c })); '
    + 'if p.max and atmosMax and atmosMax.maximise then atmosMax.last[c.address] = { x = p.x, y = p.y, width = p.width, height = p.height }; atmosMax.maximise(c) end end '
    + 'end end end; '
    + `if atmosOpening then atmosOpening.wanted = { ${wanted.join(', ')} }; atmosOpening.pid = ${self} end`;
}
/**
 * Atmos told when Hyprland squares or rounds a window's corners (`atmosMax.squareCorners`: maximised,
 * snapped, put back, by a drag or a key too, which raise no event Atmos hears): wrapped at run time, once a
 * login, to run `atmos-control square` on a change, so the window's page knows (its edge: panel.css).
 */
const squareSignal = () => 'if atmosMax and atmosMax.squareCorners and not atmosSquareSaid then atmosSquareSaid = true; '
  + 'local inner = atmosMax.squareCorners; '
  + 'atmosMax.squareCorners = function() local before = {}; for a in pairs(atmosMax.square) do before[a] = true end; inner(); '
  + 'local changed = false; for a in pairs(atmosMax.square) do if before[a] then before[a] = nil else changed = true end end; '
  + 'if changed or next(before) ~= nil then hl.exec_cmd("/usr/bin/atmos-control square") end end end';
/** A window placed as Atmos found it mapped, unless the open hook (placeOnOpen) placed it already. */
function placeUnlessOpened(addr, { x, y, width, height }, maximised) {
  const place = `if atmosScreens then atmosScreens.bring(w) end; hl.dispatch(hl.dsp.window.resize({ x = ${integer(width, 1, 65535, 'a width')}, y = ${integer(height, 1, 65535, 'a height')}, window = w })); hl.dispatch(hl.dsp.window.move({ x = ${integer(x, -65535, 65535, 'a position')}, y = ${integer(y, -65535, 65535, 'a position')}, window = w }))`;
  const max = maximised ? '; if atmosMax and atmosMax.max and atmosMax.maximise and not atmosMax.max[w.address] then atmosMax.maximise(w) end' : '';
  return withWindow(addr, `if not (atmosOpening and atmosOpening.placed and atmosOpening.placed[w.address]) then ${place}${max} end`);
}

function fullscreen(addr, mode, action = 'toggle') {
  return withWindow(addr, `hl.dispatch(hl.dsp.window.fullscreen({ mode = '${oneOf(mode, FULLSCREEN_MODES, 'a fullscreen mode')}', action = '${oneOf(action, FULLSCREEN_ACTIONS, 'a fullscreen action')}', window = w }))`);
}

/** To a workspace, the view staying where it is unless `follow`. */
function toWorkspace(addr, target, { follow = false } = {}) {
  return withWindow(addr, `hl.dispatch(hl.dsp.window.move({ workspace = ${workspace(target)}, follow = ${follow === true ? 'true' : 'false'}, window = w }))`);
}

/**
 * Start an installed app by its desktop file's id (desktop-entries.cjs):
 * Hyprland runs gtk-launch, which reads the .desktop file itself, so the
 * app is Hyprland's child (it outlives Atmos) and Hyprland's rules place it.
 * The id is the only text that goes in: letters, digits, space, . _ + - and
 * ".desktop", so it can't end the Lua string (") nor the shell's (').
 */
const DESKTOP_ID = /^[A-Za-z0-9][A-Za-z0-9 ._+-]{0,200}\.desktop$/;
function launchApp(id) {
  if (typeof id !== 'string' || !DESKTOP_ID.test(id)) throw new HyprArgumentError('Not an app');
  return `hl.dispatch(hl.dsp.exec_cmd("/usr/bin/gtk-launch '${id}'"))`;
}

/** The window grid's points (hyprland.lua atmosGrid): what you drag or resize comes to a line; 0, none. */
function windowGrid(points) {
  if (!Number.isInteger(points) || points < 0 || points > 128) throw new HyprArgumentError('Not a window grid');
  // (A hyprland.lua from before 2.0.32, until you log out, has no `set`.)
  return `if atmosGrid.set then atmosGrid.set(${points}) else atmosGrid.size = ${points} end`;
}

module.exports = {
  ADDRESS, SPECIAL_WORKSPACES, GAMES_WORKSPACE, TASKBAR_HEIGHT, HYPRCTL, OWN_HYPRCTL, hyprctlOn,
  DESKTOP_ID, SNAP_ZONES, ATMOS_ROLES, PID_MAX,
  lua: { underAll, squareWindow, noBlurWindow, blurWindow, scale, mainScreen, pointer, keyboard, reserved, windowGrid, cursorVisible, luaReport, focusWindow, pointerAgain, canvasGrab, canvasZoom, canvasFit, orderRead, orderGo, orderKeep, orderUndo, showDesktop, launcherShape, raiseWindow, maximiseWindow, placeOnOpen, placeUnlessOpened, squareSignal, workArea, rescue, shellPaused, blur, corners, mouse, shadow, shadowShade, barStyle, closeWindow, paste, pinWindow, placeWindow, keepWindow, registerAtmos, forgetAtmos, switcherKeys, leaveOpen, barOpen, fullscreen, toWorkspace, launchApp },
};
