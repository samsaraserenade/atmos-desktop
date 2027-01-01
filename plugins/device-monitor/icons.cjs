'use strict';
/**
 * The picture beside a name in Device Monitor: an app's from its .desktop file, a plugin's its own.
 *
 *   createIcons({ plugins, env }) → iconOf({ group, name, program, pid })
 *     plugins   the folders plugins are kept in
 *   → { src, mono } or null: a data: URL for an <img>, or (mono) for a mask in the text's colour
 */
const fs = require('fs');
const path = require('path');

const MAX_ICON = 1024 * 1024;
const SIZES = ['scalable', '48x48', '64x64', '32x32', '128x128', '256x256', '512x512'];
const TYPES = { '.svg': 'image/svg+xml', '.png': 'image/png' };

function read(file) { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } }
function list(dir) { try { return fs.readdirSync(dir); } catch { return []; } }

function picture(file) {
  const type = TYPES[path.extname(file).toLowerCase()];
  try {
    if (!type || fs.statSync(file).size > MAX_ICON) return null;
    return `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;
  } catch { return null; }
}

/** A .desktop file's own entry: the program it starts, by its file's name, and its icon. */
function parseEntry(text) {
  const own = String(text || '').split(/^\[/m).find(part => part.startsWith('Desktop Entry]')) || '';
  const value = key => new RegExp(`^${key}\\s*=\\s*(.+)$`, 'm').exec(own)?.[1].trim() || '';
  const words = (value('Exec').match(/"[^"]*"|\S+/g) || []).map(word => word.replace(/^"|"$/g, ''));
  const program = words.find(word => word !== 'env' && !/^\w+=/.test(word)) || '';
  // "steam steam://rungameid/240" is a game's, not Steam's: a game is known by its number (steamGame).
  return { program: words.some(word => word.startsWith('steam://')) ? '' : path.basename(program), icon: value('Icon') };
}

/** The number of the Steam game a process is part of, which Steam starts each of them with; '' for none. */
function steamGame(pid, proc) {
  return /(?:^|\0)SteamAppId=([1-9]\d*)(?:\0|$)/.exec((Number.isInteger(pid) && read(path.join(proc, String(pid), 'environ'))) || '')?.[1] || '';
}

function createIcons({ plugins = [], env = process.env, proc = '/proc' } = {}) {
  const home = env.HOME || '';
  const data = [env.XDG_DATA_HOME || path.join(home, '.local/share'), ...(env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')].filter(dir => path.isAbsolute(dir));
  let apps = null, own = null;
  const known = new Map();

  function readApps() {
    const found = new Map(); // the first folder's wins, as for the launcher
    for (const dir of data) for (const file of list(path.join(dir, 'applications'))) {
      if (!file.endsWith('.desktop')) continue;
      const { program, icon } = parseEntry(read(path.join(dir, 'applications', file)));
      if (program && icon && !found.has(program)) found.set(program, icon);
    }
    return found;
  }
  function readPlugins() {
    const found = new Map();
    for (const dir of plugins) for (const id of list(dir)) {
      const text = read(path.join(dir, id, 'plugin.json')) || read(path.join(dir, id, 'extension.json'));
      try {
        const { displayName, name, icon: own, contributes } = JSON.parse(text);
        const icon = own || Object.values(contributes || {}).map(item => item?.icon).find(Boolean) || 'icon.svg';
        const root = path.join(dir, id), file = path.resolve(root, String(icon));
        if (file.startsWith(root + path.sep)) found.set(displayName || name || id, file);
      } catch { /* not a plugin */ }
    }
    return found;
  }
  function themed(icon) {
    if (path.isAbsolute(icon)) return picture(icon);
    for (const dir of data) for (const size of SIZES) for (const type of Object.keys(TYPES)) {
      const src = picture(path.join(dir, 'icons/hicolor', size, 'apps', icon + type));
      if (src) return src;
    }
    for (const type of Object.keys(TYPES)) { const src = picture(path.join('/usr/share/pixmaps', icon + type)); if (src) return src; }
    return null;
  }

  return ({ group, name, program, pid }) => {
    const game = group === 'app' ? steamGame(pid, proc) : '';
    const key = `${group} ${name} ${program} ${game}`;
    if (known.has(key)) return known.get(key);
    let icon = null;
    if (group === 'extension') {
      const file = (own ??= readPlugins()).get(name), src = file && picture(file);
      if (src) icon = { src, mono: file.endsWith('.svg') };
    } else if (group === 'app') {
      apps ??= readApps();
      const named = apps.get(path.basename(String(program || ''))) || apps.get(name), src = (game && themed(`steam_icon_${game}`)) || (named && themed(named));
      if (src) icon = { src, mono: false };
    }
    known.set(key, icon);
    return icon;
  };
}

module.exports = { createIcons, parseEntry };
