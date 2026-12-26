'use strict';
/**
 * Whether GitHub's own tests passed for a commit: what pack-extensions.cjs
 * and build-package.sh ask before they make a release, so none goes out on a
 * failing run (2.0.24 did). The newest run of each workflow counts; Tests has
 * to be among them. Compositor runs only when its files change, so where this
 * commit has none, the branch's newest has to have passed: a compositor broken
 * one push earlier still stops it.
 *
 *   node scripts/release/ci-green.cjs [<checkout>]   exits 1, saying why, if not
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

/** "owner/name" of the checkout's origin when it's on GitHub, else null. */
function githubRepo(root) {
  const { status, stdout } = spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8' });
  if (status !== 0) return null;
  return /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(stdout.trim())?.[1] || null;
}

async function runsFor(repo, query) {
  const response = await fetch(`https://api.github.com/repos/${repo}/actions/${query}`,
    { headers: { accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  return (await response.json()).workflow_runs || [];
}

/** Why `commit` can't be released yet, in a few words, or null when every run passed. */
async function notGreen(repo, commit, { read = runsFor } = {}) {
  let runs;
  try {
    runs = await read(repo, `runs?head_sha=${commit}&per_page=100`);
    if (!runs.some(run => run.name === 'Compositor')) {
      const last = await read(repo, 'workflows/compositor.yml/runs?branch=desktop&event=push&per_page=1');
      if (!last.length) return 'GitHub has no Compositor run for the desktop branch';
      runs = [...runs, ...last];
    }
  } catch (error) { return `couldn't read GitHub's test runs (${error.message})`; }
  const newest = new Map();
  for (const run of runs) {
    const seen = newest.get(run.name);
    if (!seen || Date.parse(run.created_at) > Date.parse(seen.created_at)) newest.set(run.name, run);
  }
  if (!newest.has('Tests')) return 'GitHub has no Tests run for it: push it first';
  const waiting = [...newest.values()].filter(run => run.status !== 'completed').map(run => run.name);
  const failed = [...newest.values()].filter(run => run.status === 'completed' && run.conclusion !== 'success').map(run => `${run.name} (${run.conclusion})`);
  if (failed.length) return `failed on GitHub: ${failed.join(', ')}`;
  if (waiting.length) return `still running on GitHub: ${waiting.join(', ')}`;
  return null;
}

/** Why the checkout at `root` can't be released as it is, or null: committed, pushed to GitHub and green there. */
async function notReady(root, options) {
  const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  const head = git(['rev-parse', 'HEAD']);
  const repo = githubRepo(root);
  if (head.status !== 0 || !repo) return `${root} isn't a checkout of a GitHub repository`;
  if (git(['status', '--porcelain']).stdout.trim()) return `${root} has uncommitted changes`;
  const commit = head.stdout.trim();
  const reason = await notGreen(repo, commit, options);
  return reason && `${commit.slice(0, 8)}: ${reason}`;
}

module.exports = { githubRepo, notGreen, notReady };

if (require.main === module) {
  notReady(path.resolve(process.argv[2] || path.join(__dirname, '../..'))).then(reason => {
    if (reason) console.error(`not ready to release: ${reason}`);
    else console.log("GitHub's tests passed for it");
    process.exitCode = reason ? 1 : 0;
  });
}
