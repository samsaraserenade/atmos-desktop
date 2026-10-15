'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_SESSIONS, MAX_WRITE, terminalEnv, loginShell, createTerminalHost } = require('./terminal-host.cjs');

test('a shell\'s environment: the AppImage\'s taken out, the terminal\'s put in', () => {
  const env = terminalEnv({
    APPDIR: '/tmp/.mount_Atmos.x', APPIMAGE: '/home/r/.local/share/atmos/Atmos.AppImage', ARGV0: 'x', OWD: '/home/r',
    PATH: '/tmp/.mount_Atmos.x:/tmp/.mount_Atmos.x/usr/sbin:/usr/local/bin:/usr/bin',
    LD_LIBRARY_PATH: '/tmp/.mount_Atmos.x/usr/lib',
    XDG_DATA_DIRS: '/tmp/.mount_Atmos.x/usr/share/::/usr/share/gnome:/usr/local/share/:/usr/share/',
    ATMOS_SESSION: '1', ELECTRON_RUN_AS_NODE: '1', ELECTRON_OZONE_PLATFORM_HINT: 'wayland', CHROME_DESKTOP: 'atmos.desktop',
    HOME: '/home/r', SHELL: '/bin/bash', WAYLAND_DISPLAY: 'wayland-1', TERM: 'dumb',
  }, { version: '0.24.0' });
  assert.equal(env.PATH, '/usr/local/bin:/usr/bin');
  assert.equal('LD_LIBRARY_PATH' in env, false, 'only the AppImage\'s: gone');
  assert.equal(env.XDG_DATA_DIRS, '/usr/share/gnome:/usr/local/share/:/usr/share/');
  for (const key of ['APPDIR', 'APPIMAGE', 'ARGV0', 'OWD', 'ATMOS_SESSION', 'ELECTRON_RUN_AS_NODE', 'ELECTRON_OZONE_PLATFORM_HINT', 'CHROME_DESKTOP']) {
    assert.equal(key in env, false, key);
  }
  assert.equal(env.HOME, '/home/r');
  assert.equal(env.WAYLAND_DISPLAY, 'wayland-1');
  assert.equal(env.TERM, 'xterm-256color');
  assert.equal(env.COLORTERM, 'truecolor');
  assert.equal(env.TERM_PROGRAM, 'Atmos');
  assert.equal(env.TERM_PROGRAM_VERSION, '0.24.0');
  // Not from an AppImage (from source): the lists as they are.
  assert.equal(terminalEnv({ PATH: '/a:/b', LD_LIBRARY_PATH: '/x' }).LD_LIBRARY_PATH, '/x');
});

test('the login shell', () => {
  const exists = file => file === '/usr/bin/zsh' || file === '/bin/bash';
  assert.equal(loginShell({ SHELL: '/usr/bin/zsh' }, exists), '/usr/bin/zsh');
  assert.equal(loginShell({ SHELL: '/usr/bin/fish' }, exists), '/bin/bash', 'not there');
  assert.equal(loginShell({ SHELL: 'zsh' }, exists), '/bin/bash', 'not a path');
  assert.equal(loginShell({}, exists), '/bin/bash');
});

function harness() {
  const ptys = [];
  const timers = [];
  const host = createTerminalHost({
    shell: '/bin/bash', cwd: '/home/r', env: { HOME: '/home/r' },
    spawn: (file, args, options) => {
      const pty = { file, args, options, written: [], sizes: [], killed: false, data: null, exit: null };
      pty.onData = fn => { pty.data = fn; };
      pty.onExit = fn => { pty.exit = fn; };
      pty.write = data => pty.written.push(data);
      pty.resize = (cols, rows) => pty.sizes.push([cols, rows]);
      pty.kill = () => { pty.killed = true; pty.exit({ exitCode: 0 }); };
      ptys.push(pty);
      return pty;
    },
    setTimer: fn => { const timer = { fn }; timers.push(timer); return timer; },
    clearTimer: timer => { timer.cleared = true; },
  });
  const page = key => { const sent = []; return { key, sent, send: (...args) => sent.push(args) }; };
  const runTimers = () => { for (const timer of timers.splice(0)) if (!timer.cleared) timer.fn(); };
  return { host, ptys, page, runTimers };
}

