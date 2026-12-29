'use strict';
// Atmos Files' sandbox (files-sandbox.cjs): the seccomp program, the command
// line, and the real bwrap: what a child inside can't do.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const X = require('./files-sandbox.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const has = command => spawnSync('sh', ['-c', `command -v ${command}`]).status === 0;
const real = X.sandboxSupported() && has('bwrap') && has('prlimit') && has('python3');
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
// Every process under `pid` now, by /proc (its children, theirs, …).
function descendants(pid) {
  const parents = new Map();
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, 'utf8');
      parents.set(Number(name), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]));
    } catch { /* gone */ }
  }
  const found = [];
  const walk = parent => { for (const [child, ppid] of parents) if (ppid === parent) { found.push(child); walk(child); } };
  walk(pid);
  return found;
}

test('the seccomp program: x86_64 only, the x32 calls refused, each denied call answered EPERM, the rest allowed', () => {
  const program = X.seccompFilter();
  const denied = [...new Set(Object.values(X.DENIED))];
  const HEAD = 13;
  assert.equal(program.length, (HEAD + 2 * denied.length + 1) * 8);
  const at = n => ({ code: program.readUInt16LE(n * 8), jt: program[n * 8 + 2], jf: program[n * 8 + 3], k: program.readUInt32LE(n * 8 + 4) });
  assert.deepEqual(at(0), { code: 0x20, jt: 0, jf: 0, k: 4 }, 'loads the architecture');
  assert.deepEqual(at(1), { code: 0x15, jt: 1, jf: 0, k: 0xc000003e }, 'x86_64…');
  assert.deepEqual(at(2), { code: 0x06, jt: 0, jf: 0, k: 0x80000000 }, '…or killed');
  assert.deepEqual(at(5), { code: 0x06, jt: 0, jf: 0, k: 0x00050001 }, 'x32 calls: EPERM');
  assert.deepEqual(at(6), { code: 0x15, jt: 0, jf: 4, k: 56 }, 'clone…');
  assert.deepEqual(at(7), { code: 0x20, jt: 0, jf: 0, k: 16 }, '…its flags…');
  assert.deepEqual(at(8), { code: 0x45, jt: 0, jf: 1, k: 0x7e020000 }, '…any CLONE_NEW*…');
  assert.deepEqual(at(9), { code: 0x06, jt: 0, jf: 0, k: 0x00050001 }, '…EPERM');
  assert.deepEqual(at(10), { code: 0x06, jt: 0, jf: 0, k: 0x7fff0000 }, 'else allowed');
  assert.deepEqual(at(11), { code: 0x15, jt: 0, jf: 1, k: 435 }, 'clone3…');
  assert.deepEqual(at(12), { code: 0x06, jt: 0, jf: 0, k: 0x00050026 }, '…ENOSYS');
  const listed = [];
  for (let n = HEAD; n < HEAD + 2 * denied.length; n += 2) {
    listed.push(at(n).k);
    assert.deepEqual(at(n + 1), { code: 0x06, jt: 0, jf: 0, k: 0x00050001 });
  }
  assert.deepEqual(listed, [...denied].sort((a, b) => a - b));
  assert.deepEqual(at(HEAD + 2 * denied.length), { code: 0x06, jt: 0, jf: 0, k: 0x7fff0000 }, 'the rest allowed');
  for (const name of ['socket', 'socketpair', 'connect', 'ptrace', 'process_vm_readv', 'process_vm_writev', 'kexec_load', 'kexec_file_load', 'open_by_handle_at', 'chroot', 'pivot_root', 'mount', 'unshare', 'setns', 'bpf', 'keyctl', 'io_uring_setup', 'init_module']) {
    assert.ok(name in X.DENIED, `${name} is denied`);
  }
  assert.equal(X.DENIED.socket, 41);
  assert.equal(X.DENIED.ptrace, 101);
});

