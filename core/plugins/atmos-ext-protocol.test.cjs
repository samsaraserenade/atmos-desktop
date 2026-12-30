'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const frames = require('./plugin-frames.cjs');
const { createAtmosExtHandler, createFrameAccess, SDK_FILES } = require('./atmos-ext-protocol.cjs');

// Plugins on disk: a community plugin, a first-party one in the shared
// origin, an isolated first-party one, a first-party library service, and
// a community plugin that declares "webrtc".
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-ext-'));
const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
write('plugins/weather/panel.js', 'export const weather = 1;');
write('plugins/weather/styles/app.css', 'body{}');
write('plugins/weather/icon.SVG', '<svg/>');
write('plugins/weather/blob.bin', 'bytes');
write('plugins/weather/page.html', '<script>fetch("https://anywhere.example/")</script>');
write('plugins/weather/data/secret.json', '{"token":"weather"}');
write('plugins/weather/tests/a.test.js', 'x');
write('plugins/weather/.env', 'SECRET=1');
write('plugins/finance/panel.js', 'export const finance = 1;');
write('plugins/matrix/panel.js', 'export const matrix = 1;');
write('plugins/calls/page.html', '<!doctype html><script src="call.js"></script>');
write('plugins/calls/icon.svg', '<svg/>');
write('services/charting/chart.js', 'export const chart = 1;');
write('outside.txt', 'not a plugin file');
write('sdk/atmos-sdk.js', '// sdk');
write('sdk/frame.js', '// frame');
write('sdk/frame.css', '/* frame */');
write('sdk/ui.css', '/* ui */');
write('sdk/no-webrtc.js', '// no webrtc');
write('sdk/tab-drag.js', '// tab drag');
write('clear.js', '// clear');
let symlinked = true;
try { fs.symlinkSync(path.join(root, 'outside.txt'), path.join(root, 'plugins/weather/escape.js')); } catch { symlinked = false; }
try { fs.symlinkSync(path.join(root, 'plugins/finance'), path.join(root, 'plugins/weather/finance-dir')); } catch { /* no symlinks here */ }
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const ext = (kind, id, access, more = {}) => ({ kind, id, access, path: path.join(root, `${kind}s`, id), manifest: {}, ...more });
const weather = ext('plugin', 'weather', 'sandboxed', { source: 'developer' });
const finance = ext('plugin', 'finance', 'full');
const matrix = ext('plugin', 'matrix', 'full', { manifest: { isolation: 'origin' } });
const charting = ext('service', 'charting', 'full', { manifest: { library: true } });
const calls = ext('plugin', 'calls', 'sandboxed');
const trust = new Map([
  [weather, { permissions: { network: ['api.open-meteo.com'], invokes: ['service:charting'] } }],
  [finance, { permissions: { invokes: ['service:charting'] } }],
  [matrix, { permissions: {} }],
  [charting, { permissions: {} }],
  [calls, { permissions: { browser: ['webrtc'] } }],
]);

const services = { charting };
function access({ entries = [weather, finance, matrix], inactive = [] } = {}) {
  return createFrameAccess({
    framedEntries: () => { if (entries === 'boom') throw new Error('catalog unreadable'); return entries; },
    trustOf: entry => trust.get(entry) || null,
    findService: id => services[id] || null,
    isActive: entry => !inactive.includes(entry),
  });
}

function handler({ clearing = null, entries = [weather, finance, matrix, calls], inactive = [], errors = [] } = {}) {
  const rules = access({ entries, inactive });
  return createAtmosExtHandler({
    framedEntries: () => { if (entries === 'boom') throw new Error('catalog unreadable'); return entries; },
    trustOf: entry => trust.get(entry) || null,
    libraryService: rules.libraryService,
    libraryOriginsFor: rules.libraryOriginsFor,
    originMayUseLibrary: rules.originMayUseLibrary,
    storageClearing: () => clearing,
    sdkDir: path.join(root, 'sdk'),
    storageClearScript: path.join(root, 'clear.js'),
    error: (...args) => errors.push(args.join(' ')),
  });
}

