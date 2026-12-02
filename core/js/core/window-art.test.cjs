'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanArt, encodeWindowArt, readArtAnswer, createWindowArt, MIN_MS, AGAIN_MS } = require('./window-art.cjs');
const { lua } = require('./hypr.cjs');

const art = (over = {}) => ({ id: 1, scale: 4, width: 3, height: 2, palette: ['#00000000', '#f4f8ff'], pixels: new Uint8Array([0, 1, 0, 1, 1, 1]), ...over });

test('the compositor\'s file, byte for byte as compositor/hyprland/src/atmos/art.hpp reads it', () => {
  const [clean] = cleanArt([art()]);
  const bytes = encodeWindowArt([{ ...clean, window: '42' }]);
  assert.equal(bytes.toString('hex'), '41544d41' + '01000000' + '01000000' + '2a00000000000000' + '0300' + '0200' + '04' + '02' + '0000' + '00000000' + 'f4f8ffff' + '000100' + '010101');
  assert.equal(encodeWindowArt([]).toString('hex'), '41544d410100000000000000', 'none: an empty list');
  assert.equal(encodeWindowArt([{ ...clean, window: '18446744073709551615' }]).subarray(12, 20).toString('hex'), 'ffffffffffffffff', 'a stable id is 64 bits');
});

test('checked: an effect\'s art within its bounds, or none of it', () => {
  assert.deepEqual(cleanArt([]), []);
  const [clean] = cleanArt([art({ pixels: [0, 1, 0, 1, 1, 1], palette: ['#00000000', '#F4F8FF80'] })]);
  assert.deepEqual([...clean.pixels], [0, 1, 0, 1, 1, 1], 'a plain array of bytes too');
  assert.deepEqual(clean.palette, [0, 0xf4f8ff80], 'colours as RGBA; no alpha is opaque');
  assert.equal(cleanArt([art({ width: 1, height: 12, scale: 8, pixels: new Uint8Array(12) })]).length, 1, '96 points high');
  for (const [why, bad] of [
    ['not a list', 'x'], ['too many', Array.from({ length: 65 }, () => art())],
    ['no id', [art({ id: 0 })]], ['an id not a number', [art({ id: '1' })]],
    ['scale 0', [art({ scale: 0 })]], ['scale 9', [art({ scale: 9 })]], ['a fraction', [art({ scale: 1.5 })]],
    ['width 0', [art({ width: 0, pixels: [] })]], ['too wide', [art({ width: 1025, height: 1, pixels: new Uint8Array(1025) })]],
    ['too high', [art({ width: 1, height: 33, scale: 1, pixels: new Uint8Array(33) })]],
    ['too tall in points', [art({ width: 1, height: 13, scale: 8, pixels: new Uint8Array(13) })]],
    ['no colours', [art({ palette: [] })]], ['17 colours', [art({ palette: Array(17).fill('#ffffff') })]],
    ['a colour not a colour', [art({ palette: ['red', '#ffffff'] })]], ['#rgb', [art({ palette: ['#fff', '#ffffff'] })]],
    ['pixels short', [art({ pixels: new Uint8Array(5) })]], ['a pixel past the palette', [art({ pixels: new Uint8Array([0, 1, 2, 0, 0, 0]) })]],
    ['pixels of another kind', [art({ pixels: new Uint16Array(6) })]], ['a pixel not a byte', [art({ pixels: [0, 1, 0, 1, 1, 256] })]],
    ['one bad among good', [art(), art({ scale: 0 })]], ['not an object', [null]],
  ]) assert.equal(cleanArt(bad), null, why);
});

test('the compositor\'s answer, and the Lua that asks it: fixed text', () => {
  assert.equal(readArtAnswer('error: atmos-art 1'), true);
  assert.equal(readArtAnswer('atmos-art 0'), false);
  assert.equal(readArtAnswer('ok'), false, 'a stand-in');
  assert.equal(readArtAnswer(''), false);
  assert.match(lua.windowArt(), /^local ok, read = pcall\(function\(\) return hl\.atmos\.art\(\) end\)/);
});