test('the command line: limits, every namespace, nothing writable from outside, the input by descriptor, the root read-only', () => {
  const args = X.sandboxArgs(['ffmpeg', '-i', 'file:/in/input']);
  const line = args.join(' ');
  for (const part of ['--as=1073741824', '--cpu=15', '--core=0', '--nofile=64', 'ionice -c 3', '--unshare-all', '--die-with-parent', '--new-session', '--clearenv',
    '--ro-bind /usr /usr', '--tmpfs /tmp', '--ro-bind-fd 3 /in/input', '--remount-ro /', '--seccomp 4', '-- ffmpeg -i file:/in/input']) {
    assert.ok(line.includes(part), part);
  }
  assert.ok(!/(^| )--(bind|dev-bind|bind-try|share-net) /.test(line), 'no writable bind, no network');
  assert.ok(!line.includes('/home') && !line.includes(os.homedir()), 'nothing of a home');
});

test('no file Atmos has open comes into the sandbox with it, a tool\'s own do', { skip: !real && 'bwrap, prlimit or python3 missing (or not x86_64)' }, () => {
  // An Atmos holding two files a program it starts would be given (bash's `exec 23<`: open across an exec).
  const script = `
    const fs = require('fs'), os = require('os'), path = require('path');
    const { createSandbox } = require(${JSON.stringify(require.resolve('./files-sandbox.cjs'))});
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-box-'));
    const input = fs.openSync('/etc/hostname', 'r'), out = fs.openSync(dir, 'r');
    createSandbox({ spawn: require('child_process').spawn }).run(input, ['sh', '-c', 'cat /in/input > /out/copy; ls -l /proc/$$/fd'], { binds: [{ fd: out, dest: '/out', write: true }] }).then(result => {
      console.log(JSON.stringify({ ok: result.ok, open: String(result.stdout), copied: fs.readFileSync(path.join(dir, 'copy'), 'utf8') === fs.readFileSync('/etc/hostname', 'utf8') }));
      fs.rmSync(dir, { recursive: true });
    });`;
  const run = require('node:child_process').spawnSync('/bin/bash', ['-c', 'exec 23</etc/passwd 140</etc/passwd; exec "$0" -e "$1"', process.execPath, script], { encoding: 'utf8', timeout: 20000 });
  const result = JSON.parse(run.stdout);
  assert.deepEqual([result.ok, result.copied], [true, true], run.stderr);
  assert.ok(!result.open.includes('/etc/passwd'), result.open);
});

