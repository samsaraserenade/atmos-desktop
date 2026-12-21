'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { parseEvent, eventSocketPath, listenForEvents, MAX_LINE, MAX_TEXT } = require('./hypr-events.cjs');

test('the events the window model uses, as Hyprland writes them', () => {
  assert.deepEqual(parseEvent('openwindow>>55aa01,2,steam,Steam'), { type: 'open', address: '0x55aa01', workspaceName: '2', class: 'steam', title: 'Steam' });
  assert.deepEqual(parseEvent('openwindow>>55aa01,1,foot,a, title, with commas>>and arrows'),
    { type: 'open', address: '0x55aa01', workspaceName: '1', class: 'foot', title: 'a, title, with commas>>and arrows' }, 'a title keeps its commas');
  assert.deepEqual(parseEvent('closewindow>>55aa01'), { type: 'close', address: '0x55aa01' });
  assert.deepEqual(parseEvent('activewindowv2>>55aa01'), { type: 'active', address: '0x55aa01' });
  assert.deepEqual(parseEvent('activewindowv2>>'), { type: 'active', address: null }, 'nothing focused');
  assert.deepEqual(parseEvent('windowtitlev2>>55aa01,New, title'), { type: 'title', address: '0x55aa01', title: 'New, title' });
  assert.deepEqual(parseEvent('movewindowv2>>55aa01,special:atmos-minimised,special:atmos-minimised'), { type: 'move', address: '0x55aa01', workspaceId: null, workspaceName: 'special:atmos-minimised' });
  assert.deepEqual(parseEvent('changefloatingmode>>55aa01,1'), { type: 'floating', address: '0x55aa01', floating: true });
  assert.deepEqual(parseEvent('pin>>55aa01,0'), { type: 'pin', address: '0x55aa01', pinned: false });
  assert.deepEqual(parseEvent('fullscreen>>1'), { type: 'fullscreen', on: true });
  assert.deepEqual(parseEvent('workspacev2>>2,2'), { type: 'workspace', workspaceId: 2, workspaceName: '2' });
  assert.deepEqual(parseEvent('urgent>>55aa01'), { type: 'urgent', address: '0x55aa01' });
});

test('a monitor added or gone: its output, either form (25 Oct 2026: the shell\'s windows left on no monitor after one came back)', () => {
  assert.deepEqual(parseEvent('monitoradded>>HDMI-A-1'), { type: 'monitor', change: 'added', output: 'HDMI-A-1' });
  assert.deepEqual(parseEvent('monitoraddedv2>>1,HDMI-A-1,GIGA-BYTE TECHNOLOGY CO., LTD. M28U'), { type: 'monitor', change: 'added', output: 'HDMI-A-1' });
  assert.deepEqual(parseEvent('monitorremoved>>HDMI-A-1'), { type: 'monitor', change: 'removed', output: 'HDMI-A-1' });
  assert.deepEqual(parseEvent('monitorremovedv2>>0,HDMI-A-1,M28U'), { type: 'monitor', change: 'removed', output: 'HDMI-A-1' });
});

test('anything else is ignored: unknown events, bad addresses and numbers, odd shapes', () => {
  for (const line of [
    'monitoradded>>', 'monitoraddedv2>>1', 'openlayer>>', 'closewindow>>0x55aa01', 'closewindow>>55AA01', 'closewindow>>55aa01 ', 'closewindow>>',
    "closewindow>>1'); os.exit() --", 'activewindowv2>>zz', 'openwindow>>55aa01,2', 'movewindowv2>>55aa01,two,2', 'movewindowv2>>55aa01,99999999999,x',
    'changefloatingmode>>55aa01,yes', 'fullscreen>>2', 'fullscreen>>', 'no separator', '>>closewindow', '', null, 42, `closewindow>>${'f'.repeat(17)}`,
  ]) assert.equal(parseEvent(line), null, JSON.stringify(line));
  assert.equal(parseEvent(`windowtitlev2>>55aa01,${'x'.repeat(MAX_LINE)}`), null, 'a line past the limit');
});