test('a shell: a login shell in the home folder, its output gathered, its end said', () => {
  const { host, ptys, page, runTimers } = harness();
  const atmos = page(1);
  assert.deepEqual(host.open(atmos, { cols: 120, rows: 40 }), { id: 1, shell: '/bin/bash' });
  assert.deepEqual(ptys[0].args, ['-l']);
  assert.equal(ptys[0].options.cwd, '/home/r');
  assert.deepEqual([ptys[0].options.cols, ptys[0].options.rows], [120, 40]);
  ptys[0].data('hel');
  ptys[0].data('lo');
  assert.deepEqual(atmos.sent, [], 'gathered first');
  runTimers();
  assert.deepEqual(atmos.sent, [['terminal:data', 1, 'hello']]);
  ptys[0].data('bye');
  ptys[0].exit({ exitCode: 3 });
  assert.deepEqual(atmos.sent.slice(1), [['terminal:data', 1, 'bye'], ['terminal:exit', 1, 3]], 'what was left, then the end');
  assert.equal(host.count(), 0);
});

test('only the page that opened a shell reaches it', () => {
  const { host, ptys, page } = harness();
  const atmos = page(1), other = page(2);
  const { id } = host.open(atmos);
  host.write(other, id, 'rm -rf ~\r');
  host.resize(other, id, 10, 10);
  host.close(other, id);
  host.closeOwner(other);
  assert.deepEqual(ptys[0].written, []);
  assert.deepEqual(ptys[0].sizes, []);
  assert.equal(ptys[0].killed, false);
  host.write(atmos, id, 'ls\r');
  host.resize(atmos, id, 100, 30);
  assert.deepEqual(ptys[0].written, ['ls\r']);
  assert.deepEqual(ptys[0].sizes, [[100, 30]]);
  host.write(atmos, 99, 'x');
  host.write(atmos, id, 42);
  host.write(atmos, id, 'x'.repeat(MAX_WRITE + 1));
  host.resize(atmos, id, 0, 30);
  host.resize(atmos, id, 1e9, 1e9);
  assert.deepEqual(ptys[0].written, ['ls\r'], 'nothing odd written');
  assert.deepEqual(ptys[0].sizes.at(-1), [1000, 500], 'a size kept within bounds');
  host.closeOwner(atmos);
  assert.equal(ptys[0].killed, true, 'the page going ends its shells');
});

test('at most MAX_SESSIONS at once', () => {
  const { host, page } = harness();
  const atmos = page(1);
  for (let i = 0; i < MAX_SESSIONS; i++) host.open(atmos);
  assert.throws(() => host.open(atmos), /At most/);
  host.close(atmos, 1);
  assert.doesNotThrow(() => host.open(atmos), 'one closed, one more');
});

test('a real shell through node-pty: typed in, answered, ended', { skip: process.platform !== 'linux' }, async () => {
  const pty = require('node-pty');
  const os = require('os');
  const host = createTerminalHost({ spawn: pty.spawn, shell: '/bin/bash', cwd: os.homedir(), env: terminalEnv({ ...process.env, PS1: '$ ' }) });
  const events = [];
  const done = new Promise(resolve => {
    const atmos = { key: 'page', send: (channel, id, value) => { events.push([channel, value]); if (channel === 'terminal:exit') resolve(); } };
    const { id } = host.open(atmos, { cols: 80, rows: 24 });
    host.write(atmos, id, 'echo "term=$TERM dir=$PWD"; exit 7\r');
  });
  await Promise.race([done, new Promise((_, reject) => setTimeout(() => reject(new Error('the shell never ended')), 10000))]);
  const output = events.filter(([channel]) => channel === 'terminal:data').map(([, data]) => data).join('');
  assert.match(output, new RegExp(`term=xterm-256color dir=${os.homedir()}`));
  assert.deepEqual(events.at(-1), ['terminal:exit', 7]);
});
