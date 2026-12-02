'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BIN, screenshotName, uniquePath, windowBoxes, parseGeometry, createSnip } = require('./snip.cjs');

test('the file\'s name, in local time, and a free one', () => {
  assert.equal(screenshotName(new Date(2026, 9, 7, 9, 5, 3)), 'Screenshot 2026-10-07 090503.png');
  const taken = new Set(['/p/Screenshot 2026-10-07 090503.png', '/p/Screenshot 2026-10-07 090503 (2).png']);
  assert.equal(uniquePath('/p', 'Screenshot 2026-10-07 090503.png', file => taken.has(file)), '/p/Screenshot 2026-10-07 090503 (3).png');
  assert.equal(uniquePath('/p', 'x.png', () => false), '/p/x.png');
});

test('the windows you can see, as slurp\'s boxes, the top one first', () => {
  const clients = [
    { mapped: true, hidden: false, workspace: { id: 1 }, at: [0, 0], size: [3840, 2160], title: 'ATMOS', focusHistoryID: 1 },
    { mapped: true, hidden: false, workspace: { id: 1 }, at: [1200, 400], size: [600, 700], title: 'Sign in\n– Google', focusHistoryID: 0 },
    { mapped: true, hidden: false, workspace: { id: 2 }, at: [0, 0], size: [800, 600], title: 'elsewhere', focusHistoryID: 2 },
    { mapped: false, hidden: false, workspace: { id: 1 }, at: [0, 0], size: [10, 10], title: 'unmapped' },
    { mapped: true, hidden: true, workspace: { id: 1 }, at: [0, 0], size: [10, 10], title: 'hidden' },
  ];
  assert.equal(windowBoxes(clients, [{ activeWorkspace: { id: 1 }, specialWorkspace: { id: 0 } }]),
    '1200,400 600x700 Sign in – Google\n0,0 3840x2160 ATMOS');
  assert.equal(windowBoxes('nope', []), '');
});

test('slurp\'s answer, checked', () => {
  assert.equal(parseGeometry('12,34 560x780\n'), '12,34 560x780');
  assert.equal(parseGeometry('-5,0 10x10'), '-5,0 10x10');
  for (const other of ['', 'selection cancelled', '1,2 0x5', '1,2 5x5; rm -rf ~', '1,2 5x5 extra']) assert.equal(parseGeometry(other), null, other);
});

function harness({ slurp = { code: 0, stdout: '10,20 300x200\n' }, missing = [], hyprland = true } = {}) {
  const calls = [];
  const stopped = [];
  const files = new Set();
  const snip = createSnip({
    home: '/home/r',
    hyprland,
    now: () => new Date(2026, 9, 7, 19, 45, 12),
    exists: file => !missing.includes(file) && (Object.values(BIN).includes(file) || files.has(file)),
    mkdir: dir => calls.push(['mkdir', dir]),
    sleep: () => Promise.resolve(),
    start: (file, args) => { calls.push(['start', file, args]); return { stop: () => stopped.push(file) }; },
    copy: async file => calls.push(['copy', file]),
    cursor: async visible => calls.push(['cursor', visible]),
    run: async (file, args, options = {}) => {
      calls.push(['run', file, args, options.input ?? null]);
      if (file === BIN.hyprctl) return { code: 0, stdout: args[0] === 'clients' ? JSON.stringify([{ mapped: true, workspace: { id: 1 }, at: [0, 0], size: [100, 50], title: 'ATMOS' }]) : JSON.stringify([{ activeWorkspace: { id: 1 } }]) };
      if (file === BIN.slurp) return slurp;
      if (file === BIN.grim) { files.add(args.at(-1)); return { code: 0, stdout: '', stderr: '' }; }
      throw new Error(`unexpected ${file}`);
    },
  });
  return { snip, calls, stopped };
}

