'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { ROLE, createWindowRoles } = require('./window-roles.cjs');
const { fromAtmosPage, APP_PREFIX } = require('../chromium/ipc-gate.cjs');

const ATMOS = `${APP_PREFIX}index.html`;
const webSession = { name: 'persist:atmos-browser' };
let nextId = 1;

/** A window's webContents as main sees it. */
function contents({ url = ATMOS, session = { name: 'default' } } = {}) {
  const emitter = new EventEmitter();
  let destroyed = false;
  return Object.assign(emitter, {
    id: nextId++, session, getURL: () => url, isDestroyed: () => destroyed,
    destroy() { destroyed = true; emitter.emit('destroyed'); },
  });
}
/** An IPC message from `sender`'s main frame (or another frame of it). */
const message = (sender, frameUrl = sender.getURL()) => ({ sender, senderFrame: { url: frameUrl } });

function setup() {
  return createWindowRoles({ fromAtmosPage: event => fromAtmosPage(event, { isWebSession: s => s === webSession }) });
}

test('a window has the role main gave it; any other window has none', () => {
  const roles = setup();
  const atmos = contents();
  roles.assign(atmos, { role: ROLE.desktop });
  assert.equal(roles.of(message(atmos)).role, 'desktop');
  assert.equal(roles.allows(message(atmos), [ROLE.desktop]), true);
  // Atmos's page in a window main never gave a role (one it didn't make).
  const stranger = contents();
  assert.equal(roles.of(message(stranger)), null);
  assert.equal(roles.allows(message(stranger), [ROLE.desktop]), false);
});

test('the role belongs to Atmos\'s page only: not a frame in it, not a page it went to, not a web page', () => {
  const roles = setup();
  const atmos = contents();
  roles.assign(atmos, { role: ROLE.desktop });
  assert.equal(roles.allows(message(atmos, 'atmos-ext://first-party-plugin-browser/__atmos/frame.html'), [ROLE.desktop]), false, 'an extension\'s frame');
  assert.equal(roles.allows(message(atmos, 'https://example.com/'), [ROLE.desktop]), false, 'a frame that navigated away');
  const tab = contents({ url: 'https://example.com/', session: webSession });
  assert.equal(roles.allows(message(tab, ATMOS), [ROLE.desktop]), false, 'a tab claiming Atmos\'s address');
  assert.equal(roles.ofContents(atmos, url => url.startsWith(APP_PREFIX)).role, 'desktop');
  const moved = contents();
  roles.assign(moved, { role: ROLE.desktop });
  moved.getURL = () => 'https://example.com/';
  assert.equal(roles.ofContents(moved, url => url.startsWith(APP_PREFIX)), null, 'a window no longer showing Atmos\'s page');
});

test('a role is given once, from a known list; a page can\'t change it', () => {
  const roles = setup();
  const atmos = contents();
  assert.throws(() => roles.assign(atmos, { role: 'admin' }), /unknown role/);
  assert.throws(() => roles.assign(atmos, {}), /unknown role/);
  roles.assign(atmos, { role: ROLE.desktop });
  assert.throws(() => roles.assign(atmos, { role: ROLE.desktop }), /already has a role/);
  assert.throws(() => roles.assign({}, { role: ROLE.desktop }), /webContents/);
});

test('which extensions a window may speak for: any for desktop, or only those it was given', () => {
  const roles = setup();
  const atmos = contents();
  roles.assign(atmos, { role: ROLE.desktop });
  assert.equal(roles.actsFor(message(atmos), 'plugin:finance'), true);
  assert.equal(roles.actsFor(message(atmos), 'service:media-metadata'), true);
  for (const bad of ['', 'plugin:', 'theme:finance', 'plugin:Finance', 'plugin:../x', null, 42]) {
    assert.equal(roles.actsFor(message(atmos), bad), false, String(bad));
  }
  const narrow = contents();
  roles.assign(narrow, { role: ROLE.desktop, extensions: ['plugin:finance'] });
  assert.equal(roles.actsFor(message(narrow), 'plugin:finance'), true);
  assert.equal(roles.actsFor(message(narrow), 'plugin:weather'), false);
  assert.equal(roles.actsFor(message(contents()), 'plugin:finance'), false, 'a window with no role speaks for nobody');
  assert.throws(() => roles.assign(contents(), { role: ROLE.desktop, extensions: ['finance'] }), /not an extension/);
  assert.throws(() => roles.assign(contents(), { role: ROLE.desktop, extensions: 'plugin:finance' }), /must be/);
});

test('a closed window is forgotten, and broadcasts reach only live windows of a role', () => {
  const roles = setup();
  const a = contents(); const b = contents();
  roles.assign(a, { role: ROLE.desktop }); roles.assign(b, { role: ROLE.desktop });
  assert.deepEqual(roles.contentsOf([ROLE.desktop]).map(c => c.id), [a.id, b.id]);
  a.destroy();
  assert.equal(roles.of(message(a)), null);
  assert.deepEqual(roles.contentsOf([ROLE.desktop]).map(c => c.id), [b.id]);
});

test('step 5: a panel window names its panel and speaks for its own extension, never any', () => {
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  const contents = id => ({ id, once() {} });
  roles.assign(contents(1), { role: ROLE.panel, extensions: ['plugin:finance'], panel: 'finance' });
  roles.assign(contents(2), { role: ROLE.panel, extensions: [], panel: 'terminal' });
  assert.equal(roles.of({ sender: contents(1) }).panel, 'finance');
  assert.equal(roles.actsFor({ sender: contents(1) }, 'plugin:finance'), true);
  assert.equal(roles.actsFor({ sender: contents(1) }, 'plugin:browser'), false);
  assert.equal(roles.actsFor({ sender: contents(2) }, 'plugin:finance'), false, 'the Terminal\'s speaks for none');
  assert.throws(() => roles.assign(contents(3), { role: ROLE.panel, panel: 'x' }), /own extension only/, 'never every extension');
  assert.throws(() => roles.assign(contents(4), { role: ROLE.panel, extensions: [] }), /names its panel/);
  assert.throws(() => roles.assign(contents(5), { role: ROLE.panel, extensions: [], panel: '../x' }), /names its panel/);
  assert.throws(() => roles.assign(contents(6), { role: ROLE.desktop, panel: 'terminal' }), /panel window/, 'only a panel window has a panel');
  assert.equal(roles.of({ sender: { id: 99 } }), null);
});

test('V42: a community extension\'s panel window is in a namespace of its own, never one of Core\'s; V15: as long as any panel id', () => {
  const roles = createWindowRoles({ fromAtmosPage: () => true });
  const contents = id => ({ id, once() {} });
  roles.assign(contents(1), { role: ROLE.panel, extensions: ['plugin:terminal'], panel: 'community:terminal' });
  assert.equal(roles.of({ sender: contents(1) }).panel, 'community:terminal', 'not "terminal", which the gate gives the shells');
  roles.assign(contents(2), { role: ROLE.panel, extensions: ['plugin:x'], panel: `community:${'x'.repeat(64)}` });
  for (const [n, panel] of [[3, `community:${'x'.repeat(65)}`], [4, 'community:'], [5, 'Community:x'], [6, 'other:x'], [7, 'community:community:x'], [8, 'x'.repeat(65)]]) {
    assert.throws(() => roles.assign(contents(n), { role: ROLE.panel, extensions: [], panel }), /names its panel/, panel);
  }
});
