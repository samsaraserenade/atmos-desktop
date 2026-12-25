'use strict';
/**
 * linux/programs/atmos-control portfolio: run for real against made-up summary files
 * in a temporary HOME (never yours), with a stand-in curl on PATH that
 * records any call, so a fetch would show.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', '..', '..', 'linux', 'programs', 'atmos-control');
const REAL_LOG = path.join(os.homedir(), '.local', 'state', 'atmos', 'session.log');
// The live session writes this log while the tests run: what was added since must hold nothing of theirs.
const sizeOf = file => { try { return fs.statSync(file).size; } catch { return null; } };
const realLogBefore = sizeOf(REAL_LOG);
const addedToRealLog = () => {
  if (realLogBefore === null) return sizeOf(REAL_LOG) === null ? '' : fs.readFileSync(REAL_LOG, 'utf8');
  const fd = fs.openSync(REAL_LOG, 'r');
  try {
    const length = Math.max(0, fs.fstatSync(fd).size - realLogBefore);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, realLogBefore);
    return buffer.toString('utf8');
  } finally { fs.closeSync(fd); }
};

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-portfolio-'));
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/bash\necho called >> "$HOME/curl.log"\n', { mode: 0o755 });
  const env = {
    HOME: home, PATH: `${bin}:/usr/bin:/bin`,
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'), XDG_RUNTIME_DIR: path.join(root, 'run'),
  };
  const atmos = path.join(env.XDG_CONFIG_HOME, 'atmos');
  const file = path.join(atmos, 'finance', 'portfolio-summary.json');
  const t = {
    env, file, hide: path.join(atmos, 'hide-balance'),
    put(text) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); },
    summary(valueUsd, change24hPct, ageMs = 60_000) { t.put(`${JSON.stringify({ valueUsd, change24hPct, updatedAt: Date.now() - ageMs })}\n`); },
    run(args = [], extra = {}) {
      const r = spawnSync('bash', [SCRIPT, 'portfolio', ...args], { env: { ...env, ...extra }, encoding: 'utf8', timeout: 10000 });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    },
    done() {
      assert.equal(fs.existsSync(path.join(home, 'curl.log')), false, 'nothing fetched');
      assert.equal(fs.existsSync(env.XDG_STATE_HOME), false, 'nothing logged');
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
  return t;
}

test('a fresh summary: one line, whole dollars with separators, the change to a tenth', () => {
  const t = setup();
  try {
    for (const [value, change, line] of [
      [12345.67, 1.23, '$12,346 (+1.2%)\n'],
      [1234567.49, -12.35, '$1,234,567 (-12.4%)\n'],
      [999.5, 0.04, '$1,000 (+0.0%)\n'],
      [0, null, '$0\n'],
      [0.4, -0.04, '$0 (+0.0%)\n'],
      [-1234.5, -3.06, '-$1,235 (-3.1%)\n'],
      [-0.4, 5, '$0 (+5.0%)\n'],
      [12, 1500.04, '$12 (+1500.0%)\n'],
      [123456789012345.5, null, '$123,456,789,012,346\n'],
    ]) {
      t.summary(value, change);
      assert.deepEqual(t.run(), { status: 0, stdout: line, stderr: '' }, `${value}, ${change}`);
    }
    // As main.cjs writes it, and with no trailing newline.
    const now = Date.now();
    t.put(`{"valueUsd":0099.50,"change24hPct":-0.05,"updatedAt":${now}}`);
    assert.equal(t.run().stdout, '$100 (-0.1%)\n');
  } finally { t.done(); }
});

test('missing, stale, from the future, or not exactly the summary: nothing printed, exit 1', () => {
  const t = setup();
  try {
    assert.deepEqual(t.run(), { status: 1, stdout: '', stderr: '' }, 'no file');
    t.summary(100, 1, 16 * 60_000);
    assert.deepEqual(t.run(), { status: 1, stdout: '', stderr: '' }, 'older than 15 minutes');
    t.summary(100, 1, 14 * 60_000);
    assert.equal(t.run().status, 0, '14 minutes is fine');
    t.summary(100, 1, -5 * 60_000);
    assert.equal(t.run().status, 1, 'five minutes ahead');
    const now = Date.now();
    const bad = [
      '', 'null', '{}', 'not json', `{"valueUsd":1e21,"change24hPct":1,"updatedAt":${now}}`,
      `{"valueUsd":1E3,"change24hPct":1,"updatedAt":${now}}`, `{"valueUsd":NaN,"change24hPct":1,"updatedAt":${now}}`,
      `{"valueUsd":Infinity,"change24hPct":1,"updatedAt":${now}}`, `{"valueUsd":-Infinity,"change24hPct":1,"updatedAt":${now}}`,
      `{"valueUsd":"12","change24hPct":1,"updatedAt":${now}}`, `{"valueUsd":12,"change24hPct":"1","updatedAt":${now}}`,
      `{"valueUsd":12,"change24hPct":nan,"updatedAt":${now}}`, `{"valueUsd":+12,"change24hPct":1,"updatedAt":${now}}`,
      `{"valueUsd":.5,"change24hPct":1,"updatedAt":${now}}`, `{"valueUsd":5.,"change24hPct":1,"updatedAt":${now}}`,
      `{"valueUsd":0x10,"change24hPct":1,"updatedAt":${now}}`, `{"valueUsd":12,"change24hPct":1,"updatedAt":${now}.5}`,
      `{"valueUsd":12,"change24hPct":1,"updatedAt":-${now}}`, `{"valueUsd":12,"updatedAt":${now}}`,
      `{"change24hPct":1,"valueUsd":12,"updatedAt":${now}}`, `{"valueUsd":12,"change24hPct":1,"updatedAt":${now},"wallet":"0xabc"}`,
      `{"valueUsd": 12,"change24hPct":1,"updatedAt":${now}}`, `{"valueUsd":12,"change24hPct":1,"updatedAt":${now}}junk`,
      `{"valueUsd":12,"change24hPct":1,"updatedAt":${now}}\n{"valueUsd":13}`, `{"valueUsd":$(id),"change24hPct":1,"updatedAt":${now}}`,
      `{"valueUsd":1234567890123456,"change24hPct":1,"updatedAt":${now}}`, `{"valueUsd":12,"change24hPct":1,"updatedAt":${now}${' '.repeat(600)}}`,
    ];
    for (const text of bad) {
      t.put(text);
      assert.deepEqual(t.run(), { status: 1, stdout: '', stderr: '' }, text.slice(0, 90));
    }
    fs.rmSync(t.file);
    fs.mkdirSync(t.file);
    assert.equal(t.run().status, 1, 'a folder in its place');
  } finally { t.done(); }
});

test('the file itself is never printed', () => {
  const t = setup();
  try {
    t.summary(4242.42, 4.2);
    const r = t.run();
    assert.doesNotMatch(r.stdout + r.stderr, /valueUsd|updatedAt|4242\.42|\{/);
  } finally { t.done(); }
});

test('hidden by the hide-balance file (touch or hide), ATMOS_HIDE_BALANCE=1, and shown again', () => {
  const t = setup();
  try {
    t.summary(500, 1);
    assert.equal(t.run().stdout, '$500 (+1.0%)\n');

    fs.writeFileSync(t.hide, ''); // touch
    assert.deepEqual(t.run(), { status: 1, stdout: '', stderr: '' });
    fs.rmSync(t.hide); // rm
    assert.equal(t.run().status, 0);

    const hidden = t.run(['hide']);
    assert.equal(hidden.status, 0);
    assert.match(hidden.stdout, /hidden/);
    assert.doesNotMatch(hidden.stdout, /500/);
    assert.ok(fs.existsSync(t.hide));
    assert.equal(t.run().status, 1);
    assert.equal(t.run(['hide']).status, 0, 'hiding twice is fine');
    const shown = t.run(['show']);
    assert.equal(shown.status, 0);
    assert.equal(fs.existsSync(t.hide), false);
    assert.equal(t.run().stdout, '$500 (+1.0%)\n');
    assert.equal(t.run(['show']).status, 0, 'showing twice is fine');

    assert.deepEqual(t.run([], { ATMOS_HIDE_BALANCE: '1' }), { status: 1, stdout: '', stderr: '' });
    assert.equal(t.run([], { ATMOS_HIDE_BALANCE: '0' }).status, 0);
    assert.match(t.run(['show'], { ATMOS_HIDE_BALANCE: '1' }).stdout, /ATMOS_HIDE_BALANCE=1 still hides it/);

    fs.symlinkSync('/nonexistent', t.hide);
    assert.equal(t.run().status, 1, 'even a dangling link hides it');
    fs.rmSync(t.hide);
    fs.mkdirSync(t.hide);
    assert.equal(t.run().status, 1, 'so does a folder');
    fs.rmdirSync(t.hide);

    assert.deepEqual(t.run(['bogus']), { status: 2, stdout: '', stderr: 'usage: atmos-control portfolio [hide|show]\n' });
  } finally { t.done(); }
});

test('hide works with no Atmos folder yet; the hide file is the only thing written', () => {
  const t = setup();
  try {
    assert.equal(t.run(['hide']).status, 0);
    const atmos = path.dirname(t.hide);
    assert.deepEqual(fs.readdirSync(atmos), ['hide-balance']);
    assert.equal(fs.statSync(t.hide).size, 0);
  } finally { t.done(); }
});

test('nothing of these tests reaches the real session.log', () => {
  assert.doesNotMatch(addedToRealLog(), /valueUsd|portfolio-summary|hide-balance|atmos-portfolio-|\$[0-9]/);
});
