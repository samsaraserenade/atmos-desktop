'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { MAX_SESSIONS, MAX_WRITE, terminalEnv, loginShell, localPathOf, installsUnder, createTerminalHost } = require('./terminal-host.cjs');

test('a shell\'s environment: what\'s Atmos\'s alone taken out, the terminal\'s put in', () => {
  const env = terminalEnv({
    PATH: '/usr/local/bin:/usr/bin',
    ATMOS_SESSION: '1', ELECTRON_RUN_AS_NODE: '1', ELECTRON_OZONE_PLATFORM_HINT: 'wayland', CHROME_DESKTOP: 'atmos.desktop',
    HOME: '/home/r', SHELL: '/bin/bash', WAYLAND_DISPLAY: 'wayland-1', TERM: 'dumb',
  }, { version: '0.24.0' });
  assert.equal(env.PATH, '/usr/local/bin:/usr/bin');
  for (const key of ['ATMOS_SESSION', 'ELECTRON_RUN_AS_NODE', 'ELECTRON_OZONE_PLATFORM_HINT', 'CHROME_DESKTOP']) {
    assert.equal(key in env, false, key);
  }
  assert.equal(env.HOME, '/home/r');
  assert.equal(env.WAYLAND_DISPLAY, 'wayland-1');
  assert.equal(env.TERM, 'xterm-256color');
  assert.equal(env.COLORTERM, 'truecolor');
  assert.equal(env.TERM_PROGRAM, 'Atmos');
  assert.equal(env.TERM_PROGRAM_VERSION, '0.24.0');
});

test('the login shell', () => {
  const exists = file => file === '/usr/bin/zsh' || file === '/bin/bash';
  assert.equal(loginShell({ SHELL: '/usr/bin/zsh' }, exists), '/usr/bin/zsh');
  assert.equal(loginShell({ SHELL: '/usr/bin/fish' }, exists), '/bin/bash', 'not there');
  assert.equal(loginShell({ SHELL: 'zsh' }, exists), '/bin/bash', 'not a path');
  assert.equal(loginShell({}, exists), '/bin/bash');
});

