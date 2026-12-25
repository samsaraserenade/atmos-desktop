'use strict';
/**
 * The keyboard layout (Settings → Keyboard & Mouse), in the Atmos session
 * on Hyprland: one XKB layout and, if you like, one of its variants, for
 * every keyboard.
 *
 * Until you choose one, the layout is the system's: linux/programs/atmos-session reads
 * it at login (what the Arch installer or `localectl` set; else us) and hands
 * it to Hyprland and every app as XKB_DEFAULT_LAYOUT / _VARIANT /
 * _OPTIONS. A choice here is applied at once (`hyprctl eval`, hypr.cjs
 * `keyboard`: Hyprland makes the keymap again), given to the apps Atmos
 * starts from now on, and saved in display.conf ("keyboard-layout de",
 * "keyboard-variant nodeadkeys"), which atmos-session reads before the
 * system's. The options (a key that switches between layouts, say) stay the
 * system's.
 *
 * The layouts and variants offered are xkeyboard-config's list
 * (/usr/share/X11/xkb/rules/evdev.lst), and only a name on it is taken.
 */
const fs = require('fs');
const { KEYBOARD_LAYOUT_NAME, KEYBOARD_VARIANT_NAME, readDisplayConf, updateDisplayConf } = require('../../js/core/display-scale.cjs');
const { lua: hyprLua, HYPRCTL } = require('../../js/core/hypr.cjs');

const XKB_RULES = '/usr/share/X11/xkb/rules/evdev.lst';

/**
 * xkeyboard-config's list, read: { layouts: [{ name, description }] sorted
 * by description, variants: { layout: [{ name, description }] } }. The
 * "! layout" section's lines are "  gb   English (UK)"; "! variant"'s are
 * "  dvorak   us: English (Dvorak)".
 */
function readXkbList(text) {
  const layouts = [];
  const variants = {};
  let section = null;
  for (const line of String(text || '').split('\n')) {
    const heading = /^!\s*(\w+)/.exec(line);
    if (heading) { section = heading[1]; continue; }
    if (section === 'layout') {
      const row = /^\s+(\S+)\s+(.+?)\s*$/.exec(line);
      // "custom": a file of your own in xkb/symbols, usually not there (the keymap would fail).
      if (row && KEYBOARD_LAYOUT_NAME.test(row[1]) && row[1] !== 'custom') layouts.push({ name: row[1], description: row[2] });
    } else if (section === 'variant') {
      const row = /^\s+(\S+)\s+(\S+):\s+(.+?)\s*$/.exec(line);
      if (row && KEYBOARD_VARIANT_NAME.test(row[1]) && KEYBOARD_LAYOUT_NAME.test(row[2])) (variants[row[2]] ??= []).push({ name: row[1], description: row[3] });
    }
  }
  layouts.sort((a, b) => a.description.localeCompare(b.description));
  return { layouts, variants };
}

/**
 * run(file, args) → Promise<{ code, stdout, stderr }>; file: display.conf.
 *   get()                    → { layouts, variants, layout, variant, chosen }
 *   set({ layout, variant }) → applied and saved; { layout, variant, applied }
 * `layout` in get() can be the system's list ("ru,us"), which isn't one of
 * the layouts on offer; `chosen` says whether it came from Settings.
 */
function createKeyboardLayout({ run, file, env = process.env, rules = XKB_RULES, hyprctl = HYPRCTL }) {
  let list = null;
  const xkb = () => (list ??= readXkbList(fs.readFileSync(rules, 'utf8')));
  const saved = () => { try { return readDisplayConf(fs.readFileSync(file, 'utf8')); } catch { return readDisplayConf(''); } };
  /** What's in use: as saved, else as the session started, else us. */
  function current() {
    const conf = saved();
    if (conf.keyboardLayout) return { layout: conf.keyboardLayout, variant: conf.keyboardVariant || '', chosen: true };
    const layout = String(env.XKB_DEFAULT_LAYOUT || '');
    if (!/^[a-z0-9_]+(,[a-z0-9_]+){0,3}$/.test(layout)) return { layout: 'us', variant: '', chosen: false };
    const variant = String(env.XKB_DEFAULT_VARIANT || '');
    return { layout, variant: /^[A-Za-z0-9_,-]{0,256}$/.test(variant) ? variant : '', chosen: false };
  }
  return {
    get() {
      const { layouts, variants } = xkb();
      return { layouts, variants, ...current() };
    },
    async set({ layout, variant = '' } = {}) {
      const { layouts, variants } = xkb();
      if (typeof layout !== 'string' || !layouts.some(item => item.name === layout)) throw new Error('No such keyboard layout');
      if (typeof variant !== 'string' || (variant !== '' && !(variants[layout] || []).some(item => item.name === variant))) throw new Error('No such variant of that layout');
      const applied = await run(hyprctl, ['eval', hyprLua.keyboard(layout, variant)]);
      const hyprland = applied.code === 0 && /^ok\b/.test(String(applied.stdout).trim());
      // What Atmos starts from now on.
      env.XKB_DEFAULT_LAYOUT = layout;
      if (variant) env.XKB_DEFAULT_VARIANT = variant; else delete env.XKB_DEFAULT_VARIANT;
      updateDisplayConf(file, { keyboardLayout: layout, keyboardVariant: variant || null });
      return { layout, variant, applied: { hyprland } };
    },
  };
}

module.exports = { readXkbList, createKeyboardLayout };
