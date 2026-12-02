'use strict';
/**
 * ../install.sh, the release's installer: its demonstration runs through
 * every stage with no terminal, no network and no sudo, and changes nothing.
 * (The real install needs a fresh Arch and a password: tried by hand.)
 */
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '..', 'install.sh');
const run = (...args) => spawnSync('bash', [script, ...args], { encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: '/nonexistent' } });

test('the demonstration reaches Done, plain, with the recommended answers', () => {
  const out = run('--demo', '--yes', '--plain');
  assert.strictEqual(out.status, 0, out.stderr);
  for (const text of ['1 Check', 'This computer is ready for Atmos.', "Atmos's lock screen", 'Install Firefox',
    'It never touches disks, partitions, the bootloader or your files.', 'Atmos is installed.', 'nothing was changed']) {
    assert.ok(out.stdout.includes(text), `says "${text}"`);
  }
  assert.ok(!out.stdout.includes('\x1b'), 'no escape codes when plain');
  assert.strictEqual(out.stderr, '');
  // Atmos brings its own compositor: no Hyprland from Arch to check, nothing built for it, no plain Hyprland session.
  assert.ok(out.stdout.includes("Atmos's own compositor"), 'says what comes with it');
  assert.ok(!/Hyprland|title bars built|atmos-bars/.test(out.stdout), out.stdout.match(/.*(Hyprland|title bars built|atmos-bars).*/)?.[0]);
});

test('the answers given as options are the ones planned', () => {
  const out = run('--demo', '--yes', '--plain', '--login-screen', '--browser', 'none');
  assert.strictEqual(out.status, 0, out.stderr);
  assert.ok(out.stdout.includes('starting on the login screen'));
  assert.ok(!out.stdout.includes('Install Firefox'));
});

test('an option it does not know stops it, and --help says how', () => {
  assert.strictEqual(run('--nonsense').status, 2);
  assert.strictEqual(run('--browser', 'netscape').status, 2);
  const help = run('--help');
  assert.strictEqual(help.status, 0);
  assert.ok(help.stdout.includes('--dry-run'));
});

test('every line fits an 80-column console', () => {
  const out = spawnSync('bash', [script, '--demo', '--yes', '--plain'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, COLUMNS: '80', TERM: 'linux' } });
  const long = out.stdout.split('\n').filter(line => line.length > 80);
  assert.deepStrictEqual(long, []);
});
