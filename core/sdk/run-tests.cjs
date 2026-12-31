#!/usr/bin/env node
'use strict';
/**
 * Runs a plugin's tests against the SDK's fake Atmos, from a repository of
 * its own (MIT, like the rest of the SDK).
 *
 *   node .atmos-sdk/run-tests.cjs [folder ...]     default: this folder
 *
 * Every *.test.cjs, *.test.mjs and *.test.js under each folder, with the fake Atmos
 * (.atmos-sdk/testing/register.mjs) loaded when the folder has one. A folder whose own
 * package.json has a "test" script (it has dependencies of its own) runs that
 * instead, after `npm ci` there.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const SKIPPED = new Set(['node_modules', 'vendor', 'backend', 'mobile-android', 'e2e', 'dist']);

function testFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED.has(entry.name) || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) testFiles(full, out);
    else if (/\.test\.(cjs|mjs|js)$/.test(entry.name)) out.push(path.relative(process.cwd(), full));
  }
  return out.sort();
}

// The tests' temporary files in one folder, gone when they end: /tmp is memory on many systems.
const own = fs.mkdtempSync(path.join(os.tmpdir(), 'at-'));
const env = { ...process.env, TMPDIR: own };
let failed = false;
const folders = process.argv.slice(2);
for (const folder of folders.length ? folders : ['.']) {
  const own = path.join(folder, 'package.json');
  const script = folder !== '.' && fs.existsSync(own) ? JSON.parse(fs.readFileSync(own, 'utf8')).scripts?.test : null;
  const result = script
    ? spawnSync('npm', ['test', '--silent'], { cwd: folder, stdio: 'inherit', env })
    : spawnSync(process.execPath, [
      '--experimental-vm-modules',
      // The fake Atmos ('atmos-sdk' imports), as `npm test` loads it in a template-made plugin.
      ...(fs.existsSync(path.join(folder, '.atmos-sdk', 'testing', 'register.mjs'))
        ? ['--import', './' + path.join(path.relative(process.cwd(), folder) || '.', '.atmos-sdk', 'testing', 'register.mjs')] : []),
      // A timer a failed test left running mustn't keep the run from ending.
      '--test-force-exit', '--test', ...testFiles(folder)], { stdio: 'inherit', env });
  if (result.status !== 0) failed = true;
}
fs.rmSync(own, { recursive: true, force: true, maxRetries: 3 });
process.exit(failed ? 1 : 0);