test('inside the real bwrap: no home, no socket, no ptrace, the root read-only, only its own loopback; the input readable', { skip: !real && 'bwrap, prlimit or python3 missing (or not x86_64)' }, async () => {
  const dir = tempDir(path.join(os.tmpdir(), 'atmos-sandbox-'));
  const probe = path.join(dir, 'probe.py');
  fs.writeFileSync(probe, [
    'import os, socket, ctypes',
    'print("home:", os.path.exists("/home"), os.path.exists(os.path.expanduser("~")) and os.path.expanduser("~") not in ("/", "~"))',
    'try:',
    '    socket.socket(); print("socket: allowed")',
    'except OSError as e:',
    '    print("socket:", e.errno)',
    'libc = ctypes.CDLL(None, use_errno=True)',
    'r = libc.ptrace(16, os.getppid(), 0, 0)',
    'print("ptrace:", r, ctypes.get_errno())',
    'try:',
    '    open("/x", "w"); print("root: writable")',
    'except OSError as e:',
    '    print("root:", e.errno)',
    'print("net:", sorted(l.split(":")[0].strip() for l in open("/proc/net/dev").readlines()[2:]))',
    'print("input:", len(open("/in/input", "rb").read()))',
    'print("env:", sorted(os.environ))',
    'import threading; t = threading.Thread(target=lambda: None); t.start(); t.join(); print("thread: ok")',
    'pid = os.fork()',
    'if pid == 0: os._exit(7)',
    'print("fork:", os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))',
    'libc.syscall.restype = ctypes.c_long',
    'r = libc.syscall(56, 0x10000000 | 17, 0, 0, 0, 0)',
    'print("clone newuser:", r, ctypes.get_errno())',
    'r = libc.syscall(56, 0x40000000 | 17, 0, 0, 0, 0)',
    'print("clone newnet:", r, ctypes.get_errno())',
    'r = libc.syscall(435, 0, 0)',
    'print("clone3:", r, ctypes.get_errno())',
  ].join('\n'));
  const started = [];
  const sandbox = X.createSandbox({ spawn, onStart: pid => started.push(pid) });
  const fd = fs.openSync(probe, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  const result = await sandbox.run(fd, ['python3', '/in/input'], { timeoutMs: 10000 });
  fs.closeSync(fd);
  const out = result.stdout.toString();
  console.log(`command line: prlimit ${X.sandboxArgs(['python3', '/in/input']).join(' ')}`);
  console.log(`probe:\n${out}`);
  assert.equal(result.ok, true, out);
  assert.match(out, /^home: False False$/m);
  assert.match(out, /^socket: 1$/m, 'EPERM');
  assert.match(out, /^ptrace: -1 1$/m, 'EPERM');
  assert.match(out, /^root: 30$/m, 'EROFS');
  assert.match(out, /^net: \['lo'\]$/m);
  assert.match(out, new RegExp(`^input: ${fs.statSync(probe).size}$`, 'm'));
  assert.match(out, /^thread: ok$/m, 'threads still start (clone3 refused, clone allowed)');
  assert.match(out, /^fork: 7$/m);
  assert.match(out, /^clone newuser: -1 1$/m, 'no user namespace: EPERM');
  assert.match(out, /^clone newnet: -1 1$/m, 'no network namespace: EPERM');
  assert.match(out, /^clone3: -1 38$/m, 'clone3: ENOSYS');
  // Only PATH from Atmos; PWD is bwrap's (--chdir), LC_CTYPE Python's own locale coercion.
  const env = JSON.parse(out.match(/^env: (.*)$/m)[1].replace(/'/g, '"'));
  assert.deepEqual(env.filter(name => !['PATH', 'PWD', 'LC_CTYPE'].includes(name)), [], 'nothing of the session inside');
  assert.ok(started.length === 1 && !alive(started[0]), 'gone once done');
});

test('a run past its time is killed (and what it started with it); output past the cap stops it', { skip: !real && 'bwrap missing' }, async () => {
  const dir = tempDir(path.join(os.tmpdir(), 'atmos-sandbox-'));
  const input = path.join(dir, 'x');
  fs.writeFileSync(input, 'x');
  const started = [];
  const inside = [];
  const sandbox = X.createSandbox({ spawn, onStart: pid => { started.push(pid); setTimeout(() => inside.push(...descendants(pid)), 400); } });
  const fd = fs.openSync(input, 'r');
  const t0 = Date.now();
  const slow = await sandbox.run(fd, ['sh', '-c', 'sleep 30 & sleep 30'], { timeoutMs: 900 });
  assert.equal(slow.timedOut, true);
  assert.ok(inside.length >= 3, `bwrap's init, sh and the sleeps seen running (${inside.length})`);
  assert.ok(Date.now() - t0 < 5000);
  const big = await sandbox.run(fd, ['head', '-c', '5000000', '/dev/zero'], { maxOutput: 1024 * 1024 });
  assert.equal(big.tooLarge, true);
  assert.equal(big.ok, false);
  fs.closeSync(fd);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(started.filter(alive), [], 'no process of these left');
  // Nothing inside outlived it either: each PID seen under it is gone (bwrap's PID namespace went with it).
  assert.deepEqual(inside.filter(alive), [], 'the sleeps inside went with bwrap');
});
