'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { plainFamily, readFontList, listSystemFonts, defaultFamilies } = require('./system-fonts.cjs');

test('a family\'s name: plain text only', () => {
  assert.equal(plainFamily(' Noto Sans '), 'Noto Sans');
  assert.equal(plainFamily('JetBrainsMono Nerd Font'), 'JetBrainsMono Nerd Font');
  assert.equal(plainFamily('Noto Sans Hebrew'), 'Noto Sans Hebrew');
  assert.equal(plainFamily('源ノ角ゴシック'), '源ノ角ゴシック');
  for (const bad of ['', 'x"; } body { display:none', 'a\\b', 'a;b', '<script>', 'x'.repeat(81)]) assert.equal(plainFamily(bad), null, bad);
});

test('grouped: sans, serif, mono (by spacing or name), symbols, other scripts', () => {
  const all = [
    'Noto Sans\t', 'Noto Sans\t', 'Noto Serif\t', 'Liberation Serif\t', 'Liberation Mono\t100',
    'JetBrainsMono Nerd Font\t', 'Adwaita Mono\t100', 'Noto Color Emoji\t', 'Noto Music\t',
    'Noto Sans Devanagari\t', 'Georgia\t', 'Adwaita Sans\t', 'bad"name\t', '',
  ].join('\n');
  const english = ['Noto Sans', 'Noto Serif', 'Liberation Serif', 'Liberation Mono', 'Georgia', 'Adwaita Sans', 'JetBrainsMono Nerd Font', 'Adwaita Mono'].join('\n');
  assert.deepEqual(readFontList(all, english), [
    { family: 'Adwaita Sans', group: 'sans' },
    { family: 'Noto Sans', group: 'sans' },
    { family: 'Georgia', group: 'serif' },
    { family: 'Liberation Serif', group: 'serif' },
    { family: 'Noto Serif', group: 'serif' },
    { family: 'Adwaita Mono', group: 'mono' },
    { family: 'JetBrainsMono Nerd Font', group: 'mono' },
    { family: 'Liberation Mono', group: 'mono' },
    { family: 'Noto Color Emoji', group: 'symbols' },
    { family: 'Noto Music', group: 'symbols' },
    { family: 'Noto Sans Devanagari', group: 'other' },
  ]);
});

test('asks fontconfig, says what System Default is', async () => {
  const calls = [];
  const result = await listSystemFonts(async (file, args) => {
    calls.push([file.split('/').pop(), ...args]);
    if (file.endsWith('fc-match')) return { code: 0, stdout: 'Noto Sans' };
    if (args[0] === ':lang=en') return { code: 0, stdout: 'Noto Sans\n' };
    return { code: 0, stdout: 'Noto Sans\t\n' };
  });
  assert.deepEqual(result, { defaultSans: 'Noto Sans', fonts: [{ family: 'Noto Sans', group: 'sans' }] });
  assert.deepEqual(calls.map(call => call[0]).sort(), ['fc-list', 'fc-list', 'fc-match']);
  assert.deepEqual(await listSystemFonts(async () => ({ code: 1, stdout: '' })), { defaultSans: null, fonts: [] });
});

test('the window\'s generic families are fontconfig\'s', async () => {
  const answers = { 'sans-serif': 'Noto Sans', serif: 'Noto Serif', monospace: 'x"; }' };
  assert.deepEqual(await defaultFamilies(async (file, args) => ({ code: 0, stdout: answers[args[0]] })),
    { sansSerif: 'Noto Sans', serif: 'Noto Serif', standard: 'Noto Sans' }, 'a name that isn\'t plain text left to Chromium');
  assert.deepEqual(await defaultFamilies(async () => { throw new Error('no fontconfig'); }), {});
});