async function get(url, { origin, ...options } = {}) {
  const headers = new Headers(origin ? { origin } : {});
  const response = await handler(options).handle({ url, headers });
  return { status: response.status, headers: response.headers, body: await response.text() };
}

const W = 'atmos-ext://plugin-weather';
const FP = 'atmos-ext://first-party';
const MX = 'atmos-ext://first-party-plugin-matrix';
const CL = 'atmos-ext://plugin-calls';
const GUARD = '<script src="/__atmos/no-webrtc.js"></script>';

test('the hosts are what Core gives each plugin', () => {
  assert.equal(frames.frameOrigin(weather), W);
  assert.equal(frames.frameOrigin(finance), FP);
  assert.equal(frames.frameOrigin(matrix), MX);
  assert.equal(frames.frameOrigin(charting), FP);
});

test('a plugin’s files from its own origin, typed, never sniffed', async () => {
  const js = await get(`${W}/plugins/weather/panel.js`);
  assert.equal(js.status, 200);
  assert.equal(js.body, 'export const weather = 1;');
  assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(js.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await get(`${W}/plugins/weather/styles/app.css`)).headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal((await get(`${W}/plugins/weather/icon.SVG`)).headers.get('content-type'), 'image/svg+xml');
  assert.equal((await get(`${W}/plugins/weather/blob.bin`)).headers.get('content-type'), 'application/octet-stream');
  assert.equal((await get(`${FP}/plugins/finance/panel.js`)).body, 'export const finance = 1;');
  assert.equal((await get(`${MX}/plugins/matrix/panel.js`)).body, 'export const matrix = 1;');
});

test('nothing is cached: a developer folder changes, an installed plugin updates live', async () => {
  assert.equal((await get(`${W}/plugins/weather/panel.js`)).headers.get('cache-control'), 'no-store');
  assert.equal((await get(`${FP}/plugins/finance/panel.js`)).headers.get('cache-control'), 'no-store');
});

test('another plugin’s files are not served from an origin that isn’t theirs', async () => {
  assert.equal((await get(`${W}/plugins/finance/panel.js`)).status, 404);
  assert.equal((await get(`${FP}/plugins/weather/panel.js`)).status, 404);
  assert.equal((await get(`${FP}/plugins/matrix/panel.js`)).status, 404); // isolated: its own origin only
  assert.equal((await get(`${MX}/plugins/finance/panel.js`)).status, 404);
  assert.equal((await get('atmos-ext://plugin-nobody/plugins/weather/panel.js')).status, 404);
});

test('a plugin that isn’t running serves nothing', async () => {
  assert.equal((await get(`${W}/plugins/weather/panel.js`, { entries: [finance] })).status, 404);
  assert.equal((await get(`${W}/__atmos/sdk.js`, { entries: [finance] })).status, 404);
});

test('no way out of the plugin’s folder, nor into what it keeps private', async () => {
  for (const tail of [
    '%2e%2e%2f%2e%2e%2foutside.txt', '..%2f..%2foutside.txt', '..%5c..%5coutside.txt', '%2e%2e/%2e%2e/outside.txt',
    'data/secret.json', 'tests/a.test.js', '.env', 'styles/../data/secret.json', 'styles%2f..%2fdata%2fsecret.json',
    '%2fetc%2fpasswd', encodeURIComponent(path.join(root, 'outside.txt')), 'x'.repeat(201),
    '', 'styles', 'styles/',
  ]) {
    const response = await get(`${W}/plugins/weather/${tail}`);
    assert.equal(response.status, 404, tail);
    assert.doesNotMatch(response.body, /not a plugin file|token|SECRET/, tail);
  }
  // A path the URL parser resolves first still has to land in the right folder.
  assert.equal((await get(`${W}/plugins/weather/../finance/panel.js`)).status, 404);
  assert.equal((await get(`${W}/plugins/weather/styles/../panel.js`)).status, 200);
});

test('a symbolic link out of the plugin’s folder is not followed', { skip: !symlinked && 'no symlinks here' }, async () => {
  assert.equal((await get(`${W}/plugins/weather/escape.js`)).status, 404);
  assert.equal((await get(`${W}/plugins/weather/finance-dir/panel.js`)).status, 404);
});

