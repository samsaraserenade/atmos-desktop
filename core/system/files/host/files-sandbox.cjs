'use strict';
/**
 * Atmos Files' sandbox for what reads your files' contents (docs/ATMOS_FILES.md):
 * ffmpeg making a thumbnail, ffprobe reading a song's tags. Never
 * run any other way: if the sandbox can't start, nothing is made (the icon
 * stays), and nothing is ever decoded in the main process or a window.
 *
 *   prlimit   1 GiB of address space (ffmpeg and its libraries take ~450 MB
 *             before decoding; the largest allowed 8-bit image, 100 MP, fits:
 *             files-thumbs.test.cjs), 15 s of CPU, no core dumps, 64 files
 *   ionice    idle I/O
 *   bwrap     every namespace unshared (no network: only its own `lo`),
 *             dies with Atmos, a session of its own, an empty environment;
 *             /usr read-only and nothing else of the system; a private
 *             /tmp; the one input file bound read-only from a descriptor
 *             Atmos opened without following a link (--ro-bind-fd), so it
 *             is the file that was checked; the root read-only
 *   seccomp   x86_64 only (anything else is killed; the x32 calls refused),
 *             DENIED below answered EPERM: sockets, ptrace and other
 *             processes' memory, mounts, namespaces, keyrings, BPF, perf,
 *             io_uring, kernel modules, kexec, file handles; clone with a
 *             new namespace's flag EPERM too, and clone3 (whose flags
 *             seccomp can't read) ENOSYS, so threads fall back to clone:
 *             nothing inside makes a namespace of its own, a user one
 *             least of all
 *
 * The result comes back on stdout, capped; a wall-clock limit kills it (its
 * own process, by its handle: bwrap takes everything inside with it), and
 * so does Atmos stopping (--die-with-parent).
 */
const os = require('os');
const { cleanStart } = require('../../clean-start.cjs');

// x86_64 system call numbers (arch/x86/entry/syscalls/syscall_64.tbl).
const DENIED = Object.freeze({
  socket: 41, connect: 42, accept: 43, sendto: 44, recvfrom: 45, sendmsg: 46, recvmsg: 47, shutdown: 48, bind: 49, listen: 50,
  getsockname: 51, getpeername: 52, socketpair: 53, setsockopt: 54, getsockopt: 55, accept4: 288, recvmmsg: 299, sendmmsg: 307,
  ptrace: 101, process_vm_readv: 310, process_vm_writev: 311, kcmp: 312, pidfd_getfd: 438,
  mount: 165, umount2: 166, pivot_root: 155, chroot: 161, move_mount: 429, open_tree: 428, fsopen: 430, fsconfig: 431,
  fsmount: 432, fspick: 433, mount_setattr: 442,
  unshare: 272, setns: 308,
  add_key: 248, request_key: 249, keyctl: 250,
  bpf: 321, perf_event_open: 298, userfaultfd: 323,
  io_uring_setup: 425, io_uring_enter: 426, io_uring_register: 427,
  init_module: 175, finit_module: 313, delete_module: 176, kexec_load: 246, kexec_file_load: 320,
  open_by_handle_at: 304, name_to_handle_at: 303,
  uselib: 134, personality: 135, acct: 163, swapon: 167, swapoff: 168, reboot: 169, quotactl: 179, fanotify_init: 300,
});
const AUDIT_ARCH_X86_64 = 0xc000003e;
const X32_SYSCALL_BIT = 0x40000000;
const RET_ALLOW = 0x7fff0000;
const RET_KILL_PROCESS = 0x80000000;
const RET_ERRNO = errno => (0x00050000 | errno) >>> 0;
const EPERM = 1, ENOSYS = 38;
// Classic BPF: struct sock_filter { u16 code; u8 jt; u8 jf; u32 k; }.
const BPF_LD_W_ABS = 0x20, BPF_JEQ_K = 0x15, BPF_JGE_K = 0x35, BPF_JSET_K = 0x45, BPF_RET_K = 0x06;
// seccomp_data: nr, arch, instruction pointer, then args[6] (u64 each; little-endian, so the low word first).
const SECCOMP_DATA_NR = 0, SECCOMP_DATA_ARCH = 4, SECCOMP_DATA_ARG0 = 16;
const SYS_CLONE = 56, SYS_CLONE3 = 435;
// CLONE_NEWNS, CLONE_NEWCGROUP, CLONE_NEWUTS, CLONE_NEWIPC, CLONE_NEWUSER, CLONE_NEWPID, CLONE_NEWNET.
const CLONE_NEW_FLAGS = 0x00020000 | 0x02000000 | 0x04000000 | 0x08000000 | 0x10000000 | 0x20000000 | 0x40000000;

