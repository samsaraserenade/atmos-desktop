'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { cleanRequest, mimeGlobs, fileName, folderPath, uriOf } = require('./files-pick.cjs');

const GLOBS2 = [
  '# comment',
  '50:image/png:*.png',
  '50:image/jpeg:*.jpg',
  '50:image/jpeg:*.jpeg',
  '50:audio/flac:*.flac',
  '50:text/plain:*.txt',
].join('\n');

test('a request to open: its kind, options and defaults; mime filters as globs', () => {
  const request = cleanRequest({
    kind: 'open', app: 'org.example.App', title: 'Choose a picture', multiple: true,
    filters: [{ name: 'Images', mimes: ['image/*'] }, { name: 'Text', globs: ['*.txt', '*.md'] }, { name: 'Nothing', globs: [] }],
    currentFilter: 1, currentFolder: '/home/me/Pictures/',
  }, { globs2: GLOBS2 });
  assert.equal(request.kind, 'open');
  assert.equal(request.title, 'Choose a picture');
  assert.equal(request.multiple, true);
  assert.equal(request.directory, false);
  assert.equal(request.acceptLabel, 'Open');
  assert.deepEqual(request.filters.map(filter => [filter.name, filter.globs]), [['Images', ['*.png', '*.jpg', '*.jpeg']], ['Text', ['*.txt', '*.md']]], 'a filter with nothing in it is dropped');
  assert.equal(request.currentFilter, 1);
  assert.equal(request.currentFolder, '/home/me/Pictures');
  assert.equal(cleanRequest({ kind: 'open', directory: true }).title, 'Choose a folder');
  assert.equal(cleanRequest({ kind: 'open', directory: true }).acceptLabel, 'Choose');
});

test('a request to save: a name to save as, one name only; save-files: its names; multiple and directory only for open', () => {
  const save = cleanRequest({ kind: 'save', currentName: 'report.pdf', multiple: true, directory: true });
  assert.deepEqual([save.title, save.acceptLabel, save.currentName, save.multiple, save.directory], ['Save as', 'Save', 'report.pdf', false, false]);
  for (const bad of ['../x', 'a/b', '.', '..', 'a\nb', 'x'.repeat(256), 7]) assert.equal(cleanRequest({ kind: 'save', currentName: bad }).currentName, null, String(bad));
  assert.deepEqual(cleanRequest({ kind: 'save-files', files: ['a.txt', '../b', 'c.png'] }).files, ['a.txt', 'c.png']);
  assert.throws(() => cleanRequest({ kind: 'save-files', files: [] }), { code: 'EINVAL' });
});

test('what isn\'t a request is refused; what isn\'t safe to show or use is left out', () => {
  for (const bad of [null, [], 'open', { kind: 'delete' }, {}]) assert.throws(() => cleanRequest(bad), { code: 'EINVAL' }, JSON.stringify(bad));
  const request = cleanRequest({ kind: 'open', title: 'a\u0007b', acceptLabel: 'x'.repeat(41), currentFolder: 'relative', filters: [{ name: 'Bad', globs: ['a/b', 'c\nd'] }], currentFilter: 9 });
  assert.equal(request.title, 'Open', 'a control character: the default title');
  assert.equal(request.acceptLabel, 'Open');
  assert.equal(request.currentFolder, null);
  assert.deepEqual(request.filters, []);
  assert.equal(request.currentFilter, null);
});

test('filters left out move the rest up: each kept knows its place as asked, and the current one is the asker\'s', () => {
  const filters = [{ name: 'Nothing', globs: [] }, { name: 'Images', mimes: ['image/*'] }, { name: 'a\u0007b', globs: ['*.x'] }, { name: 'Text', globs: ['*.txt'] }];
  const request = cleanRequest({ kind: 'open', filters, currentFilter: 3 }, { globs2: GLOBS2 });
  assert.deepEqual(request.filters.map(filter => [filter.name, filter.from]), [['Images', 1], ['Text', 3]]);
  assert.equal(request.currentFilter, 1, 'Text: the asker\'s fourth, shown second');
  assert.equal(cleanRequest({ kind: 'open', filters, currentFilter: 2 }, { globs2: GLOBS2 }).currentFilter, 0, 'one left out: the first');
  assert.equal(cleanRequest({ kind: 'open', filters, currentFilter: '3' }, { globs2: GLOBS2 }).currentFilter, 0, 'not a number: the first');
  assert.ok(Object.isFrozen(request.filters[0]));
});

test('mime types as globs; names; folders; file URIs byte by byte', () => {
  assert.deepEqual(mimeGlobs('image/jpeg', GLOBS2), ['*.jpg', '*.jpeg']);
  assert.deepEqual(mimeGlobs('not a mime', GLOBS2), []);
  assert.equal(fileName('ok.txt'), 'ok.txt');
  assert.equal(folderPath('/a/./b/../c/'), '/a/c');
  assert.equal(uriOf('/home/me/My File #1.txt'), 'file:///home/me/My%20File%20%231.txt');
  assert.equal(uriOf(Buffer.from('/café', 'utf8').toString('latin1')), 'file:///caf%C3%A9');
  assert.equal(uriOf('/odd\xff'), 'file:///odd%FF', 'a name that isn\'t UTF-8 keeps its bytes');
});

