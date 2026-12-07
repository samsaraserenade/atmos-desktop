'use strict';
/**
 * Your programs in ~/Applications as apps (6 Dec 2026: "I was hoping applications could be an index of all your
 * applications"): each AppImage (executable) and jar there gets a desktop entry of its own, the way AppImage
 * integration does it on Linux, so the launcher's search, the taskbar's pins and every other desktop find it:
 *
 *   $XDG_DATA_HOME/applications/atmos-program-<id>.desktop   Name= its own (files-programs.cjs), Exec= it (a jar:
 *                                                            java -jar it, TryExec=java), Icon= its own picture
 *   $XDG_DATA_HOME/atmos/program-icons/<id>.png              that picture, 128 px, made in Files' sandbox
 *
 * A program one of your own entries there already starts (its Exec names its path) gets none: no app twice.
 * <id> is the first 16 hex digits of the program's path's SHA-256. Each entry says it's Atmos's (X-Atmos-Program=
 * its path, X-Atmos-Program-Stamp= its mtime and size): read again only when the program changes; one whose program
 * is gone (or no longer qualifies) is removed with its icon. Nothing else in those folders is touched, and nothing
 * inside a program is run to read it.
 */
const crypto = require('crypto');
const path = require('path');
const programs = require('./files-programs.cjs');
const { pipeThumbnailCommand } = require('./files-thumbs.cjs');

const PREFIX = 'atmos-program-';
const MAX_PROGRAMS = 200;
const CONTROL = /[\u0000-\u001f\u007f]/;

const idOf = file => crypto.createHash('sha256').update(file).digest('hex').slice(0, 16);
/** A desktop entry's string value: backslashes, and nothing that ends a line. */
const desktopString = value => String(value).replace(/[\r\n\t]/g, ' ').replace(/\\/g, '\\\\');
/** One Exec argument: quoted as the spec says (" ` $ \ escaped inside), then as a string value, % doubled. */
const execArg = value => `"${String(value).replace(/(["`$\\])/g, '\\$1')}"`.replace(/\\/g, '\\\\').replace(/%/g, '%%');

/** What a program is called without a name of its own: its file's name less the extension and a trailing version. */
function fallbackName(file) {
  const base = path.basename(file).replace(/\.(appimage|jar)$/i, '');
  return base.replace(/[-_ ]v?\d+(\.\d+)+([-.+]\w+)*$/i, '') || base;
}

