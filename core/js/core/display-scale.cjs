/**
 * The display scale (Settings → Appearance → Scale), in the Atmos session on
 * Hyprland: the main screen's, not Atmos's own zoom. Applied at once through
 * hyprland.lua (atmosScreens.set), and saved for the next login in
 * Atmos's folder as display.conf ("scale 1.25"), which linux/hyprland.lua
 * reads as text.
 *
 * Hyprland takes a scale only if it divides the screen into whole pixels,
 * in steps of 1/120, and otherwise picks the nearest that does, with a red
 * warning. Atmos snaps first, the way Hyprland does (Monitor.cpp), and
 * hands it the exact fraction, so there's never a warning.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SCALE_OPTIONS = Object.freeze([100, 125, 150, 175, 200]);
// A cursor theme's name as display.conf keeps it, and hyprland.lua reads it
// (its pattern there the same): a folder's name, no path, no quotes.
const CURSOR_THEME_NAME = /^[A-Za-z0-9][A-Za-z0-9._+ -]{0,63}$/;
// The keyboard layout and variant as display.conf keeps them (keyboard-layout.cjs;
// linux/programs/atmos-session reads them at login, with the same characters): XKB's names.
const KEYBOARD_LAYOUT_NAME = /^[a-z0-9_]{1,32}$/;
const KEYBOARD_VARIANT_NAME = /^[A-Za-z0-9_-]{1,64}$/;
// The pointer's sizes on offer (points: Hyprland draws them at the scale, 30 real pixels for 24 at 125%), and
// any other between CURSOR_MIN and CURSOR_MAX (19 Oct: a size of your own; hyprland.lua takes the same).
const CURSOR_SIZES = Object.freeze([24, 32, 40, 48]);
const CURSOR_MIN = 16, CURSOR_MAX = 128;
// The main screen's connector as display.conf keeps it (hyprland.lua the same): DP-1, HDMI-A-1, eDP-1.
const SCREEN_NAME = /^[A-Za-z0-9-]{1,32}$/;
const cursorSizeOk = size => Number.isInteger(size) && size >= CURSOR_MIN && size <= CURSOR_MAX;
// A scale of your own, in whole percents, as far as hyprland.lua takes one at login (1 to 3).
const SCALE_MIN = 100, SCALE_MAX = 300;
// Settings → Keyboard & Mouse (mouse-settings.cjs, 17 Dec): the pointer's speed and the wheel's, whole percents of
// how Atmos moves them unasked (100: one count a real pixel, the wheel as Hyprland has it); hyprland.lua takes the same.
const MOUSE_SPEED_MIN = 25, MOUSE_SPEED_MAX = 200, MOUSE_SCROLL_MIN = 25, MOUSE_SCROLL_MAX = 300;
const percentIn = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/**
 * The scale Hyprland would use for `wanted` on a width × height screen, as
 * 120ths (an integer), or null when there's none near. Hyprland's search:
 * the nearest step of 1/120 first, then one step up and one down, out to 89.
 */
function snapSteps(width, height, wanted) {
  const whole = steps => Number.isInteger(width * 120 / steps) && Number.isInteger(height * 120 / steps);
  const first = Math.round(wanted * 120);
  if (first > 0 && whole(first)) return first;
  for (let i = 1; i < 90; i++) {
    if (whole(first + i)) return first + i;
    if (first - i > 0 && whole(first - i)) return first - i;
  }
  return null;
}

/** Settings' choices for a screen: [{ percent, steps, scale, exact, width, height }] (the logical size); `percents` others. */
function scaleChoices(width, height, percents = SCALE_OPTIONS) {
  return percents.map(percent => {
    const steps = snapSteps(width, height, percent / 100);
    if (steps === null) return null;
    return {
      percent, steps, scale: steps / 120, exact: steps === Math.round(percent * 1.2),
      width: width * 120 / steps, height: height * 120 / steps,
    };
  }).filter(Boolean);
}

/**
 * The main screen from `hyprctl monitors -j`: the one at 0,0 (hyprland.lua atmosScreens keeps it there), never the one with
 * the pointer. `others`: the rest, each where its windows may go, in points, and all of it (`whole`).
 */