test('mime types from globs2 indexed once: the same globs as a scan of the whole file, for each type and family in the real one', () => {
  // The old way, kept here to compare with: the whole of globs2 scanned for each type.
  const scanned = (mime, globs2) => {
    if (!/^[a-z0-9][a-z0-9.+-]{0,63}\/(\*|[a-z0-9][a-z0-9.+_-]{0,127})$/i.test(mime)) return [];
    const [family, sub] = mime.toLowerCase().split('/');
    const found = new Set();
    for (const line of String(globs2).split('\n')) {
      if (!line || line.startsWith('#')) continue;
      const [, type, glob] = line.split(':');
      if (!type || !glob || !/^[^/\u0000-\u001f\u007f]{1,128}$/.test(glob)) continue;
      const [lineFamily, lineSub] = type.toLowerCase().split('/');
      if (lineFamily === family && (sub === '*' || lineSub === sub)) found.add(glob);
      if (found.size >= 64) break;
    }
    return [...found];
  };
  // Odd lines too: a type with no '/', a family of more than 64 globs, repeats, flags after the glob, a bad glob.
  const odd = ['50:noslash:*.ns', '50:Image/PNG:*.PNG', '50:image/png:*.png', '50:text/x-c:*.c:cs', '50:text/x-bad:a/b',
    ...Array.from({ length: 70 }, (_, i) => `50:many/t${i % 3}:*.m${i}`)].join('\n');
  let real = null;
  try { real = fs.readFileSync('/usr/share/mime/globs2', 'utf8'); } catch { /* not on this system: the lines above alone */ }
  for (const globs2 of [odd, real].filter(Boolean)) {
    const types = new Set(['noslash/undefined', 'image/undefined', 'nothing/here', 'IMAGE/*', 'Image/Png', 'many/*', 'not a mime']);
    for (const [n, line] of globs2.split('\n').entries()) {
      const type = line.startsWith('#') ? null : line.split(':')[1];
      if (type) { types.add(type); types.add(`${type.split('/')[0]}/*`); if (n % 8 === 0) types.add(type.toUpperCase()); }
    }
    for (const type of types) assert.deepEqual(mimeGlobs(type, globs2), scanned(type, globs2), type);
    if (globs2 === real) assert.ok(types.size > 100, 'the real globs2 has its types');
  }
  assert.equal(mimeGlobs('many/*', odd).length, 64, 'a family\'s globs: 64 at most');
  assert.deepEqual(mimeGlobs('image/png', odd), ['*.PNG', '*.png']);
  assert.deepEqual(mimeGlobs('noslash/undefined', odd), [], 'a type with no \'/\' is no type');
});

test('a request of 32 filters of 64 mime types each takes milliseconds, not a second', () => {
  let globs2 = null;
  try { globs2 = fs.readFileSync('/usr/share/mime/globs2', 'utf8'); } catch { /* made up below */ }
  // Not on this system: one as big (about 1,300 lines over 800 types). A line of this test's own: a text not indexed yet.
  globs2 ??= Array.from({ length: 1300 }, (_, i) => `50:family${i % 40}/type${i % 800}:*.ext${i}`).join('\n');
  globs2 += '\n# the timing test\n';
  const types = [...new Set(globs2.split('\n').filter(line => line && !line.startsWith('#')).map(line => line.split(':')[1]))];
  const filters = Array.from({ length: 32 }, (_, f) => ({
    name: `Filter ${f}`,
    mimes: Array.from({ length: 64 }, (_, m) => (m % 8 === 0 ? `${types[(f * 64 + m) % types.length].split('/')[0]}/*` : m % 8 === 1 ? `x-none/n${m}` : types[(f * 64 + m) % types.length])),
  }));
  const raw = { kind: 'open', filters };
  assert.ok(JSON.stringify(raw).length > 20000, 'as big as the requests that stalled the shell');
  // The first indexes the text (once); the rest look types up. Scanning for each took 1.3 s.
  let started = performance.now();
  const first = cleanRequest(raw, { globs2 });
  const indexing = performance.now() - started;
  started = performance.now();
  for (let n = 0; n < 5; n++) assert.deepEqual(cleanRequest(raw, { globs2 }), first);
  const each = (performance.now() - started) / 5;
  assert.equal(first.filters.length, 32);
  assert.ok(indexing < 400, `the first, globs2 indexed: ${indexing.toFixed(1)} ms`);
  assert.ok(each < 100, `each after: ${each.toFixed(1)} ms`);
});
