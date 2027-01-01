'use strict';
// Edge light's styles (edge-light-presets.cjs): presets the plugin can draw, what it's told for each.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EDGE_LIGHT_PRESETS, DEFAULT_EDGE_LIGHT_PRESET, edgeLightPreset, edgeLightLook, isPresetId } = require('./edge-light-presets.cjs');
const { lua } = require('../windows/hypr.cjs');

test('each style has its own id and name, a mode the plugin draws, and numbers within its bounds', () => {
  assert.equal(new Set(EDGE_LIGHT_PRESETS.map(preset => preset.id)).size, EDGE_LIGHT_PRESETS.length);
  assert.equal(new Set(EDGE_LIGHT_PRESETS.map(preset => preset.label)).size, EDGE_LIGHT_PRESETS.length);
  for (const preset of EDGE_LIGHT_PRESETS) {
    assert.ok(Number.isInteger(preset.mode) && preset.mode >= 0 && preset.mode <= 5, preset.id);
    assert.ok(['text', 'accent'].includes(preset.colour), preset.id);
    assert.ok(preset.strength >= 0.1 && preset.strength <= 4 && preset.reach >= 20 && preset.reach <= 1000, preset.id);
    assert.ok(preset.width >= 0.5 && preset.width <= 8 && preset.outer >= 0 && preset.outer <= 64, preset.id);
    assert.ok(preset.about.length > 0, preset.id);
  }
  // 17 Dec: the line (White) and ambient alone; the compositor's other modes (1-4) drawn for no style now.
  assert.deepEqual([...new Set(EDGE_LIGHT_PRESETS.map(preset => preset.mode))].sort(), [0, 5]);
});

test('Ambient is the default edge light, and anything else falls back to it', () => {
  assert.equal(DEFAULT_EDGE_LIGHT_PRESET, 'ambient');
  assert.deepEqual(edgeLightLook('line'), { mode: 0, colour: '255,255,255', strength: 1, reach: 260, width: 1.6, outer: 0, tones: [] });
  assert.equal(edgeLightPreset('nope').id, 'ambient');
  assert.deepEqual(EDGE_LIGHT_PRESETS.map(preset => `${preset.id}:${preset.label}`), ['ambient:Ambient', 'inverted:Inverted', 'line:White'], 'White has Line\'s id');
  assert.equal(isPresetId('line'), true);
  assert.equal(isPresetId('halo'), false, 'gone: a saved one is Ambient');
  assert.equal(isPresetId('../etc'), false);
});

test('its colour: the theme\'s text', () => {
  assert.equal(edgeLightLook('line', { ink: '15,15,18', accent: '#8b7cf6' }).colour, '15,15,18');
  assert.equal(edgeLightLook('ambient', { ink: '255,255,255', accent: '#8b7cf6' }).colour, '255,255,255');
});

test('what the plugin is told for each, whole numbers and bounds kept', () => {
  for (const preset of EDGE_LIGHT_PRESETS) {
    const text = lua.barStyle({ ink: '255,255,255', surface: '22,22,24', opacity: 0.6, light: true, lightLook: edgeLightLook(preset.id, { ink: '255,255,255', accent: '#8b7cf6' }) });
    assert.match(text, new RegExp(`light_mode = ${preset.mode}, light_colour = \\d+, light_strength = ${preset.strength}, light_reach = ${preset.reach}, light_width = ${preset.width}, light_outer = ${preset.outer}, light_tones = \\{  \\}`));
  }
  assert.doesNotMatch(lua.barStyle({ ink: '255,255,255', surface: '22,22,24', opacity: 0.6 }), /light_mode/);
  assert.throws(() => lua.barStyle({ ink: '255,255,255', surface: '22,22,24', opacity: 0.6, lightLook: { mode: 9, colour: '1,2,3', strength: 1, reach: 100, width: 1, outer: 0 } }));
  assert.throws(() => lua.barStyle({ ink: '255,255,255', surface: '22,22,24', opacity: 0.6, lightLook: { mode: 0, colour: '1,2,3', strength: 1, reach: 'x', width: 1, outer: 0 } }));
});

test('ambient: the wallpaper\'s colours across the screen, told for it alone; a grey part takes the light\'s own colour; none without a whole grid', () => {
  const { isToneGrid, TONE_COLS, TONE_ROWS } = require('./edge-light-presets.cjs');
  const grid = Array.from({ length: TONE_COLS * TONE_ROWS }, (_, i) => (i === 3 ? null : [i, 2 * i, 255 - i]));
  assert.equal(isToneGrid(grid), true);
  assert.equal(isToneGrid(grid.slice(1)), false, 'a cell short');
  assert.equal(isToneGrid(grid.map((cell, i) => (i === 0 ? [300, 0, 0] : cell))), false, 'not a colour');
  const look = edgeLightLook('ambient', { ink: '240,240,244', tones: grid });
  assert.equal(look.mode, 5);
  assert.equal(look.tones.length, 24);
  assert.equal(look.tones[0], '0,0,255');
  assert.equal(look.tones[3], '240,240,244', 'grey there: the text\'s colour');
  const opposite = edgeLightLook('inverted', { ink: '240,240,244', tones: grid.map((cell, i) => (i === 0 ? [255, 140, 40] : cell)) });
  assert.equal(opposite.mode, 5, 'drawn as Ambient is');
  assert.equal(opposite.tones[0], '40,155,255', 'orange: blue, as bright');
  assert.equal(opposite.tones[3], '240,240,244', 'grey has no opposite');
  assert.deepEqual(edgeLightLook('ambient', { tones: null }).tones, [], 'no wallpaper to go by: the plain line');
  assert.deepEqual(edgeLightLook('line', { tones: grid }).tones, [], 'another style is told none');
  const text = lua.barStyle({ ink: '255,255,255', surface: '22,22,24', opacity: 0.6, light: true, lightLook: look });
  assert.match(text, /light_mode = 5, .*light_tones = \{ 255, (\d+, ){22}\d+ \}/);
  assert.throws(() => lua.barStyle({ ink: '255,255,255', surface: '22,22,24', opacity: 0.6, lightLook: { ...look, tones: look.tones.slice(2) } }), 'a grid short');
  assert.throws(() => lua.barStyle({ ink: '255,255,255', surface: '22,22,24', opacity: 0.6, lightLook: { ...look, tones: look.tones.map(() => 'x') } }), 'not colours');
});
