'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const os = require('node:os');

async function load(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-colour-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.copyFileSync(path.join(__dirname, 'colour-picker.js'), path.join(dir, 'colour-picker.js'));
  return import(pathToFileURL(path.join(dir, 'colour-picker.js')).href);
}

test('a colour comes back from hue, strength and brightness as it went', async t => {
  const { hsvOf, hexOf } = await load(t);
  for (let n = 0; n < 0x1000000; n += 4099) {
    const hex = `#${n.toString(16).padStart(6, '0')}`;
    assert.equal(hexOf(hsvOf(hex)), hex);
  }
  assert.equal(hexOf({ h: 360, s: 1, v: 1 }), '#ff0000');
  assert.deepEqual(hsvOf('#00ff00'), { h: 120, s: 1, v: 1 });
});

test('a typed or pasted hex: with or without #, three digits or six; nothing else', async t => {
  const { hexFrom } = await load(t);
  assert.equal(hexFrom(' #94FFF3 '), '#94fff3');
  assert.equal(hexFrom('fff700'), '#fff700');
  assert.equal(hexFrom('#f0a'), '#ff00aa');
  for (const not of ['', '#', '#ff', '#ffff', 'yellow', '#94fff3aa']) assert.equal(hexFrom(not), null);
});
