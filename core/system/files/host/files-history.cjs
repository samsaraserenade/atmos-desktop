'use strict';
/**
 * A file's git history for Atmos Files' preview (21 December 2026): the
 * commits that changed it, and its text as it was at one. Only read, ever.
 *
 *   list   the newest MOST commits that changed the file at `real`, through
 *          its renames: [{ id, when, subject, added, removed }], newest first;
 *          null when it isn't in a repository, was never committed, or git
 *          isn't installed
 *   at     { text, before }: the file at one of those commits and just before
 *          it ('' where there was none); 'HEAD' for the last commit's, alone
 *
 * A folder from anywhere can hold a repository, and a repository's own
 * settings can name programs for git to run. Choosing a file must never run
 * one: git is only asked for what it has stored (log, cat-file), never about
 * the working copy (whose filters and monitor are programs), with every
 * setting of the kind turned off, nothing fetched, and none of your
 * environment but your home (your own git settings, whose safe.directory it
 * keeps to). The page names a commit by an id this listed, nothing else.
 */
const { execFile } = require('child_process');
const path = require('path');
const { decode, MAX_BYTES } = require('./files-text.cjs');

const MOST = 300;
const TIMEOUT_MS = 8000;
const KEPT = 8; // files whose list is remembered, for `at`
const SAFE = Object.freeze([
  '--no-pager', '--literal-pathspecs', '--no-optional-locks',
  '-c', 'safe.bareRepository=explicit', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null',
  '-c', 'log.showSignature=false', '-c', 'core.commitGraph=true', '-c', 'protocol.allow=never',
]);
const LOG = Object.freeze([
  'log', '--follow', '-M', '--no-merges', `--max-count=${MOST}`, '--numstat', '-z', '--no-ext-diff', '--no-textconv', '--no-show-signature',
  '--no-color', '--encoding=UTF-8', '--format=%x01%H%x02%at%x02%s%x02',
]);
const ID = /^[0-9a-f]{40,64}$/;

/** git log's answer (LOG) as commits: [{ id, when (ms), subject, added, removed, path, from (its path before, or null: none) }]. */
function parseLog(text) {
  const commits = [];
  for (const part of text.split('\x01').slice(1)) {
    const [id, at, subject, rest = ''] = part.split('\x02');
    // "\0\nadded\tremoved\tpath\0", or for a rename "added\tremoved\t\0from\0to\0".
    const stat = /(\d+|-)\t(\d+|-)\t([^\0]*)\0(?:([^\0]+)\0([^\0]+)\0)?/.exec(rest);
    if (!ID.test(id) || !stat || stat[1] === '-') continue; // (binary then: nothing to show)
    const renamed = !stat[3];
    if (renamed && !stat[5]) continue;
    commits.push({
      id, when: Number(at) * 1000, subject: subject.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, 200),
      added: Number(stat[1]), removed: Number(stat[2]), path: renamed ? stat[5] : stat[3], from: renamed ? stat[4] : stat[3],
    });
  }
  return commits;
}

function createHistory({ git = '/usr/bin/git', home = process.env.HOME || '/', run = execFile } = {}) {
  const lists = new Map(); // real path → { commits, prefix }
  const env = { PATH: '/usr/bin:/bin', HOME: home, LC_ALL: 'C.UTF-8', GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GIT_ASKPASS: '/bin/false', GIT_SSH_COMMAND: '/bin/false' };
  /** git's answer as bytes, or null when it failed. */
  const ask = (cwd, args, maxBuffer = 4 * 1024 * 1024) => new Promise(resolve => {
    run(git, [...SAFE, ...args], { cwd, env, timeout: TIMEOUT_MS, killSignal: 'SIGKILL', maxBuffer, encoding: 'buffer', windowsHide: true }, (error, stdout) => resolve(error ? null : stdout));
  });

  async function read(real) {
    const cwd = path.dirname(real);
    // Its folder in the repository ("core/js/"), for HEAD's copy: '' at the top.
    const [prefix, log] = await Promise.all([ask(cwd, ['rev-parse', '--show-prefix']), ask(cwd, [...LOG, '--', path.basename(real)])]);
    if (!prefix || !log) return null;
    const commits = parseLog(log.toString('utf8'));
    if (!commits.length) return null;
    const found = { commits, now: prefix.toString('utf8').replace(/\n$/, '') + path.basename(real) };
    lists.delete(real);
    lists.set(real, found);
    if (lists.size > KEPT) lists.delete(lists.keys().next().value);
    return found;
  }
  /** A file at a commit, as text; '' when it wasn't there (or wasn't text, or is too big to show). */
  async function blob(real, commit, where) {
    const bytes = await ask(path.dirname(real), ['cat-file', 'blob', `${commit}:${where}`], MAX_BYTES + 1);
    return bytes && bytes.length <= MAX_BYTES ? decode(bytes)?.text ?? null : null;
  }

  return {
    async list(real) {
      const found = await read(real);
      return found && found.commits.map(({ id, when, subject, added, removed }) => ({ id, when, subject, added, removed }));
    },
    async at(real, id) {
      const found = lists.get(real) || await read(real);
      if (!found) return null;
      if (id === 'HEAD') return { text: await blob(real, 'HEAD', found.now), before: null };
      const commit = found.commits.find(item => item.id === id);
      if (!commit) return null;
      const [text, before] = await Promise.all([blob(real, commit.id, commit.path), blob(real, `${commit.id}^`, commit.from)]);
      return { text: text ?? '', before: before ?? '' };
    },
  };
}

module.exports = { createHistory, parseLog, MOST };
