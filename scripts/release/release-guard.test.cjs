'use strict';
// The release guard (release-guard.cjs): what it refuses, and how it finds it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { forbiddenTerms, scanTree, extensionsIn, mentions } = require('./release-guard.cjs');

const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-guard-')));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test('a term is a whole word: case-insensitive, or as written for "=Term"', () => {
  assert.equal(mentions('Weather draws snow', 'weather'), true);
  assert.equal(mentions('the weathervane', 'weather'), false, 'inside a longer word');
  assert.equal(mentions('const char* weather = name;', '=Weather'), false, 'a variable, not the name');
  assert.equal(mentions('Weather, the effect', '=Weather'), true);
  assert.equal(mentions('in ~/x/atmos-weather/', 'atmos-weather'), true);
  assert.equal(mentions('a.b+c@example.com wrote', 'a.b+c@example.com'), true, 'regex characters taken as they are');
});

test('extensions in repositories of their own: refused unless export.public names them; their place and their name', (t) => {
  const root = temp();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, 'atmos');
  const extensions = path.join(root, 'atmos-extensions');
  write(path.join(extensions, 'atmos-weather', 'extension.json'), JSON.stringify({ displayName: 'Weather' }));
  write(path.join(extensions, 'atmos-secret', 'extension.json'), JSON.stringify({ displayName: 'Hush' }));
  write(path.join(extensions, 'atmos-money', 'plugins', 'finance', 'extension.json'), JSON.stringify({ displayName: 'Sable' }));
  write(path.join(extensions, 'atmos-money', 'services', 'vault', 'extension.json'), JSON.stringify({ displayName: 'Vault' }));
  assert.deepEqual(extensionsIn(extensions).map(e => e.place).sort(), ['atmos-secret', 'atmos-weather', 'plugins/finance', 'services/vault']);
  assert.deepEqual(extensionsIn(path.join(root, 'none')), [], 'no folder: none');

  write(path.join(repo, 'release.json'), JSON.stringify({ plugins: [], services: [], export: { public: ['plugins/finance', 'plugins/weather'], extensions: ['../atmos-extensions'], forbid: ['private.example'] } }));
  write(path.join(repo, 'README.md'), 'Atmos\n');
  const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', '1+someone@users.noreply.github.com');
  git('config', 'user.name', 'someone');
  git('add', '-A');
  git('commit', '-q', '-m', 'release');
  write(path.join(repo, '.release-guard.local'), '# a comment\n/home/someone\n');
  const terms = forbiddenTerms(repo, 'HEAD');
  assert.deepEqual(terms, ['/home/someone', '=Hush', '=Vault', 'atmos-secret', 'private.example', 'services/vault']);

  const out = path.join(root, 'export');
  write(path.join(out, 'a.md'), 'Weather and Sable are public. Hush is not.\n');
  write(path.join(out, 'b.cpp'), 'void hush(vault_t* vault);\n');
  write(path.join(out, 'c.txt'), 'built in /home/someone/atmos\n');
  assert.deepEqual(scanTree(out, terms).map(hit => `${hit.file}:${hit.term}`).sort(), ['a.md:=Hush', 'c.txt:/home/someone']);
});

test('the push check: a private email is refused, a contributor\'s already in the public history isn\'t', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { execFileSync, spawnSync } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-push-guard-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } }).trim();
    const NOREPLY = '1+me@users.noreply.github.com';
    const commit = (author, committer = NOREPLY) => {
      execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'x'], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir,
        GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: author, GIT_COMMITTER_NAME: 'c', GIT_COMMITTER_EMAIL: committer } });
      return git('rev-parse', 'HEAD');
    };
    git('init', '-q');
    fs.writeFileSync(path.join(dir, '.git', 'atmos-guard.json'), '{"terms":[]}');
    const push = (local, remote) => spawnSync(process.execPath, [path.join(__dirname, 'pre-push-guard.cjs')], { cwd: dir, encoding: 'utf8', input: `refs/heads/x ${local} refs/heads/x ${remote}\n` }).status;
    const none = '0'.repeat(40);
    const first = commit(NOREPLY), theirs = commit('them@example.com', 'them@example.com');
    assert.equal(push(theirs, first), 1, 'new here');
    git('reset', '-q', '--hard', theirs);
    assert.equal(push(commit('them@example.com'), theirs), 0, 'in the public history already');
    assert.equal(push(git('rev-parse', 'HEAD'), none), 1, 'a new branch: nothing is public yet');
    assert.equal(push(commit(NOREPLY, 'them@example.com'), theirs), 1, 'yours, committed with a private address');
    assert.equal(push(commit('me@example.com'), theirs), 1, 'yours');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
