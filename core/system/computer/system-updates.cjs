'use strict';
/**
 * Settings → System → Updates (20 Dec 2026; after a 1.4 GB
 * `pacman -Syu` that Arch had blocked on Atmos's own package). Arch's updates, through pacman itself, never Atmos's
 * own updater (atmos-dont-rebuild-wheel):
 *
 *   check    what an update would bring: the package lists synced into a database of Atmos's own
 *            (~/.cache/atmos/pacman, the system's installed list linked in, so the system's own is never touched
 *            and no root is needed: pacman-contrib's checkupdates does the same), then pacman's dry run of
 *            `-Syu` against it. That dry run is pacman's own dependency check: when an update would take away a
 *            library Atmos's compositor was built against (libdisplay-info 0.3 → 0.4, 20 Dec 2026), pacman
 *            refuses it, and the page says so before you start, not halfway through.
 *   run      the update itself is `sudo pacman -Syu` in the Terminal: you see everything pacman says and type
 *            your password there. Atmos never has it.
 *
 * Reads only: nothing here installs anything.
 */
const path = require('path');

const PACMAN = '/usr/bin/pacman';
const TIMEOUT = '/usr/bin/timeout', SYNC_SECONDS = 90;
const FAKEROOT = '/usr/bin/fakeroot';
const UNSHARE = '/usr/bin/unshare';
const SYSTEM_DB = '/var/lib/pacman/local';
/** What the Terminal runs for Update. */
const UPDATE_COMMAND = 'sudo pacman -Syu';

const plain = (value, most = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, most);

/** `pacman -Qu` lines: { name, from, to }[] ("name 1.0-1 -> 1.1-1", " [ignored]" after some). */
function readUpdates(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const match = /^(\S+) (\S+) -> (\S+)/.exec(line.trim());
    if (match) out.push({ name: match[1], from: match[2], to: match[3] });
  }
  return out;
}

/** `--print-format '%n %s'` lines: the bytes to download, summed. */
function readDownload(text) {
  let total = 0;
  for (const line of String(text || '').split('\n')) {
    const match = /^\S+ (\d+)$/.exec(line.trim());
    if (match) total += Number(match[1]);
  }
  return total;
}

/**
 * What pacman's dry run refused, for Atmos's package: { package, version, needs }[] from
 * ":: installing libdisplay-info (0.4.0-1) breaks dependency 'libdisplay-info.so=3-64' required by atmos-desktop".
 */
function readBlocked(text, owner = 'atmos-desktop') {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const match = /installing (\S+) \(([^)]+)\) breaks dependency '([^']+)' required by (\S+)/.exec(line);
    if (match && match[4] === owner) out.push({ package: match[1], version: match[2], needs: match[3] });
  }
  return out;
}

/** pacman's own words for a failure, without its "error:" and ":: " prefixes: what the page says. */
function readError(text) {
  const lines = String(text || '').split('\n').map(line => line.replace(/^(error|warning):\s*/i, '').replace(/^::\s*/, '').trim()).filter(Boolean);
  return plain(lines.slice(-2).join(' '), 300) || 'pacman couldn’t check';
}

/**
 * `run(file, args)` → { code, stdout, stderr } (never throws), `exists(file)`, `ensureDb(dir, systemDb)` makes
 * `dir` with `dir/local` linked to the system's installed list, `now()`.
 */
function createSystemUpdates({ run, exists, ensureDb, dbDir, now = Date.now }) {
  let last = null;
  let checking = null;
  // pacman 7 drops to its download user for downloads, which a user's own run can't: off for the sync alone.
  let sandboxFlag = ['--disable-sandbox'];

  // Root inside a namespace of its own (pacman refuses -Sy otherwise): fakeroot as checkupdates does, else unshare.
  // Stopped after a while: with no internet pacman tries every mirror in turn, for many minutes.
  const asRoot = args => {
    const command = exists(FAKEROOT) ? [FAKEROOT, '--', PACMAN, ...args] : [UNSHARE, '-r', PACMAN, ...args];
    return exists(TIMEOUT) ? run(TIMEOUT, ['--kill-after=5', String(SYNC_SECONDS), ...command]) : run(command[0], command.slice(1));
  };
  const sync = async () => {
    let result = await asRoot(['-Sy', '--dbpath', dbDir, '--logfile', '/dev/null', ...sandboxFlag]);
    if (result.code !== 0 && sandboxFlag.length && /disable-sandbox|unrecognized option/i.test(result.stderr)) {
      sandboxFlag = [];
      result = await asRoot(['-Sy', '--dbpath', dbDir, '--logfile', '/dev/null']);
    }
    return result;
  };

  const check = async () => {
    if (!exists(PACMAN)) return { available: false };
    try { ensureDb(dbDir, SYSTEM_DB); } catch (error) { return (last = { available: true, error: `Couldn’t make its package lists: ${plain(error.message)}`, checked: now() }); }
    const synced = await sync();
    if (synced.code !== 0) return (last = { available: true, error: `Couldn’t reach Arch’s mirrors: ${synced.code === 124 ? 'it took too long. Is the internet working?' : readError(synced.stderr)}`, checked: now() });
    const listed = await run(PACMAN, ['-Qu', '--dbpath', dbDir]);
    const packages = readUpdates(listed.stdout);
    // The dry run: what would download, or what pacman would refuse.
    const dry = await run(PACMAN, ['-Sup', '--dbpath', dbDir, '--logfile', '/dev/null', '--print-format', '%n %s']);
    const blocked = dry.code === 0 ? [] : readBlocked(`${dry.stdout}\n${dry.stderr}`);
    const refused = dry.code !== 0 && !blocked.length ? readError(dry.stderr) : null;
    last = {
      available: true,
      count: packages.length,
      packages: packages.slice(0, 400),
      download: dry.code === 0 ? readDownload(dry.stdout) : null,
      blocked,
      refused,
      command: UPDATE_COMMAND,
      checked: now(),
    };
    return last;
  };

  return {
    /** The last check's answer (none yet: { available, checked: null }), at once and offline. */
    get: () => last ?? { available: exists(PACMAN), checked: null },
    /** Checks again; two at once share one. */
    check: () => (checking ??= check().finally(() => { checking = null; })),
    /** Whether Update may go ahead: checked, something to do, nothing pacman would refuse. */
    mayUpdate: () => !!last && last.count > 0 && !last.blocked?.length && !last.refused && !last.error,
    /** An update was started: what's known is out of date until the next check. */
    started() { if (last) last = { ...last, stale: true }; },
    command: UPDATE_COMMAND,
  };
}

/** `dir` with `dir/local` → the system's installed list (a link: never a copy, never written). */
function ensureDbWith(fs) {
  return (dir, systemDb) => {
    fs.mkdirSync(path.join(dir, 'sync'), { recursive: true });
    const link = path.join(dir, 'local');
    let target = null;
    fs.rmSync(path.join(dir, 'db.lck'), { force: true }); // left by a check that was stopped (one runs at a time)
    try { target = fs.readlinkSync(link); } catch { /* not there, or not a link */ }
    if (target === systemDb) return;
    fs.rmSync(link, { recursive: true, force: true });
    fs.symlinkSync(systemDb, link);
  };
}

module.exports = { createSystemUpdates, ensureDbWith, readUpdates, readDownload, readBlocked, readError, UPDATE_COMMAND };
