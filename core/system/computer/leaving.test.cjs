'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { AGAIN_MS, createLeaving } = require('./leaving.cjs');

test('nothing to lose: never held; something: said once, and done when chosen again', () => {
  let losses = [], at = 1000;
  const leaving = createLeaving({ sources: [() => losses, () => null, () => { throw new Error('gone'); }], now: () => at, warn() {} });
  assert.equal(leaving.hold('reboot', 'Choose Restart again to leave anyway'), null);
  losses = ['Files is still copying'];
  assert.equal(leaving.hold('reboot', 'Choose Restart again to leave anyway'), 'Files is still copying. Choose Restart again to leave anyway');
  assert.equal(leaving.hold('reboot', ''), null);
  // Another way out, a while later, or something new to lose: said first.
  assert.ok(leaving.hold('logout', ''));
  at += AGAIN_MS;
  assert.ok(leaving.hold('logout', ''));
  losses = ['Files is still copying', '“a.txt” isn’t saved'];
  assert.match(leaving.hold('logout', ''), /copying.*a\.txt/);
  losses = ['“a.txt” isn’t saved']; // one of them done meanwhile
  assert.equal(leaving.hold('logout', ''), null);
});

/** power-main.cjs and leave-main.cjs with an app that only notes being told to quit: nothing here ends anything. */
function ways({ losses, sayable = true }) {
  const { createPowerMain } = require('./power-main.cjs');
  const { createLeaveMain } = require('../shell/leave-main.cjs');
  const done = [], said = [], channels = new Map();
  const page = { handle: (channel, _roles, run) => channels.set(channel, (...args) => run({}, ...args)) };
  const app = { quit: () => done.push('quit'), getVersion: () => '0', getPath: () => '/nowhere' };
  const ROLE = { desktop: 'desktop', shell: 'shell' };
  const leaving = createLeaving({ sources: [() => losses] });
  const { power, held } = createPowerMain({
    electron: { app }, page, ROLE, relaunchAtmos: () => done.push('relaunch'), noRestart() {}, intro: () => null,
    leaving, say: text => { if (sayable) said.push(text); return sayable; },
  });
  const shell = { leave: { shown: () => true, hide: () => done.push('hidden'), contents: () => null } };
  createLeaveMain({ electron: { app }, page, ROLE, shell: () => shell, switcher: () => null, power, held });
  return { ask: (channel, ...args) => channels.get(channel)(...args), done, said };
}

test('Log out, from the launcher and from the Ctrl+Alt+Delete screen: said the first time, done the second', async () => {
  for (const channel of ['power:run', 'leave:choose']) {
    const { ask, done } = ways({ losses: ['Files is still copying'] });
    assert.deepEqual(await ask(channel, 'logout'), { ok: false, error: 'Files is still copying. Choose Log out again to do it anyway' });
    assert.deepEqual(done, []);
    assert.deepEqual(await ask(channel, 'logout'), { ok: true });
    assert.deepEqual(done, ['quit']);
  }
});

test('nothing to lose: done at once', async () => {
  const { ask, done } = ways({ losses: [] });
  await ask('leave:choose', 'logout');
  assert.deepEqual(done, ['quit']);
});

test('Restart Atmos: said over the taskbar first; with no taskbar to say it on, done', async () => {
  const { ask, done, said } = ways({ losses: ['\u201ca.txt\u201d isn\u2019t saved'] });
  await ask('extensions:restart');
  assert.deepEqual([said, done], [['\u201ca.txt\u201d isn\u2019t saved. Restart again to do it anyway'], []]);
  await ask('extensions:restart');
  assert.deepEqual(done, ['relaunch', 'quit']);
  const silent = ways({ losses: ['x'], sayable: false });
  await silent.ask('extensions:restart');
  assert.deepEqual(silent.done, ['relaunch', 'quit']);
});
