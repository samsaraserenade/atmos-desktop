'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fromAtmosPage, gated, APP_PREFIX } = require('./ipc-gate.cjs');
const { ROLE, createWindowRoles } = require('../windows/window-roles.cjs');

const ATMOS = `${APP_PREFIX}index.html`;
const atmosSession = { name: 'default' };
const webSession = { name: 'persist:atmos-browser' };
const isWebSession = session => session === webSession;

/** An IPC event as Electron gives one: the sender's contents and frame. */
function event({ url = ATMOS, frameUrl = url, session = atmosSession, noFrame = false } = {}) {
  return { sender: { session, getURL: () => url }, senderFrame: noFrame ? null : { url: frameUrl } };
}

test('only the Atmos page itself: not an extension\'s frame, not a web page, whatever it claims', () => {
  const allowed = e => fromAtmosPage(e, { isWebSession });
  assert.equal(allowed(event()), true);
  // The frame already gone: refused, whatever the window's address (an extension's frame shares it).
  assert.equal(allowed(event({ noFrame: true })), false);
  assert.equal(allowed(event({ frameUrl: 'atmos-ext://first-party-plugin-browser/__atmos/frame.html' })), false, 'an extension\'s frame');
  assert.equal(allowed(event({ frameUrl: 'about:blank' })), false, 'a blank frame of the page');
  assert.equal(allowed(event({ url: 'https://example.com/', session: webSession })), false, 'a tab');
  // A page whose renderer was taken over can claim any frame address; its session it can't.
  assert.equal(allowed(event({ url: 'https://example.com/', frameUrl: ATMOS, session: webSession })), false);
  assert.equal(allowed(event({ url: ATMOS, session: webSession })), false);
  assert.equal(allowed(event({ url: 'https://example.com/' })), false);
  assert.equal(allowed(event({ url: 'atmos-app://local.evil/', noFrame: true })), false);
  assert.equal(allowed({}), false);
  assert.equal(allowed({ sender: { getURL() { throw new Error('destroyed'); } } }), false);
  assert.equal(allowed({ sender: { session: atmosSession, getURL: () => ATMOS }, senderFrame: { get url() { throw new Error('Render frame was disposed'); } } }), false, 'a frame disposed as it\'s read');
});

test('handle() rejects and on() drops a window without the role; a refused sendSync still gets an answer', async () => {
  const handlers = new Map();
  const ipcMain = {
    handle: (channel, fn) => handlers.set(`handle ${channel}`, fn),
    on: (channel, fn) => handlers.set(`on ${channel}`, fn),
  };
  const roles = createWindowRoles({ fromAtmosPage: e => fromAtmosPage(e, { isWebSession }) });
  const page = gated(ipcMain, roles);
  let nextId = 1;
  const windowEvent = (options = {}) => { const e = event(options); e.sender.id = options.id ?? nextId++; return e; };
  const atmos = windowEvent({ id: 100 });
  roles.assign(atmos.sender, { role: ROLE.desktop });
  const ran = [];
  page.handle('capture', [ROLE.desktop], (e, rect) => { ran.push(['capture', rect]); return 'image'; });
  page.on('close', [ROLE.desktop], () => ran.push(['close']));
  page.on('save-sync', [ROLE.desktop], e => { e.returnValue = true; }, { refused: false });
  const tab = () => windowEvent({ url: 'https://example.com/', session: webSession });
  const unassigned = () => windowEvent();  // Atmos's page in a window main gave no role

  assert.equal(await handlers.get('handle capture')(atmos, { x: 1 }), 'image');
  assert.throws(() => handlers.get('handle capture')(tab(), { x: 1 }), /Not allowed/);
  assert.throws(() => handlers.get('handle capture')(unassigned(), { x: 1 }), /Not allowed/);
  handlers.get('on close')(tab());
  handlers.get('on close')(unassigned());
  handlers.get('on close')(atmos);
  const refused = tab();
  handlers.get('on save-sync')(refused);
  assert.equal(refused.returnValue, false);
  const accepted = windowEvent({ id: 100 });
  handlers.get('on save-sync')(accepted);
  assert.equal(accepted.returnValue, true);
  const dropped = tab();
  handlers.get('on close')(dropped);
  assert.equal('returnValue' in dropped, false, 'an ordinary message gets nothing back');
  assert.deepEqual(ran, [['capture', { x: 1 }], ['close']]);
});

