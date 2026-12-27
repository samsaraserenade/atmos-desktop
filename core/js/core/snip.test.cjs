'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { GRIM, screenshotName, uniquePath, windowRects, parsePpm, toPixels, createSnip } = require('./snip.cjs');

test('the file\'s name, in local time, and a free one', () => {
  assert.equal(screenshotName(new Date(2026, 9, 7, 9, 5, 3)), 'Screenshot 2026-10-07 090503.png');
  const taken = new Set(['/p/Screenshot 2026-10-07 090503.png', '/p/Screenshot 2026-10-07 090503 (2).png']);
  assert.equal(uniquePath('/p', 'Screenshot 2026-10-07 090503.png', file => taken.has(file)), '/p/Screenshot 2026-10-07 090503 (3).png');
  assert.equal(uniquePath('/p', 'x.png', () => false), '/p/x.png');
});

test('the windows you can see, the top one first', () => {
  const clients = [
    { mapped: true, hidden: false, workspace: { id: 1 }, at: [0, 0], size: [3840, 2160], title: 'ATMOS', focusHistoryID: 1 },
    { mapped: true, hidden: false, workspace: { id: 1 }, at: [1200, 400], size: [600, 700], title: 'Sign in\n– Google', focusHistoryID: 0 },
    { mapped: true, hidden: false, workspace: { id: 2 }, at: [0, 0], size: [800, 600], title: 'elsewhere', focusHistoryID: 2 },
    { mapped: false, hidden: false, workspace: { id: 1 }, at: [0, 0], size: [10, 10], title: 'unmapped' },
    { mapped: true, hidden: true, workspace: { id: 1 }, at: [0, 0], size: [10, 10], title: 'hidden' },
  ];
  assert.deepEqual(windowRects(clients, [{ activeWorkspace: { id: 1 }, specialWorkspace: { id: 0 } }]).map(rect => `${rect.x},${rect.y} ${rect.width}x${rect.height} ${rect.title}`),
    ['1200,400 600x700 Sign in – Google', '0,0 3840x2160 ATMOS']);
  assert.deepEqual(windowRects('nope', []), []);
});

