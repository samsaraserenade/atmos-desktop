'use strict';
/**
 * Atmos Files as the folder handler (docs/ATMOS_FILES.md, 0d): Settings →
 * Panels → Atmos Files → "Open folders from other apps", off by default.
 *
 *   on    writes $XDG_DATA_HOME/applications/atmos-files.desktop (DESKTOP:
 *         MimeType inode/directory; Exec atmos-control open-folder %U;
 *         marked X-Atmos-Files=1; written to a temporary file and renamed,
 *         never over a file of that name that isn't Atmos's), notes the
 *         default before (`xdg-mime query default inode/directory`), and
 *         makes it the default (`xdg-mime default atmos-files.desktop
 *         inode/directory`)
 *   off   gives back the default noted before, if there was one and it is
 *         still Atmos Files now (`xdg-mime default <before>
 *         inode/directory`), and removes that one file, only if it is a
 *         regular file marked as Atmos's
 *
 * Programs are run with execFile and an argument array, never a shell; the
 * only things in them are fixed words and a desktop file's name checked as
 * one (DESKTOP_ID). A folder opened from another app comes back through
 * atmos-control's open-folder (session-control.cjs), checked in files-main.cjs.
 */
const path = require('path');

const MIME = 'inode/directory';
const DESKTOP_ID = 'atmos-files.desktop';
const MARK = 'X-Atmos-Files=1';
const ID = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,200}\.desktop$/;
const SAFE_EXEC = /^\/[A-Za-z0-9._/+-]+$/;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** The desktop entry, for `control`: atmos-control's absolute path. */
function desktopEntry(control) {
  if (!SAFE_EXEC.test(control)) throw fail('EINVAL', 'atmos-control’s path won’t do in a desktop entry');
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Atmos Files',
    'Comment=Open folders in Atmos Files',
    `Exec=${control} open-folder %U`,
    `MimeType=${MIME};`,
    'NoDisplay=true',
    'Terminal=false',
    'Icon=folder',
    MARK,
    '',
  ].join('\n');
}

/**
 * createFolderHandler({ fs, execFile, dataHome, env, control }): `execFile`
 * as child_process.execFile; `env` what xdg-mime runs with (your HOME and
 * XDG folders); `control` atmos-control's path, or null when it isn't
 * installed (then it can't be switched on).
 */
function createFolderHandler({ fs, execFile, dataHome, env, control }) {
  const fsp = fs.promises;
  const dir = path.join(dataHome, 'applications');
  const file = path.join(dir, DESKTOP_ID);

  const run = args => new Promise((resolve, reject) => {
    execFile('xdg-mime', args, { env, timeout: 10000, maxBuffer: 64 * 1024 }, (error, stdout) => {
      if (error) reject(fail('EHANDLER', 'xdg-mime didn’t work'));
      else resolve(String(stdout || '').trim());
    });
  });
  /** The default app for folders now: a desktop file's name, or null. */
  async function current() {
    const answer = await run(['query', 'default', MIME]).catch(() => '');
    const first = answer.split(/[;\n]/)[0].trim();
    return ID.test(first) ? first : null;
  }
  /** Whether the file there is Atmos's (a regular file, not a link, marked). */
  async function ours() {
    try {
      const stat = await fsp.lstat(file);
      if (!stat.isFile() || stat.size > 4096) return false;
      return (await fsp.readFile(file, 'utf8')).split('\n').includes(MARK);
    } catch { return false; }
  }

  return {
    file,
    /** { installed, isDefault, current } */
    async state() {
      const installed = await ours();
      const now = await current();
      return { installed, isDefault: installed && now === DESKTOP_ID, current: now };
    },
    /** Switched on: the entry written, the default before noted (returned), Atmos Files made the default. */
    async install() {
      if (!control) throw fail('ENOCONTROL', 'atmos-control isn’t installed (the atmos-desktop package)');
      const entry = desktopEntry(control);
      const before = await current();
      try {
        const stat = await fsp.lstat(file);
        if (!(await ours())) throw fail('EEXIST', `${DESKTOP_ID} is there already, and isn’t Atmos’s`);
        if (!stat.isFile()) throw fail('EEXIST', 'Not a file');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await fsp.mkdir(dir, { recursive: true });
      const temp = path.join(dir, `.${DESKTOP_ID}.atmos-${process.pid}`);
      await fsp.writeFile(temp, entry, { mode: 0o644, flag: 'w' });
      await fsp.rename(temp, file);
      await run(['default', DESKTOP_ID, MIME]);
      return { previous: before === DESKTOP_ID ? null : before };
    },
    /** Switched off: the default noted before given back (if Atmos Files is the default still), and its one file removed. */
    async uninstall(previous) {
      const now = await current();
      let restored = false;
      if (now === DESKTOP_ID && typeof previous === 'string' && ID.test(previous) && previous !== DESKTOP_ID) {
        await run(['default', previous, MIME]);
        restored = true;
      }
      let removed = false;
      if (await ours()) { await fsp.unlink(file); removed = true; }
      return { restored, removed };
    },
  };
}

module.exports = { DESKTOP_ID, MARK, desktopEntry, createFolderHandler };
