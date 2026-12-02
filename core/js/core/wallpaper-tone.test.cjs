'use strict';
// A colour from the wallpaper (wallpaper-tone.js), for js/shell/intro.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, 'wallpaper-tone.js')).href);

test('the average of pixels, what\'s see-through counting for nothing', async () => {
  const { averageOf } = await load();
  assert.deepEqual(averageOf(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255])), [128, 0, 128]);
  assert.deepEqual(averageOf(new Uint8ClampedArray([10, 20, 30, 255, 200, 200, 200, 0])), [10, 20, 30]);
  assert.equal(averageOf(new Uint8ClampedArray([1, 2, 3, 0])), null, 'nothing to see');
  assert.equal(averageOf(new Uint8ClampedArray([])), null);
});

const hueOf = ([r, g, b]) => {
  const high = Math.max(r, g, b), span = high - Math.min(r, g, b);
  return (60 * (high === r ? ((g - b) / span + 6) % 6 : high === g ? (b - r) / span + 2 : (r - g) / span + 4)) % 360;
};

test('a colour made into light: its hue kept, bright enough to glow', async () => {
  const { glowFrom } = await load();
  // A dark painting's average (the user's, slate blue): a soft light of that hue, not mud.
  const glow = glowFrom([59, 66, 78]);
  assert.ok(Math.abs(hueOf(glow) - hueOf([59, 66, 78])) < 3, String(glow));
  assert.ok(Math.max(...glow) > 200 && Math.min(...glow) > 100, `bright: ${glow}`);
  assert.ok(Math.max(...glow) - Math.min(...glow) > 60, `coloured: ${glow}`);
  for (const colour of [[200, 30, 30], [30, 200, 30], [30, 30, 200], [90, 20, 60], [250, 240, 10]]) {
    const light = glowFrom(colour);
    assert.ok(Math.abs(hueOf(light) - hueOf(colour)) < 3, `${colour} -> ${light}`);
    assert.ok(light.every(value => Number.isInteger(value) && value >= 0 && value <= 255), String(light));
  }
});

test('grey has no hue to give; what isn\'t a colour is nothing', async () => {
  const { glowFrom, colourOf } = await load();
  for (const grey of [[0, 0, 0], [255, 255, 255], [128, 128, 128], [22, 22, 24]]) assert.equal(glowFrom(grey), null, String(grey));
  for (const bad of [null, undefined, 'red', [1, 2], [1, 2, 3, 4], [1, 2, 300], [-1, 2, 3], [1, NaN, 3], ['1', '2', '3']]) assert.equal(glowFrom(bad), null, String(bad));
  assert.deepEqual(colourOf('22, 22, 24'), [22, 22, 24]);
  assert.deepEqual(colourOf(' 139,124,246 '), [139, 124, 246]);
  for (const bad of ['', '  ', null, undefined, 'rgb(1,2,3)', '1,2', '1,2,999']) assert.equal(colourOf(bad), null, String(bad));
});