function readMonitor(json) {
  const monitors = JSON.parse(json).filter(item => item.name !== 'FALLBACK' && !(item.mirrorOf && item.mirrorOf !== 'none'));
  const monitor = monitors.find(item => item.x === 0 && item.y === 0) || monitors[0];
  if (!monitor) throw new Error('No screen');
  return {
    id: monitor.id, others: monitors.filter(item => item !== monitor).map(otherScreen),
    name: String(monitor.name), description: String(monitor.description || ''),
    width: monitor.width, height: monitor.height, refreshRate: monitor.refreshRate,
    scale: monitor.scale, physicalWidth: monitor.physicalWidth, physicalHeight: monitor.physicalHeight,
  };
}

function otherScreen({ id, name, description, x, y, width, height, scale, reserved = [] }) {
  const [left = 0, top = 0, right = 0, bottom = 0] = reserved;
  return { id, name: String(name), description: String(description || ''), x: x + left, y: y + top, width: Math.round(width / scale) - left - right, height: Math.round(height / scale) - top - bottom,
    whole: { x, y, width: Math.round(width / scale), height: Math.round(height / scale) } };
}

// The Lua is hypr.cjs's (the one place Atmos builds Lua for Hyprland): only
// integers go in.
const { TASKBAR_HEIGHT, HYPRCTL, lua: hyprLua } = require('./hypr.cjs');
const { EDGE_LIGHT_PRESETS, DEFAULT_EDGE_LIGHT_PRESET, isPresetId } = require('../../system/appearance/edge-light-presets.cjs');
/** Hyprland's Lua for the kept space: the taskbar's (all of it, or none while it hides itself). */
const reservedLua = autohide => hyprLua.reserved(autohide);
/** Hyprland's Lua for a scale of `steps`/120. */
const scaleLua = steps => hyprLua.scale(steps);
/** Hyprland's Lua for the mouse at a scale of `steps`/120: one count, one real pixel (hypr.cjs pointer). */
const pointerLua = (steps, speed = 100) => hyprLua.pointer(steps, speed);

/** The window grid's points Settings offers (0: off); hyprland.lua reads the same. */
const WINDOW_GRIDS = Object.freeze([0, 16, 32, 64, 128]);
/** Until you choose; off is "window-grid-last" alone, the size to go back to. */
const WINDOW_GRID_DEFAULT = 64;
/**
 * display.conf read: { scale (a number or null), autohide, shellWindows }.
 * shellWindows: the taskbar, command bar and Alt+Tab as windows of their own;
 * on unless "shell-windows 0" turns them off. linux/hyprland.lua reads the
 * scale and auto-hide; the taskbar's centring is Atmos's alone (hyprland.lua
 * passes over lines it doesn't know).
 */
