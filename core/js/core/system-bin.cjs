'use strict';
/**
 * Where a helper program is (gio, systemctl, atmos-control): found in the
 * system's own folders, never through PATH. PATH is yours to change, so a
 * program of yours could put a folder in front with its own `gio` in it,
 * and Atmos would run that. The folders here are root's: Arch's and most
 * systems' (/usr/bin, /bin), what's installed by hand (/usr/local/bin),
 * NixOS's (/run/current-system/sw/bin), and /usr/sbin. Atmos's own helpers
 * (atmos-control, atmos-lock) are in the same folders: the atmos-desktop
 * package puts them in /usr/bin (until 15 October 2026 install.sh put them
 * in /usr/local/bin, looked in first). linux/programs/atmos-lock and atmos-run do
 * the same in bash (find_bin).
 *
 *   findSystemBin(name, { own })   its absolute path, or null
 *   systemBin(name, { own })       the path to run it by: where it is, or
 *                                  (not there) the first folder's, which
 *                                  fails to start as a missing program does
 *
 * Each is looked for once: where it was found is kept for the rest of the
 * run (one not found is looked for again next time).
 */
const path = require('path');

const SYSTEM_DIRS = Object.freeze(['/usr/bin', '/bin', '/usr/local/bin', '/run/current-system/sw/bin', '/usr/sbin']);
const OWN_DIRS = SYSTEM_DIRS;
const NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;

function createSystemBin({ fs = require('fs'), dirs = SYSTEM_DIRS, ownDirs = OWN_DIRS } = {}) {
  const found = new Map();
  const executable = file => {
    try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
  };
  const folders = own => (own ? ownDirs : dirs);

  function find(name, { own = false } = {}) {
    if (typeof name !== 'string' || !NAME.test(name)) return null;
    const key = `${own ? 'own' : 'system'}:${name}`;
    if (found.has(key)) return found.get(key);
    for (const dir of folders(own)) {
      const file = path.posix.join(dir, name);
      if (!executable(file)) continue;
      found.set(key, file);
      return file;
    }
    return null;
  }

  function bin(name, options = {}) {
    if (typeof name !== 'string' || !NAME.test(name)) throw new TypeError(`not a program's name: ${name}`);
    return find(name, options) ?? path.posix.join(folders(options.own)[0], name);
  }

  return { find, bin };
}

const shared = createSystemBin();

module.exports = { SYSTEM_DIRS, OWN_DIRS, createSystemBin, findSystemBin: shared.find, systemBin: shared.bin };
