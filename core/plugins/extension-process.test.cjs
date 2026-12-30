'use strict';
// A main.cjs in a process of its own (extension-process.cjs and its child),
// both halves in this process, joined by a channel that copies each message
// as a real one would (structuredClone).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { startProcessBackend, wantsProcess, processRefusal } = require('./extension-process.cjs');
const { runChild } = require('./extension-process-child.cjs');
const { createExtensionHost } = require('./extension-host.cjs');
const { normalizePermissions } = require('./extension-permissions.cjs');

/** The two ends of a channel; `exit(code)` ends the child's. */
function channel() {
  const toChild = [], toMain = [];
  let exited = null, dead = false;
  const deliver = (list, message) => queueMicrotask(() => { if (!dead) for (const fn of list) fn(structuredClone(message)); });
  return {
    main: {
      post: message => deliver(toChild, message),
      onMessage: fn => toMain.push(fn),
      onExit: fn => { exited = fn; },
      kill: () => { dead = true; },
    },
    child: { post: message => deliver(toMain, message), onMessage: fn => toChild.push(fn) },
    exit: code => { dead = true; exited?.(code); },
    get dead() { return dead; },
  };
}

/** An extension's ordinary context, as extension-host.cjs gives it: what it registers and sends is recorded. */
function fakeContext(permissions = {}) {
  const handlers = new Map(), sent = [];
  return {
    handlers, sent,
    context: {
      kind: 'service', id: 'sample', root: '/ext/sample',
      permissions: normalizePermissions({ ipc: true, ...permissions }),
      handle(name, handler) { if (handlers.has(name)) throw new Error(`Extension IPC handler already registered: ${name}`); handlers.set(name, handler); },
      send(target, name, ...args) { sent.push({ target: target.id, name, args }); },
    },
  };
}

const electron = (extra = {}) => ({
  app: { getPath: name => (name === 'userData' ? '/home/me/.config/atmos' : name === 'home' ? '/home/me' : (() => { throw new Error('none'); })()), getVersion: () => '1.2.3' },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(`sealed:${text}`), decryptString: bytes => String(bytes).replace(/^sealed:/, '') },
  dialog: { showOpenDialog: async options => ({ canceled: false, filePaths: [`/picked/${options.title}`] }) },
  shell: {},
  webContents: { fromId: id => ({ id, isDestroyed: () => false }) },
  ...extra,
});

function start(activate, { permissions, onStopped, electronExtra } = {}) {
  const wire = channel();
  const fake = fakeContext(permissions);
  runChild(wire.child, { load: () => ({ activate }) });
  const control = startProcessBackend({ fork: () => wire.main, context: fake.context, entryPath: '/ext/sample/main.cjs', electron: electron(electronExtra), onStopped, warn() {} });
  return { wire, control, ...fake };
}

const page = id => Object.assign(new EventEmitter(), { id });
const frame = id => Object.assign(new EventEmitter(), { id });

test('"backend": "process" asks for it; what can\'t leave the main process refuses it', () => {
  assert.equal(wantsProcess({ backend: 'process' }), true);
  assert.equal(wantsProcess({ backend: 'main' }), false);
  assert.equal(wantsProcess({}), false);
  assert.equal(processRefusal(normalizePermissions({ electron: ['app', 'safeStorage', 'dialog', 'shell'], ipc: true })), null);
  assert.match(processRefusal(normalizePermissions({ electron: ['BrowserWindow'] })), /BrowserWindow/);
});

