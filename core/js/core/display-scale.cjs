/**
 * The display scale (Settings → Appearance → Scale), in the Atmos session on
 * Hyprland: the whole screen's, not Atmos's own zoom. Applied at once with
 * `hyprctl eval 'hl.monitor({ output = "", scale = N/120 })'` (Hyprland
 * 0.56's Lua config has no `keyword`), and saved for the next login in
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
// linux/atmos-session reads them at login, with the same characters): XKB's names.
const KEYBOARD_LAYOUT_NAME = /^[a-z0-9_]{1,32}$/;
const KEYBOARD_VARIANT_NAME = /^[A-Za-z0-9_-]{1,64}$/;
// The pointer's sizes on offer (points: Hyprland draws them at the scale, 30 real pixels for 24 at 125%), and
// any other between CURSOR_MIN and CURSOR_MAX (19 Oct: a size of your own; hyprland.lua takes the same).
const CURSOR_SIZES = Object.freeze([24, 32, 40, 48]);
const CURSOR_MIN = 16, CURSOR_MAX = 128;
const cursorSizeOk = size => Number.isInteger(size) && size >= CURSOR_MIN && size <= CURSOR_MAX;
// A scale of your own, in whole percents, as far as hyprland.lua takes one at login (1 to 3).
const SCALE_MIN = 100, SCALE_MAX = 300;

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

/** The screen from `hyprctl monitors -j`: the focused one (or the first). */
function readMonitor(json) {
  const monitors = JSON.parse(json);
  const monitor = monitors.find(item => item.focused) || monitors[0];
  if (!monitor) throw new Error('No screen');
  return {
    name: String(monitor.name), description: String(monitor.description || ''),
    width: monitor.width, height: monitor.height, refreshRate: monitor.refreshRate,
    scale: monitor.scale, physicalWidth: monitor.physicalWidth, physicalHeight: monitor.physicalHeight,
  };
}

// The Lua is hypr.cjs's (the one place Atmos builds Lua for Hyprland): only
// integers go in.
const { TASKBAR_HEIGHT, HYPRCTL, lua: hyprLua } = require('./hypr.cjs');
const { EDGE_LIGHT_PRESETS, DEFAULT_EDGE_LIGHT_PRESET, isPresetId } = require('./edge-light-presets.cjs');
/** Hyprland's Lua for the kept space: the taskbar's (all of it, or none while it hides itself). */
const reservedLua = autohide => hyprLua.reserved(autohide);
/** Hyprland's Lua for a scale of `steps`/120. */
const scaleLua = steps => hyprLua.scale(steps);
/** Hyprland's Lua for the mouse at a scale of `steps`/120: one count, one real pixel (hypr.cjs pointer). */
const pointerLua = steps => hyprLua.pointer(steps);

/** display.conf's text for a scale. */
const scaleFileText = steps => `scale ${+(steps / 120).toFixed(6)}\n`;

/**
 * display.conf read: { scale (a number or null), autohide, centre, shellWindows }.
 * shellWindows: the taskbar, command bar and Alt+Tab as windows of their own;
 * on unless "shell-windows 0" turns them off. linux/hyprland.lua reads the
 * scale and auto-hide; the taskbar's centring is Atmos's alone (hyprland.lua
 * passes over lines it doesn't know).
 */
function readDisplayConf(text) {
  const saved = { scale: null, autohide: false, centre: false, shellWindows: true, liquidGlass: true, edgeLight: true, edgeLightStyle: DEFAULT_EDGE_LIGHT_PRESET, cursorTheme: null, cursorSize: null, keyboardLayout: null, keyboardVariant: null };
  for (const line of String(text || '').split('\n')) {
    // The pointer's look (Settings → Appearance → Cursor; cursor-theme.cjs), which hyprland.lua sets at login.
    const theme = /^\s*cursor-theme\s+(.+?)\s*$/.exec(line);
    if (theme && CURSOR_THEME_NAME.test(theme[1])) saved.cursorTheme = theme[1];
    const size = /^\s*cursor-size\s+(\d+)\s*$/.exec(line);
    if (size && cursorSizeOk(Number(size[1]))) saved.cursorSize = Number(size[1]);
    // The keyboard layout (Settings → Hotkeys → Keyboard; keyboard-layout.cjs), which atmos-session hands Hyprland at login.
    const layout = /^\s*keyboard-layout\s+(\S+)\s*$/.exec(line);
    if (layout && KEYBOARD_LAYOUT_NAME.test(layout[1])) saved.keyboardLayout = layout[1];
    const variant = /^\s*keyboard-variant\s+(\S+)\s*$/.exec(line);
    if (variant && KEYBOARD_VARIANT_NAME.test(variant[1])) saved.keyboardVariant = variant[1];
    if (/^\s*shell-windows\s+0\s*$/.test(line)) saved.shellWindows = false;
    const scale = /^\s*scale\s+(\d+\.?\d*)\s*$/.exec(line);
    if (scale && Number(scale[1]) >= 1 && Number(scale[1]) <= 3) saved.scale = Number(scale[1]);
    if (/^\s*taskbar-autohide\s+1\s*$/.test(line)) saved.autohide = true;
    if (/^\s*taskbar-centre\s+1\s*$/.test(line)) saved.centre = true;
    // Glass border (Settings → Desktop → Glass; Liquid glass until 15 Nov, its key kept): Atmos's alone, told to its
    // compositor (src/atmos/liquid.cpp). On unless "liquid-glass 0" (since 2 Dec 2026; off until then, so a file
    // from before says nothing when it was off).
    const border = /^\s*liquid-glass\s+([01])\s*$/.exec(line);
    if (border) saved.liquidGlass = border[1] === '1';
    // Edge light (Settings → Desktop → Glass): the same (src/atmos/rim.cpp), and on the same way.
    const light = /^\s*edge-light\s+([01])\s*$/.exec(line);
    if (light) saved.edgeLight = light[1] === '1';
    // …and its style, one of edge-light-presets.cjs's (anything else: the first, a line).
    const style = /^\s*edge-light-style\s+(\S+)\s*$/.exec(line);
    if (style && isPresetId(style[1])) saved.edgeLightStyle = style[1];
  }
  return saved;
}

