'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { notGreen, notReady } = require('./ci-green.cjs');

const run = (name, conclusion, created_at = '2026-12-25T18:00:00Z') => ({ name, created_at, status: conclusion ? 'completed' : 'in_progress', conclusion });
// `runs` the commit's, `before` the branch's newest Compositor run.
const ask = (runs, before = [run('Compositor', 'success')]) => notGreen('a/b', 'c', { read: async (_repo, query) => (query.startsWith('workflows/') ? before : runs) });

test('a commit is released only once every workflow passed for it', async () => {
  assert.equal(await ask([run('Tests', 'success'), run('Compositor', 'success')]), null);
  assert.match(await ask([run('Tests', 'failure'), run('Compositor', 'success')]), /failed on GitHub: Tests \(failure\)/);
  assert.match(await ask([run('Tests', 'success'), run('Compositor', null)]), /still running on GitHub: Compositor/);
  assert.match(await ask([run('Tests', 'cancelled')]), /cancelled/);
});

test('a run made again counts, not the one before it', async () => {
  const before = '2026-12-25T17:00:00Z';
  assert.equal(await ask([run('Tests', 'success'), run('Tests', 'failure', before)]), null);
  assert.match(await ask([run('Tests', 'success', before), run('Tests', 'failure')]), /failed/);
});

test('no run, or GitHub not answering, is not a pass', async () => {
  assert.match(await ask([]), /push it first/);
  assert.match(await ask([run('Compositor', 'success')]), /push it first/);
  assert.match(await notGreen('a/b', 'c', { read: async () => { throw new Error('offline'); } }), /couldn't read.*offline/);
});

test('a compositor broken one push earlier stops a commit that has no Compositor run of its own', async () => {
  assert.match(await ask([run('Tests', 'success')], [run('Compositor', 'failure')]), /failed on GitHub: Compositor/);
  assert.match(await ask([run('Tests', 'success')], [run('Compositor', null)]), /still running on GitHub: Compositor/);
  assert.match(await ask([run('Tests', 'success')], []), /no Compositor run/);
});

test('a checkout is ready only from GitHub, with nothing uncommitted, and green at its own commit', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-ready-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: root, encoding: 'utf8' }).trim();
  const asked = [];
  const ready = (conclusion = 'success') => notReady(root, { read: async (repo, query) => { asked.push(`${repo} ${query}`); return [run('Tests', conclusion), run('Compositor', 'success')]; } });
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'a'), 'a');
  git('add', '-A'); git('commit', '-qm', 'a');
  assert.match(await ready(), /isn't a checkout of a GitHub repository/);
  git('remote', 'add', 'origin', 'https://github.com/a/b.git');
  assert.equal(await ready(), null);
  assert.ok(asked[0].startsWith(`a/b runs?head_sha=${git('rev-parse', 'HEAD')}`));
  assert.match(await ready('failure'), /failed on GitHub/);
  fs.writeFileSync(path.join(root, 'a'), 'b');
  assert.match(await ready(), /uncommitted changes/);
});