test('its handlers are registered through the ordinary context, and a call is answered by the child', async () => {
  const seen = [];
  const { control, handlers } = start(context => {
    assert.deepEqual([context.kind, context.id, context.root], ['service', 'sample', '/ext/sample']);
    context.handle('add', (event, a, b) => { seen.push([event.sender.id, event.callerFrame?.id ?? null]); return { sum: a + b }; });
    context.handle('fail', () => { throw new Error('no such market'); });
  });
  await control.ready;
  assert.deepEqual([...handlers.keys()], ['add', 'fail']);
  assert.deepEqual(await handlers.get('add')({ sender: page(7), callerFrame: frame('f1') }, 2, 3), { sum: 5 });
  assert.deepEqual(await handlers.get('add')({ sender: page(7), callerFrame: null }, 1, 1), { sum: 2 });
  assert.deepEqual(seen, [[7, 'f1'], [7, null]]);
  await assert.rejects(handlers.get('fail')({ sender: page(7), callerFrame: null }), /no such market/);
});

test('an activate() that throws fails the start and leaves no process', async () => {
  const { control, wire } = start(() => { throw new Error('bad config'); });
  await assert.rejects(control.ready, /bad config/);
  assert.equal(wire.dead, true);
});

test('stopped before it has started (it ran out of time): ended, and the start rejected', async () => {
  const { control, wire } = start(() => new Promise(() => {}));
  await new Promise(resolve => setTimeout(resolve, 5));
  control.stop();
  await assert.rejects(control.ready, /stopped before it started/);
  assert.equal(wire.dead, true);
});

