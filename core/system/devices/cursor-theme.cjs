'use strict';
/**
 * The pointer's look (Settings → Appearance → Cursor), in the Atmos session
 * on Hyprland: an XCursor theme and a size, for every window alike.
 *
 * Applied at once where that's possible: Hyprland's own cursor and every
 * window that lets Hyprland draw its cursor (`hyprctl setcursor`: Atmos's
 * windows, Wayland apps using the cursor-shape protocol, XWayland's), GTK
 * apps (`gsettings`), and the apps Atmos starts from now on (its own
 * XCURSOR_THEME / XCURSOR_SIZE). Saved in display.conf ("cursor-theme
 * Adwaita", "cursor-size 24"), which linux/hyprland.lua reads at login
 * and gives Hyprland and everything started in the session as the same two
 * variables. The theme's name goes to programs as an argument of its own,
 * never into Lua, and only a theme found in the folders below.
 */
const fs = require('fs');
const path = require('path');
const { CURSOR_THEME_NAME, CURSOR_SIZES, CURSOR_MIN, CURSOR_MAX, cursorSizeOk, readDisplayConf, updateDisplayConf } = require('../../js/core/display-scale.cjs');
const { HYPRCTL } = require('../../js/core/hypr.cjs');

/** Where cursor themes are, as XCursor looks: yours first, then the system's. */
function cursorThemeDirs(env = process.env) {
  const home = env.HOME || '';
  const data = env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return [path.join(data, 'icons'), path.join(home, '.icons'), '/usr/share/icons'];
}

/**
 * The cursor themes in `dirs` (a folder with a cursors/ folder in it), each
 * name once, sorted; and "default", XCursor's own (the system's choice),
 * always.
 */
function listCursorThemes(dirs) {
  const names = new Set(['default']);
  for (const dir of dirs) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!CURSOR_THEME_NAME.test(entry.name) || (!entry.isDirectory() && !entry.isSymbolicLink())) continue;
      try { if (fs.statSync(path.join(dir, entry.name, 'cursors')).isDirectory()) names.add(entry.name); } catch { /* not a cursor theme */ }
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/**
 * run(file, args) → Promise<{ code, stdout, stderr }>; file: display.conf.
 *   get()               → { themes, theme, size, sizes, range: { min, max } }
 *   set({ theme, size }) → applied and saved; { theme, size, applied: { hyprland, gtk } }
 */
function createCursorTheme({ run, file, env = process.env, dirs = cursorThemeDirs(env), hyprctl = HYPRCTL, gsettings = '/usr/bin/gsettings' }) {
  const saved = () => { try { return readDisplayConf(fs.readFileSync(file, 'utf8')); } catch { return readDisplayConf(''); } };
  /** What's in use: as saved, else as the session started (hyprland.lua's variables), else XCursor's own default. */
  function current() {
    const conf = saved();
    const fromEnv = CURSOR_THEME_NAME.test(String(env.XCURSOR_THEME || '')) ? env.XCURSOR_THEME : null;
    const envSize = Number(env.XCURSOR_SIZE);
    return { theme: conf.cursorTheme || fromEnv || 'default', size: conf.cursorSize || (CURSOR_SIZES.includes(envSize) ? envSize : 24) };
  }
  return {
    get() {
      return { themes: listCursorThemes(dirs), ...current(), sizes: [...CURSOR_SIZES], range: { min: CURSOR_MIN, max: CURSOR_MAX } };
    },
    async set({ theme, size } = {}) {
      const want = { ...current(), ...(theme !== undefined ? { theme } : {}), ...(size !== undefined ? { size: Number(size) } : {}) };
      if (!CURSOR_THEME_NAME.test(String(want.theme)) || !listCursorThemes(dirs).includes(want.theme)) throw new Error('No such cursor theme');
      if (!cursorSizeOk(want.size)) throw new Error(`A cursor size is ${CURSOR_MIN} to ${CURSOR_MAX}`);
      // Hyprland's cursor, and every window it draws the cursor for.
      const hypr = await run(hyprctl, ['setcursor', want.theme, String(want.size)]);
      const hyprland = hypr.code === 0 && /^ok\b/.test(String(hypr.stdout).trim());
      // GTK apps (their file dialogs among them), at once.
      const themeSet = await run(gsettings, ['set', 'org.gnome.desktop.interface', 'cursor-theme', want.theme]).catch(() => ({ code: 1 }));
      const sizeSet = await run(gsettings, ['set', 'org.gnome.desktop.interface', 'cursor-size', String(want.size)]).catch(() => ({ code: 1 }));
      // What Atmos starts from now on (Steam, apps from the command bar).
      env.XCURSOR_THEME = want.theme;
      env.XCURSOR_SIZE = String(want.size);
      updateDisplayConf(file, { cursorTheme: want.theme, cursorSize: want.size });
      return { theme: want.theme, size: want.size, applied: { hyprland, gtk: themeSet.code === 0 && sizeSet.code === 0 } };
    },
  };
}

module.exports = { cursorThemeDirs, listCursorThemes, createCursorTheme };
