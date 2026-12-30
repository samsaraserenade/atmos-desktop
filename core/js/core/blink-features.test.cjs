'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { BLINK_FEATURES, enableBlinkFeatures, disableFeatures } = require('./blink-features.cjs');

/** Electron's app.commandLine, as far as this uses it. */
function commandLine(initial = {}) {
  const switches = { ...initial };
  return {
    switches,
    hasSwitch: name => Object.prototype.hasOwnProperty.call(switches, name),
    getSwitchValue: name => switches[name] ?? '',
    appendSwitch: (name, value) => { switches[name] = value; },
  };
}

test('a middle click scrolls: MiddleClickAutoscroll on for every page', () => {
  assert.deepEqual(BLINK_FEATURES, ['MiddleClickAutoscroll']);
  const line = commandLine();
  enableBlinkFeatures(line);
  assert.equal(line.switches['enable-blink-features'], 'MiddleClickAutoscroll');
});

test('added to what the command line already asks for, never in its place, and once', () => {
  const line = commandLine({ 'enable-blink-features': 'CSSFoo, BarAPI' });
  enableBlinkFeatures(line);
  assert.equal(line.switches['enable-blink-features'], 'CSSFoo,BarAPI,MiddleClickAutoscroll');
  enableBlinkFeatures(line);
  assert.equal(line.switches['enable-blink-features'], 'CSSFoo,BarAPI,MiddleClickAutoscroll', 'not twice');
  const given = commandLine({ 'enable-blink-features': 'MiddleClickAutoscroll' });
  enableBlinkFeatures(given);
  assert.equal(given.switches['enable-blink-features'], 'MiddleClickAutoscroll');
});

test('fonts are not copied into memory: FontDataServiceLinux off, beside what is already off', () => {
  const line = commandLine({ 'disable-features': 'Foo' });
  disableFeatures(line);
  assert.equal(line.switches['disable-features'], 'Foo,FontDataServiceLinux');
});
