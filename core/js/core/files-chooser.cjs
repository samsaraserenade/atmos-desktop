'use strict';
/**
 * Atmos Files as the desktop's file chooser (docs/ATMOS_FILES.md, "The file
 * chooser"): Settings → Panels → Atmos Files → "Pick and save files with
 * Atmos Files", off by default.
 *
 *   on    writes $XDG_CONFIG_HOME/xdg-desktop-portal/<desktop>-portals.conf:
 *         the system's own for your desktop ([preferred], from
 *         /usr/share/xdg-desktop-portal/<desktop>-portals.conf) with the
 *         FileChooser given to Atmos's backend first, GTK's after
 *         (linux/atmos-portal hands a request to GTK's when Atmos isn't
 *         there); marked as Atmos's. Never over a file of yours.
 *   off   removes that file, only if it's Atmos's.
 *
 * Either way the portal is started again (`systemctl --user try-restart
 * xdg-desktop-portal.service`: it reads its config as it starts), so the
 * change holds for apps from their next dialog. Programs are run with
 * execFile and fixed words, never a shell.
 */
const path = require('path');
// systemctl from the system's own folders, never PATH (a folder of yours could stand in).
const { systemBin } = require('./system-bin.cjs');

const MARK = '# X-Atmos-Chooser=1';
const BACKEND = 'atmos';
const PORTAL_FILE = '/usr/share/xdg-desktop-portal/portals/atmos.portal';
const DESKTOP = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Your desktop as the portal names its config ("Hyprland" -> "hyprland"; the first of a list), or null. */
function desktopOf(env) {
  const first = String(env.XDG_CURRENT_DESKTOP || '').split(':')[0].trim().toLowerCase();
  return DESKTOP.test(first) ? first : null;
}

/**
 * The config Atmos writes: the system's [preferred] lines kept (but its own
 * FileChooser line), the FileChooser given to Atmos, then GTK.
 */
function configText(system = '') {
  const kept = [];
  let inPreferred = false;
  for (const raw of String(system).split('\n')) {
    const line = raw.trim();
    if (/^\[.*\]$/.test(line)) { inPreferred = line === '[preferred]'; continue; }
    if (!inPreferred || !line || line.startsWith('#') || !line.includes('=')) continue;
    if (/^org\.freedesktop\.impl\.portal\.FileChooser\s*=/.test(line)) continue;
    kept.push(line);
  }
  if (!kept.some(line => /^default\s*=/.test(line))) kept.unshift('default=gtk');
  return [
    '# Written by Atmos: Settings → Panels → Atmos Files, "Pick and save files with Atmos Files".',
    '# Atmos removes this file when that is switched off. Your desktop\'s own portals otherwise, as installed.',
    MARK,
    '[preferred]',
    ...kept,
    `org.freedesktop.impl.portal.FileChooser=${BACKEND};gtk`,
    '',
  ].join('\n');
}

/**
 * createFileChooser({ fs, execFile, configHome, env, systemDir, portalFile }):
 * `env` your session's (XDG_CURRENT_DESKTOP); `systemDir` where the system's
 * portal configs are (/usr/share/xdg-desktop-portal).
 */
function createFileChooser({ fs, execFile, configHome, env, systemDir = '/usr/share/xdg-desktop-portal', portalFile = PORTAL_FILE }) {
  const fsp = fs.promises;
  const desktop = desktopOf(env);
  const dir = path.join(configHome, 'xdg-desktop-portal');
  const file = desktop ? path.join(dir, `${desktop}-portals.conf`) : null;
  const run = (command, args) => new Promise(resolve => execFile(command, args, { env, timeout: 10000 }, error => resolve(!error)));

  async function ours() {
    if (!file) return false;
    try {
      const stat = await fsp.lstat(file);
      if (!stat.isFile()) return false;
      return (await fsp.readFile(file, 'utf8')).split('\n').includes(MARK);
    } catch { return false; }
  }
  const exists = async where => { try { await fsp.lstat(where); return true; } catch { return false; } };

  /** { installed, on, foreign, desktop }: the backend installed; Atmos's config in place; a config of yours there. */
  async function state() {
    const installed = await exists(portalFile);
    const on = await ours();
    return { installed, on, foreign: !on && !!file && await exists(file), desktop };
  }

  async function restartPortal() {
    return run(systemBin('systemctl'), ['--user', 'try-restart', 'xdg-desktop-portal.service']);
  }

  return {
    state,
    path: () => file,
    /** On or off; then the portal started again. Returns state() and whether the portal restarted. */
    async set(on) {
      if (!file) throw fail('ENODESKTOP', 'Your desktop isn’t one the portal knows by name');
      if (on) {
        if (!await exists(portalFile)) throw fail('ENOENT', 'Atmos’s portal backend isn’t installed (the atmos-desktop package)');
        if (!await ours() && await exists(file)) throw fail('EEXIST', `You have your own ${path.basename(file)}: Atmos leaves it alone`);
        let system = '';
        try { system = await fsp.readFile(path.join(systemDir, `${desktop}-portals.conf`), 'utf8'); } catch { /* none: GTK's default */ }
        await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
        const temp = `${file}.atmos-${process.pid}`;
        await fsp.writeFile(temp, configText(system), { mode: 0o644, flag: 'wx' });
        await fsp.rename(temp, file);
      } else if (await ours()) {
        await fsp.unlink(file);
      }
      const restarted = await restartPortal();
      return { ...(await state()), restarted };
    },
  };
}

module.exports = { createFileChooser, configText, desktopOf, MARK };