function readDisplayConf(text) {
  const saved = { scale: null, mainScreen: null, autohide: false, shellWindows: true, edgeLight: true, edgeLightStyle: DEFAULT_EDGE_LIGHT_PRESET, cursorTheme: null, cursorSize: null, keyboardLayout: null, keyboardVariant: null,
    mouseSpeed: 100, mouseAccel: false, mouseNatural: false, mouseScroll: 100, mouseLeftHanded: false, touchpadNatural: false, touchpadTap: true, windowGrid: WINDOW_GRID_DEFAULT };
  let gridSaid = false;
  for (const line of String(text || '').split('\n')) {
    // The pointer's look (Settings → Appearance → Cursor; cursor-theme.cjs), which hyprland.lua sets at login.
    const theme = /^\s*cursor-theme\s+(.+?)\s*$/.exec(line);
    if (theme && CURSOR_THEME_NAME.test(theme[1])) saved.cursorTheme = theme[1];
    const size = /^\s*cursor-size\s+(\d+)\s*$/.exec(line);
    if (size && cursorSizeOk(Number(size[1]))) saved.cursorSize = Number(size[1]);
    // The keyboard layout (Settings → Keyboard & Mouse; keyboard-layout.cjs), which atmos-session hands Hyprland at login.
    const layout = /^\s*keyboard-layout\s+(\S+)\s*$/.exec(line);
    if (layout && KEYBOARD_LAYOUT_NAME.test(layout[1])) saved.keyboardLayout = layout[1];
    const variant = /^\s*keyboard-variant\s+(\S+)\s*$/.exec(line);
    if (variant && KEYBOARD_VARIANT_NAME.test(variant[1])) saved.keyboardVariant = variant[1];
    if (/^\s*shell-windows\s+0\s*$/.test(line)) saved.shellWindows = false;
    // The mouse (Settings → Keyboard & Mouse; mouse-settings.cjs), which hyprland.lua sets at login.
    const speed = /^\s*mouse-speed\s+(\d+)\s*$/.exec(line);
    if (speed && percentIn(Number(speed[1]), MOUSE_SPEED_MIN, MOUSE_SPEED_MAX)) saved.mouseSpeed = Number(speed[1]);
    const wheel = /^\s*mouse-scroll\s+(\d+)\s*$/.exec(line);
    if (wheel && percentIn(Number(wheel[1]), MOUSE_SCROLL_MIN, MOUSE_SCROLL_MAX)) saved.mouseScroll = Number(wheel[1]);
    if (/^\s*mouse-accel\s+1\s*$/.test(line)) saved.mouseAccel = true;
    if (/^\s*mouse-natural\s+1\s*$/.test(line)) saved.mouseNatural = true;
    if (/^\s*mouse-left-handed\s+1\s*$/.test(line)) saved.mouseLeftHanded = true;
    if (/^\s*touchpad-natural\s+1\s*$/.test(line)) saved.touchpadNatural = true;
    if (/^\s*touchpad-tap\s+0\s*$/.test(line)) saved.touchpadTap = false;
    const scale = /^\s*scale\s+(\d+\.?\d*)\s*$/.exec(line);
    if (scale && Number(scale[1]) >= 1 && Number(scale[1]) <= 3) saved.scale = Number(scale[1]);
    if (/^\s*taskbar-autohide\s+1\s*$/.test(line)) saved.autohide = true;
    const main = /^\s*main-screen\s+(\S+)\s*$/.exec(line);
    if (main && SCREEN_NAME.test(main[1])) saved.mainScreen = main[1];
    const grid = /^\s*window-grid\s+(\d+)\s*$/.exec(line);
    if (grid && WINDOW_GRIDS.includes(Number(grid[1]))) { saved.windowGrid = Number(grid[1]); gridSaid = true; }
    // Off: the size it had, for the desktop menu's Snap to grid to turn on again.
    const last = /^\s*window-grid-last\s+(\d+)\s*$/.exec(line);
    if (last && WINDOW_GRIDS.includes(Number(last[1]))) { saved.windowGridLast = Number(last[1]); if (!gridSaid) saved.windowGrid = 0; }
    // Edge light (Settings → Desktop → Glass): the same (src/atmos/rim.cpp), and on the same way.
    const light = /^\s*edge-light\s+([01])\s*$/.exec(line);
    if (light) saved.edgeLight = light[1] === '1';
    // …and its style, one of edge-light-presets.cjs's (anything else: the first, a line).
    const style = /^\s*edge-light-style\s+(\S+)\s*$/.exec(line);
    if (style && isPresetId(style[1])) saved.edgeLightStyle = style[1];
  }
  return saved;
}

/** display.conf's text for what's saved: "scale 1.25" and "taskbar-autohide 1" when on. */
function displayConfText({ scale, mainScreen = null, autohide, shellWindows = true, edgeLight = true, edgeLightStyle = DEFAULT_EDGE_LIGHT_PRESET, cursorTheme = null, cursorSize = null, keyboardLayout = null, keyboardVariant = null,
  mouseSpeed = 100, mouseAccel = false, mouseNatural = false, mouseScroll = 100, mouseLeftHanded = false, touchpadNatural = false, touchpadTap = true, windowGrid = WINDOW_GRID_DEFAULT, windowGridLast = 0 }) {
  const cursor = `${cursorTheme && CURSOR_THEME_NAME.test(cursorTheme) ? `cursor-theme ${cursorTheme}\n` : ''}${cursorSizeOk(cursorSize) ? `cursor-size ${cursorSize}\n` : ''}`;
  // A variant only with its layout: alone it would belong to the system's.
  const keyboard = keyboardLayout && KEYBOARD_LAYOUT_NAME.test(keyboardLayout)
    ? `keyboard-layout ${keyboardLayout}\n${keyboardVariant && KEYBOARD_VARIANT_NAME.test(keyboardVariant) ? `keyboard-variant ${keyboardVariant}\n` : ''}` : '';
  // The mouse: only what differs from how Atmos has it unasked.
  const mouse = [
    percentIn(mouseSpeed, MOUSE_SPEED_MIN, MOUSE_SPEED_MAX) && mouseSpeed !== 100 ? `mouse-speed ${mouseSpeed}` : '',
    mouseAccel === true ? 'mouse-accel 1' : '',
    percentIn(mouseScroll, MOUSE_SCROLL_MIN, MOUSE_SCROLL_MAX) && mouseScroll !== 100 ? `mouse-scroll ${mouseScroll}` : '',
    mouseNatural === true ? 'mouse-natural 1' : '',
    mouseLeftHanded === true ? 'mouse-left-handed 1' : '',
    touchpadNatural === true ? 'touchpad-natural 1' : '',
    touchpadTap === false ? 'touchpad-tap 0' : '',
  ].filter(Boolean).map(line => `${line}\n`).join('');
  return `${scale ? `scale ${+scale.toFixed(6)}\n` : ''}${mainScreen && SCREEN_NAME.test(mainScreen) ? `main-screen ${mainScreen}\n` : ''}${autohide ? 'taskbar-autohide 1\n' : ''}${shellWindows === false ? 'shell-windows 0\n' : ''}${edgeLight === false ? 'edge-light 0\n' : ''}${isPresetId(edgeLightStyle) && edgeLightStyle !== DEFAULT_EDGE_LIGHT_PRESET ? `edge-light-style ${edgeLightStyle}\n` : ''}${windowGrid === 0 ? `window-grid-last ${windowGridLast && WINDOW_GRIDS.includes(windowGridLast) ? windowGridLast : WINDOW_GRID_DEFAULT}\n` : windowGrid !== WINDOW_GRID_DEFAULT && WINDOW_GRIDS.includes(windowGrid) ? `window-grid ${windowGrid}\n` : ''}${cursor}${keyboard}${mouse}`;
}

