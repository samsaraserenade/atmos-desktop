'use strict';
/**
 * Atmos Files' disk work, kept to a share of the main process's threads.
 *
 * Every fs.promises call runs on libuv's thread pool (4 threads unless
 * UV_THREADPOOL_SIZE says more), which the whole main process shares: its
 * protocols, its saves, crypto and zlib. A folder on a mount that stopped
 * answering (sshfs, NFS, SMB, a dead FUSE drive) holds each thread that asks
 * it anything until the kernel gives up, and a listing used to ask 64 at
 * once: the desktop waited behind it.
 *
 * So Files' fs.promises goes through a gate: at most SLOTS calls at a time
 * (the rest wait their turn), each given up on after TIMEOUT_MS with
 * ETIMEDOUT for its caller (the window says the folder isn't answering).
 * A call given up on keeps its slot until it does end: a hung mount holds
 * at most SLOTS threads, and Files waits, not the rest of Atmos.
 *
 * What changes the disk (CHANGES) is different: "given up on" would be said
 * of a rename or an unlink that still happens a moment later, and what's done
 * about the failure then happens too (a file linked at its new name, unlinked
 * at the old one, and the new one taken away again: gone). So one still
 * waiting its turn when it's given up on is never made, and one begun is
 * waited for until it ends.
 *
 *   gateFs(fsp, { slots, timeoutMs })   fsp's functions, gated (what they return as it is)
 *   gate.run(fn, { toEnd })              any other call (a Dir's read, say), gated the same; `toEnd`: once begun, waited for
 */
const SLOTS = 2;
const TIMEOUT_MS = 30 * 1000;
const CHANGES = new Set(['rename', 'link', 'symlink', 'unlink', 'rmdir', 'rm', 'mkdir', 'mkdtemp', 'writeFile', 'appendFile', 'copyFile', 'cp', 'truncate', 'chmod', 'lchown', 'chown', 'utimes', 'lutimes']);

function createGate({ slots = SLOTS, timeoutMs = TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let busy = 0;
  const waiting = [];
  const release = () => {
    const next = waiting.shift();
    if (next) next(); else busy--;
  };
  const turn = () => new Promise(resolve => {
    if (busy < slots) { busy++; resolve(); } else waiting.push(resolve);
  });
  return {
    run(fn, { toEnd = false } = {}) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimer(() => {
          if (settled) return;
          settled = true;
          reject(Object.assign(new Error('The folder isn’t answering'), { code: 'ETIMEDOUT' }));
        }, timeoutMs);
        timer?.unref?.();
        turn().then(() => {
          if (settled) { release(); return; } // given up on while it waited: never made
          if (toEnd) clearTimer(timer);
          let op;
          try { op = Promise.resolve(fn()); } catch (error) { op = Promise.reject(error); }
          op.then(release, release);
          // Too late for its caller: a file or folder it opened is closed again.
          op.then(value => { if (settled) { Promise.resolve(value?.close?.()).catch(() => {}); return; } settled = true; clearTimer(timer); resolve(value); },
            error => { if (settled) return; settled = true; clearTimer(timer); reject(error); });
        });
      });
    },
    get busy() { return busy; },
    get waiting() { return waiting.length; },
  };
}

/** fs.promises with each function gated (constants and the rest as they are); `gate` beside them. */
function gateFs(fsp, options = {}) {
  const gate = options.gate || createGate(options);
  const gated = new Map();
  return new Proxy(fsp, {
    get(target, key) {
      if (key === 'gate') return gate;
      const value = target[key];
      if (typeof value !== 'function' || key === 'constructor') return value;
      if (!gated.has(key)) gated.set(key, (...args) => gate.run(() => value.apply(target, args), { toEnd: CHANGES.has(key) }));
      return gated.get(key);
    },
  });
}

module.exports = { SLOTS, createGate, gateFs };
