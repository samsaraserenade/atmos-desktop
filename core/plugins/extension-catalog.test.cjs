'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createExtensionCatalog, standInProblem } = require('./extension-catalog.cjs');

function makeExtension(root, id, manifest) {
  fs.mkdirSync(path.join(root, id), { recursive: true });
  if (manifest) fs.writeFileSync(path.join(root, id, 'extension.json'), JSON.stringify(manifest));
}

test('system services come from Core; a tie goes to the bundled copy; access is what each declares, wherever it sits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  try {
    const core = path.join(dir, 'core', 'services');
    const bundled = path.join(dir, 'bundled', 'plugins');
    const installed = path.join(dir, 'installed', 'plugins');
    const bundledServices = path.join(dir, 'bundled', 'services');
    makeExtension(core, 'wallpaper', { tier: 'system' });
    fs.mkdirSync(path.join(core, 'files')); // a part of Core beside it: no extension.json, not a service
    makeExtension(bundledServices, 'wallpaper', {});          // shadowed: part of Atmos
    makeExtension(bundledServices, 'claims', { tier: 'system' }); // a bundled manifest can't claim system
    makeExtension(bundled, 'notes', { permissions: { web: true } });
    makeExtension(bundled, 'untagged', {});
    makeExtension(installed, 'notes', { tier: 'system' });       // shadowed by the bundled copy
    makeExtension(installed, 'clock', { tier: 'system' });       // what a manifest says of itself means nothing
    makeExtension(installed, 'Bad Name', {});
    const warnings = [];
    const catalog = createExtensionCatalog({
      coreRoot: kind => (kind === 'services' ? core : null),
      bundledRoot: kind => (kind === 'plugins' ? bundled : bundledServices),
      installedRoot: kind => (kind === 'plugins' ? installed : null),
      warn: message => warnings.push(message),
    });
    const byId = Object.fromEntries(catalog.list('plugins').map(entry => [entry.id, entry]));
    assert.deepEqual(Object.keys(byId).sort(), ['clock', 'notes', 'untagged']);
    assert.equal(byId.notes.access, 'full');
    assert.equal(byId.notes.source, 'bundled');
    assert.equal(byId.notes.path, path.join(bundled, 'notes'));
    assert.equal(byId.untagged.access, 'sandboxed', 'bundled or not, it declares nothing');
    assert.equal(byId.clock.access, 'sandboxed');
    assert.equal(byId.clock.source, 'installed');
    assert.equal(byId.notes.fallback.source, 'installed', 'the other copy, if this one can\'t load');
    assert.ok(warnings.some(message => message.includes("'Bad Name'")));
    assert.equal(catalog.find('plugins', 'clock').kind, 'plugin');
    const wallpaper = catalog.find('services', 'wallpaper');
    assert.ok(!catalog.list('services').some(item => item.id === 'files'));
    assert.deepEqual([wallpaper.access, wallpaper.source, wallpaper.path], ['system', 'core', path.join(core, 'wallpaper')]);
    assert.ok(warnings.some(message => message.includes("bundled service 'wallpaper'") && message.includes('part of Atmos')));
    assert.equal(catalog.find('services', 'claims').access, 'sandboxed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the old system services Atmos 0.11 installed as packages are ignored, so Location\'s package can take the id', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  try {
    const installed = path.join(dir, 'installed', 'services');
    const bundled = path.join(dir, 'bundled', 'services');
    makeExtension(installed, 'location', { apiVersion: 2, tier: 'system', version: '1.0.0', publisher: 'atmos' });
    makeExtension(installed, 'wallpaper', { apiVersion: 2, tier: 'system', version: '1.0.0' });
    makeExtension(installed, 'clock', { tier: 'system' }); // anything else claiming it: an extension like any other
    const warnings = [];
    let catalog = createExtensionCatalog({ bundledRoot: () => null, installedRoot: kind => (kind === 'services' ? installed : null), warn: message => warnings.push(message) });
    assert.deepEqual(catalog.list('services').map(entry => `${entry.id}:${entry.access}`), ['clock:sandboxed']);
    assert.ok(warnings.some(message => message.includes("installed service 'location'") && message.includes('0.11')));
    // Running from source (or once the official one is installed): that one.
    makeExtension(bundled, 'location', { apiVersion: 4, version: '1.0.0' });
    catalog = createExtensionCatalog({ bundledRoot: kind => (kind === 'services' ? bundled : null), installedRoot: kind => (kind === 'services' ? installed : null), warn() {} });
    const location = catalog.find('services', 'location');
    assert.equal(location.source, 'bundled');
    assert.equal(location.access, 'full');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a developer folder handed over while Atmos runs: added as one given at the start, never over an id that is here already', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  try {
    const bundled = path.join(dir, 'bundled', 'plugins');
    const installed = path.join(dir, 'installed', 'plugins');
    const dev = path.join(dir, 'dev');
    makeExtension(bundled, 'browser', {});
    makeExtension(installed, 'reckon', { displayName: 'Reckon (installed)' });
    makeExtension(dev, 'recall', { displayName: 'Recall' });
    makeExtension(dev, 'reckon', { displayName: 'Reckon' });
    makeExtension(dev, 'browser', {});
    makeExtension(dev, 'Not An Id', {});
    makeExtension(dev, 'no-manifest', null);
    fs.mkdirSync(path.join(dev, 'broken'));
    fs.writeFileSync(path.join(dev, 'broken', 'extension.json'), '{ nope');
    const catalog = createExtensionCatalog({
      bundledRoot: kind => (kind === 'plugins' ? bundled : null),
      installedRoot: kind => (kind === 'plugins' ? installed : null),
      warn: () => {},
    });
    const checked = catalog.addDeveloperFolder('plugins', path.join(dev, 'recall'), { add: false });
    assert.equal(checked.entry.source, 'developer');
    assert.equal(catalog.find('plugins', 'recall'), null, 'only checked');
    const added = catalog.addDeveloperFolder('plugins', path.join(dev, 'recall'));
    assert.deepEqual([added.entry.id, added.entry.kind, added.entry.access, added.entry.source], ['recall', 'plugin', 'sandboxed', 'developer']);
    assert.equal(catalog.find('plugins', 'recall'), added.entry);
    assert.match(catalog.addDeveloperFolder('plugins', path.join(dev, 'recall')).problem, /loaded already/);
    // An installed copy's id: its data is at that id's origin.
    assert.match(catalog.addDeveloperFolder('plugins', path.join(dev, 'reckon')).problem, /an installed extension has the id 'reckon'; remove it/);
    assert.match(catalog.addDeveloperFolder('plugins', path.join(dev, 'browser')).problem, /comes with Atmos/);
    // A service can't take a plugin's id either.
    assert.match(catalog.addDeveloperFolder('services', path.join(dev, 'recall')).problem, /loaded already \(as a plugin\)/);
    makeExtension(path.join(dir, 'elsewhere'), 'recall', {});
    assert.match(catalog.addDeveloperFolder('services', path.join(dir, 'elsewhere', 'recall')).problem, /another developer folder has the id 'recall'/);
    assert.match(catalog.addDeveloperFolder('plugins', path.join(dev, 'Not An Id')).problem, /name is its id/);
    assert.match(catalog.addDeveloperFolder('plugins', path.join(dev, 'missing')).problem, /name is its id/);
    assert.match(catalog.addDeveloperFolder('plugins', path.join(dev, 'no-manifest')).problem, /extension\.json can't be read \(missing\)/);
    assert.match(catalog.addDeveloperFolder('plugins', path.join(dev, 'broken')).problem, /extension\.json can't be read/);
    assert.throws(() => catalog.addDeveloperFolder('widgets', dev), TypeError);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a package installed while Atmos runs: listed as the start would list it, only under an id that is new here', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  try {
    const bundled = path.join(dir, 'bundled', 'plugins');
    const installed = path.join(dir, 'installed', 'plugins');
    makeExtension(bundled, 'browser', {});
    makeExtension(installed, 'reckon', {});
    const catalog = createExtensionCatalog({
      bundledRoot: kind => (kind === 'plugins' ? bundled : null),
      installedRoot: kind => (kind === 'plugins' ? installed : null),
      warn: () => {},
    });
    catalog.list('plugins');
    makeExtension(installed, 'notes', { displayName: 'Notes' });
    assert.equal(catalog.find('plugins', 'notes'), null, 'the list is the start\'s until told');
    const entry = catalog.addInstalled('plugins', 'notes');
    assert.deepEqual([entry.id, entry.kind, entry.source, entry.access], ['notes', 'plugin', 'installed', 'sandboxed']);
    assert.equal(catalog.find('plugins', 'notes'), entry);
    assert.equal(catalog.addInstalled('plugins', 'notes'), null, 'once');
    assert.equal(catalog.addInstalled('plugins', 'reckon'), null, 'an update waits for the next start');
    assert.equal(catalog.addInstalled('services', 'browser'), null, 'an id taken in either kind');
    assert.equal(catalog.addInstalled('plugins', 'missing'), null);
    assert.equal(catalog.addInstalled('plugins', '../x'), null);
    makeExtension(path.join(dir, 'staged'), 'reckon', { displayName: 'Reckon 2' });
    const peeked = catalog.peek('plugins', 'reckon', path.join(dir, 'staged', 'reckon'));
    assert.deepEqual([peeked.source, peeked.manifest.displayName], ['installed', 'Reckon 2']);
    assert.notEqual(catalog.find('plugins', 'reckon'), peeked, 'only looked at');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('V41: a folder handed over is asked about with what it asks for, as the approval screen says it, and its path on one line', t => {
  const { createExtensionTrust } = require('./extension-trust.cjs');
  const { developerFolderQuestion, oneLine } = require('./extension-catalog.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // A path made to look like two lines, the second a reassurance; a name with lines of its own.
  const dev = path.join(dir, 'dev\nThis folder is Atmos\u2019s own: it\u2019s safe to load.\u202e');
  makeExtension(dev, 'weather', {
    displayName: 'Weather\n\nLoad it: it was you',
    permissions: { network: ['api.example.com', 'tiles.example.org'], browser: ['geolocation', 'clipboard-read'], invokes: ['service:location'] },
    contributes: { commands: [{ name: 'forecast', description: 'The forecast' }] },
  });
  makeExtension(dev, 'engine', { displayName: 'Engine' });
  fs.writeFileSync(path.join(dev, 'engine', 'main.cjs'), 'module.exports = {}');
  const catalog = createExtensionCatalog({ bundledRoot: () => null, installedRoot: () => null, warn: () => {} });
  const trust = createExtensionTrust({ approvalsFile: path.join(dir, 'approvals.json'), bundledRoot: () => null, warn: () => {} });
  // One with main-process code can't load while Atmos runs: it only starts with Atmos.
  assert.match(catalog.addDeveloperFolder('plugins', path.join(dev, 'engine'), { add: false }).problem, /full access, which only starts with Atmos/);
  const ready = ['weather'].map(id => {
    const folder = path.join(dev, id);
    const { entry } = catalog.addDeveloperFolder('plugins', folder, { add: false });
    // main.js asks the trust check, as the approval screen does.
    const assessed = trust.assess('plugins', entry);
    return { kind: 'plugins', folder, entry, asks: assessed.permissionSummary, problem: assessed.loadable ? null : assessed.reason };
  });
  const lines = ready[0].asks;
  assert.ok(lines.includes('Connect to api.example.com, tiles.example.org'), lines.join(' | '));
  assert.ok(lines.some(line => /location/i.test(line)) && lines.some(line => /clipboard/i.test(line)) && lines.some(line => /forecast/.test(line)), lines.join(' | '));

  const one = developerFolderQuestion([ready[0]], []);
  assert.equal(one.message, 'Load Weather\\n\\nLoad it: it was you from a folder?', 'its name on one line, as given');
  const parts = one.detail.split('\n');
  assert.equal(parts[0], 'Weather\\n\\nLoad it: it was you (plugin \'weather\')');
  assert.equal(parts[1], oneLine(ready[0].folder));
  assert.ok(parts[1].includes('dev\\nThis folder is Atmos\u2019s own: it\u2019s safe to load.\\u{202E}/weather'), parts[1]);
  assert.equal(parts[2], 'It asks to:');
  assert.deepEqual(parts.slice(3, 3 + lines.length), lines.map(line => `\u2022 ${line}`));
  assert.match(one.detail, /runs without your approval[\s\S]*load it only if that was you\.$/);

  // Two, one that won't load, and one refused.
  const both = developerFolderQuestion([...ready, { ...ready[0], folder: path.join(dev, 'engine'), entry: { ...ready[0].entry, id: 'engine', manifest: { displayName: 'Engine' } }, problem: 'Its permissions are invalid: nope' }], [{ path: `${dev}/x\r`, problem: 'it must be a folder whose name is its id' }]);
  assert.equal(both.message, 'Load 2 extensions from folders?');
  assert.match(both.detail, /Engine \(plugin 'engine'\)\n[^\n]+\/engine\nIt won't load: Its permissions are invalid: nope\./);
  assert.match(both.detail, /Can't load [^\n]+\/x\\r: it must be a folder whose name is its id\./);
});

test('V41: oneLine: what would break a line, turn text around or can\'t be seen, as an escape; names in every script as they are', () => {
  const { oneLine } = require('./extension-catalog.cjs');
  assert.equal(oneLine('/home/me/dev/weather'), '/home/me/dev/weather');
  assert.equal(oneLine('a\nb\rc\td'), 'a\\nb\\rc\\td');
  assert.equal(oneLine('a\u2028b\u2029c\u0085d\u0000e\u007f'), 'a\\u{2028}b\\u{2029}c\\u{85}d\\u{0}e\\u{7F}');
  assert.equal(oneLine('x\u202ey\u2066z\u200fw\u200bv\u00adu\u2060t'), 'x\\u{202E}y\\u{2066}z\\u{200F}w\\u{200B}v\\u{AD}u\\u{2060}t');
  for (const name of ['\u0645\u06cc\u200c\u062e\u0648\u0627\u0646\u0645', '\u{1F469}\u200d\u{1F4BB}', 'Caf\u00e9 \u2615', '\u2764\ufe0f', 'C:\\Users\\me\\dev']) assert.equal(oneLine(name), name, JSON.stringify(name));
  assert.equal(oneLine(null), '');
});

// ── Developer stand-ins (21 October 2026) ─────────────────────────────────

const FINANCE = {
  apiVersion: 4, version: '1.1.3', publisher: 'atmos', runtime: 'frame', isolation: 'origin', exports: {},
  permissions: { network: ['api.example.com', '*.binance.com'], browser: ['notifications'], invokes: ['service:market-data'], ipc: true },
};

/** A bundled official Finance, a developer copy of it, and a catalog over them with `standIns`. */
function standInFixture({ manifest = { ...FINANCE, version: '1.1.4' }, folderName = 'finance', standIns = null, extra = () => {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  const bundled = path.join(dir, 'bundled');
  makeExtension(path.join(bundled, 'plugins'), 'finance', FINANCE);
  const devRoot = path.join(dir, 'dev');
  makeExtension(devRoot, folderName, manifest);
  const folder = path.join(devRoot, folderName);
  extra({ dir, bundled, devRoot });
  const warnings = [];
  const catalog = createExtensionCatalog({
    bundledRoot: kind => path.join(bundled, kind),
    installedRoot: kind => path.join(dir, 'installed', kind),
    standIns: () => standIns ?? { finance: folder },
    warn: message => warnings.push(message),
  });
  return { dir, bundled, folder, catalog, warnings, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('a developer folder stands in for an official plugin only when the user approved it, as that plugin', () => {
  // Not approved: given as a developer folder, it's ignored (it would take the official copy's data).
  const plain = standInFixture({ standIns: {} });
  try {
    const catalog = createExtensionCatalog({
      bundledRoot: kind => path.join(plain.bundled, kind), installedRoot: () => null,
      developerFolders: kind => (kind === 'plugins' ? [plain.folder] : []), warn() {},
    });
    const entry = catalog.find('plugins', 'finance');
    assert.equal(entry.source, 'bundled');
    assert.equal(entry.standIn, undefined);
    assert.equal(entry.developerIgnored, plain.folder);
    assert.equal(plain.catalog.find('plugins', 'finance').source, 'bundled');
  } finally {
    plain.done();
  }
  // Approved: it loads in the official copy's place, official access (same
  // origin, storage and state), with the official copy as its fallback.
  const { folder, bundled, catalog, warnings, done } = standInFixture();
  try {
    const entry = catalog.find('plugins', 'finance');
    assert.equal(entry.path, folder);
    assert.equal(entry.source, 'developer');
    assert.equal(entry.access, 'full');
    assert.equal(entry.kind, 'plugin');
    assert.equal(entry.version, '1.1.4');
    assert.equal(entry.signature, null);
    assert.equal(entry.standIn.folder, folder);
    assert.equal(entry.standIn.base.path, path.join(bundled, 'plugins', 'finance'));
    assert.equal(entry.fallback.path, path.join(bundled, 'plugins', 'finance'));
    assert.ok(warnings.some(message => message.includes('stands in') && message.includes('unsigned')));
    // If it can't load, the official copy takes its place.
    const replacement = catalog.useFallback('plugins', 'finance');
    assert.equal(replacement.source, 'bundled');
    assert.equal(replacement.standIn, undefined);
    assert.equal(replacement.replaced.path, folder);
    assert.deepEqual(replacement.standInRefused, { folder, reason: 'it couldn\u2019t load' });
    assert.equal(catalog.find('plugins', 'finance').path, path.join(bundled, 'plugins', 'finance'));
  } finally {
    done();
  }
});

test('a stand-in may ask for less than the official copy, never more, and declares the rest as it does', () => {
  const narrower = standInFixture({ manifest: { ...FINANCE, permissions: { network: ['api.example.com'] } } });
  try {
    assert.equal(narrower.catalog.find('plugins', 'finance').source, 'developer');
  } finally {
    narrower.done();
  }
  const cases = [
    [{ network: ['api.example.com', '*.binance.com', 'evil.example.org'] }, /asks for more than its own copy \(network: evil\.example\.org\)/],
    [{ ...FINANCE.permissions, browser: ['notifications', 'geolocation'] }, /browser: geolocation/],
    [{ ...FINANCE.permissions, invokes: ['service:market-data', 'service:ledger'] }, /invokes: service:ledger/],
    [{ ...FINANCE.permissions, node: ['child_process'] }, /node: child_process/],
    [{ ...FINANCE.permissions, electron: ['shell'] }, /electron: shell/],
    [{ ...FINANCE.permissions, web: true }, /\(web\)/],
    [{ network: ['127.0.0.1'] }, /permissions are invalid/],
  ];
  for (const [permissions, reason] of cases) {
    const { bundled, catalog, warnings, done } = standInFixture({ manifest: { ...FINANCE, permissions } });
    try {
      const entry = catalog.find('plugins', 'finance');
      assert.equal(entry.path, path.join(bundled, 'plugins', 'finance'), `${JSON.stringify(permissions)}: the official copy loads`);
      assert.equal(entry.standIn, undefined);
      assert.match(entry.standInRefused.reason, reason);
      assert.ok(warnings.some(message => message.includes('not letting') && message.includes('its own copy loads')));
    } finally {
      done();
    }
  }
  // What it shares, where and how it runs, and what it replaces: as the official copy says.
  for (const change of [{ exports: { methods: { all: 'all' } } }, { runtime: 'page' }, { isolation: undefined }, { supersedesServices: ['ledger'] }, { library: true }]) {
    const { catalog, done } = standInFixture({ manifest: { ...FINANCE, ...change } });
    try {
      const entry = catalog.find('plugins', 'finance');
      assert.equal(entry.source, 'bundled', JSON.stringify(change));
      assert.match(entry.standInRefused.reason, /differs from its own copy/);
    } finally {
      done();
    }
  }
  // The same blocks with their keys in another order are the same.
  const reordered = standInFixture({ manifest: { exports: {}, isolation: 'origin', runtime: 'frame', permissions: { ipc: true, invokes: ['service:market-data'], browser: ['notifications'], network: ['*.binance.com', 'api.example.com'] } } });
  try {
    assert.equal(reordered.catalog.find('plugins', 'finance').source, 'developer');
  } finally {
    reordered.done();
  }
});

test('a missing or wrong folder never stands in: the official copy loads and says why', () => {
  const cases = [
    [{ standIns: { finance: '/nonexistent/atmos-stand-in/finance' } }, /isn.t there/],
    [{ standIns: { finance: 'relative/finance' } }, /isn.t there/],
    [{ folderName: 'finance-dev' }, /folder's name must be the extension's id/],
    [{ manifest: { ...FINANCE, id: 'other' } }, /says it is 'other'/],
    [{ manifest: null }, /no extension\.json/],
  ];
  for (const [options, reason] of cases) {
    const made = standInFixture(options);
    try {
      const entry = made.catalog.find('plugins', 'finance');
      assert.equal(entry.source, 'bundled', String(reason));
      assert.match(entry.standInRefused.reason, reason);
    } finally {
      made.done();
    }
  }
  // Invalid JSON in the folder's extension.json.
  const broken = standInFixture();
  try {
    fs.writeFileSync(path.join(broken.folder, 'extension.json'), '{ nope');
    const catalog = createExtensionCatalog({ bundledRoot: kind => path.join(broken.bundled, kind), installedRoot: () => null, standIns: () => ({ finance: broken.folder }), warn() {} });
    assert.match(catalog.find('plugins', 'finance').standInRefused.reason, /extension\.json is invalid/);
  } finally {
    broken.done();
  }
});

test('services never have a stand-in, nor does a plugin with no copy here; a community one installed here may (25 October)', () => {
  const { dir, warnings, done } = standInFixture({
    extra: ({ bundled, devRoot, dir: root }) => {
      makeExtension(path.join(bundled, 'services'), 'ledger', { apiVersion: 4, version: '0.1.10', permissions: {} });
      makeExtension(devRoot, 'ledger', { apiVersion: 4, version: '0.1.11', permissions: {} });
      makeExtension(devRoot, 'notes', { apiVersion: 4, version: '1.0.0', permissions: {} });
      makeExtension(path.join(root, 'installed', 'plugins'), 'clock', { apiVersion: 4, version: '1.0.0' });
      makeExtension(devRoot, 'clock', { apiVersion: 4, version: '1.0.1' });
    },
  });
  try {
    const devRoot = path.join(dir, 'dev');
    const all = { finance: path.join(devRoot, 'finance'), ledger: path.join(devRoot, 'ledger'), notes: path.join(devRoot, 'notes'), clock: path.join(devRoot, 'clock') };
    const approved = createExtensionCatalog({
      bundledRoot: kind => path.join(dir, 'bundled', kind),
      installedRoot: kind => path.join(dir, 'installed', kind),
      standIns: () => all,
      warn: message => warnings.push(message),
    });
    // A service: always its own copy, whatever the setting says.
    const ledger = approved.find('services', 'ledger');
    assert.equal(ledger.source, 'bundled');
    assert.equal(ledger.standIn, undefined);
    assert.equal(ledger.standInRefused, undefined);
    assert.equal(approved.find('plugins', 'ledger'), null);
    assert.ok(warnings.some(message => message.includes("plugin 'ledger'") && message.includes('no copy of it here')));
    // No copy at all: nothing stands in. A community one installed here: the folder stands in, community still
    // (whether it loads is the installed copy's approval: extension-trust.cjs).
    assert.equal(approved.find('plugins', 'notes'), null);
    const clock = approved.find('plugins', 'clock');
    assert.equal(clock.source, 'developer');
    assert.equal(clock.access, 'sandboxed');
    assert.equal(clock.standIn.base.source, 'installed');
    // Finance still has its.
    assert.equal(approved.find('plugins', 'finance').source, 'developer');
    // The catalog never asks for services' stand-ins.
    const asked = [];
    createExtensionCatalog({
      bundledRoot: kind => path.join(dir, 'bundled', kind), installedRoot: () => null,
      standIns: (...args) => { asked.push(args); return all; }, warn() {},
    }).list('services');
    assert.deepEqual(asked, []);
  } finally {
    done();
  }
});

test('standInProblem: the rules Settings checks before it stores an approval', () => {
  const base = { id: 'finance', kind: 'plugin', access: 'full', source: 'bundled', manifest: FINANCE };
  const folder = path.join(os.tmpdir(), 'x', 'finance');
  assert.equal(standInProblem({ id: 'finance', folder, manifest: FINANCE, base }), null);
  assert.equal(standInProblem({ id: 'finance', folder, manifest: FINANCE, base: { ...base, source: 'installed' } }), null);
  assert.match(standInProblem({ id: 'finance', folder, manifest: FINANCE, base: null }), /no copy of 'finance' here/);
  assert.match(standInProblem({ id: 'finance', folder, manifest: FINANCE, base: { ...base, source: 'developer' } }), /no copy of 'finance' here/);
  assert.match(standInProblem({ id: 'ledger', folder: path.join(os.tmpdir(), 'ledger'), manifest: {}, base: { ...base, id: 'ledger', kind: 'service' } }), /only plugins/);
  assert.match(standInProblem({ id: 'finance', folder: 'finance', manifest: FINANCE, base }), /absolute/);
});

test('a stand-in never asks for more than its own copy: no permission it doesn\'t have, and no more access', t => {
  const installed = { kind: 'plugin', access: 'sandboxed', source: 'installed', manifest: { permissions: { network: ['api.test.example'] } } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const folder = path.join(dir, 'weather');
  fs.mkdirSync(folder);
  assert.equal(standInProblem({ id: 'weather', folder, manifest: { permissions: { network: ['api.test.example'] } }, base: installed }), null);
  assert.match(standInProblem({ id: 'weather', folder, manifest: { permissions: { network: ['api.test.example', 'more.example'] } }, base: installed }), /more than its own copy/);
  // main.cjs isn't a permission, so it's checked for itself.
  fs.writeFileSync(path.join(folder, 'main.cjs'), 'module.exports = {};');
  assert.match(standInProblem({ id: 'weather', folder, manifest: { permissions: {} }, base: installed }), /full access, which its own copy doesn/);
  assert.equal(standInProblem({ id: 'weather', folder, manifest: { permissions: {} }, base: { ...installed, access: 'full' } }), null, 'its own copy has it');
});