/** Change what's saved in `file`, keeping the rest: written whole, then put in place. */
function updateDisplayConf(file, changes) {
  let saved = readDisplayConf('');
  try { saved = readDisplayConf(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const next = { ...saved, ...changes };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, displayConfText(next));
  fs.renameSync(`${file}.tmp`, file);
  return next;
}

/**
 * run(file, args) → Promise<{ code, stdout, stderr }>; file: display.conf.
 *   get()          → { monitor, choices, current (percent or null) }
 *   set(percent)   → applies and saves; { scale, percent, width, height }
 */
function createDisplayScale({ run, file, hyprctl = HYPRCTL }) {
  const saved = () => {
    try { return readDisplayConf(fs.readFileSync(file, 'utf8')); } catch { return readDisplayConf(''); }
  };
  const savedAutohide = () => saved().autohide;
  async function monitor() {
    const result = await run(hyprctl, ['monitors', '-j']);
    if (result.code !== 0) throw new Error('Hyprland didn’t answer');
    return readMonitor(result.stdout);
  }
  return {
    async get() {
      const screen = await monitor();
      const choices = scaleChoices(screen.width, screen.height);
      const current = choices.find(choice => Math.abs(choice.scale - screen.scale) < 0.001)?.percent ?? null;
      return { monitor: screen, choices, current, custom: { min: SCALE_MIN, max: SCALE_MAX }, autohide: savedAutohide(), shellWindows: saved().shellWindows, edgeLight: saved().edgeLight, windowGrid: saved().windowGrid,
        // Edge light's styles to choose from (their names and what each is), and the one chosen.
        edgeLightStyle: saved().edgeLightStyle, edgeLightStyles: EDGE_LIGHT_PRESETS.map(({ id, label, about }) => ({ id, label, about })) };
    },
    /** The main screen, one of those there: the compositor told, saved, and done once it's at 0,0 (2 s at most). */
    async setMain(name) {
      const now = await monitor();
      if (now.name === name) return { main: name };
      if (!now.others.some(other => other.name === name)) throw new Error('That screen isn’t there');
      const applied = await run(hyprctl, ['eval', hyprLua.mainScreen(name)]);
      if (applied.code !== 0 || !/^ok\b/.test(String(applied.stdout).trim())) {
        throw new Error(`Hyprland refused it: ${String(applied.stdout || applied.stderr).trim().slice(0, 160)}`);
      }
      updateDisplayConf(file, { mainScreen: name });
      for (const until = Date.now() + 2000; Date.now() < until;) {
        if ((await monitor()).name === name) break;
        await new Promise(resolve => setTimeout(resolve, 15));
      }
      return { main: name };
    },
    /** Whether the taskbar hides itself, as saved. */
    autohide: () => savedAutohide(),
    /** The taskbar's own settings, as saved: { autohide, shellWindows }. */
    taskbar: () => ({ autohide: saved().autohide, shellWindows: saved().shellWindows }),
    /** The shell's windows on or off (taken up when Atmos next starts). */
    setShellWindows(on) {
      updateDisplayConf(file, { shellWindows: on === true });
      return { shellWindows: on === true };
    },
    /** Whether windows' edges catch the pointer's light (Edge light), as saved. */
    edgeLight: () => saved().edgeLight,
    /** Edge light on or off, saved (main.js tells the compositor). */
    setEdgeLight(on) {
      updateDisplayConf(file, { edgeLight: on === true });
      return { edgeLight: on === true };
    },
    /** Edge light's style (one of edge-light-presets.cjs's), as saved. */
    edgeLightStyle: () => saved().edgeLightStyle,
    /** Edge light's style chosen, saved (main.js tells the compositor); anything not a preset refused. */
    setEdgeLightStyle(id) {
      if (!isPresetId(id)) throw new Error('Not an edge light style');
      updateDisplayConf(file, { edgeLightStyle: id });
      return { edgeLightStyle: id };
    },
    windowGrid: () => saved().windowGrid,
    /** The window grid (hyprland.lua atmosGrid): the compositor told, then saved. `true`: the size it last had, else 64. */
    async setWindowGrid(size) {
      const was = saved();
      const points = size === true ? was.windowGrid || was.windowGridLast || WINDOW_GRID_DEFAULT : size;
      if (!WINDOW_GRIDS.includes(points)) throw new Error('Not a window grid');
      const applied = await run(hyprctl, ['eval', hyprLua.windowGrid(points)]);
      if (applied.code !== 0 || !/^ok\b/.test(String(applied.stdout).trim())) {
        throw new Error(`Hyprland refused it: ${String(applied.stdout || applied.stderr).trim().slice(0, 160)}`);
      }
      updateDisplayConf(file, { windowGrid: points, windowGridLast: was.windowGrid || was.windowGridLast });
      return { windowGrid: points };
    },
    /** The taskbar hiding itself or not: Hyprland told (its kept space), then saved. */
    async setAutohide(on) {
      const applied = await run(hyprctl, ['eval', reservedLua(on === true)]);
      if (applied.code !== 0 || !/^ok\b/.test(String(applied.stdout).trim())) {
        throw new Error(`Hyprland refused it: ${String(applied.stdout || applied.stderr).trim().slice(0, 160)}`);
      }
      updateDisplayConf(file, { autohide: on === true });
      return { autohide: on === true };
    },
    /** One of the scales, or one of your own (a whole percent, SCALE_MIN to SCALE_MAX), snapped as Hyprland would. */
    async set(percent) {
      if (!SCALE_OPTIONS.includes(percent) && !(Number.isInteger(percent) && percent >= SCALE_MIN && percent <= SCALE_MAX)) throw new Error(`A scale is ${SCALE_MIN}% to ${SCALE_MAX}%`);
      const screen = await monitor();
      const choice = scaleChoices(screen.width, screen.height, [percent])[0];
      if (!choice) throw new Error(`${percent}% doesn’t fit ${screen.width}×${screen.height}`);
      // The scale and the mouse's speed for it, in one eval.
      const applied = await run(hyprctl, ['eval', `${scaleLua(choice.steps)}; ${pointerLua(choice.steps, saved().mouseSpeed)}`]);
      if (applied.code !== 0 || !/^ok\b/.test(String(applied.stdout).trim())) {
        throw new Error(`Hyprland refused it: ${String(applied.stdout || applied.stderr).trim().slice(0, 160)}`);
      }
      // Saved once applied, the rest of display.conf kept.
      updateDisplayConf(file, { scale: choice.steps / 120 });
      // The compositor takes a new scale up with its next frame: not said done before, or the shell is laid out for the
      // old one (23 Dec: the taskbar off the screen's edge). `hyprctl` rounds it to two places; 2 s at most.
      for (const until = Date.now() + 2000; Date.now() < until;) {
        if (Math.abs((await monitor()).scale - choice.scale) < 0.0051) break;
        await new Promise(resolve => setTimeout(resolve, 15));
      }
      return { percent, scale: choice.scale, width: choice.width, height: choice.height, exact: choice.exact };
    },
  };
}

module.exports = { TASKBAR_HEIGHT, reservedLua, SCALE_OPTIONS, MOUSE_SPEED_MIN, MOUSE_SPEED_MAX, MOUSE_SCROLL_MIN, MOUSE_SCROLL_MAX, CURSOR_THEME_NAME, CURSOR_SIZES, CURSOR_MIN, CURSOR_MAX, cursorSizeOk, KEYBOARD_LAYOUT_NAME, KEYBOARD_VARIANT_NAME, snapSteps, scaleChoices, readMonitor, scaleLua, pointerLua, readDisplayConf, displayConfText, updateDisplayConf, createDisplayScale };