test('pacman running somewhere under a shell is seen (sudo, a helper between); a /proc entry gone is nothing', () => {
  const files = {
    '/proc/1/comm': 'bash\n', '/proc/1/task/1/children': '2 9 ',
    '/proc/2/comm': 'paru\n', '/proc/2/task/2/children': '', '/proc/2/task/3/children': '4 ',
    '/proc/4/comm': 'pacman\n',
  };
  const tasks = { 1: ['1'], 2: ['2', '3'], 4: ['4'] };
  const system = { read: file => { if (!(file in files)) throw new Error('gone'); return files[file]; }, tasks: pid => tasks[pid] || [] };
  assert.equal(installsUnder(1, system), true);
  files['/proc/4/comm'] = 'less\n';
  assert.equal(installsUnder(1, system), false);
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
      pty.paused = false;
      pty.pause = () => { pty.paused = true; };
      pty.resume = () => { pty.paused = false; };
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
  assert.deepEqual([ptys[0].args.at(3), ptys[0].args.at(-1)], ['/bin/bash', '-l']);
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

test('a key\'s echo goes at once; anything that may be part of a redraw waits to go whole', () => {
  const { host, ptys, page, runTimers } = harness();
  const atmos = page(1);
  const { id } = host.open(atmos);
  ptys[0].data('$ ');
  assert.deepEqual(atmos.sent, [], 'no key pressed: gathered');
  runTimers();
  host.write(atmos, id, 'l');
  ptys[0].data('l');
  assert.deepEqual(atmos.sent.at(-1), ['terminal:data', 1, 'l'], 'its echo, at once');
  host.write(atmos, id, 'x');
  ptys[0].data('\x1b[?25l');
  ptys[0].data('x');
  assert.equal(atmos.sent.length, 2, 'a cursor hidden, then text: one redraw, gathered');
  runTimers();
  assert.deepEqual(atmos.sent.at(-1), ['terminal:data', 1, '\x1b[?25lx']);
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

test('a shell holds none of the files Atmos has open, only its terminal', { skip: process.platform !== 'linux' }, () => {
  // An Atmos holding two files that a program it starts would be given (bash's `exec 23<`: open across an exec).
  const script = `
    const { createTerminalHost } = require(${JSON.stringify(require.resolve('./terminal-host.cjs'))});
    const host = createTerminalHost({ spawn: require(${JSON.stringify(require.resolve('node-pty'))}).spawn, shell: '/bin/bash', cwd: '/', env: { PATH: '/usr/bin' } });
    const page = { key: 1, send: (channel, id, value) => (channel === 'terminal:exit' ? process.exit(value) : null) };
    host.write(page, host.open(page).id, 'exit $(ls -l /proc/$$/fd | grep -c /etc/hostname)\\r');`;
  const result = require('child_process').spawnSync('/bin/bash', ['-c', 'exec 23</etc/hostname 140</etc/hostname; exec "$0" -e "$1"', process.execPath, script], { encoding: 'utf8', timeout: 15000 });
  assert.equal(result.status, 0, `${result.status} of them open in the shell; ${result.stderr}`);
});

test('flow control: past what the page hasn\'t drawn the shell waits; acked, it goes on; only its own page acks', () => {
  const { host, ptys, page, runTimers } = harness();
  const { HIGH_WATER, LOW_WATER } = require('./terminal-host.cjs');
  const atmos = page(1);
  const other = page(2);
  host.open(atmos, {});
  const chunk = 'y\n'.repeat(64 * 1024);
  let sent = 0;
  while (sent <= HIGH_WATER) { ptys[0].data(chunk); runTimers(); sent += chunk.length; }
  assert.equal(ptys[0].paused, true, 'paused past the high water');
  host.ack(other, 1, sent);
  assert.equal(ptys[0].paused, true, 'another page\'s ack: nothing');
  host.ack(atmos, 1, sent - LOW_WATER);
  assert.equal(ptys[0].paused, true, 'still at the low water');
  host.ack(atmos, 1, 1);
  assert.equal(ptys[0].paused, false, 'under it: on again');
  host.ack(atmos, 1, -5);
  host.ack(atmos, 1, 1.5);
  host.ack(atmos, 99, 10);
  assert.equal(ptys[0].paused, false);
});

test('paths a program printed: the ones there, whole, from the shell\'s folder or your home', async () => {
  const there = new Set(['/home/r/proj/a.txt', '/home/r/notes.txt', '/etc/hosts', '/home/r/up.txt']);
  const asked = [];
  const host = createTerminalHost({
    shell: '/bin/bash', cwd: '/home/r', env: {},
    spawn: () => ({ pid: 4242, onData() {}, onExit() {} }),
    folderOf: async pid => { asked.push(pid); return '/home/r/proj'; },
    stat: async file => { if (!there.has(file)) throw new Error('ENOENT'); return {}; },
  });
  const mine = { key: 1, send() {} };
  const { id } = host.open(mine);
  assert.deepEqual(
    await host.locate(mine, id, ['a.txt/', './a.txt', '../up.txt', '~/notes.txt', '/etc/../etc/hosts', 'nope/x', 'a\0b', 7, '']),
    [null, '/home/r/proj/a.txt', '/home/r/up.txt', '/home/r/notes.txt', '/etc/hosts', null, null, null, null],
  );
  assert.deepEqual(asked, [4242], 'the folder of this tab\'s shell');
  assert.equal((await host.locate(mine, id, Array(40).fill('./a.txt'))).length, 16, 'a bounded number looked for');
  assert.deepEqual(await host.locate({ key: 2, send() {} }, id, ['./a.txt']), [], 'another page\'s shell: nothing');
  assert.deepEqual(await host.locate(mine, 999, ['./a.txt']), []);
  assert.deepEqual(await host.locate(mine, id, 'a.txt'), []);
});

test('a shell whose folder can\'t be read: its relative paths aren\'t found, the rest are', async () => {
  const host = createTerminalHost({
    shell: '/bin/bash', cwd: '/home/r', env: {},
    spawn: () => ({ pid: 1, onData() {}, onExit() {} }),
    folderOf: async () => { throw new Error('gone'); },
    stat: async () => ({}),
  });
  const mine = { key: 1, send() {} };
  const { id } = host.open(mine);
  assert.deepEqual(await host.locate(mine, id, ['a/b', '~/c', '/d']), [null, '/home/r/c', '/d']);
});

test('the local path of a link: file:// of this machine only', () => {
  assert.equal(localPathOf('/home/r/a.txt', 'box'), '/home/r/a.txt');
  assert.equal(localPathOf('file:///home/r/a%20b.txt', 'box'), '/home/r/a b.txt');
  assert.equal(localPathOf('file://localhost/home/r/a', 'box'), '/home/r/a');
  assert.equal(localPathOf('file://box/home/r/a', 'box'), '/home/r/a');
  assert.equal(localPathOf('file://Box/home/r/a', 'BOX'), '/home/r/a', 'a host name in any case');
  assert.equal(localPathOf('file://elsewhere/home/r/a', 'box'), null, 'over ssh: the other machine\'s file');
  assert.equal(localPathOf('/home/r/dir/', 'box'), '/home/r/dir', 'a folder as Files takes it');
  assert.equal(localPathOf('file:///home/r/dir/', 'box'), '/home/r/dir');
  assert.equal(localPathOf('/home//r/x/../dir', 'box'), '/home/r/dir');
  assert.equal(localPathOf('/', 'box'), '/');
  for (const refused of ['https://example.com/', 'a/b', '~/a', '', 'file:///a%00b', 'file:///%E0%A4%A', null, 7, `/${'a'.repeat(20000)}`]) {
    assert.equal(localPathOf(refused, 'box'), null, String(refused).slice(0, 40));
  }
});


test('a line typed as a shell starts (Settings → Updates): one line only, never in the next shell', () => {
  const { host, ptys, page } = harness();
  const atmos = page(1);
  host.open(atmos, { typed: 'sudo pacman -Syu' });
  assert.deepEqual(ptys[0].written, ['sudo pacman -Syu\r']);
  host.open(atmos, { typed: 'echo one\nrm -rf ~' });
  assert.deepEqual(ptys[1].written, [], 'more than one line: nothing typed');
  host.open(atmos);
  assert.deepEqual(ptys[2].written, []);
});

test('a new tab starts in the folder of the one it\'s opened from, while it\'s there and yours; else home', async () => {
  const started = [];
  let there = true;
  const host = createTerminalHost({
    spawn: (_file, _args, options) => { started.push(options.cwd); return { pid: 7, onData() {}, onExit() {}, write() {}, kill() {} }; },
    shell: '/bin/bash', cwd: '/home/r', env: {}, folderOf: async () => '/home/r/proj',
    stat: async () => { if (!there) throw new Error('gone'); return { isDirectory: () => true }; },
  });
  const owner = { key: 1, send() {} };
  const { id } = host.open(owner);
  assert.equal(await host.folderOf(owner, id), '/home/r/proj');
  assert.equal(await host.folderOf({ key: 2, send() {} }, id), null, 'another window\'s shell says nothing');
  host.open(owner, { folder: await host.folderOf(owner, id) });
  there = false;
  host.open(owner, { folder: await host.folderOf(owner, id) });
  assert.deepEqual(started, ['/home/r', '/home/r/proj', '/home/r']);
});
