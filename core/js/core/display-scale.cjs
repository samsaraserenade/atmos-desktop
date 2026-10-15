/**
 * The display scale (Settings → Display → Scale), in the Atmos session on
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
// The pointer's sizes on offer (points: Hyprland draws them at the scale, 30 real pixels for 24 at 125%).
const CURSOR_SIZES = Object.freeze([24, 32, 40, 48]);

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

/** Settings' choices for a screen: [{ percent, steps, scale, exact, width, height }] (the logical size). */
function scaleChoices(width, height) {
  return SCALE_OPTIONS.map(percent => {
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
const { TASKBAR_HEIGHT, lua: hyprLua } = require('./hypr.cjs');
/** Hyprland's Lua for the kept space: the taskbar's (all of it, or none while it hides itself), and a shown sidebar's. */
const reservedLua = (autohide, sidebar = null) => hyprLua.reserved(autohide, sidebar);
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
  const saved = { scale: null, autohide: false, centre: false, shellWindows: true, cursorTheme: null, cursorSize: null, keyboardLayout: null, keyboardVariant: null };
  for (const line of String(text || '').split('\n')) {
    // The pointer's look (Settings → Appearance → Cursor; cursor-theme.cjs), which hyprland.lua sets at login.
    const theme = /^\s*cursor-theme\s+(.+?)\s*$/.exec(line);
    if (theme && CURSOR_THEME_NAME.test(theme[1])) saved.cursorTheme = theme[1];
    const size = /^\s*cursor-size\s+(\d+)\s*$/.exec(line);
    if (size && CURSOR_SIZES.includes(Number(size[1]))) saved.cursorSize = Number(size[1]);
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
  }
  return saved;
}

/** display.conf's text for what's saved: "scale 1.25", "taskbar-autohide 1" and "taskbar-centre 1" when on. */
function displayConfText({ scale, autohide, centre, shellWindows = true, cursorTheme = null, cursorSize = null, keyboardLayout = null, keyboardVariant = null }) {
  const cursor = `${cursorTheme && CURSOR_THEME_NAME.test(cursorTheme) ? `cursor-theme ${cursorTheme}\n` : ''}${CURSOR_SIZES.includes(cursorSize) ? `cursor-size ${cursorSize}\n` : ''}`;
  // A variant only with its layout: alone it would belong to the system's.
  const keyboard = keyboardLayout && KEYBOARD_LAYOUT_NAME.test(keyboardLayout)
    ? `keyboard-layout ${keyboardLayout}\n${keyboardVariant && KEYBOARD_VARIANT_NAME.test(keyboardVariant) ? `keyboard-variant ${keyboardVariant}\n` : ''}` : '';
  return `${scale ? `scale ${+scale.toFixed(6)}\n` : ''}${autohide ? 'taskbar-autohide 1\n' : ''}${centre ? 'taskbar-centre 1\n' : ''}${shellWindows === false ? 'shell-windows 0\n' : ''}${cursor}${keyboard}`;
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
function createDisplayScale({ run, file, hyprctl = '/usr/bin/hyprctl' }) {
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
      return { monitor: screen, choices, current, autohide: savedAutohide(), centre: saved().centre, shellWindows: saved().shellWindows };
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
    /** The panels centred on the taskbar (Atmos's alone: nothing to tell Hyprland). */
    setCentre(on) {
      updateDisplayConf(file, { centre: on === true });
      return { centre: on === true };
    },
    /** The taskbar hiding itself or not: Hyprland told (its kept space, with the sidebar's as it is now), then saved. */
    async setAutohide(on, { sidebar = null } = {}) {
      const applied = await run(hyprctl, ['eval', reservedLua(on === true, sidebar)]);
      if (applied.code !== 0 || !/^ok\b/.test(String(applied.stdout).trim())) {
        throw new Error(`Hyprland refused it: ${String(applied.stdout || applied.stderr).trim().slice(0, 160)}`);
      }
      updateDisplayConf(file, { autohide: on === true });
      return { autohide: on === true };
    },
    async set(percent) {
      if (!SCALE_OPTIONS.includes(percent)) throw new Error('Not one of the scales');
      const screen = await monitor();
      const choice = scaleChoices(screen.width, screen.height).find(item => item.percent === percent);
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

module.exports = { TASKBAR_HEIGHT, reservedLua, SCALE_OPTIONS, CURSOR_THEME_NAME, CURSOR_SIZES, KEYBOARD_LAYOUT_NAME, KEYBOARD_VARIANT_NAME, snapSteps, scaleChoices, readMonitor, scaleLua, pointerLua, scaleFileText, readDisplayConf, displayConfText, updateDisplayConf, createDisplayScale };
