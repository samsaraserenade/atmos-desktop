'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createOpenApps } = require('./open-apps.cjs');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'open-apps-'));
const files = { panel: 'files', name: 'Files' };
const gimp = { app: 'gimp.desktop', name: 'GIMP' };

test('what was open, told once to the Atmos after a crash; never after an ordinary start', () => {
  createOpenApps({ dir }).note([gimp, files, gimp]);
  const after = createOpenApps({ dir, after: 'desktop' });
  after.note([]);
  assert.deepEqual(after.before, [files, gimp], 'read before this one notes its own');
  assert.deepEqual(after.cameBack(), { desktop: true, closed: ['Files', 'GIMP'] });
  assert.equal(after.cameBack(), null);
  assert.equal(createOpenApps({ dir }).cameBack(), null);
});

test('Atmos alone crashed: only its own windows closed', () => {
  createOpenApps({ dir }).note([gimp, files]);
  const after = createOpenApps({ dir, after: 'atmos' });
  assert.deepEqual(after.before, [files]);
  assert.deepEqual(after.cameBack(), { desktop: false, closed: ['Files'] });
});

test('written only when the apps change; a broken file or no folder is nothing open', () => {
  let writes = 0;
  const open = createOpenApps({ dir, fs: { ...fs, writeFileSync: () => { writes += 1; } } });
  open.note([files, gimp]); open.note([gimp, files]);
  assert.equal(writes, 1);
  for (const text of ['', '{', '{"a":1}', '[null,{"name":"x"},{"app":5,"name":"y"}]']) {
    fs.writeFileSync(path.join(dir, 'open-apps.json'), text);
    assert.deepEqual(createOpenApps({ dir, after: 'desktop' }).cameBack().closed, []);
  }
  const none = createOpenApps({ dir: null, after: 'desktop' });
  none.note([files]);
  assert.deepEqual(none.cameBack().closed, []);
});