/** display.conf's text for what's saved: "scale 1.25", "taskbar-autohide 1" and "taskbar-centre 1" when on. */
function displayConfText({ scale, autohide, centre, shellWindows = true, liquidGlass = true, edgeLight = true, edgeLightStyle = DEFAULT_EDGE_LIGHT_PRESET, cursorTheme = null, cursorSize = null, keyboardLayout = null, keyboardVariant = null }) {
  const cursor = `${cursorTheme && CURSOR_THEME_NAME.test(cursorTheme) ? `cursor-theme ${cursorTheme}\n` : ''}${cursorSizeOk(cursorSize) ? `cursor-size ${cursorSize}\n` : ''}`;
  // A variant only with its layout: alone it would belong to the system's.
  const keyboard = keyboardLayout && KEYBOARD_LAYOUT_NAME.test(keyboardLayout)
    ? `keyboard-layout ${keyboardLayout}\n${keyboardVariant && KEYBOARD_VARIANT_NAME.test(keyboardVariant) ? `keyboard-variant ${keyboardVariant}\n` : ''}` : '';
  return `${scale ? `scale ${+scale.toFixed(6)}\n` : ''}${autohide ? 'taskbar-autohide 1\n' : ''}${centre ? 'taskbar-centre 1\n' : ''}${shellWindows === false ? 'shell-windows 0\n' : ''}${liquidGlass === false ? 'liquid-glass 0\n' : ''}${edgeLight === false ? 'edge-light 0\n' : ''}${isPresetId(edgeLightStyle) && edgeLightStyle !== DEFAULT_EDGE_LIGHT_PRESET ? `edge-light-style ${edgeLightStyle}\n` : ''}${cursor}${keyboard}`;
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
      return { monitor: screen, choices, current, custom: { min: SCALE_MIN, max: SCALE_MAX }, autohide: savedAutohide(), centre: saved().centre, shellWindows: saved().shellWindows, liquidGlass: saved().liquidGlass, edgeLight: saved().edgeLight,
        // Edge light's styles to choose from (their names and what each is), and the one chosen.
        edgeLightStyle: saved().edgeLightStyle, edgeLightStyles: EDGE_LIGHT_PRESETS.map(({ id, label, about }) => ({ id, label, about })) };
    },
    /** Whether the taskbar hides itself, as saved. */
    autohide: () => savedAutohide(),
    /** The taskbar's own settings, as saved: { autohide, centre, shellWindows }. */
    taskbar: () => ({ autohide: saved().autohide, centre: saved().centre, shellWindows: saved().shellWindows }),
    /** The shell's windows on or off (taken up when Atmos next starts). */
    setShellWindows(on) {
      updateDisplayConf(file, { shellWindows: on === true });
      return { shellWindows: on === true };
    },
    /** Whether windows' glass has its border (Glass border; liquid-glass in display.conf), as saved. */
    liquidGlass: () => saved().liquidGlass,
    /** Glass border on or off, saved (main.js tells the compositor). */
    setLiquidGlass(on) {
      updateDisplayConf(file, { liquidGlass: on === true });
      return { liquidGlass: on === true };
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
    /** The panels centred on the taskbar (Atmos's alone: nothing to tell Hyprland). */
    setCentre(on) {
      updateDisplayConf(file, { centre: on === true });
      return { centre: on === true };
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
      const applied = await run(hyprctl, ['eval', `${scaleLua(choice.steps)}; ${pointerLua(choice.steps)}`]);
      if (applied.code !== 0 || !/^ok\b/.test(String(applied.stdout).trim())) {
        throw new Error(`Hyprland refused it: ${String(applied.stdout || applied.stderr).trim().slice(0, 160)}`);
      }
      // Saved once applied, the rest of display.conf kept.
      updateDisplayConf(file, { scale: choice.steps / 120 });
      return { percent, scale: choice.scale, width: choice.width, height: choice.height, exact: choice.exact };
    },
  };
}

module.exports = { TASKBAR_HEIGHT, reservedLua, SCALE_OPTIONS, CURSOR_THEME_NAME, CURSOR_SIZES, CURSOR_MIN, CURSOR_MAX, cursorSizeOk, KEYBOARD_LAYOUT_NAME, KEYBOARD_VARIANT_NAME, snapSteps, scaleChoices, readMonitor, scaleLua, pointerLua, scaleFileText, readDisplayConf, displayConfText, updateDisplayConf, createDisplayScale };
