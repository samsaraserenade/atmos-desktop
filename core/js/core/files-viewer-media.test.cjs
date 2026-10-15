'use strict';
// Atmos Files' viewer keeps an item's media address only while its token is
// good in the main process (core/js/files/media-cache.js against
// files-media.cjs's real token store, on one clock): one gone idle, pushed
// out by the owner's cap, or failing to load is asked for again, never
// shown broken (the review of 10 Oct 2026: the viewer kept every address
// for as long as it was open).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createMediaTokens, IDLE_MS, MAX_PER_OWNER } = require('./files-media.cjs');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'files', 'media-cache.js')).href);

/** The main process's tokens and the viewer's cache on one clock; `show(key)` as the viewer does (get, then read there). */
async function setup() {
  const C = await load();
  const clock = { t: 1_000_000 };
  const now = () => clock.t;
  const store = createMediaTokens({ now });
  const owner = { key: 'files-window' };
  const asked = [];
  const cache = C.createMediaCache({ now });
  const ask = key => async () => {
    asked.push(key);
    const { token, kind } = store.mint(owner, { real: `/home/me/Pictures/${key}`, type: 'image/png' });
    return { url: `atmos-files://media/${token}`, kind, type: 'image/png' };
  };
  async function show(key) {
    const answer = await cache.get(key, ask(key));
    const served = store.use(answer.token); // the page reads it: renewed there…
    cache.renewed([key]);                   // …and here
    return { answer, served };
  }
  return { C, clock, store, owner, cache, asked, ask, show };
}

test('the viewer\'s limits are the main process\'s, and it renews well inside them', async () => {
  const C = await load();
  assert.equal(C.MEDIA_IDLE_MS, IDLE_MS);
  assert.equal(C.MEDIA_MAX, MAX_PER_OWNER);
  assert.ok(C.FRESH_MS <= IDLE_MS / 2, 'a safe margin under the idle limit');
});

test('an entry whose token expired is asked for again, not shown broken', async () => {
  const { clock, show, asked, cache } = await setup();
  const first = await show('a.png');
  assert.ok(first.served);
  // Looked at others for a while (a.png not kept: not beside what's shown), then back: the token is gone there.
  clock.t += IDLE_MS + 1;
  const again = await show('a.png');
  assert.ok(again.served, 'served: a new token');
  assert.notEqual(again.answer.token, first.answer.token);
  assert.deepEqual(asked, ['a.png', 'a.png']);
  // Within the margin it's reused; past it (still alive there) it's asked again rather than trusted near the edge.
  clock.t += 60 * 1000;
  assert.equal((await show('a.png')).answer.token, again.answer.token);
  clock.t += IDLE_MS / 2 + 1;
  const late = await show('a.png');
  assert.ok(late.served);
  assert.equal(asked.length, 3);
  assert.equal(cache.size, 1);
});

test('one kept by files:media-keep stays good however long it\'s shown; one it says it didn\'t renew is asked again', async () => {
  const { clock, show, store, owner, cache, asked } = await setup();
  const { answer } = await show('film.mp4');
  for (let minute = 0; minute < 30; minute++) {
    clock.t += 60 * 1000;
    const sent = [cache.token('film.mp4')];
    cache.kept(sent, store.keep(owner, sent));
  }
  assert.equal(cache.token('film.mp4'), answer.token, 'half an hour on one film: the same token, never asked again');
  assert.ok(store.use(answer.token));
  assert.deepEqual(asked, ['film.mp4']);
  // The computer slept: the keep finds it gone there.
  clock.t += IDLE_MS + 1;
  const sent = [cache.token('film.mp4')];
  cache.kept(sent, store.keep(owner, sent));
  assert.equal(cache.has('film.mp4'), false);
  const back = await show('film.mp4');
  assert.ok(back.served);
  assert.deepEqual(asked, ['film.mp4', 'film.mp4']);
});

test('an entry evicted by the owner\'s cap is asked for again; what the viewer holds is always good there', async () => {
  const { clock, show, store, cache, asked } = await setup();
  const keys = Array.from({ length: MAX_PER_OWNER + 6 }, (_, n) => `p${String(n).padStart(3, '0')}.jpg`);
  const firstTokens = new Map();
  for (const key of keys) {
    clock.t += 1000; // wheel-stepping through a big folder
    const { answer, served } = await show(key);
    assert.ok(served, key);
    firstTokens.set(key, answer.token);
  }
  assert.equal(store.size(), MAX_PER_OWNER);
  assert.equal(store.use(firstTokens.get('p000.jpg')), null, 'the main process let the first ones go');
  assert.ok(cache.size <= MAX_PER_OWNER);
  // Back to the first: asked again, and it loads.
  clock.t += 1000;
  const back = await show('p000.jpg');
  assert.ok(back.served);
  assert.notEqual(back.answer.token, firstTokens.get('p000.jpg'));
  assert.equal(asked.filter(key => key === 'p000.jpg').length, 2);
  // A recent one wasn't touched.
  assert.equal((await show(keys.at(-1))).answer.token, firstTokens.get(keys.at(-1)));
  // Everything still held is alive there.
  for (const key of keys) if (cache.token(key)) assert.ok(store.use(cache.token(key)), key);
});

test('an address that failed to load is dropped and asked for again; an error answer stays', async () => {
  const { show, cache, asked, ask, store, owner } = await setup();
  const { answer } = await show('a.png');
  store.release(owner); // gone there for a reason the viewer can't see
  assert.equal(store.use(answer.token), null);
  assert.equal(cache.url('a.png'), answer.url);
  cache.drop('a.png');
  assert.ok((await show('a.png')).served);
  assert.deepEqual(asked, ['a.png', 'a.png']);
  // files:media said no (not an image): kept as that, not asked over and over.
  const no = async () => { asked.push('x'); throw Object.assign(new Error('no'), { code: 'ENOTMEDIA' }); };
  assert.deepEqual(await cache.get('x', no), { error: 'ENOTMEDIA' });
  assert.deepEqual(await cache.get('x', ask('x')), { error: 'ENOTMEDIA' });
  assert.equal(asked.filter(key => key === 'x').length, 1);
});

test('Open\'s first answer is held like any other', async () => {
  const { C, clock, store, owner } = await setup();
  const now = () => clock.t;
  const cache = C.createMediaCache({ now });
  const { token } = store.mint(owner, { real: '/x.png', type: 'image/png' });
  const answer = await cache.put('x.png', { url: `atmos-files://media/${token}`, kind: 'image', type: 'image/png' });
  assert.equal(answer.token, token);
  assert.equal(cache.token('x.png'), token);
  let asked = 0;
  assert.equal((await cache.get('x.png', async () => { asked++; return {}; })).token, token);
  assert.equal(asked, 0);
});
