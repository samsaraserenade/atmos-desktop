'use strict';
// The lock screen's look as Atmos keeps it (lock-look.cjs): only what atmos-lock
// takes is written; the still before look.conf, which names it only while it's
// there; a still that isn't a JPEG, or a value that isn't right, writes nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { checkLook, lookConfText, createLockLook, MAX_STILL_BYTES } = require('./lock-look.cjs');

const DARK = Object.freeze({ ink: '255,255,255', surface: '22,22,24', workspace: '5,5,6', tint: '#8b7cf6', negative: '#F87171', font: 'JetBrainsMono Nerd Font', corners: 10 });
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lock-look-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let folders = 0;
const folder = () => path.join(root, String(++folders), 'lock');
const read = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

test('a look\'s values checked: colours, a font\'s name, the corners', () => {
  assert.deepEqual(checkLook(DARK), { ...DARK, negative: '#f87171' }, 'hex lowercased');
  for (const [key, bad] of [['ink', '256,0,0'], ['ink', 'rgb(1,2,3)'], ['surface', '1,2'], ['tint', 'violet'], ['tint', '#8b7cf6ff'],
    ['font', '$(reboot)'], ['font', 'Mono#1'], ['font', 'a\nsource = /tmp/x'], ['font', ''], ['font', 'x'.repeat(65)], ['corners', 25], ['corners', 2.5], ['corners', -1]]) {
    assert.equal(checkLook({ ...DARK, [key]: bad }), null, `${key} ${JSON.stringify(bad)}`);
  }
  assert.equal(checkLook(null), null);
});

test('look.conf: one value a line, the wallpaper only when there is one', () => {
  const text = lookConfText(checkLook(DARK), { still: true });
  assert.deepEqual(text.trim().split('\n').slice(1), ['ink 255,255,255', 'surface 22,22,24', 'workspace 5,5,6', 'tint #8b7cf6', 'negative #f87171',
    'font JetBrainsMono Nerd Font', 'corners 10', 'wallpaper wallpaper.jpg']);
  assert.doesNotMatch(lookConfText(checkLook(DARK)), /^wallpaper /m);
});

test('saved: the still, then look.conf naming it, both yours alone; the still kept while it\'s left out, gone when null', async () => {
  const dir = folder();
  const lock = createLockLook({ folder: dir });
  assert.equal(await lock.save({ ...DARK, still: JPEG }), true);
  assert.deepEqual([...fs.readFileSync(path.join(dir, 'wallpaper.jpg'))], [...JPEG]);
  assert.match(read(dir, 'look.conf'), /^wallpaper wallpaper\.jpg$/m);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  for (const name of ['look.conf', 'wallpaper.jpg']) assert.equal(fs.statSync(path.join(dir, name)).mode & 0o777, 0o600, name);
  assert.equal(await lock.save({ ...DARK, tint: '#6d5bd0' }), true, 'the theme changed, the wallpaper not');
  assert.match(read(dir, 'look.conf'), /^tint #6d5bd0$/m);
  assert.match(read(dir, 'look.conf'), /^wallpaper wallpaper\.jpg$/m, 'still named: still there');
  assert.equal(await lock.save({ ...DARK, still: null }), true, 'the wallpaper removed');
  assert.ok(!fs.existsSync(path.join(dir, 'wallpaper.jpg')));
  assert.doesNotMatch(read(dir, 'look.conf'), /^wallpaper /m);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['look.conf'], 'nothing left beside it');
});

test('nothing written for a look that isn\'t right, or a still that isn\'t a JPEG or is too big', async () => {
  const dir = folder();
  const lock = createLockLook({ folder: dir });
  assert.equal(await lock.save({ ...DARK, ink: '1,2,3,4' }), false);
  assert.equal(await lock.save({ ...DARK, still: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 1]) }), false, 'a PNG');
  assert.equal(await lock.save({ ...DARK, still: 'not bytes' }), false);
  const big = new Uint8Array(MAX_STILL_BYTES + 1);
  big.set([0xff, 0xd8, 0xff]);
  assert.equal(await lock.save({ ...DARK, still: big }), false);
  assert.ok(!fs.existsSync(dir), 'not even the folder');
});
