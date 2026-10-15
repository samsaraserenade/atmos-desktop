'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createJournal, undoEntry, MAX_ENTRIES } = require('./files-journal.cjs');

// A fake disk: path -> id; trash/restore move ids in and out of a bin.
function disk(initial = {}) {
  const at = new Map(Object.entries(initial));
  const bin = new Map();
  const calls = [];
  const ops = {
    idOf: async where => (at.has(where) ? at.get(where) : null),
    rename: async (from, to) => { calls.push(['rename', from, to]); at.set(to, at.get(from)); at.delete(from); },
    trash: async where => { calls.push(['trash', where]); bin.set(`bin/${where}`, at.get(where)); at.delete(where); return {}; },
    restore: async (trash, name, original, { expectId }) => {
      calls.push(['restore', original]);
      if (!bin.has(name) || (expectId && bin.get(name) !== expectId)) throw Object.assign(new Error(), { code: 'ECHANGED' });
      if (at.has(original)) throw Object.assign(new Error(), { code: 'EEXIST' });
      at.set(original, bin.get(name));
      bin.delete(name);
    },
    mayChange: where => !where.startsWith('/etc'),
  };
  return { at, bin, calls, ops };
}

test('the journal keeps the newest MAX_ENTRIES per window, and only known kinds', () => {
  const journal = createJournal();
  const a = { key: 1 }, b = { key: 2 };
  for (let n = 0; n < MAX_ENTRIES + 5; n++) journal.record(a, { items: [{ kind: 'mkdir', to: `/h/${n}`, id: `${n}` }] });
  journal.record(a, { items: [{ kind: 'format-disk' }] });
  journal.record(b, { items: [] });
  assert.equal(journal.size(a), MAX_ENTRIES);
  assert.equal(journal.size(b), 0);
  assert.equal(journal.take(a).items[0].to, `/h/${MAX_ENTRIES + 4}`);
  assert.equal(journal.take(b), null);
  journal.forget(a);
  assert.equal(journal.peek(a), null);
});

test('undo a rename: back, only if it\'s still the same entry and its old name is free', async () => {
  const { at, ops } = disk({ '/h/new': 'id1' });
  assert.deepEqual(await undoEntry({ items: [{ kind: 'rename', from: '/h/old', to: '/h/new', id: 'id1' }] }, ops), { undone: 1, failed: [] });
  assert.equal(at.get('/h/old'), 'id1');

  const changed = disk({ '/h/new': 'other' });
  assert.deepEqual((await undoEntry({ items: [{ kind: 'rename', from: '/h/old', to: '/h/new', id: 'id1' }] }, changed.ops)).failed, [{ path: '/h/old', code: 'ECHANGED' }]);
  assert.equal(changed.at.get('/h/new'), 'other');

  const taken = disk({ '/h/new': 'id1', '/h/old': 'id2' });
  assert.deepEqual((await undoEntry({ items: [{ kind: 'rename', from: '/h/old', to: '/h/new', id: 'id1' }] }, taken.ops)).failed, [{ path: '/h/old', code: 'EEXIST' }]);
  assert.equal(taken.at.get('/h/old'), 'id2', 'never overwritten');
});

test('undo a paste that replaced something: the copy to the Trash, then what it replaced back', async () => {
  const { at, bin, calls, ops } = disk({ '/h/a.txt': 'copy' });
  bin.set('a.txt', 'old');
  const entry = { items: [{ kind: 'copy', to: '/h/a.txt', id: 'copy', replaced: { trash: '/t', name: 'a.txt', original: '/h/a.txt', id: 'old' } }] };
  assert.deepEqual(await undoEntry(entry, ops), { undone: 2, failed: [] });
  assert.deepEqual(calls.map(call => call[0]), ['trash', 'restore']);
  assert.equal(at.get('/h/a.txt'), 'old');
});

test('undo a move to another drive: the original back from the Trash, then the copy to the Trash', async () => {
  const { at, bin, calls, ops } = disk({ '/d/x': 'copyid' });
  bin.set('x', 'origid');
  const entry = { items: [{ kind: 'move-across', from: '/h/x', to: '/d/x', id: 'copyid', trashed: { trash: '/t', name: 'x', original: '/h/x', id: 'origid' } }] };
  assert.deepEqual(await undoEntry(entry, ops), { undone: 1, failed: [] });
  assert.deepEqual(calls, [['restore', '/h/x'], ['trash', '/d/x']]);
  assert.equal(at.get('/h/x'), 'origid');

  // The original's place taken meanwhile: nothing changes, the copy stays.
  const blocked = disk({ '/d/x': 'copyid', '/h/x': 'someone-else' });
  blocked.bin.set('x', 'origid');
  assert.equal((await undoEntry(entry, blocked.ops)).failed[0].code, 'EEXIST');
  assert.equal(blocked.at.get('/d/x'), 'copyid');
});

test('undo goes newest first, and one failure doesn\'t stop the rest', async () => {
  const { at, ops } = disk({ '/h/b2': 'b', '/h/c2': 'c' });
  const entry = { items: [
    { kind: 'move', from: '/h/a', to: '/h/a2', id: 'a' },   // gone meanwhile
    { kind: 'move', from: '/h/b', to: '/h/b2', id: 'b' },
    { kind: 'move', from: '/etc/c', to: '/h/c2', id: 'c' }, // back where Files doesn't write
  ] };
  const result = await undoEntry(entry, ops);
  assert.equal(result.undone, 2);
  assert.deepEqual(result.failed, [{ path: '/h/a', code: 'ECHANGED' }]);
  assert.equal(at.get('/h/b'), 'b');
});
