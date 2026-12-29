'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { cleanStart, findProgram } = require('./clean-start.cjs');

/** `body` run in a Node of its own that holds two files a program it starts would be given, with startProgramsClean on. */
function atmos(body, on = true) {
  const script = `
    ${on ? `require(${JSON.stringify(require.resolve('./clean-start.cjs'))}).startProgramsClean();` : ''}
    const { spawn, execFile } = require('child_process');
    const read = child => new Promise(done => { let out = ''; child.stdout.on('data', data => { out += data; }); child.on('close', code => done({ out, code })); });
    const say = value => console.log(JSON.stringify(value));
    (async () => { ${body} })();`;
  const run = spawnSync('/bin/bash', ['-c', 'exec 23</etc/hostname 140</etc/hostname; exec "$0" -e "$1"', process.execPath, script], { encoding: 'utf8', timeout: 15000, env: { PATH: '/usr/bin:/bin', HOME: '/tmp' } });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}
const LIST = "['-c', 'ls -l /proc/$$/fd | grep -c hostname; echo $$']";

test('a program holds none of the files open here, and its pid is the one spawn gave', () => {
  const body = `const child = spawn('sh', ${LIST}, { stdio: ['ignore', 'pipe', 'ignore'] }); const { out } = await read(child); say([out.trim().split('\\n'), String(child.pid)]);`;
  const [[left, pid], given] = atmos(body);
  assert.deepEqual([left, pid], ['0', given]);
  assert.equal(atmos(body, false)[0][0], '2', 'without it, both');
});

test('what it was given stays: its own descriptors, arguments as they are, folder, environment, exit code', () => {
  const result = atmos(`
    const fd = require('fs').openSync('/etc/os-release', 'r');
    const child = spawn('sh', ['-c', 'cat <&4 | head -c 4; printf "|%s" "$PWD" "$ONE" "$@"; exit 7', 'sh', 'a b', '', '$(id)', '-x', 'é'], { cwd: '/usr', env: { PATH: '/usr/bin', ONE: '1' }, stdio: ['ignore', 'pipe', 'ignore', 'pipe', fd] });
    const first = await read(child);
    const file = await new Promise(done => execFile('/usr/bin/echo', ['hello'], (error, out) => done(out)));
    say([first, file]);`);
  assert.deepEqual(result, [{ out: `${fs.readFileSync('/etc/os-release', 'utf8').slice(0, 4)}|/usr|1|a b||$(id)|-x|é`, code: 7 }, 'hello\n']);
});

test("one that isn't there, or isn't a program, fails as it did", () => {
  assert.deepEqual(atmos(`
    const failed = file => new Promise(done => { const child = spawn(file, []); child.on('error', error => done([error.code, child.pid === undefined])); });
    say([await failed('/usr/bin/not-there'), await failed('not-there'), await failed('/etc/hostname')]);`),
  [['ENOENT', true], ['ENOENT', true], ['EACCES', true]]);
});

test('found as execvp finds it: a path from the folder it starts in, a name on its own PATH', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-clean-'));
  try {
    fs.writeFileSync(path.join(dir, 'mine'), '#!/bin/sh\n', { mode: 0o755 });
    assert.equal(findProgram('./mine', { cwd: dir }), path.join(dir, 'mine'));
    assert.equal(findProgram('mine', { pathList: `/nowhere:${dir}` }), path.join(dir, 'mine'));
    assert.equal(findProgram('mine', {}), null);
    assert.equal(findProgram(dir, {}), null, 'a folder');
  } finally { fs.rmSync(dir, { recursive: true }); }
  assert.deepEqual(cleanStart('/usr/bin/x', ['a'], { own: 5 })[1].slice(3), ['/usr/bin/x', '/usr/bin/x', '5', 'a']);
});