test('a channel must name the roles that may call it, from the known list', () => {
  const page = gated({ handle() {}, on() {} }, { allows: () => true });
  assert.throws(() => page.handle('x', [], () => {}), /names no window role/);
  assert.throws(() => page.handle('x', undefined, () => {}), /names no window role/);
  assert.throws(() => page.on('x', ['desktop', 'admin'], () => {}), /unknown role 'admin'/);
  assert.throws(() => page.handle('x', () => {}), /names no window role/, 'the old two-argument form is refused');
});

test('main.js, and all that moved out of it into core/system, registers every channel through the gate, and the ones that matter most among them', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', '..', 'main.js'), 'utf8');
  const filesMain = fs.readFileSync(path.join(__dirname, '..', 'files', 'host', 'files-main.cjs'), 'utf8');
  assert.doesNotMatch(main, /'wallpaper:/, 'every wallpaper channel is in wallpaper-main.cjs');
  assert.doesNotMatch(filesMain, /ipcMain/, 'Files has only the gate it was given');
  assert.match(main, /createFilesMain\(\{[^;]*\n  page: _page, roles: _roles, ROLE,/, 'Files is given the gate itself');
  assert.doesNotMatch(main, /_filesHandle\(|'files:/, 'every Files channel is in files-main.cjs');
  // What moved out of main.js: every main-process file in core/system's folders (Files' own is read above).
  const folders = fs.readdirSync(path.join(__dirname, '..'), { withFileTypes: true }).filter(item => item.isDirectory() && item.name !== 'files').map(item => item.name).concat('../plugins');
  assert.ok(folders.includes('terminal') && folders.includes('shell'), folders.join());
  const moved = folders.flatMap(dir => {
    const folder = path.join(__dirname, '..', dir);
    return fs.readdirSync(folder).filter(name => name.endsWith('.cjs') && !name.endsWith('.test.cjs') && !['ipc-gate.cjs', 'extension-host.cjs'].includes(name)).map(name => ({ name, text: fs.readFileSync(path.join(folder, name), 'utf8') }));
  });
  for (const { name, text } of moved) {
    assert.doesNotMatch(text, /ipcMain/, `${name} has only the gate it was given`);
    if (!/_page\.(?:handle|on)\(/.test(text)) continue;
    const made = /^module\.exports = \{ (create\w+) \};$/m.exec(text)?.[1];
    const given = new RegExp(`\\b${made}\\(\\{[^;]*\\bpage: _page,[^;]*\\bROLE\\b`);
    assert.ok(made && (given.test(main) || moved.some(other => other.name !== name && given.test(other.text))), `${name} is given the gate itself`);
  }
  const source = [main, filesMain, ...moved.map(({ text }) => text)].join('\n');
  const direct = [...source.matchAll(/ipcMain\s*\.\s*(handle|handleOnce|on|once|addListener|prependListener)\s*\(/g)];
  assert.deepEqual(direct.map(match => match[0]), [], 'no ipcMain registration outside ipc-gate.cjs');
  assert.match(source, /const _page = gated\(ipcMain, _roles\);/);
  // Every registration names its roles, as a list of ROLE.<name> (window-roles.cjs).
  // (Atmos Files' helper, _filesHandle, registers each of its channels with its own roles: `channel` there.)
  const registrations = [...source.matchAll(/_page\.(?:handle|on)\((`[^`]+`|'[^']+'|channel),\s*(\[[^\]]*\]|[^,]+?),\s*(?:async\s*)?(?:\(|[a-z_]+\s*=>)/g)];
  assert.equal(registrations.length, [...source.matchAll(/_page\.(?:handle|on)\(/g)].length, 'every _page registration has the (channel, roles, handler) shape');
  for (const [, channel, roles] of registrations) {
    assert.match(roles, /^\[\s*ROLE\.[a-z]+(?:\s*,\s*ROLE\.[a-z]+)*\s*\]$/, `${channel} names its roles (${roles})`);
  }
  const channels = new Set([...source.matchAll(/_page\.(?:handle|on)\('([^']+)'/g)].map(match => match[1]));
  for (const name of [...source.matchAll(/_managerHandler\('([^']+)'/g)].map(match => match[1])) channels.add(`extensions:${name}`);
  // Atmos Files' channels: through _filesHandle, which asks _mayUseFiles first (its window alone).
  const filesChannels = [...source.matchAll(/_filesHandle\('([^']+)'/g)].map(match => match[1]);
  assert.ok(filesChannels.length >= 20 && filesChannels.every(channel => channel.startsWith('files:')));
  assert.match(source, /function _filesHandle\(channel, run, \{ desktop = false \} = \{\}\) \{\n    _page\.handle\(channel, \[ROLE\.desktop, ROLE\.panel\], async \(event, \.\.\.args\) => \{\n      if \(!_mayUseFiles\(event, desktop\)\) return/);
  // The desktop window (its command bar) may also ask fast search and open its results; no other channel gives it that.
  const desktopToo = [...source.matchAll(/\}, \{ desktop: true \}\);/g)].map(match => /^_filesHandle\('([^']+)'/.exec(source.slice(source.lastIndexOf("_filesHandle('", match.index)))[1]);
  assert.deepEqual(desktopToo.sort(), ['files:index-open', 'files:index-search']);
  assert.match(source, /return record\?\.role === ROLE\.desktop && \(desktop \|\| !panelWindows\(\)\);/);
  for (const channel of filesChannels) channels.add(channel);
  // The file index (Phase 1): its status and its switch (on the drive's page in Files) Files' window's alone (the gate above).
  for (const channel of ['files:set-index', 'files:index-status', 'files:index-open', 'files:index-search']) assert.ok(filesChannels.includes(channel), `${channel}: Files' window alone`);
  for (const channel of [
    'app:version', 'appearance:color-scheme',
    'plugins:list', 'services:list', 'extension-state:load-all', 'extension-state:save', 'extension-state:save-sync', 'extensions:set-enabled',
    'extensions:approve', 'extensions:revoke', 'extensions:restart', 'extensions:notify', 'extensions:notification-listening', 'extensions:open-link', 'extensions:fetch', 'extensions:fetch-abort',
    'extensions:manager-status', 'extensions:install', 'location:allow-detect',
    'power:run', 'taskbar:slots', 'taskbar:slot-say', 'slot-popup:size', 'extensions:now-playing',
  ]) {
    assert.ok(channels.has(channel), `${channel} goes through the gate`);
  }
  // Every channel the Atmos page's preload uses is one of them, or the web
  // engine's (web:…: a gate of its own, in the extension that brings it), or
  // an extension's (extension-host.cjs).
  const preload = fs.readFileSync(path.join(__dirname, '..', '..', 'preload.js'), 'utf8');
  const used = [...preload.matchAll(/ipcRenderer\.(?:invoke|send|sendSync)\('([^']+)'/g)].map(match => match[1]);
  for (const channel of used) assert.ok(channels.has(channel) || channel.startsWith('web:'), `${channel} (used by the page) is gated`);
  // Atmos Files' calls go through its own helper in the preload (call('files:…')).
  for (const [, channel] of preload.matchAll(/call\('(files:[^']+)'/g)) assert.ok(filesChannels.includes(channel), `${channel} (Files) is gated`);
  // The see-through window is gone (Atmos 0.24): nothing makes the window
  // transparent, click-through or resizable from the page.
  for (const channel of ['window-effects:get', 'window-effects:set-transparent', 'set-window-click-through', 'window-resize:start', 'window-resize:update', 'window-resize:end']) {
    assert.ok(!channels.has(channel) && !used.includes(channel), `${channel} is gone`);
  }
  // (The desktop's window. The shell's and the panels' are see-through, for the compositor's glass: made in these two.)
  const glass = ['shell-host.cjs', 'panel-window-host.cjs', 'surface-windows.cjs'];
  const others = [main, filesMain, ...moved.filter(({ name }) => !glass.includes(name)).map(({ text }) => text)].join('\n');
  assert.doesNotMatch(others, /\btransparent\s*:|setIgnoreMouseEvents/, 'the window is opaque and takes its own clicks');
});

test('a developer stand-in is set only by the user: the page asks, main shows the folder picker and the warning, nothing else writes it', () => {
  const core = path.join(__dirname, '..', '..');
  const source = fs.readFileSync(path.join(core, 'main.js'), 'utf8');
  const standIns = fs.readFileSync(path.join(core, 'plugins', 'extension-stand-ins.cjs'), 'utf8');
  // Both channels answer the Atmos page only (an extension's frame is refused: the first test).
  const handler = name => {
    const start = standIns.indexOf(`_page.handle('extensions:${name}', [ROLE.desktop], `);
    assert.ok(start >= 0, `extensions:${name} goes through the gate, for the desktop window only (no background or panel window, where extensions' frames are)`);
    return standIns.slice(start, standIns.indexOf('\n  });', start));
  };
  const choose = handler('choose-stand-in');
  // The page sends an id, never a folder: the folder comes from the system's
  // own picker, and is stored only after the warning's second button.
  assert.match(choose, /^_page\.handle\('extensions:choose-stand-in', \[ROLE\.desktop\], async \(event, id\) =>/);
  // _choose: the system's folder picker, over Settings' window (main.js).
  assert.match(source, /function _choose\(event, options\) \{[^}]*dialog\.showOpenDialog\(/);
  const picker = choose.indexOf('await _choose(event, pick)');
  const warning = choose.indexOf('dialog.showMessageBox(');
  const refused = choose.indexOf('if (response !== 1) return null;');
  const stored = choose.indexOf('_extensionPreferences().setStandIn(base.id, folder)');
  assert.ok(picker > 0 && picker < warning && warning < refused && refused < stored, 'picker, then warning, then stored');
  assert.match(choose, /const folder = path\.resolve\(picked\.filePaths\[0\]\);/);
  assert.match(choose, /standInProblem\(/, 'the folder is checked before the question');
  assert.match(handler('clear-stand-in'), /_extensionPreferences\(\)\.clearStandIn\(id\)/);
  // Nothing else in Core writes it.
  const writers = [];
  const walk = dir => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) { if (item.name !== 'xterm' && item.name !== 'node_modules') walk(full); continue; }
      if (!/\.(c|m)?js$/.test(item.name) || /\.test\.c?js$/.test(item.name)) continue;
      const text = fs.readFileSync(full, 'utf8');
      if (/setStandIn\(|developerStandIns/.test(text)) writers.push(path.relative(core, full).replace(/\\/g, '/'));
    }
  };
  walk(core);
  assert.deepEqual(writers.sort(), ['plugins/extension-preferences.cjs', 'plugins/extension-stand-ins.cjs']);
  assert.equal(standIns.match(/setStandIn\(/g).length, 1, 'stored in one place');
  // What extensions reach (their frames' bridge and SDK, a main.cjs's
  // context, their own IPC channels, the files Core serves them) has no
  // way to it.
  for (const file of ['plugins/extension-bridge.js', 'sdk/atmos-sdk.js', 'sdk/frame.js', 'plugins/extension-host.cjs', 'plugins/atmos-ext-protocol.cjs', 'plugins/invoke-authorizer.cjs']) {
    assert.doesNotMatch(fs.readFileSync(path.join(core, file), 'utf8'), /stand-in|StandIn|extension-preferences/, file);
  }
  const { createExtensionHost } = require('../../plugins/extension-host.cjs');
  assert.match(createExtensionHost({}).scopedChannel('plugin', 'finance', 'choose-stand-in'), /^atmos-extension:plugin:finance:/);
  // No flag sets it: the catalog's stand-ins are the preferences file's.
  const session = source.slice(source.indexOf('function _standInsThisSession()'), source.indexOf('\n}', source.indexOf('function _standInsThisSession()')));
  assert.match(session, /createExtensionPreferences\(_PREFERENCES_FILE\)\.standIns\(\)/);
  assert.doesNotMatch(session, /argv|env/);
  assert.match(source, /standIns: _standInsThisSession,/);
});