function instruction(code, jt, jf, k) {
  const out = Buffer.alloc(8);
  out.writeUInt16LE(code, 0);
  out.writeUInt8(jt, 2);
  out.writeUInt8(jf, 3);
  out.writeUInt32LE(k >>> 0, 4);
  return out;
}

/**
 * The seccomp program bwrap loads (--seccomp): the architecture checked,
 * clone with a namespace flag EPERM, clone3 ENOSYS, DENIED answered EPERM,
 * the rest allowed.
 */
function seccompFilter(denied = Object.values(DENIED)) {
  const program = [
    instruction(BPF_LD_W_ABS, 0, 0, SECCOMP_DATA_ARCH),
    instruction(BPF_JEQ_K, 1, 0, AUDIT_ARCH_X86_64),
    instruction(BPF_RET_K, 0, 0, RET_KILL_PROCESS),
    instruction(BPF_LD_W_ABS, 0, 0, SECCOMP_DATA_NR),
    instruction(BPF_JGE_K, 0, 1, X32_SYSCALL_BIT),
    instruction(BPF_RET_K, 0, 0, RET_ERRNO(EPERM)),
    // clone: its flags (the first argument's low word) asking for a new namespace refused, else allowed.
    instruction(BPF_JEQ_K, 0, 4, SYS_CLONE),
    instruction(BPF_LD_W_ABS, 0, 0, SECCOMP_DATA_ARG0),
    instruction(BPF_JSET_K, 0, 1, CLONE_NEW_FLAGS),
    instruction(BPF_RET_K, 0, 0, RET_ERRNO(EPERM)),
    instruction(BPF_RET_K, 0, 0, RET_ALLOW),
    instruction(BPF_JEQ_K, 0, 1, SYS_CLONE3),
    instruction(BPF_RET_K, 0, 0, RET_ERRNO(ENOSYS)),
  ];
  for (const nr of [...new Set(denied)].sort((a, b) => a - b)) {
    program.push(instruction(BPF_JEQ_K, 0, 1, nr), instruction(BPF_RET_K, 0, 0, RET_ERRNO(EPERM)));
  }
  program.push(instruction(BPF_RET_K, 0, 0, RET_ALLOW));
  return Buffer.concat(program);
}

const LIMITS = Object.freeze({ addressSpace: 1024 * 1024 * 1024, cpuSeconds: 15, files: 64 });
// Files' tools (files-tools.cjs: a video converted, an archive extracted): longer and larger, as they're asked for and watched.
const TOOL_LIMITS = Object.freeze({ addressSpace: 8 * 1024 * 1024 * 1024, cpuSeconds: 24 * 60 * 60, files: 256 });
const INPUT_FD = 3, SECCOMP_FD = 4, FIRST_BIND_FD = 5;
const INPUT_PATH = '/in/input';

/**
 * The command line (for spawn('prlimit', …)): prlimit, ionice, bwrap and
 * `command` inside, the input at /in/input from descriptor 3, the seccomp
 * program from descriptor 4. `binds`: [{ dest, write }], descriptors 5, 6…
 * in order (a tool's output: the one file, or the one new folder, it may
 * write; nothing else of yours is there).
 */
