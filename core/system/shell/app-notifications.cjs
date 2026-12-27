'use strict';
/**
 * Other apps' notifications, in Atmos's own cards. Linux apps send them to one
 * name on the session bus; linux/programs/atmos-notifications answers there and
 * hands each over (its messages are listed in it). They wait in the same queue
 * as extensions' (notifications.cjs), under the same switch and sound.
 *
 *   createAppNotifications({ helper, queue, appCatalog, windows, bringForward })
 *     start(), stop()
 *     clicked(item), gone(item, reason)   what the queue says of an app's card
 */
const { spawn: spawnProcess } = require('child_process');
const { windowOfProcess } = require('../../js/core/process-window.cjs');

const PYTHON = '/usr/bin/python3';
const TAKEN = 3; // another program shows notifications already: left to it
const MAX_LINE = 64 * 1024;
const REASON = Object.freeze({ expired: 1, dismissed: 2, closed: 3 });

function createAppNotifications({
  helper, queue, appCatalog = () => null, windows = () => [], bringForward = () => {}, ownPid = process.pid,
  spawn = spawnProcess, timers = { setTimeout, clearTimeout }, warn = console.warn,
}) {
  let child = null, again = null, failures = 0, on = false;

  const send = message => { if (child?.stdin.writable) child.stdin.write(`${JSON.stringify(message)}\n`); };

  function hear(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (!Number.isInteger(message?.id)) return;
    if (message.type === 'close') { queue().withdraw(message.id); return; }
    if (message.type !== 'notify') return;
    const known = message.entry ? appCatalog()?.appFor(message.entry) : null;
    const shown = queue().showFromApp({
      appId: message.id, pid: message.pid, entry: message.entry, silent: message.silent === true,
      from: known?.name || message.app, title: message.title || message.body, body: message.title ? message.body : '',
    });
    if (!shown) send({ op: 'gone', id: message.id, reason: REASON.expired });
  }

  function run() {
    again = null;
    const mine = spawn(PYTHON, ['-I', helper], { stdio: ['pipe', 'pipe', 'ignore'] });
    child = mine;
    let buffer = '';
    mine.stdin.on('error', () => {});
    mine.stdout.setEncoding('utf8');
    mine.stdout.on('data', chunk => {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop();
      if (buffer.length > MAX_LINE) buffer = '';
      for (const line of lines) hear(line);
    });
    mine.on('error', () => {});
    mine.on('close', code => {
      if (child !== mine) return;
      child = null;
      if (!on || code === TAKEN) return;
      failures += 1;
      if (failures > 5) { warn('[notifications] other apps\u2019 notifications can\u2019t be shown: their helper keeps stopping'); return; }
      again = timers.setTimeout(run, 1000 * 2 ** failures);
    });
  }

  return {
    start() { if (!on) { on = true; run(); } },
    stop() {
      on = false;
      timers.clearTimeout(again);
      child?.stdin.end(); // it ends with its input
      child = null;
    },
    /** The app told, then its window brought forward: not every app raises itself. */
    clicked(item) {
      send({ op: 'click', id: item.appId });
      if (item.pid === ownPid) return; // a page in Atmos: its own click opens it
      const list = windows();
      const entry = item.entry ? item.entry.toLowerCase() : null;
      const window = windowOfProcess(list, item.pid) || (entry && list.find(each => String(each.class || '').toLowerCase() === entry));
      if (window) bringForward(window.address);
    },
    gone(item, reason) { send({ op: 'gone', id: item.appId, reason: REASON[reason] }); },
  };
}

module.exports = { createAppNotifications };
