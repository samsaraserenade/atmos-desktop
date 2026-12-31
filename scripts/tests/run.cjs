#!/usr/bin/env node
'use strict';
/**
 * `node --test`, its temporary files in one folder that goes when it ends
 * (the npm test:* scripts). Left in /tmp, which is memory on Arch, two days
 * of test runs held 3.5 GB of it (31 December).
 *
 *   node scripts/tests/run.cjs <what node --test takes>
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const own = fs.mkdtempSync(path.join(os.tmpdir(), 'at-')); // short: some tests make sockets in it, whose paths have a limit
const child = spawn(process.execPath, ['--test', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, TMPDIR: own } });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal)); // stopped: still tidied
child.on('close', code => {
  fs.rmSync(own, { recursive: true, force: true, maxRetries: 3 });
  process.exit(code ?? 1);
});
