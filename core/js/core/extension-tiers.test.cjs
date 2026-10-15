'use strict';
// Who may declare "opens" and be handed files opened in Atmos Files: every
// gate that decides it asks one rule (core/js/sdk/extension-tiers.mjs), so
// they give the same answer for every tier. Official is every tier Atmos
// vouches for, system included; a community (third-party) extension, or a
// tier nobody knows, never. Before (the review of 10 Oct 2026) the
// hand-over refused system extensions while the bridge and trust let them
// declare "opens": one would have been told yes and never handed a file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { normalizePermissions } = require('./extension-permissions.cjs');
const { communityProblem, officialOnlyAsked } = require('./extension-trust.cjs');
const { createHandover } = require('./files-handover.cjs');
const { TIERS: CATALOG_TIERS } = require('./extension-catalog.cjs');
const rule = require('../sdk/extension-tiers.mjs');

const sdk = path.join(__dirname, '..', 'sdk');
const OPENS = { opens: ['audio/*'] };
// The catalog's tiers, and what no extension should have but a gate might be handed.
const ASKED = [...CATALOG_TIERS, undefined, null, '', 'community', 'System', 'first party', 'developer'];

async function loadBridge(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-tiers-bridge-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.mkdirSync(path.join(dir, 'core'));
  fs.mkdirSync(path.join(dir, 'sdk'));
  for (const file of ['extension-bridge.js', 'command-list.js']) fs.copyFileSync(path.join(__dirname, file), path.join(dir, 'core', file));
  fs.copyFileSync(path.join(sdk, 'extension-tiers.mjs'), path.join(dir, 'sdk', 'extension-tiers.mjs'));
  return import(pathToFileURL(path.join(dir, 'core', 'extension-bridge.js')).href);
}

/** Each gate's answer for an extension of `tier` that declares "opens": true = may. */
async function gates(tier, { createExtensionBridge, createFakeAtmos }) {
  // The hand-over (files-handover.cjs): is it ever an opener of audio?
  const handover = createHandover({
    entries: () => [{ kind: 'plugin', id: 'player', tier, manifest: { permissions: OPENS } }],
    isEnabled: () => true, isActive: () => true, setEnabled() {}, host: null, deliver: async () => ({ handled: true }), checkAudio: async () => ({ files: [], skipped: {}, firstOk: false }),
  });
  const handed = handover.openersOf('audio/flac').length === 1;
  // Its frame asking for files (extension-bridge.js, atmos.files.onOpen).
  const posted = [];
  const bridge = createExtensionBridge({
    extension: { id: 'player', kind: 'plugin', tier, permissions: OPENS },
    surface: { type: 'boot' }, post: message => posted.push(message),
    deps: { services: new Map(), files: { handleOpen() {} } },
  });
  await bridge.receive({ id: 1, method: 'files.onOpen', args: [] });
  const bridged = posted.find(message => message.reply === 1)?.error === undefined;
  // Trust: what a manifest of that tier may not ask for (extension-trust.cjs).
  const trusted = !officialOnlyAsked(normalizePermissions(OPENS), tier).includes('opens');
  // The fake Atmos extensions test against (SDK testing/fake-atmos.mjs): its frame takes files, then is handed one.
  const fake = createFakeAtmos({ extension: { id: 'player', tier }, permissions: OPENS });
  fake.files.onOpen(() => true);
  const faked = await fake.fake.openFiles([{ path: '/m/a.flac', type: 'audio/flac' }]).then(() => true, () => false);
  return { handed, bridged, trusted, faked };
}

test('every "opens" gate gives the same answer for every tier: official (system, first-party) yes, anything else no', async t => {
  const { createExtensionBridge } = await loadBridge(t);
  const { createFakeAtmos } = await import(pathToFileURL(path.join(sdk, 'testing', 'fake-atmos.mjs')).href);
  const errors = console.error;
  console.error = () => {}; // the fake SDK logs a refused onOpen, as the real one does
  t.after(() => { console.error = errors; });
  for (const tier of ASKED) {
    const may = rule.mayOpenFiles(tier);
    const answers = await gates(tier, { createExtensionBridge, createFakeAtmos });
    assert.deepEqual(answers, { handed: may, bridged: may, trusted: may, faked: may }, `tier ${JSON.stringify(tier)}`);
  }
});

test('the rule: the catalog\'s tiers, every one Atmos vouches for official, system included', () => {
  assert.deepEqual([...rule.TIERS], [...CATALOG_TIERS]);
  assert.deepEqual(CATALOG_TIERS.filter(rule.mayOpenFiles), ['system', 'first-party']);
  assert.deepEqual(CATALOG_TIERS.filter(rule.isOfficial), ['system', 'first-party']);
  for (const tier of [undefined, null, '', 'community', 'System']) assert.equal(rule.mayOpenFiles(tier), false, String(tier));
  // A community extension declaring "opens" can't be approved (as before), and one that doesn't declare it can.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-tiers-trust-'));
  assert.match(communityProblem({ manifest: { permissions: OPENS }, dir }), /\(opens\) only official, signed extensions can have/);
  assert.equal(communityProblem({ manifest: { permissions: {} }, dir }), null);
});

test('Q22: who Core marks "Community": every extension it doesn\'t vouch for; nothing without a tier (Core\'s own, another program\'s window)', () => {
  assert.deepEqual(CATALOG_TIERS.filter(rule.isCommunity), ['third-party']);
  for (const tier of [undefined, null, '', 42, {}]) assert.equal(rule.isCommunity(tier), false, String(tier));
  // A tier nobody knows isn't official, so it's marked: never passed off as Atmos's.
  for (const tier of ['community', 'System', 'first party']) assert.equal(rule.isCommunity(tier), true, tier);
  for (const tier of ASKED) if (typeof tier === 'string' && tier) assert.equal(rule.isCommunity(tier), !rule.isOfficial(tier), tier);
});
