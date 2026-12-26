'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { terminalCommand, openTerminal } = require('./files-terminal.cjs');

const APPS = [
  { id: 'a', categories: ['System', 'TerminalEmulator'] }, { id: 'editor', categories: ['Utility'] }, { id: 'bare' },
  { id: 'k', categories: ['Qt', 'KDE', 'System', 'TerminalEmulator'] },
];
const EXEC = { a: 'term-a', k: 'env X=1 term-k --new "a b" %u', editor: 'edit %F' };
const ask = (env = {}, there = [], apps = APPS) => terminalCommand({ env, apps, execFor: id => EXEC[id] ?? null, runs: file => there.includes(file) });

test('the computer\'s terminal: xdg-terminal-exec, then $TERMINAL, then an installed one, the desktop\'s own first', () => {
  assert.deepEqual(ask({ TERMINAL: 'foo' }, ['/usr/bin/xdg-terminal-exec', '/usr/bin/foo']), ['/usr/bin/xdg-terminal-exec']);
  assert.deepEqual(ask({ TERMINAL: 'foo' }, ['/usr/bin/foo']), ['/usr/bin/foo']);
  assert.deepEqual(ask({ TERMINAL: '/opt/foo' }, ['/opt/foo']), ['/opt/foo']);
  assert.deepEqual(ask({ TERMINAL: 'gone' }), ['term-a'], 'one that isn\'t there is passed over');
  assert.deepEqual(ask({ XDG_CURRENT_DESKTOP: 'KDE' }), ['env', 'X=1', 'term-k', '--new', 'a b'], 'no field code left in it');
  assert.equal(ask({}, [], [APPS[1], APPS[2]]), null);
});

test('it\'s started in the folder; none, or one that won\'t start, said so', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-files-terminal-')));
  try {
    const folder = path.join(root, 'a folder; $(x)');
    fs.mkdirSync(folder);
    const program = path.join(root, 'term');
    fs.writeFileSync(program, `#!/bin/sh\npwd > "${root}/tmp" && mv "${root}/tmp" "${root}/where"\n`, { mode: 0o755 });
    const open = (terminal, apps = []) => openTerminal({ folder, spawn, env: { PATH: '/usr/bin:/bin', TERMINAL: terminal }, apps, execFor: () => '/no/such/terminal', runs: file => file === program });
    await open(program);
    for (let i = 0; i < 100 && !fs.existsSync(path.join(root, 'where')); i++) await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(fs.readFileSync(path.join(root, 'where'), 'utf8'), `${folder}\n`);
    await assert.rejects(open('gone'), { code: 'ENOAPP' });
    await assert.rejects(open('gone', [APPS[0]]), { code: 'ESPAWN' });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