test('a region: frozen, picked with the windows to snap to, captured, saved, copied, unfrozen', async () => {
  const { snip, calls, stopped } = harness();
  const file = '/home/r/Pictures/Screenshots/Screenshot 2026-10-07 194512.png';
  assert.deepEqual(await snip.capture(), { file, name: 'Screenshot 2026-10-07 194512.png' });
  const slurp = calls.find(call => call[1] === BIN.slurp);
  assert.equal(slurp[3], '0,0 100x50 ATMOS', 'the windows on stdin');
  assert.ok(!slurp[2].includes('-r'), 'a region: drag, or click a window');
  assert.deepEqual(calls.find(call => call[0] === 'start'), ['start', BIN.hyprpicker, ['-r', '-z', '-d', '-q']]);
  assert.deepEqual(calls.find(call => call[1] === BIN.grim)[2], ['-g', '10,20 300x200', file]);
  assert.deepEqual(calls.find(call => call[0] === 'copy'), ['copy', file]);
  assert.ok(calls.findIndex(call => call[0] === 'start') < calls.findIndex(call => call[1] === BIN.slurp), 'frozen before slurp opens');
  assert.deepEqual(stopped, [BIN.hyprpicker]);
});

test('window: only the windows; screen: no picking', async () => {
  const window = harness();
  await window.snip.capture('window');
  assert.ok(window.calls.find(call => call[1] === BIN.slurp)[2].includes('-r'));
  const screen = harness();
  const { file } = await screen.snip.capture('screen');
  assert.equal(screen.calls.some(call => call[1] === BIN.slurp || call[0] === 'start'), false);
  assert.deepEqual(screen.calls.find(call => call[1] === BIN.grim)[2], [file], 'the whole screen');
});

test('Esc cancels quietly, and unfreezes', async () => {
  const { snip, calls, stopped } = harness({ slurp: { code: 1, stdout: '', stderr: 'selection cancelled\n' } });
  assert.deepEqual(await snip.capture(), { cancelled: true });
  assert.equal(calls.some(call => call[1] === BIN.grim), false);
  assert.deepEqual(stopped, [BIN.hyprpicker]);
});

test('without hyprpicker, no freeze; without slurp or grim, says what to install; never two at once', async () => {
  const unfrozen = harness({ missing: [BIN.hyprpicker] });
  assert.ok((await unfrozen.snip.capture()).file);
  assert.equal(unfrozen.calls.some(call => call[0] === 'start'), false);
  await assert.rejects(harness({ missing: [BIN.slurp] }).snip.capture(), /slurp isn’t installed/);
  await assert.rejects(harness({ missing: [BIN.grim] }).snip.capture('screen'), /grim isn’t installed/);
  await assert.rejects(harness().snip.capture('everything'), /Not a screenshot mode/);
  const sway = harness({ hyprland: false });
  await sway.snip.capture();
  assert.equal(sway.calls.some(call => call[1] === BIN.hyprctl || call[0] === 'start'), false, 'sway: a region, no window boxes or freeze');
  const { snip } = harness();
  const [first, second] = await Promise.all([snip.capture(), snip.capture()]);
  assert.ok(first.file);
  assert.deepEqual(second, { cancelled: true }, 'a second press while picking does nothing');
});

