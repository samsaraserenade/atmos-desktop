'use strict';
// Atmos Files' fast search: what a query says (files-search-query.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('./files-search-query.cjs');

const NOW = new Date(2026, 9, 11, 12, 0).getTime();
const DAY = 864e5;

test('words, phrases, excludes and globs; lower case; filters apart', () => {
  const spec = Q.parseQuery('Beach  photo "Summer 2025" -draft -"old copy" *.PNG ext:jpg,.PNG in:Pictures', { now: NOW });
  assert.deepEqual(spec.terms.map(term => [term.text, term.glob, term.phrase]), [['beach', false, false], ['photo', false, false], ['summer 2025', false, true], ['*.png', true, false]]);
  assert.deepEqual(spec.excludes.map(term => term.text), ['draft', 'old copy']);
  assert.deepEqual(spec.filters.ext, ['jpg', 'png']);
  assert.equal(spec.filters.in, 'pictures');
  assert.equal(spec.text, 'beach photo summer 2025 *.png');
  assert.deepEqual(spec.problems, []);
});

test('filters: type, size in 1024s, modified by span or day, in and project; what isn\'t understood said', () => {
  const spec = Q.parseQuery('type:images size:>10mb size:<1gb modified:<7d modified:>2026-01-01 project:atmos in:"My Files" type:spaceship size:huge', { now: NOW });
  assert.equal(spec.filters.type, 'image');
  assert.deepEqual(spec.filters.size, [{ op: '>', bytes: 10 * 1024 ** 2 }, { op: '<', bytes: 1024 ** 3 }]);
  assert.deepEqual(spec.filters.modified, [{ after: NOW - 7 * DAY }, { after: new Date(2026, 0, 1).getTime() }]);
  assert.equal(spec.filters.project, 'atmos');
  assert.equal(spec.filters.in, 'my files');
  assert.deepEqual(spec.problems, ['type:spaceship', 'size:huge']);
  assert.deepEqual(Q.parseQuery('modified:>2w', { now: NOW }).filters.modified, [{ before: NOW - 14 * DAY }]);
  assert.deepEqual(Q.parseQuery('modified:<2026-03-01', { now: NOW }).filters.modified, [{ before: new Date(2026, 2, 1).getTime() }]);
  assert.equal(Q.parseQuery('type:folder').filters.type, 'folder');
  assert.equal(Q.parseQuery('notafilter:x').terms[0].text, 'notafilter:x', 'an unknown key is a word');
});

test('limits: too long, control characters, too many words', () => {
  assert.throws(() => Q.parseQuery('x'.repeat(201)), { code: 'EINVAL' });
  assert.throws(() => Q.parseQuery('a\u0000b'), { code: 'EINVAL' });
  assert.throws(() => Q.parseQuery('a\nb'), { code: 'EINVAL' });
  assert.throws(() => Q.parseQuery(Array(17).fill('w').join(' ')), { code: 'EINVAL' });
  assert.throws(() => Q.parseQuery('\ud800'), { code: 'EINVAL' });
  assert.throws(() => Q.parseQuery(42), { code: 'EINVAL' });
});

test('globs: the whole name, * and ?, nothing else special', () => {
  const png = Q.globMatcher('*.png');
  assert.ok(png('a.png') && png('.png') && !png('a.png.txt'));
  const img = Q.globMatcher('img_????.jpg');
  assert.ok(img('img_0042.jpg') && !img('img_042.jpg'));
  assert.ok(Q.globMatcher('a*b*c')('a-x-b-y-c') && !Q.globMatcher('a*b*c')('a-c-b'));
  assert.ok(Q.globMatcher('[x].txt')('[x].txt') && !Q.globMatcher('[x].txt')('x.txt'), 'brackets are plain');
  assert.equal(Q.anchorOf(Q.parseQuery('*.png')), '.png');
  assert.equal(Q.anchorOf(Q.parseQuery('ab longer')), 'longer');
  assert.equal(Q.anchorOf(Q.parseQuery('ext:png')), '');
});

test('tiers: the whole name, its start, word starts, a part; excludes; camelCase starts a word', () => {
  const access = (query, name, original) => Q.tierOf(Q.parseQuery(query), name, original);
  assert.equal(access('report', 'report'), 0);
  assert.equal(access('report', 'report-2026.pdf'), 1);
  assert.equal(access('2026 report', 'report-2026.pdf'), 2, 'any order; each at a word start');
  assert.equal(access('port', 'report.pdf'), 3);
  assert.equal(access('beach', 'summerbeach.jpg'), 3);
  assert.equal(access('beach', 'summerbeach.jpg', 'SummerBeach.jpg'), 2, 'a capital starts a word');
  assert.equal(access('report -draft', 'report-draft.pdf'), -1);
  assert.equal(access('report', 'notes.txt'), -1);
  assert.equal(access('*.pdf', 'report.pdf'), 1);
  assert.equal(access('"summer 2025"', 'photos summer 2025.zip'), 2);
  assert.deepEqual(Q.rangesOf(Q.parseQuery('rep 2026'), 'report-2026.pdf'), [[0, 3], [7, 11]]);
  assert.deepEqual(Q.rangesOf(Q.parseQuery('repo report'), 'report.pdf'), [[0, 6]], 'overlaps merged');
});
