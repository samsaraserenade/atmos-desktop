'use strict';
// Small JSON files in user data (json-files.cjs): fsynced, never torn, set aside rather than lost, backups only where asked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readJson, writeJson } = require('./json-files.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const folder = () => tempDir(path.join(os.tmpdir(), 'atmos-json-files-'));
const leftovers = dir => fs.readdirSync(dir).filter(name => name.endsWith('.tmp'));

test('written and read back; no temporary file left; a missing file is the fallback, quietly', () => {
  const dir = folder();
  const file = path.join(dir, 'a', 'x.json');
  const warned = [];
  assert.equal(readJson(file, 'none', { warn: line => warned.push(line) }), 'none');
  writeJson(file, { n: 1 });
  writeJson(file, { n: 2 });
  assert.deepEqual(readJson(file, null), { n: 2 });
  assert.deepEqual(leftovers(path.dirname(file)), []);
  assert.equal(fs.existsSync(`${file}.bak`), false, 'no backup unless asked');
  assert.deepEqual(warned, []);
  assert.equal(fs.statSync(file).mode & 0o077, 0, 'yours alone');
});

test('a torn file without a backup: said once, the default used, and set aside (not lost) at the next write', () => {
  const dir = folder();
  const file = path.join(dir, 'approvals.json');
  fs.writeFileSync(file, '{"plugin:x": {"approv');
  const warned = [];
  assert.deepEqual(readJson(file, {}, { warn: line => warned.push(line) }), {});
  assert.deepEqual(readJson(file, {}, { warn: line => warned.push(line) }), {});
  assert.equal(warned.length, 1);
  assert.match(warned[0], /approvals\.json can't be read .*using the default/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"plugin:x": {"approv', 'left where it is until written');
  writeJson(file, { fresh: true });
  assert.deepEqual(readJson(file, null), { fresh: true });
  const aside = fs.readdirSync(dir).filter(name => name.startsWith('approvals.json.bad-'));
  assert.equal(aside.length, 1);
  assert.equal(fs.readFileSync(path.join(dir, aside[0]), 'utf8'), '{"plugin:x": {"approv');
});

test('with a backup: a torn file comes back as it was one write ago, the torn one kept aside', () => {
  const dir = folder();
  const file = path.join(dir, 'extension-index-seen.json');
  writeJson(file, { sources: { a: '2026-10-01' } }, { backup: true });
  writeJson(file, { sources: { a: '2026-10-20' } }, { backup: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), { sources: { a: '2026-10-01' } });
  fs.writeFileSync(file, '');
  const warned = [];
  assert.deepEqual(readJson(file, null, { warn: line => warned.push(line) }), { sources: { a: '2026-10-01' } });
  assert.match(warned[0], /using the copy from before its last write/);
  assert.deepEqual(readJson(file, null), { sources: { a: '2026-10-01' } }, 'put back in its place');
  assert.equal(fs.readdirSync(dir).filter(name => name.includes('.bad-')).length, 1);
  // A backup is never a copy that wouldn't parse.
  fs.writeFileSync(file, '{');
  writeJson(file, { sources: {} }, { backup: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')), { sources: { a: '2026-10-01' } });
});

test('a package\'s file (no backup) is never moved by a read', () => {
  const dir = folder();
  const file = path.join(dir, 'index.json');
  fs.writeFileSync(file, 'not json');
  assert.equal(readJson(file, null, { warn: () => {} }), null);
  assert.deepEqual(fs.readdirSync(dir), ['index.json']);
});
