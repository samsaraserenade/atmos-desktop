'use strict';
/**
 * The mouse (Settings → Keyboard & Mouse, 17 Dec: "Maybe worth throwing mouse
 * controls into settings too?"), in the Atmos session on Hyprland, for every
 * mouse: the pointer's speed, acceleration, the wheel's speed and direction,
 * the buttons swapped; a touchpad's own direction and tapping, offered only
 * while one is there.
 *
 * Unasked it is as linux/hyprland.lua has always had it: raw, one count a
 * real pixel at any scale (libinput's flat profile, pointerSensitivity), the
 * wheel as Hyprland has it. The speed is a percent of that, the scale's
 * correction kept under it. A change is applied at once (`hyprctl eval`,
 * hypr.cjs `mouse`) and saved in display.conf ("mouse-speed 80",
 * "mouse-accel 1", ...), which hyprland.lua reads at login. Games taking raw
 * input (relative pointer) aren't moved by any of it.
 */
const fs = require('fs');
const { MOUSE_SPEED_MIN, MOUSE_SPEED_MAX, MOUSE_SCROLL_MIN, MOUSE_SCROLL_MAX, readDisplayConf, updateDisplayConf, readMonitor } = require('../../js/core/display-scale.cjs');
const { lua: hyprLua, HYPRCTL } = require('../../js/core/hypr.cjs');

// display.conf's names for what Settings sends, each checked as it comes.
const FIELDS = Object.freeze({
  speed: { key: 'mouseSpeed', ok: value => Number.isInteger(value) && value >= MOUSE_SPEED_MIN && value <= MOUSE_SPEED_MAX },
  accel: { key: 'mouseAccel', ok: value => typeof value === 'boolean' },
  scroll: { key: 'mouseScroll', ok: value => Number.isInteger(value) && value >= MOUSE_SCROLL_MIN && value <= MOUSE_SCROLL_MAX },
  natural: { key: 'mouseNatural', ok: value => typeof value === 'boolean' },
  leftHanded: { key: 'mouseLeftHanded', ok: value => typeof value === 'boolean' },
  touchpadNatural: { key: 'touchpadNatural', ok: value => typeof value === 'boolean' },
  touchpadTap: { key: 'touchpadTap', ok: value => typeof value === 'boolean' },
});

/** Whether `hyprctl devices -j` lists a touchpad among its pointers. */
function hasTouchpad(json) {
  try {
    const devices = JSON.parse(json);
    return (Array.isArray(devices?.mice) ? devices.mice : []).some(device => /touch ?pad|trackpad|clickpad/i.test(String(device?.name || '')));
  } catch { return false; }
}

/**
 * run(file, args) → Promise<{ code, stdout, stderr }>; file: display.conf.
 *   get()          → { speed, accel, scroll, natural, leftHanded, touchpadNatural, touchpadTap, touchpad, ranges }
 *   set(changes)   → applied and saved; the same, and { applied: { hyprland } }
 */
function createMouseSettings({ run, file, hyprctl = HYPRCTL }) {
  const saved = () => { try { return readDisplayConf(fs.readFileSync(file, 'utf8')); } catch { return readDisplayConf(''); } };
  const shown = conf => Object.fromEntries(Object.entries(FIELDS).map(([name, { key }]) => [name, conf[key]]));
  const ranges = { speed: { min: MOUSE_SPEED_MIN, max: MOUSE_SPEED_MAX }, scroll: { min: MOUSE_SCROLL_MIN, max: MOUSE_SCROLL_MAX } };
  /** The scale now, as 120ths (the pointer's speed is per real pixel); the saved one if Hyprland doesn't say. */
  async function steps() {
    try {
      const result = await run(hyprctl, ['monitors', '-j']);
      if (result.code === 0) {
        const found = Math.round(readMonitor(result.stdout).scale * 120);
        if (found >= 120 && found <= 360) return found;
      }
    } catch { /* below */ }
    return Math.min(360, Math.max(120, Math.round((saved().scale || 1) * 120)));
  }
  async function touchpad() {
    try {
      const result = await run(hyprctl, ['devices', '-j']);
      return result.code === 0 && hasTouchpad(result.stdout);
    } catch { return false; }
  }
  return {
    async get() {
      return { ...shown(saved()), touchpad: await touchpad(), ranges };
    },
    async set(changes = {}) {
      const next = {};
      for (const [name, value] of Object.entries(changes || {})) {
        const field = FIELDS[name];
        if (!field) continue;
        if (!field.ok(value)) throw new Error(`Not a mouse ${name}`);
        next[field.key] = value;
      }
      const conf = { ...saved(), ...next };
      const values = shown(conf);
      const applied = await run(hyprctl, ['eval', hyprLua.mouse(values, await steps())]);
      const hyprland = applied.code === 0 && /^ok\b/.test(String(applied.stdout).trim());
      updateDisplayConf(file, next);
      return { ...values, applied: { hyprland } };
    },
  };
}

module.exports = { hasTouchpad, createMouseSettings };
