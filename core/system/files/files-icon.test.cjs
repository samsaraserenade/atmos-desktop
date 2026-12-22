'use strict';
// Atmos Files' icon is defined once (files-icon.mjs) and imported where it's
// drawn: the main process's panel list (main.js, by require), the panel and
// window (files-panel.js) and Settings (settings-menu.js). The review of
// 10 Oct 2026 found it pasted into all three.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const coreDir = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(coreDir, rel), 'utf8');

test('one folder icon: the main process requires it, the pages import it, the same', async () => {
  const required = require('./files-icon.mjs').FILES_ICON;
  const imported = (await import(pathToFileURL(path.join(__dirname, 'files-icon.mjs')).href)).FILES_ICON;
  assert.equal(required, imported);
  assert.match(required, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*(?:fill|stroke)="currentColor"[^>]*>.*<\/svg>$/, 'drawn in the text colour; a data URL needs the xmlns');
  // (Tested without assert.match, which would print the whole of main.js on a failure.)
  assert.ok(read('main.js').includes("require('./system/files/files-icon.mjs')"), 'main.js requires it');
  assert.ok(read('system/files/files-panel.js').includes("import { FILES_ICON } from './files-icon.mjs';"), 'files-panel.js imports it');
  assert.ok(read('js/core/settings-menu.js').includes("import { FILES_ICON } from '../../system/files/files-icon.mjs';"), 'settings-menu.js imports it');
});

test('no copy of it anywhere else in Core', () => {
  const outline = required => required.match(/<path d="([^"]+)"/)[1];
  const mark = outline(require('./files-icon.mjs').FILES_ICON);
  const found = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!['vendor', 'node_modules', 'xterm'].includes(entry.name)) walk(full); continue; }
      if (/\.(c?js|mjs|html|css)$/.test(entry.name) && !entry.name.endsWith('.test.cjs') && fs.readFileSync(full, 'utf8').includes(mark)) found.push(path.relative(coreDir, full));
    }
  };
  walk(coreDir);
  assert.deepEqual(found, ['system/files/files-icon.mjs']);
});

test('every separate program main.js and files-main.cjs start is there', () => {
  const found = [['main.js', []], ['system/files/host/files-main.cjs', ['system', 'files', 'host']]].flatMap(([file, dir]) =>
    [...read(file).matchAll(/(?:utilityProcess\.fork|new Worker)\(path\.join\(__dirname, ((?:'[^']+'(?:, )?)+)\)/g)].map(match => [...dir, ...[...match[1].matchAll(/'([^']+)'/g)].map(part => part[1])]));
  assert.ok(found.length >= 4, String(found.length));
  for (const parts of found) assert.ok(fs.existsSync(path.join(coreDir, ...parts)), parts.join('/'));
});