test('screen capture is Atmos\'s own: no extension, frame or web page reaches it', () => {
  const fs = require('fs');
  const path = require('path');
  const core = path.join(__dirname, '..', '..');
  const read = file => fs.readFileSync(path.join(core, file), 'utf8');
  for (const file of ['js/core/extension-bridge.js', 'js/core/extension-frame-host.js', 'js/sdk/atmos-sdk.js']) {
    assert.doesNotMatch(read(file), /snip[:.]|atmosCore\??\.snip|grim/, file);
  }
  const users = ['js/core', 'system/files', 'system/terminal'].flatMap(dir => fs.readdirSync(path.join(core, dir)).map(file => `${dir}/${file}`)).filter(file => /\.(m?js|cjs)$/.test(file) && !file.includes('.test.'))
    .filter(file => /atmosCore\??\.snip/.test(read(file)));
  assert.deepEqual(users, ['js/core/screenshot.js']);
  const main = read('main.js');
  const channels = [...main.matchAll(/(?:_page|ipcMain)\.(?:handle|on)\('((?:snip|notification):[^']+)', (\[[^\]]*\])/g)].map(match => ({ how: match[0].split('(')[0], name: match[1], roles: match[2] }));
  assert.ok(channels.length === 8 && channels.every(channel => channel.how === '_page.handle'), 'every one through the gate');
  // The overlay's (its page listening; the frozen frame drawn; the choice; the picture after it; a notification's card): the shell's window alone, never a page or a frame.
  for (const name of ['snip:ready', 'snip:drawn', 'snip:pick', 'snip:shot', 'notification:ready', 'notification:card']) assert.equal(channels.find(channel => channel.name === name)?.roles, '[ROLE.shell]', name);
  assert.equal(channels.find(channel => channel.name === 'snip:image')?.roles, '[ROLE.desktop, ROLE.shell]', 'the picture itself: Atmos\'s viewers alone');
});

test('grim\'s raw frame (PPM) read; a choice in points as the frame\'s pixels, inside it', () => {
  const ppm = Buffer.concat([Buffer.from('P6\n4 2\n255\n'), Buffer.from(Array.from({ length: 24 }, (_, i) => i))]);
  const frame = parsePpm(ppm);
  assert.deepEqual([frame.width, frame.height, frame.rgb.length, frame.rgb[0], frame.rgb[23]], [4, 2, 24, 0, 23]);
  for (const bad of [Buffer.from('P5\n4 2\n255\n'), Buffer.from('P6\n4 2\n255\nshort'), 'P6', null]) assert.equal(parsePpm(bad), null);
  const big = { width: 3840, height: 2160 };
  assert.deepEqual(toPixels({ x: 100, y: 50, width: 200, height: 100 }, big, 1.25), { x: 125, y: 63, width: 250, height: 125 });
  assert.deepEqual(toPixels({ x: 3000, y: 1700, width: 500, height: 500 }, big, 1.25), { x: 3750, y: 2125, width: 90, height: 35 }, 'kept inside the frame');
  for (const bad of [null, { x: 0, y: 0, width: 0, height: 10 }, { x: 'a', y: 0, width: 5, height: 5 }, { x: 5000, y: 0, width: 5, height: 5 }]) assert.equal(toPixels(bad, big, 1.25), null, JSON.stringify(bad));
  assert.deepEqual(windowRects([{ mapped: true, workspace: { id: 1 }, at: [1.4, 2], size: [10, 20], title: 'A\nB', focusHistoryID: 0 }], [{ activeWorkspace: { id: 1 } }]), [{ x: 1, y: 2, width: 10, height: 20, title: 'A B' }]);
});

function harness({ choice = { x: 10, y: 20, width: 300, height: 200 }, cursorHidden = false, available = true, missing = false, frame = { width: 3840, height: 2160 }, clients = true } = {}) {
  const calls = [];
  const written = new Map();
  const snip = createSnip({
    home: '/home/r', now: () => new Date(2026, 9, 9, 16, 0, 0),
    exists: file => (file === GRIM ? !missing : written.has(file)),
    mkdir: () => {}, sleep: async ms => calls.push([`wait ${ms}`]),
    copy: async file => calls.push(['copy', file]),
    cursor: async visible => calls.push([visible ? 'show' : 'hide']),
    run: async (_file, args) => ({ stdout: JSON.stringify(args[0] === 'clients' ? (clients ? [{ mapped: true, workspace: { id: 1 }, at: [0, 0], size: [800, 600], title: 'Notes', focusHistoryID: 0 }] : []) : [{ focused: true, scale: 1.25, activeWorkspace: { id: 1 } }]) }),
    grab: async () => { calls.push(['grab']); return frame; },
    overlay: { available: () => available, open: () => {}, pick: async request => { calls.push(['pick', request.rects.length, request.scale, request.mode]); return choice; } },
    encodeCrop: async (_frame, pixels) => { calls.push(['crop', pixels]); return Buffer.from('png'); },
    write: async (file, bytes) => { written.set(file, bytes); calls.push(['write', file]); },
  });
  return { calls, written, steps: () => calls.map(call => call[0]), capture: mode => snip.capture(mode, { cursorHidden }) };
}

test('a region: the screen taken once, the pointer shown while choosing, the choice cut from that frame, saved and copied', async () => {
  const { capture, calls, steps, written } = harness({ cursorHidden: true });
  const result = await capture('region');
  assert.equal(result.name, 'Screenshot 2026-10-09 160000.png');
  assert.deepEqual(steps(), ['grab', 'show', 'pick', 'crop', 'write', 'copy'], 'the key\'s bind hid the pointer: no hiding here, no wait');
  assert.deepEqual(calls[2], ['pick', 1, 1.25, 'region'], 'the windows to click, the scale');
  assert.deepEqual(calls[3][1], { x: 13, y: 25, width: 375, height: 250 }, 'the choice in the frame\'s pixels');
  assert.ok(written.has(result.file));
});

test('the whole screen: nothing to choose; a region too without the shell\'s windows', async () => {
  for (const [options, mode] of [[{}, 'screen'], [{ available: false }, 'region'], [{ available: false }, 'window']]) {
    const { capture, calls, steps } = harness(options);
    assert.ok((await capture(mode)).file);
    assert.deepEqual(steps(), ['hide', 'wait 600', 'grab', 'show', 'crop', 'write', 'copy'], mode);
    assert.deepEqual(calls[4][1], { x: 0, y: 0, width: 3840, height: 2160 });
  }
});

test('Esc: nothing saved; grim missing or failing, no window, a mode there isn\'t: said, the pointer always back; never two at once', async () => {
  const cancelled = harness({ choice: null });
  assert.deepEqual(await cancelled.capture(), { cancelled: true });
  assert.equal(cancelled.written.size, 0);
  assert.ok(cancelled.steps().includes('show'));
  await assert.rejects(harness({ missing: true }).capture('screen'), /grim isn’t installed/);
  await assert.rejects(harness().capture('everything'), /Not a screenshot mode/);
  await assert.rejects(harness({ clients: false }).capture('window'), /No window to pick/);
  const failing = harness({ frame: null });
  await assert.rejects(failing.capture(), /grim couldn’t take the screen/);
  assert.equal(failing.steps().at(-1), 'show');
  const { capture } = harness();
  const [first, second] = await Promise.all([capture(), capture()]);
  assert.ok(first.file);
  assert.deepEqual(second, { cancelled: true }, 'a second press while picking does nothing');
});
