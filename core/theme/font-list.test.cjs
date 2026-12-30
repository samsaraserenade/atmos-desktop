'use strict';
// Appearance's fonts on Linux (font-list.js): the installed ones, grouped,
// searchable, their names kept to quoted CSS strings.
const test = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('./font-list.js');

test('a family as CSS: quoted, plain text only', async () => {
  const { cssFamily, systemFontStack, familyFromId } = await load();
  assert.equal(cssFamily('Noto Sans'), "'Noto Sans'");
  assert.equal(cssFamily("Hershey's"), "'Hershey\\'s'");
  for (const bad of ['', 'a"b', "x'; } html { display:none } .y { a:'", 'a;b', 'a\\b']) assert.equal(cssFamily(bad), null, bad);
  assert.equal(systemFontStack('JetBrainsMono Nerd Font', 'mono'), "'JetBrainsMono Nerd Font', monospace");
  assert.equal(systemFontStack('Noto Serif', 'serif'), "'Noto Serif', serif");
  assert.equal(systemFontStack('Noto Sans'), "'Noto Sans', sans-serif", 'before the list comes: sans-serif');
  assert.equal(familyFromId('system:Noto Sans'), 'Noto Sans');
  assert.equal(familyFromId('default'), null);
});

test('Linux\'s list: Default named, the installed ones grouped, the imported ones last', async () => {
  const { linuxFontEntries, groupFonts, LINUX_DEFAULT_STACK } = await load();
  const entries = linuxFontEntries({
    defaultSans: 'Noto Sans',
    fonts: [{ family: 'Noto Sans', group: 'sans' }, { family: 'Noto Serif', group: 'serif' }, { family: 'JetBrainsMono Nerd Font', group: 'mono' }, { family: 'Noto Color Emoji', group: 'symbols' }],
  }, [{ id: 'custom-1', label: 'My Font', stack: "'My Font', sans-serif" }]);
  assert.deepEqual(entries.slice(0, 2), [
    { id: 'default', label: 'Default (JetBrains Mono)', stack: LINUX_DEFAULT_STACK, group: 'default' },
    { id: 'system-sans', label: 'System Sans-serif (Noto Sans)', stack: 'sans-serif', group: 'default' },
  ], 'JetBrains Mono installed: the default, fontconfig\'s beside it');
  assert.deepEqual(entries.map(entry => entry.id), ['default', 'system-sans', 'system:Noto Sans', 'system:Noto Serif', 'system:JetBrainsMono Nerd Font', 'system:Noto Color Emoji', 'custom-1']);
  assert.deepEqual(groupFonts(entries).map(group => `${group.label}:${group.entries.length}`), ['Atmos:2', 'Sans-serif:1', 'Serif:1', 'Monospace:1', 'Symbols:1', 'Imported:1']);
  const without = linuxFontEntries({ defaultSans: 'Noto Sans', fonts: [{ family: 'Noto Sans', group: 'sans' }] });
  assert.deepEqual(without[0], { id: 'default', label: 'System Default (Noto Sans)', stack: LINUX_DEFAULT_STACK, group: 'default' }, 'without it: the stack skips it to sans-serif');
  assert.equal(without[1].id, 'system:Noto Sans');
  assert.match(LINUX_DEFAULT_STACK, /, sans-serif$/);
  assert.ok(!entries.some(entry => /Segoe|Tahoma|Consolas|Verdana/.test(entry.label)), 'no Windows fonts that aren\'t installed');
  assert.equal(linuxFontEntries(null)[0].label, 'Default', 'before the list: still a default');
});

test('search: by name, any case, the groups kept', async () => {
  const { linuxFontEntries, filterFonts, groupFonts } = await load();
  const entries = linuxFontEntries({ fonts: [{ family: 'Noto Sans', group: 'sans' }, { family: 'Noto Sans Mono', group: 'mono' }, { family: 'Adwaita Mono', group: 'mono' }] });
  assert.deepEqual(filterFonts(entries, 'MONO').map(entry => entry.label), ['Noto Sans Mono', 'Adwaita Mono']);
  assert.deepEqual(groupFonts(filterFonts(entries, 'mono')).map(group => group.label), ['Monospace']);
  assert.equal(filterFonts(entries, '  ').length, entries.length);
  assert.equal(filterFonts(entries, 'zzz').length, 0);
});
