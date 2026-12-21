'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { createHistory, parseLog } = require('./files-history.cjs');
const load = name => import(pathToFileURL(path.join(__dirname, '..', name)).href);

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-history-')));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const env = { PATH: '/usr/bin:/bin', HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
function repo(name) {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
  const git = (...args) => execFileSync('/usr/bin/git', args, { cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '-q');
  const put = (file, text, subject) => { fs.writeFileSync(path.join(dir, file), text); if (subject) { git('add', '-A'); git('commit', '-qm', subject); } };
  return { dir, git, put };
}
const history = createHistory({ home: root });

test('a file\'s commits, newest first, through a rename; its text at each and before it', async () => {
  const { dir, git, put } = repo('plain');
  put('src/a [1].js', 'one\ntwo\nthree\nfour\n', 'First');
  put('other.txt', 'x', 'Not this file');
  git('mv', 'src/a [1].js', 'src/b é.js');
  put('src/b é.js', 'one\ntwo\nthree\nfive\nsix\n', 'Moved | "and" changed');
  put('src/b é.js', 'one\nsix\n', 'Shorter');
  const file = path.join(dir, 'src/b é.js');
  const list = await history.list(file);
  assert.deepEqual(list.map(({ subject, added, removed }) => [subject, added, removed]), [['Shorter', 0, 3], ['Moved | "and" changed', 2, 1], ['First', 4, 0]]);
  assert.ok(Math.abs(list[0].when - Date.now()) < 60000);
  assert.deepEqual(await history.at(file, list[1].id), { text: 'one\ntwo\nthree\nfive\nsix\n', before: 'one\ntwo\nthree\nfour\n' });
  assert.deepEqual(await history.at(file, list[2].id), { text: 'one\ntwo\nthree\nfour\n', before: '' });
  put('src/b é.js', 'not committed\n');
  assert.equal((await history.at(file, 'HEAD')).text, 'one\nsix\n');
  // Only what was listed: not another commit, a ref, or an option.
  for (const id of [git('rev-parse', 'HEAD~2').trim(), 'HEAD~1', '--output=/tmp/x', '']) assert.equal(await history.at(file, id), null, id);
});

test('nothing where there\'s no history: no repository, never committed, no git', async () => {
  fs.mkdirSync(path.join(root, 'bare'), { recursive: true });
  fs.writeFileSync(path.join(root, 'bare', 'a.js'), 'x');
  assert.equal(await history.list(path.join(root, 'bare', 'a.js')), null);
  const { dir, put } = repo('new');
  put('src/a.js', 'x');
  assert.equal(await history.list(path.join(dir, 'src/a.js')), null);
  put('src/b.js', 'x', 'Another');
  put('src/a2.js', 'x');
  assert.equal(await history.list(path.join(dir, 'src/a2.js')), null);
  assert.equal(await createHistory({ git: '/nowhere/git', home: root }).list(path.join(dir, 'src/b.js')), null);
});

test('a repository\'s own settings never get a program run', async () => {
  const { dir, git, put } = repo('hostile');
  const ran = path.join(root, 'ran');
  const program = path.join(root, 'program.sh');
  fs.writeFileSync(program, `#!/bin/sh\necho "$0 $*" >> ${ran}\ncat\n`, { mode: 0o755 });
  put('src/a.js', 'one\n', 'First');
  put('src/a.js', 'one\ntwo\n', 'Second');
  put('.gitattributes', '*.js diff=evil filter=evil\n', 'Attributes');
  for (const [key, value] of [['core.fsmonitor', program], ['core.pager', program], ['pager.log', program], ['diff.external', program], ['diff.evil.command', program], ['diff.evil.textconv', program],
    ['filter.evil.clean', program], ['filter.evil.smudge', program], ['filter.evil.process', program], ['log.showSignature', 'true'], ['gpg.program', program], ['core.sshCommand', program],
    ['core.askPass', program], ['credential.helper', `!${program}`], ['alias.log', `!${program}`], ['alias.cat-file', `!${program}`]]) git('config', key, value);
  fs.mkdirSync(path.join(dir, '.git/hooks'), { recursive: true });
  for (const hook of ['post-checkout', 'post-index-change', 'reference-transaction']) fs.copyFileSync(program, path.join(dir, '.git/hooks', hook));
  fs.rmSync(ran, { force: true });
  const file = path.join(dir, 'src/a.js');
  const list = await history.list(file);
  assert.deepEqual(list.map(item => item.subject), ['Second', 'First']);
  assert.equal((await history.at(file, list[0].id)).text, 'one\ntwo\n');
  assert.equal((await history.at(file, 'HEAD')).text, 'one\ntwo\n');
  assert.equal(fs.existsSync(ran), false, fs.existsSync(ran) ? fs.readFileSync(ran, 'utf8') : '');
});

test('parseLog: binary commits left out, control letters out of a subject', () => {
  const id = 'a'.repeat(40);
  assert.deepEqual(parseLog(`\x01${id}\x025\x02a\u202eb\tc\x02\0\n1\t2\tx.js\0`), [{ id, when: 5000, subject: 'a b c', added: 1, removed: 2, path: 'x.js', from: 'x.js' }]);
  assert.deepEqual(parseLog(`\x01${id}\x025\x02a\x02\0\n-\t-\tx.js\0`), []);
  assert.deepEqual(parseLog(''), []);
});

test('mergeOf: the old lines over the new ones, each with its own number', async () => {
  const { mergeOf } = await load('line-diff.js');
  const of = (a, b) => { const { text, kinds, numbers } = mergeOf(a, b); return text.split('\n').map((line, i) => `${{ '-1': '-', 0: ' ', 1: '+' }[kinds[i]]}${numbers[i]}${line}`).join(' '); };
  assert.equal(of('a\nb\nc', 'a\nb\nc'), ' 1a  2b  3c');
  assert.equal(of('a\nb\nc', 'a\nX\nY\nc'), ' 1a -2b +2X +3Y  4c');
  assert.equal(of('a\nb\nc', 'a\nc'), ' 1a -2b  2c');
  assert.equal(of('a\nb', 'a'), ' 1a -2b');
  assert.equal(of('', 'a\nb'), '+1a +2b');
  assert.equal(of('a', ''), '-1a');
  assert.equal(of('{\n}\n{\n}', '{\n}\nnew\n{\n}'), ' 1{  2} +3new  4{  5}');
});

test('mergeOf agrees with git on this file\'s own history', async t => {
  const { mergeOf } = await load('line-diff.js');
  const file = path.join(__dirname, '..', '..', '..', 'preload.js');
  const mine = createHistory();
  const list = await mine.list(file).catch(() => null);
  if (!list || list.length < 5) return t.skip('no repository here');
  for (const item of list.slice(0, 25)) {
    const { text, before } = await mine.at(file, item.id);
    const { added, removed, kinds, text: both } = mergeOf(before, text);
    const side = out => both.split('\n').filter((_, i) => kinds[i] !== out).join('\n');
    assert.ok(side(-1) === text && side(1) === before, `${item.subject}: both versions whole`);
    // The commit that made the file: "" is one empty line to us, none to git.
    assert.equal(added - removed, item.added - item.removed + (before === '' ? 1 : 0), item.subject);
    assert.ok(Math.abs(added - item.added) <= Math.max(3, item.added * 0.1), `${item.subject}: ${added} against git's ${item.added}`);
  }
});

test('the timeline\'s words and blocks', async () => {
  const { whenLabel, strengthOf, shareOf } = await load('history.js');
  const now = new Date(2026, 11, 21, 15, 0);
  assert.equal(whenLabel(new Date(2026, 11, 21, 9, 5), now), '09:05');
  assert.equal(whenLabel(new Date(2026, 10, 3, 14, 2), now), '3 Nov, 14:02');
  assert.equal(whenLabel(new Date(2025, 10, 3, 14, 2), now), '3 Nov 2025');
  assert.equal(strengthOf(0), 0);
  assert.ok(strengthOf(1) > 0.3 && strengthOf(10) > strengthOf(1) && strengthOf(50000) === 1);
  assert.deepEqual([shareOf(5, 0), shareOf(0, 5), shareOf(1, 1), shareOf(1, 99), shareOf(99, 1)], [1, 0, 0.5, 0.2, 0.8]);
});
