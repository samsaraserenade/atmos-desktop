'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const TEXT = require('./files-text.cjs');

const page = () => import(pathToFileURL(path.join(__dirname, '..', 'text.js')).href);

test('decode: UTF-8 text (its BOM said), not binary or another encoding', () => {
  assert.deepEqual(TEXT.decode(Buffer.from('a\nb')), { text: 'a\nb', bom: false });
  assert.deepEqual(TEXT.decode(Buffer.from([0xef, 0xbb, 0xbf, 0x61])), { text: 'a', bom: true });
  assert.equal(TEXT.decode(Buffer.from([0x61, 0, 0x62])), null);
  assert.equal(TEXT.decode(Buffer.from([0xe9])), null);
  assert.deepEqual(TEXT.encode('a', { bom: true }), Buffer.from([0xef, 0xbb, 0xbf, 0x61]));
});

test('unchanged: the same size and time as read, else not', () => {
  assert.equal(TEXT.unchanged({ size: 3, mtimeMs: 5.5 }, { size: 3, mtime: 5.5 }), true);
  assert.equal(TEXT.unchanged({ size: 4, mtimeMs: 5.5 }, { size: 3, mtime: 5.5 }), false);
  assert.equal(TEXT.unchanged({ size: 3, mtimeMs: 6 }, { size: 3, mtime: 5.5 }), false);
  assert.equal(TEXT.unchanged({ size: 3, mtimeMs: 5.5 }, null), false);
});

test('the look: a file saved with its own line endings; what its bar says', async () => {
  const { fileText, lineEnding, stateLabel } = await page();
  assert.equal(fileText('a\nb\n', '\r\n'), 'a\r\nb\r\n');
  assert.equal(fileText('a\nb\n', '\n'), 'a\nb\n');
  assert.equal(fileText('a\nb\n', '\r'), 'a\rb\r');
  for (const [text, ending] of [['', '\n'], ['a', '\n'], ['a\nb', '\n'], ['a\r\nb', '\r\n'], ['a\rb\r', '\r'], ['a\nb\nc\r\n', '\n'], ['a\r\nb\r\nc\n', '\r\n']]) assert.equal(lineEnding(text), ending, JSON.stringify(text));
  assert.equal(stateLabel({ writable: false, dirty: false, saved: false }), 'Read only');
  assert.equal(stateLabel({ writable: true, dirty: true, saved: false }), 'Edited');
  assert.equal(stateLabel({ writable: true, dirty: false, saved: true }), 'Saved');
  assert.equal(stateLabel({ writable: true, dirty: false, saved: false }), '');
});
