'use strict';
/**
 * pre-push hook for the public repo, installed by `npm run publish:prepare`
 * (scripts/release/publish-release.cjs) as .git/hooks/pre-push. Refuses the push when
 * a commit being pushed has an author or committer email that is not a
 * GitHub no-reply address (an author's already in the branch's public
 * history is fine: a contributor's), or when its message or any file in it contains a
 * term from .git/atmos-guard.json (unreleased extension names, your own
 * email, release.json "export.forbid").
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const git = (...cmd) => execFileSync('git', cmd, { encoding: 'utf8', maxBuffer: 1 << 28 });
const gitDir = git('rev-parse', '--git-dir').trim();
let guard;
try { guard = JSON.parse(fs.readFileSync(path.join(gitDir, 'atmos-guard.json'), 'utf8')); }
catch { console.error('atmos guard: .git/atmos-guard.json is missing; run npm run publish:prepare in the private repo.'); process.exit(1); }
const terms = guard.terms || [];
const ZERO = /^0+$/;
// As scripts/release/release-guard.cjs mentions(): whole words; case-insensitive but for "=Term", as it's written.
const exactly = term => term.startsWith('=');
const bare = term => (exactly(term) ? term.slice(1) : term);
const mentions = (text, term) => new RegExp(`(?<![\\p{L}\\p{N}])${bare(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, exactly(term) ? 'u' : 'iu').test(text);
const problems = [];

const input = fs.readFileSync(0, 'utf8').trim();
for (const line of input ? input.split('\n') : []) {
  const [, localSha, , remoteSha] = line.trim().split(/\s+/);
  if (!localSha || ZERO.test(localSha)) continue; // deleting a remote branch
  const range = ZERO.test(remoteSha) ? [localSha] : [localSha, `^${remoteSha}`];
  let commits = [];
  try { commits = git('rev-list', ...range).split('\n').filter(Boolean); }
  catch { commits = git('rev-list', localSha).split('\n').filter(Boolean); }
  let known = new Set();
  try { if (!ZERO.test(remoteSha)) known = new Set(git('log', '--format=%ae', remoteSha).split('\n').map(email => email.toLowerCase())); } catch { /* not fetched: none known */ }
  for (const commit of commits) {
    const [author, committer, ...message] = git('show', '-s', '--format=%ae%n%ce%n%B', commit).split('\n');
    for (const email of [author, committer]) {
      if (!/@users\.noreply\.github\.com$/i.test(email) && !(email === author && known.has(email.toLowerCase()))) problems.push(`${commit.slice(0, 7)}: email ${email} is not a GitHub no-reply address`);
    }
    const body = message.join('\n');
    for (const term of terms) if (mentions(body, term)) problems.push(`${commit.slice(0, 7)}: commit message mentions "${term}"`);
    if (!terms.length) continue;
    let found = '';
    for (const [flags, some] of [[['-i'], terms.filter(term => !exactly(term))], [[], terms.filter(exactly)]]) {
      if (!some.length) continue;
      try { found += git('grep', '-I', ...flags, '-w', '-n', '-F', ...some.flatMap(term => ['-e', bare(term)]), commit, '--'); }
      catch { /* git grep exits 1 when nothing matches */ }
    }
    for (const hit of found.split('\n').filter(Boolean).slice(0, 20)) problems.push(`${commit.slice(0, 7)}: ${hit.slice(commit.length + 1, commit.length + 161)}`);
  }
}

if (problems.length) {
  console.error('atmos guard: push refused. Not for the public repo:');
  for (const problem of [...new Set(problems)]) console.error(`  ${problem}`);
  console.error('Fix it in the private repo and run npm run publish:prepare again.');
  process.exit(1);
}