test('its process ending: waiting calls fail saying so, later ones at once, and onStopped is told', async () => {
  const stopped = [];
  const { control, handlers, wire } = start(context => { context.handle('wait', () => new Promise(() => {})); }, { onStopped: code => stopped.push(code) });
  await control.ready;
  const waiting = handlers.get('wait')({ sender: page(1), callerFrame: null });
  await new Promise(resolve => setTimeout(resolve, 5));
  wire.exit(9);
  await assert.rejects(waiting, /stopped before it answered/);
  await assert.rejects(handlers.get('wait')({ sender: page(1), callerFrame: null }), /isn't running/);
  assert.deepEqual(stopped, [9]);
});

test('a frame or page going is told to the child: destroyed listeners run, isDestroyed says so', async () => {
  const log = [];
  let heldSender = null, heldFrame = null;
  const { control, handlers } = start(context => {
    context.handle('watch', event => {
      heldSender = event.sender; heldFrame = event.callerFrame;
      event.callerFrame.once('destroyed', () => log.push('frame gone'));
      return true;
    });
  });
  await control.ready;
  const sender = page(4), caller = frame('f9');
  await handlers.get('watch')({ sender, callerFrame: caller });
  assert.equal(heldFrame.isDestroyed(), false);
  caller.emit('destroyed');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(log, ['frame gone']);
  assert.equal(heldFrame.isDestroyed(), true);
  assert.equal(heldSender.isDestroyed(), false);
  sender.emit('destroyed');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(heldSender.isDestroyed(), true);
});

test('send reaches the page by its id, through the ordinary context', async () => {
  const { control, handlers, sent } = start(context => {
    context.handle('subscribe', event => { context.send(event.sender, 'tick', { price: 1 }); return true; });
  });
  await control.ready;
  await handlers.get('subscribe')({ sender: page(12), callerFrame: null });
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(sent, [{ target: 12, name: 'tick', args: [{ price: 1 }] }]);
});

test('app, safeStorage and dialog only as "permissions.electron" lists them; safeStorage and dialog answer with promises', async () => {
  let granted = null;
  const full = start(async context => {
    granted = {
      userData: context.app.getPath('userData'), version: context.app.getVersion(),
      available: context.safeStorage.isEncryptionAvailable(),
      sealed: await context.safeStorage.encryptString('key'),
      picked: await context.dialog.showOpenDialog({ title: 'x' }),
    };
    granted.opened = await context.safeStorage.decryptString(granted.sealed);
    assert.throws(() => context.app.getPath('nowhere'), /Failed to get/);
  }, { permissions: { electron: ['app', 'safeStorage', 'dialog'] } });
  await full.control.ready;
  assert.equal(granted.userData, '/home/me/.config/atmos');
  assert.equal(granted.version, '1.2.3');
  assert.equal(granted.available, true);
  assert.ok(Buffer.isBuffer(granted.sealed));
  assert.equal(granted.opened, 'key');
  assert.deepEqual(granted.picked, { canceled: false, filePaths: ['/picked/x'] });

  let bare = null;
  const none = start(context => { bare = [context.app, context.safeStorage, context.dialog, context.shell]; });
  await none.control.ready;
  assert.deepEqual(bare, [undefined, undefined, undefined, undefined]);
});

test('before-quit is told to the child\'s app listeners', async () => {
  const log = [];
  const { control } = start(context => { context.app.on('before-quit', () => log.push('quitting')); }, { permissions: { electron: ['app'] } });
  await control.ready;
  control.tell('before-quit');
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.deepEqual(log, ['quitting']);
});

test('the extension host starts a "backend": "process" main.cjs through forkBackend, and withdraws it when its process ends', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-process-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'sample');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'extension.json'), JSON.stringify({ apiVersion: 4, backend: 'process', permissions: { ipc: true } }));
  fs.writeFileSync(path.join(root, 'main.cjs'), 'module.exports.activate = context => { context.handle("ping", () => "pong"); };');
  const handled = new Map(), removed = [], stopped = [];
  let wire = null;
  const host = createExtensionHost({
    restartMs: 5,
    ipcMain: { handle: (name, fn) => handled.set(name, fn), removeHandler: name => { removed.push(name); handled.delete(name); } },
    forkBackend: () => { wire = channel(); runChild(wire.child); return wire.main; },
  });
  const results = await host.activateEntries('service', [{ id: 'sample', path: root }], { onStopped: (kind, id, code) => stopped.push([kind, id, code]) });
  assert.deepEqual(results, [{ kind: 'service', id: 'sample', result: 'activated' }]);
  const name = 'atmos-extension:service:sample:ping';
  assert.equal(await handled.get(name)({ sender: page(1) }, null), 'pong');
  wire.exit(1);
  assert.deepEqual(removed, [name], 'its channel is withdrawn: a call fails at once');
  const back = async () => { for (let i = 0; i < 100 && !handled.has(name); i++) await new Promise(resolve => setTimeout(resolve, 5)); };
  for (let time = 0; time < 3; time++) {
    await back();
    assert.equal(await handled.get(name)({ sender: page(1) }, null), 'pong', 'started again');
    assert.deepEqual(stopped, []);
    wire.exit(1);
  }
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(handled.has(name), false, 'one that keeps ending is left');
  assert.deepEqual(stopped, [['service', 'sample', 1]]);

  // One that asks for what can't leave the main process is failed, not run in it.
  fs.writeFileSync(path.join(root, 'extension.json'), JSON.stringify({ apiVersion: 4, backend: 'process', permissions: { ipc: true, electron: ['BrowserWindow'] } }));
  const refused = await host.activateEntries('service', [{ id: 'sample', path: root }]);
  assert.equal(refused[0].result, 'failed');
  assert.match(refused[0].error, /BrowserWindow/);
});

test('a call carries the calling page\'s address from the main process (event.senderFrame.url), never one the child made up', async () => {
  const seen = [];
  const { control, handlers } = start(context => {
    context.handle('who', event => { seen.push(event.senderFrame?.url ?? null); return true; });
  });
  await control.ready;
  const at = (id, url) => Object.assign(page(id), { getURL: () => url });
  await handlers.get('who')({ sender: at(3, 'atmos-app://local/panel.html?panel=finance'), callerFrame: frame('f') });
  await handlers.get('who')({ sender: page(4), senderFrame: { url: 'atmos-app://local/index.html' }, callerFrame: null });
  await handlers.get('who')({ sender: page(5), callerFrame: null });
  assert.deepEqual(seen, ['atmos-app://local/panel.html?panel=finance', 'atmos-app://local/index.html', null]);
});