/** The desktop entry for `file` (its kind, what was read inside it, where its icon went, its stamp). */
function desktopEntry({ file, kind, name, version, icon, stamp }) {
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${desktopString(name || fallbackName(file))}`,
    `Comment=${desktopString([path.basename(file), version].filter(Boolean).join(' · '))}`,
    kind === 'jar' ? `Exec=java -jar ${execArg(file)}` : `Exec=${execArg(file)}`,
    ...(kind === 'jar' ? ['TryExec=java'] : []),
    ...(icon ? [`Icon=${desktopString(icon)}`] : []),
    'Terminal=false',
    `X-Atmos-Program=${desktopString(file)}`,
    `X-Atmos-Program-Stamp=${stamp}`,
    '',
  ];
  return lines.join('\n');
}

/**
 * createProgramEntries({ home, dataHome, sandbox, fsp }): sync() writes and removes entries to match ~/Applications
 * now; { written, removed, kept }. Calls don't overlap (one asked while one runs runs after it).
 */
function createProgramEntries({ home, dataHome, sandbox, fsp, warn = () => {} }) {
  const folder = path.join(home, 'Applications');
  const entries = path.join(dataHome, 'applications');
  const icons = path.join(dataHome, 'atmos', 'program-icons');
  let running = null, again = false;

  async function programsNow() {
    let names = [];
    try { names = await fsp.readdir(folder); } catch { return []; }
    const out = [];
    for (const name of names.sort()) {
      if (out.length >= MAX_PROGRAMS) break;
      const file = path.join(folder, name);
      if (CONTROL.test(file) || !/\.(appimage|jar)$/i.test(name)) continue;
      let stat;
      try { stat = await fsp.lstat(file); } catch { continue; }
      if (!stat.isFile()) continue;
      // An AppImage starts only when it may run: one you haven't made executable isn't offered.
      if (/\.appimage$/i.test(name) && !(stat.mode & 0o100)) continue;
      out.push({ file, stat, stamp: `${Math.floor(stat.mtimeMs)}-${stat.size}` });
    }
    return out;
  }

  /** Atmos's entries there now (Map(id -> { stamp })), and the Exec lines of everyone else's. */
  async function entriesNow() {
    const ours = new Map(), theirs = [];
    let names = [];
    try { names = await fsp.readdir(entries); } catch { return { ours, theirs }; }
    for (const name of names) {
      if (!name.endsWith('.desktop')) continue;
      let text = '';
      try {
        const stat = await fsp.lstat(path.join(entries, name));
        if (!stat.isFile() || stat.size > 64 * 1024) continue;
        text = await fsp.readFile(path.join(entries, name), 'utf8');
      } catch { continue; }
      const match = new RegExp(`^${PREFIX}([0-9a-f]{16})\\.desktop$`).exec(name);
      if (match && /^X-Atmos-Program=/m.test(text)) ours.set(match[1], { stamp: /^X-Atmos-Program-Stamp=(.*)$/m.exec(text)?.[1] || '' });
      else theirs.push(...[...text.matchAll(/^Exec=(.*)$/gm)].map(found => found[1]));
    }
    return { ours, theirs };
  }

  async function writeAtomic(file, data) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const temp = `${file}.atmos-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    await fsp.writeFile(temp, data, { mode: 0o644 });
    await fsp.rename(temp, file);
  }

  async function read(program) {
    let checked;
    try { checked = await programs.programCheck(fsp, program.file); } catch { return null; }
    try {
      const result = await programs.readProgram(sandbox, checked, pipeThumbnailCommand(128));
      return result.unsupported ? null : { kind: checked.kind, ...result };
    } finally {
      await checked.handle.close().catch(() => {});
    }
  }

  async function once() {
    const now = await programsNow();
    const { ours, theirs } = await entriesNow();
    const result = { written: 0, removed: 0, kept: 0, yours: 0 };
    const wanted = new Set();
    for (const program of now) {
      const id = idOf(program.file);
      // One of your own entries starts it already: that one is the app (ours, if any, goes).
      if (theirs.some(exec => exec.includes(program.file))) { result.yours++; continue; }
      wanted.add(id);
      if (ours.get(id)?.stamp === program.stamp) { result.kept++; continue; }
      const inside = await read(program);
      if (!inside) continue;
      const icon = inside.png ? path.join(icons, `${id}.png`) : null;
      if (icon) await writeAtomic(icon, inside.png);
      else await fsp.rm(path.join(icons, `${id}.png`), { force: true }).catch(() => {});
      await writeAtomic(path.join(entries, `${PREFIX}${id}.desktop`), desktopEntry({ file: program.file, kind: inside.kind, name: inside.name, version: inside.version, icon, stamp: program.stamp }));
      result.written++;
    }
    for (const id of ours.keys()) {
      if (wanted.has(id)) continue;
      await fsp.rm(path.join(entries, `${PREFIX}${id}.desktop`), { force: true }).catch(() => {});
      await fsp.rm(path.join(icons, `${id}.png`), { force: true }).catch(() => {});
      result.removed++;
    }
    return result;
  }

  return {
    folder,
    sync() {
      if (running) { again = true; return running; }
      running = (async () => {
        let last;
        do { again = false; last = await once().catch(error => { warn(`[programs] ${error.message}`); return null; }); } while (again);
        return last;
      })().finally(() => { running = null; });
      return running;
    },
  };
}

module.exports = { createProgramEntries, desktopEntry, execArg, fallbackName, idOf, PREFIX };
