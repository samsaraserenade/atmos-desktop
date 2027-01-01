'use strict';
/**
 * The apps installed on Linux, from their .desktop files (the XDG Desktop
 * Entry and Icon Theme specifications), for Atmos's command bar: type an
 * app's name and Enter starts it (hypr.cjs launchApp: Hyprland runs
 * `gtk-launch <id>`, so the app outlives Atmos and is placed by Hyprland's
 * rules: floating, a game on workspace 3).
 *
 *   ~/.local/share/applications first, then each of $XDG_DATA_DIRS'
 *   (/usr/local/share, /usr/share): the first file of an id wins, and a
 *   Hidden one hides it. An id is the file's path in its folder with "/"
 *   as "-" (kde/foo.desktop is kde-foo.desktop).
 *
 * Listed: Type=Application, not NoDisplay, not Hidden, shown in this
 * desktop (OnlyShowIn / NotShowIn against $XDG_CURRENT_DESKTOP), its
 * TryExec there. Not yet: Terminal=true apps (gtk-launch would need a
 * terminal program, and Atmos's Terminal isn't one it knows).
 *
 * Everything in a .desktop file is data here: names are cut and cleaned,
 * nothing is run, and the Exec line is only read for Files to see what an
 * app does with a file (execFor; gtk-launch reads it to start one). An
 * icon is a PNG or SVG file found by the Icon Theme rules (or an absolute
 * path to one), at most MAX_ICON bytes, handed over as a data: URL for an
 * <img>.
 */
const fs = require('fs');
const path = require('path');

const MAX_FILE = 64 * 1024;
const MAX_ENTRIES = 2000;
const MAX_ICON = 256 * 1024;
const MAX_ONLY_ICON = 1024 * 1024; // …or this, for an app with no smaller one (osu!lazer's is 439 KB)
const MAX_TEXT = 120;
const DEPTH = 3;
const ICON_SIZES = ['scalable', '256x256', '192x192', '128x128', '96x96', '64x64', '512x512', '1024x1024', '48x48', '32x32', '24x24', '16x16'];
// Webcam test tools of v4l-utils, on every PC with Atmos (its ffmpeg brings them): not listed, unless the user has a file of their own for one.
const PULLED_IN = new Set(['qv4l2.desktop', 'qvidcap.desktop']);
const ICON_TYPES = Object.freeze({ '.png': 'image/png', '.svg': 'image/svg+xml' });
/** What gtk-launch is given: hypr.cjs launchApp's own rule (no quotes, no shell or Lua characters). */
const { DESKTOP_ID } = require('../windows/hypr.cjs');

const clean = value => String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '').trim().slice(0, MAX_TEXT);

/** A string value as the spec escapes it: \s \n \t \r \\. */
function unescape(value) {
  return value.replace(/\\(.)/g, (_, char) => ({ s: ' ', n: ' ', t: ' ', r: '', '\\': '\\' }[char] ?? char));
}

/** The [Desktop Entry] group of a .desktop file's text: { key or key[locale]: value }. */
function parseDesktopEntry(text) {
  const entry = {};
  let inGroup = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const group = /^\[(.+)\]$/.exec(line);
    if (group) { inGroup = group[1] === 'Desktop Entry'; continue; }
    if (!inGroup) continue;
    const at = line.indexOf('=');
    if (at <= 0) continue;
    const key = line.slice(0, at).trim();
    if (!/^[A-Za-z0-9-]+(\[[A-Za-z0-9_@.-]+\])?$/.test(key) || key in entry) continue;
    entry[key] = line.slice(at + 1).trim();
  }
  return entry;
}

/** The value of `key` for the language (Name[en_GB], Name[en], Name). */
function localised(entry, key, lang) {
  const [base] = String(lang || '').split('.');
  const country = base.split('@')[0];
  const language = country.split('_')[0];
  for (const candidate of [base && `${key}[${base}]`, country && `${key}[${country}]`, language && `${key}[${language}]`, key]) {
    if (candidate && entry[candidate] !== undefined) return unescape(entry[candidate]);
  }
  return undefined;
}

const list = value => (value ? value.split(';').map(item => item.trim()).filter(Boolean) : []);
const isTrue = value => value === 'true';

/** The app folders, the first one found winning: the user's, then the system's. */
function applicationDirs(env = process.env) {
  const home = env.HOME || '';
  const dataHome = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share');
  const dataDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(dir => path.isAbsolute(dir));
  return [...new Set([dataHome, ...dataDirs].map(dir => path.join(dir, 'applications')))];
}