test('screen capture is Atmos\'s own: no extension, frame or web page reaches it', () => {
  const fs = require('fs');
  const path = require('path');
  const core = path.join(__dirname, '..', '..');
  const read = file => fs.readFileSync(path.join(core, file), 'utf8');
  for (const file of ['js/core/extension-bridge.js', 'js/core/extension-frame-host.js', 'js/core/web-host.cjs', 'js/core/web-layer.js', 'js/sdk/atmos-sdk.js']) {
    assert.doesNotMatch(read(file), /snip[:.]|atmosCore\??\.snip|grim|slurp/, file);
  }
  const users = fs.readdirSync(path.join(core, 'js', 'core')).filter(file => /\.(m?js|cjs)$/.test(file) && !file.includes('.test.'))
    .filter(file => /atmosCore\??\.snip/.test(read(`js/core/${file}`)));
  assert.deepEqual(users, ['screenshot.js']);
  const main = read('main.js');
  const channels = [...main.matchAll(/(?:_page|ipcMain)\.(?:handle|on)\('(snip:[^']+)', (\[[^\]]*\])/g)].map(match => ({ how: match[0].split('(')[0], name: match[1], roles: match[2] }));
  assert.ok(channels.length === 4 && channels.every(channel => channel.how === '_page.handle'), 'every one through the gate');
  // The overlay's two (the frozen frame drawn; the choice): the shell's window alone, never a page or a frame.
  for (const name of ['snip:drawn', 'snip:pick']) assert.equal(channels.find(channel => channel.name === name)?.roles, '[ROLE.shell]', name);
});

test('the cursor is hidden for each capture only, and always shown again', async () => {
  const order = calls => calls.filter(call => call[0] === 'cursor' || call[0] === 'start' || call[1] === BIN.slurp || call[1] === BIN.grim)
    .map(call => call[0] === 'cursor' ? (call[1] ? 'show' : 'hide') : call[0] === 'start' ? 'freeze' : call[1] === BIN.slurp ? 'pick' : 'grim');
  const region = harness();
  await region.snip.capture();
  assert.deepEqual(order(region.calls), ['hide', 'freeze', 'show', 'pick', 'hide', 'grim', 'show'], 'visible while picking');
  const screen = harness();
  await screen.snip.capture('screen');
  assert.deepEqual(order(screen.calls), ['hide', 'grim', 'show']);
  const cancelled = harness({ slurp: { code: 1, stdout: '' } });
  await cancelled.snip.capture();
  assert.deepEqual(order(cancelled.calls), ['hide', 'freeze', 'show', 'pick'], 'Esc: shown, nothing left hidden');
  const failing = harness();
  failing.calls.length = 0;
  const broken = createSnip({ home: '/h', exists: file => Object.values(BIN).includes(file), mkdir: () => {}, sleep: async () => {}, start: () => ({ stop() {} }), copy: async () => {},
    cursor: async visible => failing.calls.push(['cursor', visible]),
    run: async (file, args) => (file === BIN.grim ? { code: 1, stderr: 'boom' } : file === BIN.slurp ? { code: 0, stdout: '1,1 2x2' } : { code: 0, stdout: '[]' }) });
  await assert.rejects(broken.capture(), /grim: boom/);
  assert.deepEqual(failing.calls.at(-1), ['cursor', true], 'grim failing: shown again');
  const sway = harness({ hyprland: false });
  await sway.snip.capture();
  assert.equal(sway.calls.some(call => call[0] === 'cursor'), false, 'sway: its cursor isn\'t in captures');
});

// The session's own overlay (9 October): one raw capture, chosen from on Atmos's window, cut from the same frame.
const { parsePpm, toPixels, windowRects } = require('./snip.cjs');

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

test('Atmos\'s effects\' window (SDK 1.12) is never a window to pick: the whole screen, never focused; an app titled so still is', () => {
  const effects = { mapped: true, workspace: { id: 1 }, at: [0, 0], size: [3072, 1728], title: 'Atmos Effects', pid: 42, focusHistoryID: -1 };
  const app = { mapped: true, workspace: { id: 1 }, at: [100, 100], size: [800, 600], title: 'foot', pid: 7, focusHistoryID: 0 };
  const posing = { ...effects, pid: 9 };
  const monitors = [{ activeWorkspace: { id: 1 } }];
  assert.deepEqual(windowRects([effects, app], monitors, { selfPid: 42 }).map(rect => rect.title), ['foot']);
  assert.deepEqual(windowRects([posing, app], monitors, { selfPid: 42 }).map(rect => rect.title), ['Atmos Effects', 'foot'], 'another program\'s');
});

function overlayHarness({ choice = { x: 10, y: 20, width: 300, height: 200 }, cursorHidden = false, available = true } = {}) {
  const calls = [];
  const written = new Map();
  const frame = { width: 3840, height: 2160, rgb: Buffer.alloc(3840 * 2160 * 3) };
  const snip = createSnip({
    home: '/home/r', hyprland: true, now: () => new Date(2026, 9, 9, 16, 0, 0),
    exists: file => Object.values(BIN).includes(file) || written.has(file),
    mkdir: () => {}, sleep: async ms => calls.push(['sleep', ms]),
    start: file => { calls.push(['start', file]); return { stop: () => {} }; },
    copy: async file => calls.push(['copy', file]),
    cursor: async visible => calls.push(['cursor', visible]),
    run: async (file, args) => {
      calls.push(['run', file, args[0]]);
      if (file === BIN.hyprctl) return { code: 0, stdout: args[0] === 'clients' ? JSON.stringify([{ mapped: true, workspace: { id: 1 }, at: [0, 0], size: [800, 600], title: 'Notes', focusHistoryID: 0 }]) : JSON.stringify([{ focused: true, scale: 1.25, activeWorkspace: { id: 1 } }]) };
      throw new Error(`unexpected ${file}`);
    },
    grab: async () => { calls.push(['grab']); return frame; },
    overlay: { available: () => available, pick: async request => { calls.push(['pick', request.rects.length, request.scale, request.mode]); return choice; } },
    encodeCrop: (from, pixels) => { calls.push(['crop', pixels]); return Buffer.from('png'); },
    write: (file, bytes) => { written.set(file, bytes); calls.push(['write', file]); },
  });
  return { snip, calls, written, capture: mode => snip.capture(mode, { cursorHidden }) };
}

test('in the session: the screen taken once (raw), the pointer shown while choosing, the choice cut from that frame, saved and copied; no slurp, no hyprpicker', async () => {
  const { capture, calls, written } = overlayHarness({ cursorHidden: true });
  const result = await capture('region');
  assert.equal(result.name, 'Screenshot 2026-10-09 160000.png');
  const steps = calls.filter(call => ['grab', 'cursor', 'pick', 'crop', 'write', 'copy', 'start', 'sleep'].includes(call[0])).map(call => call[0] === 'cursor' ? (call[1] ? 'show' : 'hide') : call[0]);
  assert.deepEqual(steps, ['grab', 'show', 'pick', 'crop', 'write', 'copy'], 'the key\'s bind hid the pointer: no hiding here, no wait; shown once the frame is taken');
  assert.deepEqual(calls.find(call => call[0] === 'pick'), ['pick', 1, 1.25, 'region'], 'the windows to click, the scale');
  assert.deepEqual(calls.find(call => call[0] === 'crop')[1], { x: 13, y: 25, width: 375, height: 250 }, 'the choice in the frame\'s pixels');
  assert.ok(written.has(result.file));
  assert.ok(!calls.some(call => call[1] === BIN.slurp || call[1] === BIN.grim || call[1] === BIN.hyprpicker));
});

test('asked another way (rev/screenshot): the pointer hidden here and waited for; Esc: nothing saved, the pointer back; no overlay: slurp as before', async () => {
  const asked = overlayHarness();
  await asked.capture('region');
  const order = asked.calls.filter(call => ['cursor', 'sleep', 'grab'].includes(call[0])).map(call => call[0] === 'cursor' ? (call[1] ? 'show' : 'hide') : call[0] === 'sleep' ? `wait ${call[1]}` : call[0]);
  assert.deepEqual(order, ['hide', 'wait 600', 'grab', 'show']);
  const cancelled = overlayHarness({ choice: null, cursorHidden: true });
  assert.deepEqual(await cancelled.capture('region'), { cancelled: true });
  assert.equal(cancelled.written.size, 0);
  assert.ok(cancelled.calls.some(call => call[0] === 'cursor' && call[1] === true));
  const none = overlayHarness({ available: false });
  await none.capture('region').catch(() => {});
  assert.ok(!none.calls.some(call => call[0] === 'grab'), 'no overlay (the shell\'s windows off): the old way');
});
