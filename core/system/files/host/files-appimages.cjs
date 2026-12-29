'use strict';
/**
 * Atmos Files' AppImages: programs in one file, run once you've said so
 * ("Run this?", files-app.js), when no installer of yours opens them
 * (files-open.cjs). The yes is kept for that very file (its path, inode,
 * size and time) in userData/files-appimages.json, the newest 200: one that
 * was changed or replaced is asked about again. An executable bit isn't a
 * yes: an archive can bring it along.
 *
 *   check(real)       { trusted } for an AppImage, or null for anything else
 *   run(real, asked)  runs it: `asked`, you just said yes; else only one
 *                     you've said yes to before (ENOTASKED). It's started
 *                     detached, in its folder, with the environment an app
 *                     gets. ENOEXEC when it can't be run where it is.
 */
const { posix } = require('path');
const { textOf } = require('./files-paths.cjs');
const { programCheck } = require('./files-programs.cjs');
const { readJson, writeJson } = require('../../../js/core/json-files.cjs');

const fail = (code, message) => Object.assign(new Error(message), { code });

const KEPT = 200;
const markOf = (real, stat) => `${real}\n${stat.ino} ${stat.size} ${Math.round(stat.mtimeMs)}`;

function createAppImages({ fsp, spawn, env, file }) {
  let marks = null;
  const known = () => (marks ??= (readJson(file)?.trusted || []).filter(mark => typeof mark === 'string'));
  const remember = mark => {
    if (known().includes(mark)) return;
    const path = `${mark.split('\n')[0]}\n`;
    marks = [mark, ...marks.filter(each => !each.startsWith(path))].slice(0, KEPT);
    try { writeJson(file, { format: 1, trusted: marks }); } catch { /* kept for this run */ }
  };
  /** The AppImage at `real`, open: { handle, stat } (the caller closes it), or null. */
  const opened = async real => {
    const program = await programCheck(fsp, real).catch(() => null);
    if (program && program.kind !== 'appimage') { await program.handle.close().catch(() => {}); return null; }
    return program;
  };

  return {
    async check(real) {
      const program = await opened(real);
      if (!program) return null;
      await program.handle.close().catch(() => {});
      return { trusted: known().includes(markOf(real, program.stat)) };
    },
    async run(real, asked = false) {
      const where = textOf(real), folder = textOf(posix.dirname(real));
      if (where === null || folder === null) throw fail('ENOUTF8', 'A name that isn\u2019t UTF-8');
      const program = await opened(real);
      if (!program) throw fail('ENOTPROGRAM', 'Not an AppImage');
      const mark = markOf(real, program.stat);
      try {
        if (!asked && !known().includes(mark)) throw fail('ENOTASKED', 'Not one you said yes to');
        // A download has no executable bit: yours, now that you said yes.
        if (!(program.stat.mode & 0o100)) await program.handle.chmod((program.stat.mode & 0o777) | 0o100).catch(() => { throw fail('ENOEXEC', 'It can\u2019t be made runnable'); });
      } finally { await program.handle.close().catch(() => {}); }
      await new Promise((resolve, reject) => {
        const child = spawn(where, [], { cwd: folder, env, detached: true, stdio: 'ignore' });
        child.once('error', () => reject(fail('ENOEXEC', 'It can\u2019t be run there')));
        child.once('spawn', () => { child.unref(); resolve(); });
      });
      remember(mark);
      return { ok: true };
    },
  };
}

module.exports = { createAppImages };