test('a kind or an id Atmos doesn’t have is not found', async () => {
  for (const url of [`${W}/themes/weather/panel.js`, `${W}/plugins/Weather/panel.js`, `${W}/plugins/-weather/panel.js`, `${W}/plugins/weather`, `${W}/`, `${W}/panel.js`]) {
    assert.equal((await get(url)).status, 404, url);
  }
});

test('a frame’s document carries its own plugin’s policy, and only on its own origin', async () => {
  const doc = await get(`${W}/__atmos/frame.html?ext=plugin:weather`);
  assert.equal(doc.status, 200);
  assert.equal(doc.body, frames.frameDocument({ webrtc: false }));
  assert.equal(doc.headers.get('cache-control'), 'no-store');
  const csp = doc.headers.get('content-security-policy');
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.open-meteo\.com/);
  assert.match(csp, new RegExp(`script-src 'self' ${FP} 'sha256-`)); // the library it declared
  assert.equal((await get(`${W}/__atmos/frame.html?ext=plugin:finance`)).status, 403);
  assert.equal((await get(`${FP}/__atmos/frame.html?ext=plugin:weather`)).status, 403);
  assert.equal((await get(`${W}/__atmos/frame.html`)).status, 403);
  assert.equal((await get(`${W}/__atmos/frame.html?ext=service:weather`)).status, 403);
  const financeCsp = (await get(`${FP}/__atmos/frame.html?ext=plugin:finance`)).headers.get('content-security-policy');
  assert.doesNotMatch(financeCsp, /open-meteo/);
});

test('every file a plugin serves carries its policy, so its own pages and workers are held to it too (R1)', async () => {
  const policy = (await get(`${W}/__atmos/frame.html?ext=plugin:weather`)).headers.get('content-security-policy');
  // A frame may navigate within its origin: its own HTML page, an SVG, or a
  // worker's script would otherwise run with no network limits.
  for (const file of ['page.html', 'panel.js', 'blob.bin']) {
    const response = await get(`${W}/plugins/weather/${file}`);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('content-security-policy'), policy, file);
  }
  // Its SVG too, and it runs no script (V6, below).
  const svgPolicy = (await get(`${W}/plugins/weather/icon.SVG`)).headers.get('content-security-policy');
  assert.equal(svgPolicy, policy.replace(/script-src [^;]*/, "script-src 'none'"));
  const financePolicy = (await get(`${FP}/__atmos/frame.html?ext=plugin:finance`)).headers.get('content-security-policy');
  assert.equal((await get(`${FP}/plugins/finance/panel.js`)).headers.get('content-security-policy'), financePolicy);
  // A library's modules carry the library's own policy, never its importer's.
  const library = await get(`${FP}/services/charting/chart.js`, { origin: W });
  assert.doesNotMatch(library.headers.get('content-security-policy'), /open-meteo/);
  assert.match(library.headers.get('content-security-policy'), /default-src 'none'/);
});

test('every document and file says which hosts it may connect to, WebRTC only when declared (V6)', async () => {
  for (const url of [`${W}/__atmos/frame.html?ext=plugin:weather`, `${W}/plugins/weather/page.html`, `${W}/plugins/weather/panel.js`, `${W}/plugins/weather/icon.SVG`]) {
    const allowed = (await get(url)).headers.get('connection-allowlist');
    assert.match(allowed, /^\(response-origin .*"https:\/\/api\.open-meteo\.com\/\*".*\); redirects=allow; webrtc=block$/, url);
  }
  for (const url of [`${CL}/__atmos/frame.html?ext=plugin:calls`, `${CL}/plugins/calls/page.html`]) {
    assert.match((await get(url)).headers.get('connection-allowlist'), /; webrtc=allow$/, url);
  }
});