/** The icon folders, in the Icon Theme specification's order (hicolor, then pixmaps). */
function iconRoots(env = process.env, pixmaps = ['/usr/share/pixmaps']) {
  const home = env.HOME || '';
  const dataHome = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share');
  const dataDirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(dir => path.isAbsolute(dir));
  return { themes: [...new Set([path.join(home, '.icons'), path.join(dataHome, 'icons'), ...dataDirs.map(dir => path.join(dir, 'icons'))])], pixmaps };
}

const REREAD_MS = 60_000; // also read again after this long (a file changed inside a sub-folder)
// …but this long after it was asked for, not while it's waited for: reading every app's file and icon holds the main
// process, and the first ask in a minute is the launcher opening or a window clicked (23 Dec: 7–20 ms each time).
const REREAD_AFTER_MS = 2000;

function createAppCatalog({ env = process.env, fsImpl = fs, lang = env.LANG || env.LC_ALL || '', desktops = (env.XDG_CURRENT_DESKTOP || '').split(':').filter(Boolean), pathDirs = (env.PATH || '').split(':').filter(dir => path.isAbsolute(dir)), pixmapDirs = ['/usr/share/pixmaps'], now = () => Date.now(), setTimer = setTimeout } = {}) {
  let cache = null;
  let rereading = null;
  let stamp = '';
  let builtAt = 0;
  // appFor's answers by window class, for as long as `cache` is the catalogue
  // (the taskbar asks for every window on every title change).
  let appsByClass = new Map();
  // A Steam game's by its process (SteamAppId), when its class names no app.
  let appsByPid = new Map();

  /** Every .desktop file under `dir`: [{ id, file }] (ids from the path, "/" as "-"). */
  function filesIn(dir, prefix = '', depth = 0, out = []) {
    let entries;
    try { entries = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const entry of entries) {
      if (out.length >= MAX_ENTRIES) break;
      if (entry.isDirectory() && depth < DEPTH && !entry.name.startsWith('.')) filesIn(path.join(dir, entry.name), `${prefix}${entry.name}-`, depth + 1, out);
      else if (entry.isFile() && entry.name.endsWith('.desktop')) out.push({ id: `${prefix}${entry.name}`, file: path.join(dir, entry.name) });
    }
    return out;
  }

  function executable(name) {
    if (!name) return true;
    const candidates = path.isAbsolute(name) ? [name] : name.includes('/') ? [] : pathDirs.map(dir => path.join(dir, name));
    return candidates.some(candidate => { try { fsImpl.accessSync(candidate, fs.constants.X_OK); return fsImpl.statSync(candidate).isFile(); } catch { return false; } });
  }

  function iconFile(name, most = MAX_ICON) {
    if (!name) return null;
    const isImage = file => !!ICON_TYPES[path.extname(file).toLowerCase()];
    const readable = file => { try { const stat = fsImpl.statSync(file); return stat.isFile() && stat.size <= most; } catch { return false; } };
    if (path.isAbsolute(name)) return isImage(name) && readable(name) ? name : null;
    if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,200}$/.test(name)) return null;
    const { themes, pixmaps } = iconRoots(env, pixmapDirs);
    for (const root of themes) {
      for (const size of ICON_SIZES) {
        for (const ext of size === 'scalable' ? ['.svg', '.png'] : ['.png', '.svg']) {
          const file = path.join(root, 'hicolor', size, 'apps', `${name}${ext}`);
          if (readable(file)) return file;
        }
      }
    }
    for (const dir of pixmaps) {
      for (const ext of ['.svg', '.png']) {
        const file = path.join(dir, `${name}${ext}`);
        if (readable(file)) return file;
      }
    }
    return null;
  }

  // Each icon as it was read, while its file is the same: read again with the apps every minute, they're a megabyte.
  let icons = new Map(), iconsUsed = new Map(); // file -> { said, data }
  function iconData(name) {
    const file = iconFile(name) || iconFile(name, MAX_ONLY_ICON);
    if (!file) return null;
    let said;
    try { const stat = fsImpl.statSync(file); said = `${stat.mtimeMs} ${stat.size} ${stat.ino}`; } catch { return null; }
    let icon = icons.get(file);
    if (icon?.said !== said) icon = { said, data: readIcon(file) };
    iconsUsed.set(file, icon);
    return icon.data;
  }
  function readIcon(file) {
    try {
      const bytes = fsImpl.readFileSync(file);
      if (bytes.length > MAX_ONLY_ICON) return null;
      const type = ICON_TYPES[path.extname(file).toLowerCase()];
      // A PNG must look like one; an SVG must be XML text (an <img> never runs its scripts).
      if (type === 'image/png' && bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
      if (type === 'image/svg+xml' && !/^\s*(<\?xml|<svg|<!--|<!DOCTYPE svg)/i.test(bytes.subarray(0, 256).toString('utf8'))) return null;
      return `data:${type};base64,${bytes.toString('base64')}`;
    } catch {
      return null;
    }
  }

  function shownHere(entry) {
    const only = list(entry.OnlyShowIn);
    const not = list(entry.NotShowIn);
    if (only.length && !only.some(name => desktops.includes(name))) return false;
    if (not.some(name => desktops.includes(name))) return false;
    return true;
  }

  function build() {
    const seen = new Set();
    const apps = [];
    iconsUsed = new Map();
    for (const [at, dir] of applicationDirs(env).entries()) {
      for (const { id, file } of filesIn(dir)) {
        if (seen.has(id) || apps.length >= MAX_ENTRIES) continue;
        seen.add(id); // the first of an id wins, a Hidden one included
        if (!DESKTOP_ID.test(id) || (at > 0 && PULLED_IN.has(id))) continue;
        let text;
        try {
          const stat = fsImpl.statSync(file);
          if (stat.size > MAX_FILE) continue;
          text = fsImpl.readFileSync(file, 'utf8');
        } catch { continue; }
        const entry = parseDesktopEntry(text);
        if (entry.Type !== 'Application' || isTrue(entry.NoDisplay) || isTrue(entry.Hidden) || isTrue(entry.Terminal)) continue;
        if (!entry.Exec || !shownHere(entry) || !executable(entry.TryExec ? unescape(entry.TryExec) : '')) continue;
        const name = clean(localised(entry, 'Name', lang));
        if (!name) continue;
        apps.push({
          id,
          name,
          generic: clean(localised(entry, 'GenericName', lang) || localised(entry, 'Comment', lang) || ''),
          keywords: list(localised(entry, 'Keywords', lang)).map(clean).filter(Boolean).slice(0, 12),
          categories: list(entry.Categories).slice(0, 24),
          icon: iconData(unescape(entry.Icon || '')),
          wmClass: clean(entry.StartupWMClass || ''),
          // Steam's shortcut for a game (Exec=steam steam://rungameid/<id>): its window is found by the id.
          steamApp: (/steam:\/\/rungameid\/(\d{1,12})(?!\d)/.exec(entry.Exec) || [])[1] || null,
        });
      }
    }
    icons = iconsUsed; // (an app gone: its icon too)
    return apps.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }

  function read(current) {
    cache = build(); stamp = current; builtAt = now();
    appsByClass = new Map();
    appsByPid = new Map();
  }
  /**
   * The catalogue itself (not a copy), built again when a folder changed, and a moment after it's asked for once it's
   * old; appFor's answers go with it. `look` false: as it is, the folders not looked at.
   */
  function catalogue(look = true) {
    if (cache && !look) return cache;
    const current = currentStamp();
    if (!cache || current !== stamp) read(current);
    else if (now() - builtAt > REREAD_MS && rereading === null) {
      rereading = setTimer(() => { rereading = null; if (now() - builtAt > REREAD_MS) read(currentStamp()); }, REREAD_AFTER_MS);
      rereading?.unref?.();
    }
    return cache;
  }
  const copyOf = found => (found ? { ...found } : null);

  /** The Steam game a process belongs to (Steam sets SteamAppId for it and what it starts), or null. */
  function steamAppOf(pid) {
    if (!Number.isInteger(pid) || pid <= 1) return null;
    let text;
    try { text = fsImpl.readFileSync(`/proc/${pid}/environ`, 'latin1'); } catch { return null; }
    const match = /(?:^|\0)SteamAppId=(\d{1,12})(?:\0|$)/.exec(text.slice(0, 256 * 1024));
    return match && match[1] !== '0' ? match[1] : null;
  }
  /** A Steam game's app: its shortcut's name and id if Steam made one, its icon; else null. */
  function steamGame(apps, appId) {
    const app = apps.find(item => item.steamApp === appId);
    const icon = app?.icon || iconData(`steam_icon_${appId}`);
    return app || icon ? { name: app?.name || null, icon: icon || null, id: app?.id || null } : null;
  }

  /** The folders' change times: read again when an app is installed or removed. */
  function currentStamp() {
    return applicationDirs(env).map(dir => { try { return fsImpl.statSync(dir).mtimeMs; } catch { return 0; } }).join(',');
  }

  return {
    /** The apps: [{ id, name, generic, keywords, icon (data: URL or null) }]. */
    list() {
      return catalogue().map(app => ({ ...app, keywords: [...app.keywords] }));
    },
    /**
     * The app a window of class `cls` belongs to: { name, icon, id } (any may
     * be null), by its StartupWMClass, else its desktop file's id; a Proton
     * game (steam_app_<id>) has Steam's icon for it, and no id. `id` is the
     * desktop file's, to start it by. Null when
     * none is known. `look` false: the folders not looked at again (they
     * just were, for another window of the same list).
     */
    appFor(cls, { pid, look = true } = {}) {
      if (typeof cls !== 'string' || !cls || cls.length > 200) return null;
      const apps = catalogue(look);
      const byPid = () => {
        if (!Number.isInteger(pid)) return null;
        if (!appsByPid.has(pid)) {
          if (appsByPid.size >= 500) appsByPid.clear();
          const appId = steamAppOf(pid);
          appsByPid.set(pid, appId ? steamGame(apps, appId) : null);
        }
        return copyOf(appsByPid.get(pid));
      };
      if (appsByClass.has(cls)) return copyOf(appsByClass.get(cls)) || byPid();
      let found = null;
      const game = /^steam_app_(\d{1,12})$/.exec(cls);
      if (game) {
        found = steamGame(apps, game[1]);
      } else {
        const name = cls.toLowerCase();
        const app = apps.find(item => item.wmClass.toLowerCase() === name)
          || apps.find(item => item.id.toLowerCase() === `${name}.desktop` || item.id.toLowerCase().endsWith(`.${name}.desktop`));
        found = app ? { name: app.name || null, icon: app.icon || null, id: app.id } : null;
      }
      if (appsByClass.size >= 500) appsByClass.clear();
      appsByClass.set(cls, found);
      return copyOf(found) || byPid();
    },
    /**
     * An app by its desktop file's id, for Atmos Files' Open with (an app
     * gio says handles a type; handlers are often NoDisplay, so this isn't
     * list()'s rule): { id, name, file } where the first file of that id is
     * an Application to show here, with an Exec and its TryExec there; not
     * Hidden, not Terminal=true. Null otherwise. Nothing in it is run here.
     */
    entryFor(id) {
      if (typeof id !== 'string' || !DESKTOP_ID.test(id)) return null;
      for (const dir of applicationDirs(env)) {
        const found = filesIn(dir).find(item => item.id === id);
        if (!found) continue;
        let text;
        try {
          if (fsImpl.statSync(found.file).size > MAX_FILE) return null;
          text = fsImpl.readFileSync(found.file, 'utf8');
        } catch { return null; }
        const entry = parseDesktopEntry(text);
        if (entry.Type !== 'Application' || isTrue(entry.Hidden) || isTrue(entry.Terminal) || !entry.Exec) return null;
        if (!shownHere(entry) || !executable(entry.TryExec ? unescape(entry.TryExec) : '')) return null;
        return { id, name: clean(localised(entry, 'Name', lang)) || id.replace(/\.desktop$/, ''), file: found.file };
      }
      return null;
    },
    /**
     * The Exec value (string-unescaped) of the first desktop file of `id`,
     * whatever else it says, or null (none, Hidden, too big): for Atmos
     * Files to see what an app does with a file before handing it one.
     * Nothing in it is run here.
     */
    execFor(id) {
      if (typeof id !== 'string' || !DESKTOP_ID.test(id)) return null;
      for (const dir of applicationDirs(env)) {
        const found = filesIn(dir).find(item => item.id === id);
        if (!found) continue;
        try {
          if (fsImpl.statSync(found.file).size > MAX_FILE) return null;
          const entry = parseDesktopEntry(fsImpl.readFileSync(found.file, 'utf8'));
          return isTrue(entry.Hidden) || !entry.Exec ? null : unescape(entry.Exec);
        } catch { return null; }
      }
      return null;
    },
    /** Whether `id` is one of the apps listed (only those are started). */
    has(id) {
      return typeof id === 'string' && DESKTOP_ID.test(id) && catalogue().some(app => app.id === id);
    },
  };
}

module.exports = { createAppCatalog, parseDesktopEntry, localised };
