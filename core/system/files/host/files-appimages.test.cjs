'use strict';
// files-appimages.cjs: an AppImage runs once you've said yes to that very file, and never before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createAppImages } = require('./files-appimages.cjs');

/** A type 2 AppImage's shape: a runtime header, then a squashfs's magic. */
function appImage(end = 4096) {
  const head = Buffer.alloc(end);
  head.writeUInt32BE(0x7f454c46, 0); head[4] = 2; head[5] = 1; head[6] = 1;
  head[8] = 0x41; head[9] = 0x49; head[10] = 2;
  head.writeBigUInt64LE(BigInt(end - 128), 0x28); head.writeUInt16LE(64, 0x3a); head.writeUInt16LE(2, 0x3c);
  return Buffer.concat([head, Buffer.from('hsqs'), Buffer.alloc(64)]);
}
function setup(t, { fails = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-appimages-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const app = path.join(dir, 'App.AppImage'), ran = [];
  fs.writeFileSync(app, appImage(), { mode: 0o644 });
  const spawn = (where, args, options) => {
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => { if (fails) child.emit('error', new Error('EACCES')); else { ran.push([where, args, options.cwd, options.detached]); child.emit('spawn'); } });
    return child;
  };
  const make = () => createAppImages({ fsp: fs.promises, spawn, env: {}, file: path.join(dir, 'kept.json') });
  return { dir, app, ran, make };
}

test('nothing runs before a yes, whatever its executable bit; after one it just runs, after a restart too', async t => {
  const { dir, app, ran, make } = setup(t);
  fs.chmodSync(app, 0o755);
  assert.deepEqual(await make().check(app), { trusted: false });
  await assert.rejects(make().run(app), { code: 'ENOTASKED' });
  assert.deepEqual(ran, []);
  assert.deepEqual(await make().run(app, true), { ok: true });
  assert.deepEqual(ran, [[app, [], dir, true]]);
  assert.deepEqual(await make().check(app), { trusted: true });
  await make().run(app);
  assert.equal(ran.length, 2);
});

test('a download is made executable by your yes, for you alone', async t => {
  const { app, make } = setup(t);
  await assert.rejects(make().run(app), { code: 'ENOTASKED' });
  assert.equal(fs.statSync(app).mode & 0o777, 0o644);
  await make().run(app, true);
  assert.equal(fs.statSync(app).mode & 0o777, 0o744);
  assert.deepEqual(await make().check(app), { trusted: true });
});

test('changed or replaced, it\'s asked about again', async t => {
  const { app, make } = setup(t);
  await make().run(app, true);
  fs.appendFileSync(app, 'more');
  assert.deepEqual(await make().check(app), { trusted: false });
  await assert.rejects(make().run(app), { code: 'ENOTASKED' });
  await make().run(app, true);
  fs.rmSync(app);
  fs.writeFileSync(app, appImage(8192));
  assert.deepEqual(await make().check(app), { trusted: false });
});

test('only an AppImage; one that can\'t start says so, and no yes is kept', async t => {
  const { dir, app, make } = setup(t, { fails: true });
  const script = path.join(dir, 'x.AppImage.sh');
  fs.writeFileSync(script, `#!/bin/sh\n${'#'.repeat(200)}\n`, { mode: 0o755 });
  assert.equal(await make().check(script), null);
  await assert.rejects(make().run(script, true), { code: 'ENOTPROGRAM' });
  await assert.rejects(make().run(app, true), { code: 'ENOEXEC' });
  assert.deepEqual(await make().check(app), { trusted: false });
});