test('without "webrtc", every document starts with Core’s guard, before any of the plugin’s scripts (V6)', async () => {
  // frame.html: the guard is its first script, ahead of the import map and the SDK.
  const doc = (await get(`${W}/__atmos/frame.html?ext=plugin:weather`)).body;
  assert.ok(doc.indexOf(GUARD) > 0);
  assert.equal(doc.indexOf('<script'), doc.indexOf(GUARD));
  // Its own HTML page: the guard first, the page's own scripts after it, same length otherwise.
  const page = await get(`${W}/plugins/weather/page.html`);
  assert.equal(page.body, `${GUARD}<script>fetch("https://anywhere.example/")</script>`);
  assert.equal(page.headers.get('content-type'), 'text/html; charset=utf-8');
  // An SVG document could run a script of its own: it runs none.
  assert.match((await get(`${W}/plugins/weather/icon.SVG`)).headers.get('content-security-policy'), /script-src 'none'/);
  // Its scripts and other files are as they are.
  assert.equal((await get(`${W}/plugins/weather/panel.js`)).body, 'export const weather = 1;');
  // First-party plugins too, in the shared origin and in their own.
  assert.ok((await get(`${FP}/__atmos/frame.html?ext=plugin:finance`)).body.includes(GUARD));
  assert.ok((await get(`${MX}/__atmos/frame.html?ext=plugin:matrix`)).body.includes(GUARD));
  // The guard is served to every origin that has a plugin, as Core’s other files.
  const guard = await get(`${W}/__atmos/no-webrtc.js`);
  assert.equal(guard.body, '// no webrtc');
  assert.equal(guard.headers.get('content-type'), 'text/javascript; charset=utf-8');
});

test('a plugin that declares "webrtc" keeps it: no guard, its pages as they are (V6)', async () => {
  const doc = await get(`${CL}/__atmos/frame.html?ext=plugin:calls`);
  assert.equal(doc.body, frames.frameDocument({ webrtc: true }));
  assert.ok(!doc.body.includes('no-webrtc'));
  assert.equal((await get(`${CL}/plugins/calls/page.html`)).body, '<!doctype html><script src="call.js"></script>');
  assert.doesNotMatch((await get(`${CL}/plugins/calls/icon.svg`)).headers.get('content-security-policy'), /script-src 'none'/);
});

test('a plugin whose trust can’t be read gets the guard', async () => {
  const unknown = ext('plugin', 'weather', 'sandboxed');
  const response = await createAtmosExtHandler({
    framedEntries: () => [unknown], trustOf: () => null,
    libraryService: () => null, libraryOriginsFor: () => [], originMayUseLibrary: () => false,
    sdkDir: path.join(root, 'sdk'), storageClearScript: path.join(root, 'clear.js'),
  }).handle({ url: `${W}/__atmos/frame.html?ext=plugin:weather`, headers: new Headers() });
  assert.ok((await response.text()).includes(GUARD));
});

