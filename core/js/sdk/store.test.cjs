'use strict';
// js/sdk/store.cjs: extension.json's store fields, the index's "store" block, and what's refused.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readStoreManifest, storeForIndex, readIndexStore, mediaType } = require('./store.cjs');

test('store fields are read, checked and kept inside the extension', () => {
  const { fields, problems } = readStoreManifest({
    banner: 'store/banner.webp', screenshots: ['store/1.png', 'store/2.jpg'], about: '  Two\n\nparagraphs  ',
    links: { website: 'https://example.com', source: 'https://github.com/a/b' },
    contributes: { panel: { icon: 'icon.svg' } },
  });
  assert.deepEqual(problems, []);
  assert.equal(fields.banner, 'store/banner.webp');
  assert.equal(fields.icon, 'icon.svg', 'the panel\'s icon when there is no "icon"');
  assert.deepEqual(fields.screenshots, ['store/1.png', 'store/2.jpg']);
  assert.equal(fields.about, 'Two\n\nparagraphs');
  assert.deepEqual(Object.keys(fields.links), ['website', 'source']);

  const bad = readStoreManifest({ banner: '../x.png', icon: 'icon.exe', screenshots: 'a.png', links: { website: 'http://x.com', myspace: 'https://m.com' }, about: 3 });
  assert.equal(bad.fields.banner, null);
  assert.equal(bad.fields.icon, null);
  assert.equal(bad.problems.length, 6, bad.problems.join(' | '));
  assert.equal(readStoreManifest({ banner: 'b.svg' }).fields.banner, null, 'a banner may not be an SVG');
});

test('a packer copies the pictures out and an index reads them back', () => {
  const files = new Map([['extension.json', Buffer.from('{}')], ['b.webp', Buffer.alloc(10, 1)], ['s1.png', Buffer.alloc(20, 2)]]);
  const written = new Map();
  const store = storeForIndex({ banner: 'b.webp', screenshots: ['s1.png'], links: { x: 'https://x.com/a' } }, files, 'demo-1.0.0', (name, data) => written.set(name, data));
  assert.deepEqual([...written.keys()], ['demo-1.0.0.banner.webp', 'demo-1.0.0.screenshot-1.png']);
  assert.equal(store.banner.size, 10);
  assert.match(store.banner.sha256, /^[0-9a-f]{64}$/);
  const read = readIndexStore(JSON.parse(JSON.stringify(store)));
  assert.deepEqual(read, store);
  assert.equal(storeForIndex({ displayName: 'Nothing' }, files, 'demo-1.0.0', () => assert.fail('nothing to write')), null);
  assert.throws(() => storeForIndex({ banner: 'missing.png' }, files, 'demo-1.0.0', () => {}), /isn't in the package/);
  assert.throws(() => storeForIndex({ banner: 'b.webp' }, new Map([['b.webp', Buffer.alloc(1024 * 1024 + 1)]]), 'd-1.0.0', () => {}), /1024 KB at most/);
});

test('an index\'s store block is checked: bad entries are dropped, not trusted', () => {
  const hash = 'a'.repeat(64);
  const read = readIndexStore({
    banner: { file: '../evil.png', size: 10, sha256: hash },
    icon: { file: 'demo.icon.svg', size: 10, sha256: hash },
    screenshots: [{ file: 'demo.s.png', size: 3 * 1024 * 1024, sha256: hash }, { file: 'demo.s2.png', size: 5, sha256: hash }],
    about: 'Hi', links: { website: 'javascript:alert(1)', docs: 'https://docs.example' },
  });
  assert.equal(read.banner, undefined);
  assert.equal(read.icon.file, 'demo.icon.svg');
  assert.deepEqual(read.screenshots.map(item => item.file), ['demo.s2.png'], 'one over the limit is dropped');
  assert.deepEqual(read.links, { docs: 'https://docs.example/' });
  assert.equal(readIndexStore('nope'), null);
  assert.equal(mediaType('a.svg', 'banner'), null);
  assert.equal(mediaType('a.svg', 'icon'), 'image/svg+xml');
});