test('titles and classes are data: control and bidi-override characters gone, cut to a length', () => {
  const event = parseEvent(`windowtitlev2>>55aa01,evil‮exe.txt\u0007\u0000 ${'y'.repeat(2000)}`);
  assert.equal(event.title.includes('‮'), false);
  assert.equal(/[\u0000-\u001f]/.test(event.title), false);
  assert.equal(event.title.length, MAX_TEXT);
  assert.equal(parseEvent('openwindow>>1,1,cl\u0001ass,t').class, 'class');
});

test('where the socket is: from the signature and the runtime folder; an odd signature none', () => {
  assert.equal(eventSocketPath({ HYPRLAND_INSTANCE_SIGNATURE: 'abc_123', XDG_RUNTIME_DIR: '/run/user/1000' }), '/run/user/1000/hypr/abc_123/.socket2.sock');
  for (const signature of ['', '../../etc', 'a/b', undefined]) assert.equal(eventSocketPath({ HYPRLAND_INSTANCE_SIGNATURE: signature, XDG_RUNTIME_DIR: '/run' }), null, String(signature));
  assert.equal(eventSocketPath({ HYPRLAND_INSTANCE_SIGNATURE: 'abc' }), null);
});

test('listening: lines split across reads, a too-long line dropped whole, reconnecting after Hyprland goes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-hypr-events-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const socketPath = path.join(dir, '.socket2.sock');
  const clients = [];
  let server = net.createServer(socket => clients.push(socket));
  await new Promise(resolve => server.listen(socketPath, resolve));
  const events = [], connects = [];
  const listener = listenForEvents({ socketPath, onEvent: event => events.push(event), onConnect: () => connects.push(Date.now()), warn: () => {} });
  t.after(() => listener.close());
  while (!clients.length) await new Promise(resolve => setTimeout(resolve, 10));
  clients[0].write('activewindowv2>>a');
  clients[0].write('a\nclosewindow>>bb\n');
  clients[0].write(`windowtitlev2>>cc,${'z'.repeat(MAX_LINE * 2)}`);
  clients[0].write(`${'z'.repeat(100)}\nclosewindow>>dd\n`);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(events, [{ type: 'active', address: '0xaa' }, { type: 'close', address: '0xbb' }, { type: 'close', address: '0xdd' }]);
  // Hyprland goes and comes back: it connects again, and says so (to catch up).
  for (const socket of clients) socket.destroy();
  await new Promise(resolve => server.close(resolve));
  fs.rmSync(socketPath, { force: true });
  server = net.createServer(socket => { clients.push(socket); socket.write('closewindow>>ee\n'); });
  await new Promise(resolve => server.listen(socketPath, resolve));
  t.after(() => server.close());
  for (let i = 0; i < 100 && connects.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 20));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(connects.length, 2);
  assert.deepEqual(events.at(-1), { type: 'close', address: '0xee' });
});

test('layer surfaces mapped and gone (the snipping tool\'s overlays), by namespace, as data', () => {
  assert.deepEqual(parseEvent('openlayer>>selection'), { type: 'openlayer', namespace: 'selection' });
  assert.deepEqual(parseEvent('closelayer>>hyprpicker'), { type: 'closelayer', namespace: 'hyprpicker' });
  assert.equal(parseEvent('openlayer>>'), null);
  assert.equal(parseEvent(`openlayer>>${'x'.repeat(200)}`).namespace.length, 64);
});

test('a config reload (hyprctl reload) is said, so Atmos tells Lua its own windows again; nothing else on the line', () => {
  assert.deepEqual(parseEvent('configreloaded>>'), { type: 'reloaded' });
  for (const line of ['configreloaded>>1', 'configreloaded>>x', 'configreloaded', 'configreloadedx>>']) assert.equal(parseEvent(line), null, line);
});
