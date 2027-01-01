'use strict';
/**
 * Device Monitor, in Atmos's main process: only the door to reader.cjs, which reads on a thread of its own so the desktop
 * never waits for it. The thread starts when the window first asks, and ends once it hasn't for a while: closed, Device
 * Monitor costs nothing.
 */
const path = require('path');
const { Worker } = require('worker_threads');

const IDLE_MS = 5000;

function createDoor({ plugins = [], start = () => new Worker(path.join(__dirname, 'reader.cjs'), { workerData: { plugins } }), idleMs = IDLE_MS } = {}) {
  let worker = null, idle = null, next = 0;
  const waiting = new Map(); // n → { resolve, reject }

  function gone(which, why) {
    if (worker !== which) return;
    worker = null;
    for (const { reject } of waiting.values()) reject(new Error(why));
    waiting.clear();
  }
  function open() {
    const mine = start();
    worker = mine;
    mine.on('message', ({ n, answer, error }) => {
      const asked = waiting.get(n);
      waiting.delete(n);
      if (error) asked?.reject(new Error(error)); else asked?.resolve(answer);
    });
    mine.on('error', error => gone(mine, error.message));
    mine.on('exit', () => gone(mine, 'The reader stopped'));
  }
  function stop() {
    clearTimeout(idle);
    const mine = worker;
    if (mine) { gone(mine, 'The reader stopped'); void mine.terminate(); }
  }
  function ask(what, ...args) {
    if (!worker) open();
    clearTimeout(idle);
    idle = setTimeout(stop, idleMs);
    idle.unref?.();
    return new Promise((resolve, reject) => {
      const n = ++next;
      waiting.set(n, { resolve, reject });
      worker.postMessage({ n, what, args });
    });
  }
  return { ask, stop, get running() { return worker !== null; } };
}

module.exports = context => {
  // Plugins' folders, for their icons: those that come with Atmos, beside this one, and those installed.
  const door = createDoor({ plugins: [path.dirname(__dirname), ...(context.app ? [path.join(context.app.getPath('userData'), 'plugins')] : [])] });
  context.handle('snapshot', () => door.ask('snapshot'));
  context.handle('about', async () => ({ ...await door.ask('about'), atmos: context.app?.getVersion() || null }));
  context.handle('open-temporary', () => door.ask('open-temporary'));
  context.handle('icon', (_event, row) => door.ask('icon', { group: String(row?.group), name: String(row?.name), program: String(row?.program || ''), pid: Number(row?.pid) }));
  context.handle('end', (_event, id, force) => door.ask('end', String(id), force === true));
};
module.exports.createDoor = createDoor;
