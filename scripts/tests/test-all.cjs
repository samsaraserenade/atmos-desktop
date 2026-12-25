#!/usr/bin/env node
'use strict';
/**
 * Every automated test in the repo, in one run (npm run test:all).
 *
 * The npm test:* scripts, linux/'s and the compositor's own (compositor/atmos-tests: C++, make and g++) included. Extensions have their own repositories, and their own
 * `npm test`. The end-to-end scripts (scripts/e2e) are not included: they need
 * Electron and a display.
 *
 *   node scripts/tests/test-all.cjs [--bail]
 *
 * Exits with 1 if any suite failed or couldn't run.
 */
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '../..');
const bail = process.argv.includes('--bail');
const results = [];

function run(name, [command, args], { cwd = repo, shell = false } = {}) {
  console.log(`\n── ${name}`);
  const result = spawnSync(command, args, { cwd, stdio: 'inherit', shell });
  const ok = result.status === 0;
  results.push({ name, ok, note: result.error ? result.error.message : null });
  if (!ok && bail) finish();
}

function finish() {
  console.log('\n── Summary');
  for (const { name, ok, note } of results) console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${note ? ` (${note})` : ''}`);
  const failed = results.filter(result => !result.ok).length;
  console.log(failed ? `\n${failed} of ${results.length} suites failed.` : `\nAll ${results.length} suites passed.`);
  process.exit(failed ? 1 : 0);
}

// Core, permissions, the build hook, the extension template and SDK kit,
// and the session's own files (linux/: the Hyprland rules, the session scripts, the package).
const packageJson = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
for (const script of ['test:core', 'test:permissions', 'test:build', 'test:sdk', 'test:linux', 'test:compositor']) {
  if (packageJson.scripts?.[script]) run(script, ['npm', ['run', '-s', script]]);
}

finish();
