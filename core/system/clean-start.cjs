/**
 * Programs started with none of the files Atmos has open.
 *
 * Chromium opens many files without close-on-exec (the browser's storage,
 * its sockets), closing them itself in what it starts. Node and node-pty
 * don't, so a program they start would hold them all, even inside the
 * sandbox Files opens untrusted files in. Here a line of bash closes
 * everything past what the program was given, then becomes the program
 * (exec: the same pid).
 *
 * startProgramsClean() does it for all of child_process, once, as Atmos
 * starts (main.js), so nothing started later can forget it. The terminal
 * (node-pty) and Files' sandbox ask for it by name.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const BASH = '/bin/bash';
// $0 the program's file, $1 the name it's started by, $2 how many descriptors are its own, then its arguments.
// -p: no BASH_ENV read, no functions taken from the environment.
const CLOSE_REST = 'for __fd in /proc/$$/fd/*; do __fd=${__fd##*/}; [ "$__fd" -ge "$2" ] 2>/dev/null && exec {__fd}>&-; done; exec -a "$1" "$0" "${@:3}"';

/** [file, args] that start `file` with its first `own` descriptors and no others. `name`: its argv[0]. */
const cleanStart = (file, args, { own = 3, name = file } = {}) => [BASH, ['-p', '-c', CLOSE_REST, file, name, String(own), ...args]];

/** `file` as execvp finds it (a path from `cwd`, a name on `pathList`), or null: not there, or not a program. */
function findProgram(file, { cwd, pathList }) {
  const from = cwd ? path.resolve(String(cwd)) : process.cwd();
  const places = file.includes('/') ? [file] : String(pathList || '/usr/bin:/bin').split(':').map(dir => path.join(dir || '.', file));
  for (const place of places) {
    const full = path.resolve(from, place);
    try { if (fs.statSync(full).isFile()) { fs.accessSync(full, fs.constants.X_OK); return full; } } catch { /* the next */ }
  }
  return null;
}

/**
 * Every program child_process starts from here on (spawn, execFile, exec, fork: all go through ChildProcess's own spawn;
 * the Sync ones don't). One that isn't there is left as it was, for the error its caller expects.
 */
function startProgramsClean({ ChildProcess } = require('child_process')) {
  const start = ChildProcess.prototype.spawn;
  ChildProcess.prototype.spawn = function spawnClean(options) {
    const { file, args = [file], stdio, cwd, envPairs = [] } = options;
    if (args[2] === '-c' && args[3] === CLOSE_REST) return start.call(this, options);
    const pathList = envPairs.find(pair => pair.startsWith('PATH='))?.slice(5);
    const found = findProgram(file, { cwd, pathList });
    if (!found) return start.call(this, options);
    const [bash, rest] = cleanStart(found, args.slice(1), { own: Math.max(3, Array.isArray(stdio) ? stdio.length : 3), name: args[0] });
    return start.call(this, { ...options, file: bash, args: [bash, ...rest] });
  };
}

module.exports = { cleanStart, findProgram, startProgramsClean };