function sandboxArgs(command, { limits = LIMITS, binds = [] } = {}) {
  return [
    `--as=${limits.addressSpace}`, `--cpu=${limits.cpuSeconds}`, '--core=0', `--nofile=${limits.files}`, '--',
    'ionice', '-c', '3', '--',
    'bwrap', '--unshare-all', '--die-with-parent', '--new-session', '--clearenv', '--setenv', 'PATH', '/usr/bin',
    '--setenv', 'LC_CTYPE', 'C.UTF-8', // names in any script (bsdtar gives up on them without)
    '--ro-bind', '/usr', '/usr',
    '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64', '--symlink', 'usr/bin', '/bin', '--symlink', 'usr/bin', '/sbin',
    '--ro-bind', '/etc/ld.so.cache', '/etc/ld.so.cache',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp',
    '--ro-bind-fd', String(INPUT_FD), INPUT_PATH,
    ...binds.flatMap((bind, index) => [bind.write ? '--bind-fd' : '--ro-bind-fd', String(FIRST_BIND_FD + index), bind.dest]),
    '--remount-ro', '/', '--chdir', '/tmp',
    '--seccomp', String(SECCOMP_FD),
    '--', ...command,
  ];
}

/** Whether the sandbox can run here at all (x86_64 Linux: the filter is that architecture's). */
const sandboxSupported = () => process.platform === 'linux' && os.arch() === 'x64';

/**
 * createSandbox({ spawn, setPriority, onStart, onEnd }).run(fd, command, {
 * timeoutMs, maxOutput }): `fd` an open descriptor of the input; resolves
 * { ok, status, stdout, timedOut, tooLarge, error }. `onStart(pid)` /
 * `onEnd(pid)` say which processes it started and when they ended.
 */
function createSandbox({ spawn, setPriority = os.setPriority, onStart = () => {}, onEnd = () => {} }) {
  const filter = seccompFilter();
  return {
    supported: sandboxSupported(),
    /**
     * `limits` (TOOL_LIMITS for a tool), `binds` [{ fd, dest, write }], `onStdout(chunk)` to read it as it
     * comes (a tool's progress; then nothing is kept), `signal` to stop it (an AbortSignal: cancelled).
     */
    run(fd, command, { timeoutMs = 10000, maxOutput = 2 * 1024 * 1024, limits = LIMITS, binds = [], onStdout = null, signal = null } = {}) {
      return new Promise(resolve => {
        if (!sandboxSupported()) { resolve({ ok: false, error: 'EUNSUPPORTED' }); return; }
        let child;
        try {
          // Nothing else Atmos has open comes in with it: bwrap passes on what it's given (clean-start.cjs).
          const [file, args] = cleanStart('/usr/bin/prlimit', sandboxArgs(command, { limits, binds }), { own: FIRST_BIND_FD + binds.length });
          child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe', fd, 'pipe', ...binds.map(bind => bind.fd)], env: { PATH: '/usr/bin:/bin' } });
        } catch {
          resolve({ ok: false, error: 'ESPAWN' });
          return;
        }
        if (child.pid) {
          onStart(child.pid);
          try { setPriority(child.pid, 10); } catch { /* gone already */ }
        }
        child.stdio[SECCOMP_FD]?.on('error', () => {});
        child.stdio[SECCOMP_FD]?.end(filter);
        const out = [];
        let size = 0, tooLarge = false, timedOut = false, cancelled = false, done = false;
        const stop = () => { cancelled = true; child.kill('SIGKILL'); };
        if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true });
        child.stdout.on('data', chunk => {
          if (onStdout) { try { onStdout(chunk); } catch { /* the reader's own */ } return; }
          size += chunk.length;
          if (size > maxOutput) { tooLarge = true; child.kill('SIGKILL'); return; }
          out.push(chunk);
        });
        child.stderr.on('data', () => {}); // never logged: it may name what's in the file
        const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
        const finish = result => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          if (child.pid) onEnd(child.pid);
          signal?.removeEventListener('abort', stop);
          resolve({ ...result, cancelled });
        };
        child.once('error', () => finish({ ok: false, error: 'ESPAWN' }));
        child.once('close', status => {
          const stdout = Buffer.concat(out);
          finish({ ok: status === 0 && !timedOut && !tooLarge && !cancelled, status, stdout, timedOut, tooLarge });
        });
      });
    },
  };
}

module.exports = { DENIED, LIMITS, TOOL_LIMITS, INPUT_PATH, seccompFilter, sandboxArgs, sandboxSupported, createSandbox };