function harness({ answer = 'atmos-art 1', stable = id => String(1000 + id) } = {}) {
  const state = { timers: new Map(), next: 1, now: 0, files: [], runs: 0, answer };
  const windowArt = createWindowArt({
    write: async bytes => { state.files.push(bytes); },
    run: async () => { state.runs += 1; if (state.answer instanceof Error) throw state.answer; return state.answer; },
    stableOf: stable,
    setTimer: (fn, delay) => { const handle = state.next++; state.timers.set(handle, { fn, at: state.now + delay }); return handle; },
    clearTimer: handle => { state.timers.delete(handle); },
    now: () => state.now,
    warn: () => { state.warned = (state.warned || 0) + 1; },
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  /** Time passes: the timers due run. */
  const pass = async ms => {
    const until = state.now + ms;
    for (;;) {
      const due = [...state.timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      state.timers.delete(due[0]);
      state.now = Math.max(state.now, due[1].at);
      due[1].fn();
      await settle();
    }
    state.now = until;
  };
  const windows = bytes => { const out = []; let at = 12; for (let n = bytes.readUInt32LE(8); n > 0; n--) { out.push(String(bytes.readBigUInt64LE(at))); const w = bytes.readUInt16LE(at + 8), h = bytes.readUInt16LE(at + 10), c = bytes[at + 13]; at += 16 + c * 4 + w * h; } return out; };
  return { state, windowArt, pass, windows };
}

test('written at most 25 times a second, the windows by their stable ids, each effect\'s own; whether the plugin draws it', async () => {
  const { state, windowArt, pass, windows } = harness();
  const first = windowArt.set('plugin:weather', [art({ id: 1 }), art({ id: 2 })]);
  await pass(0);
  assert.equal(await first, true);
  assert.deepEqual(windows(state.files.at(-1)), ['1001', '1002']);
  const second = windowArt.set('plugin:weather', [art({ id: 3 })]);
  const third = windowArt.set('plugin:weather', [art({ id: 2 })]);
  const other = windowArt.set('plugin:other', [art({ id: 1 })]);
  await pass(MIN_MS - 1);
  assert.equal(state.files.length, 1, 'not yet');
  await pass(1);
  assert.equal(state.files.length, 2, 'the three in one');
  assert.deepEqual(windows(state.files.at(-1)), ['1002', '1001'], 'the last of each effect\'s');
  assert.deepEqual(await Promise.all([second, third, other]), [true, true, true]);
  assert.equal(await windowArt.set('plugin:x', [art({ scale: 0 })]), false, 'refused: not drawn');
});

test('a window it can\'t name (gone): left out; no plugin: false; a failure said once', async () => {
  const { state, windowArt, pass, windows } = harness({ answer: 'atmos-art 0', stable: id => (id === 1 ? '7' : null) });
  const drawn = windowArt.set('plugin:weather', [art({ id: 1 }), art({ id: 2 })]);
  await pass(0);
  assert.equal(await drawn, false, 'no plugin: the effect draws it itself');
  assert.deepEqual(windows(state.files.at(-1)), ['7']);
  state.answer = new Error('hyprctl gone');
  const failed = windowArt.set('plugin:weather', [art({ id: 1 })]);
  await pass(MIN_MS);
  assert.equal(await failed, false);
  windowArt.set('plugin:weather', [art({ id: 1 })]);
  await pass(MIN_MS);
  assert.equal(state.warned, 1);
});

test('said again every few seconds while there\'s any (the plugin takes away what isn\'t); cleared: an empty file, and quiet', async () => {
  const { state, windowArt, pass, windows } = harness();
  windowArt.set('plugin:weather', [art()]);
  await pass(0);
  const runs = state.runs;
  await pass(AGAIN_MS + MIN_MS);
  assert.equal(state.runs, runs + 1, 'again');
  windowArt.clear('plugin:weather');
  await pass(MIN_MS);
  assert.deepEqual(windows(state.files.at(-1)), [], 'none');
  const after = state.runs;
  await pass(AGAIN_MS * 3);
  assert.equal(state.runs, after, 'nothing to say again');
  windowArt.set('plugin:a', [art()]);
  windowArt.set('plugin:b', [art({ id: 2 })]);
  await pass(MIN_MS);
  windowArt.clearAll();
  await pass(MIN_MS);
  assert.deepEqual(windows(state.files.at(-1)), []);
  const none = windowArt.set('plugin:a', []);
  await pass(MIN_MS);
  assert.equal(await none, true, 'none set: said (and drawn: nothing)');
});