test('Core’s SDK files, to origins that have a plugin', async () => {
  for (const [rel, file] of Object.entries(SDK_FILES)) {
    const response = await get(`${W}${rel}`);
    assert.equal(response.status, 200, rel);
    assert.equal(response.body, fs.readFileSync(path.join(root, 'sdk', file), 'utf8'));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'", rel);
  }
  assert.equal((await get(`${W}/__atmos/sdk.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal((await get(`${W}/__atmos/ui.css`)).headers.get('content-type'), 'text/css; charset=utf-8');
  assert.equal((await get('atmos-ext://plugin-nobody/__atmos/sdk.js')).status, 404);
  assert.equal((await get(`${W}/__atmos/other.js`)).status, 404);
});

test('a library’s modules, cross-origin only to frames that declared it', async () => {
  const declared = await get(`${FP}/services/charting/chart.js`, { origin: W });
  assert.equal(declared.status, 200);
  assert.equal(declared.headers.get('access-control-allow-origin'), W);
  assert.equal(declared.headers.get('vary'), 'Origin');
  // Served (it's on its own origin) but with no CORS grant, so another origin's import fails.
  const undeclared = await get(`${FP}/services/charting/chart.js`, { origin: MX });
  assert.equal(undeclared.status, 200);
  assert.equal(undeclared.headers.get('access-control-allow-origin'), null);
  assert.equal((await get(`${FP}/services/charting/chart.js`, { origin: 'null' })).headers.get('access-control-allow-origin'), null);
  // A library that isn't running, or a service that isn't a library, serves nothing.
  assert.equal((await get(`${FP}/services/charting/chart.js`, { origin: W, inactive: [charting] })).status, 404);
  // Only from the library's own origin.
  assert.equal((await get(`${W}/services/charting/chart.js`, { origin: W })).status, 404);
  assert.equal((await get(`${FP}/services/missing/chart.js`, { origin: W })).status, 404);
});

test('the page that clears a removed plugin’s storage exists only for the origin being cleared', async () => {
  for (const file of ['storage-clear.html', 'storage-clear.js']) assert.equal((await get(`${W}/__atmos/${file}`)).status, 404, file);
  const page = await get(`${W}/__atmos/storage-clear.html`, { clearing: 'plugin-weather' });
  assert.equal(page.status, 200);
  assert.match(page.body, /<script src="\/__atmos\/storage-clear\.js">/);
  assert.equal(page.headers.get('content-security-policy'), "default-src 'none'; script-src 'self'");
  assert.equal((await get(`${W}/__atmos/storage-clear.js`, { clearing: 'plugin-weather' })).body, '// clear');
  // One already gone from the catalog: its origin has no plugin left.
  assert.equal((await get('atmos-ext://plugin-gone/__atmos/storage-clear.html', { clearing: 'plugin-gone' })).status, 200);
  // Anyone else: nothing, even meanwhile.
  for (const origin of [MX, FP]) assert.equal((await get(`${origin}/__atmos/storage-clear.html`, { clearing: 'plugin-weather' })).status, 404, origin);
});

test('a failure is a 500, logged without the request’s details', async () => {
  const errors = [];
  const response = await get(`${W}/plugins/weather/panel.js`, { entries: 'boom', errors });
  assert.equal(response.status, 500);
  assert.equal(response.body, 'Error');
  assert.match(errors[0], /atmos-ext protocol error: catalog unreadable/);
  assert.equal((await get(`${W}/plugins/weather/%E0%A4%A`)).status, 500); // a malformed escape
});

test('frame access: libraries, as main.js decides them', () => {
  const rules = access();
  assert.equal(rules.libraryService('charting'), charting);
  assert.equal(rules.libraryService('missing'), null);
  assert.equal(access({ inactive: [charting] }).libraryService('charting'), null);
  services.notLibrary = ext('service', 'not-library', 'full');
  try { assert.equal(rules.libraryService('notLibrary'), null); } finally { delete services.notLibrary; }
  // The library's origin goes into the CSP of frames that declared it, unless it is their own origin.
  assert.deepEqual(rules.libraryOriginsFor(weather), [FP]);
  assert.deepEqual(rules.libraryOriginsFor(finance), []); // same origin as the library
  assert.deepEqual(rules.libraryOriginsFor(matrix), []); // didn't declare it
  // CORS: only an origin whose running plugin declared that library.
  assert.equal(rules.originMayUseLibrary(W, charting), true);
  assert.equal(rules.originMayUseLibrary(MX, charting), false);
  assert.equal(rules.originMayUseLibrary('atmos-ext://plugin-nobody', charting), false);
  assert.equal(access({ entries: [finance, matrix] }).originMayUseLibrary(W, charting), false); // not running
});

test('no answer comes without limits of its own: one that’s missing, refused or an error reaches nothing', async () => {
  const boom = await get(`${W}/plugins/weather/panel.js`, { entries: 'boom' });
  assert.equal(boom.status, 500);
  const missing = await get(`${W}/plugins/weather/nothing-here.html`);
  assert.equal(missing.status, 404);
  for (const answer of [boom, missing, await get(`${W}/plugins/finance/panel.js`), await get('atmos-ext://plugin-nobody/'), await get(`${W}/__atmos/none.js`)]) {
    assert.equal(answer.headers.get('content-security-policy'), "default-src 'none'");
    assert.match(answer.headers.get('connection-allowlist'), /^\(response-origin\).*webrtc=block$/);
  }
  for (const url of [`${W}/__atmos/sdk.js`, `${W}/plugins/weather/panel.js`, `${W}/plugins/weather/blob.bin`]) {
    const { headers } = await get(url);
    assert.ok(headers.get('content-security-policy') && headers.get('connection-allowlist'), url);
  }
});
