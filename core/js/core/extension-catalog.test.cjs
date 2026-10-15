'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createExtensionCatalog } = require('./extension-catalog.cjs');

function makeExtension(root, id, manifest) {
  fs.mkdirSync(path.join(root, id), { recursive: true });
  if (manifest) fs.writeFileSync(path.join(root, id, 'extension.json'), JSON.stringify(manifest));
}

test('system services come from Core; bundled extensions win; only bundled ones are first-party unsigned', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  try {
    const core = path.join(dir, 'core', 'services');
    const bundled = path.join(dir, 'bundled', 'plugins');
    const installed = path.join(dir, 'installed', 'plugins');
    const bundledServices = path.join(dir, 'bundled', 'services');
    makeExtension(core, 'wallpaper', { tier: 'system' });
    makeExtension(bundledServices, 'wallpaper', {});          // shadowed: part of Atmos
    makeExtension(bundledServices, 'claims', { tier: 'system' }); // a bundled manifest can't claim system
    makeExtension(bundled, 'notes', { tier: 'first-party' });
    makeExtension(bundled, 'untagged', {});
    makeExtension(installed, 'notes', { tier: 'system' });     // shadowed by the bundled copy
    makeExtension(installed, 'clock', { tier: 'system' });     // installed → third-party regardless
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
    assert.equal(byId.notes.tier, 'first-party');
    assert.equal(byId.notes.source, 'bundled');
    assert.equal(byId.notes.path, path.join(bundled, 'notes'));
    assert.equal(byId.untagged.tier, 'first-party');
    assert.equal(byId.clock.tier, 'third-party');
    assert.equal(byId.clock.source, 'installed');
    assert.ok(warnings.some(message => message.includes("installed plugin 'notes'")));
    assert.ok(warnings.some(message => message.includes("'Bad Name'")));
    assert.equal(catalog.find('plugins', 'clock').kind, 'plugin');
    const wallpaper = catalog.find('services', 'wallpaper');
    assert.deepEqual([wallpaper.tier, wallpaper.source, wallpaper.path], ['system', 'core', path.join(core, 'wallpaper')]);
    assert.ok(warnings.some(message => message.includes("bundled service 'wallpaper'") && message.includes('part of Atmos')));
    assert.equal(catalog.find('services', 'claims').tier, 'first-party');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the old system services Atmos 0.11 installed as packages are ignored, so the official Location can take the id', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-catalog-'));
  try {
    const installed = path.join(dir, 'installed', 'services');
    const bundled = path.join(dir, 'bundled', 'services');
    makeExtension(installed, 'location', { apiVersion: 2, tier: 'system', version: '1.0.0', publisher: 'atmos' });
    makeExtension(installed, 'wallpaper', { apiVersion: 2, tier: 'system', version: '1.0.0' });
    makeExtension(installed, 'clock', { tier: 'system' }); // anything else claiming it: a community extension, as before
    const warnings = [];
    let catalog = createExtensionCatalog({ bundledRoot: () => null, installedRoot: kind => (kind === 'services' ? installed : null), warn: message => warnings.push(message) });
    assert.deepEqual(catalog.list('services').map(entry => `${entry.id}:${entry.tier}`), ['clock:third-party']);
    assert.ok(warnings.some(message => message.includes("installed service 'location'") && message.includes('0.11')));
    // Running from source (or once the official one is installed): that one.
    makeExtension(bundled, 'location', { apiVersion: 4, tier: 'first-party', version: '1.0.0' });
    catalog = createExtensionCatalog({ bundledRoot: kind => (kind === 'services' ? bundled : null), installedRoot: kind => (kind === 'services' ? installed : null), warn() {} });
    const location = catalog.find('services', 'location');
    assert.equal(location.source, 'bundled');
    assert.equal(location.tier, 'first-party');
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
    assert.deepEqual([added.entry.id, added.entry.kind, added.entry.tier, added.entry.source], ['recall', 'plugin', 'third-party', 'developer']);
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
  const ready = ['weather', 'engine'].map(id => {
    const folder = path.join(dev, id);
    const { entry } = catalog.addDeveloperFolder('plugins', folder, { add: false });
    // main.js asks the trust check, as the approval screen does.
    const assessed = trust.assess('plugins', entry);
    return { kind: 'plugins', folder, entry, asks: assessed.permissionSummary, problem: assessed.loadable ? null : assessed.reason };
  });
  const lines = ready[0].asks;
  assert.ok(lines.includes('Connect to api.example.com, tiles.example.org'), lines.join(' | '));
  assert.ok(lines.some(line => /location/i.test(line)) && lines.some(line => /clipboard/i.test(line)) && lines.some(line => /rev\/forecast/.test(line)), lines.join(' | '));

  const one = developerFolderQuestion([ready[0]], []);
  assert.equal(one.message, 'Load Weather\\n\\nLoad it: it was you from a folder?', 'its name on one line, as given');
  const parts = one.detail.split('\n');
  assert.equal(parts[0], 'Weather\\n\\nLoad it: it was you (plugin \'weather\')');
  assert.equal(parts[1], oneLine(ready[0].folder));
  assert.ok(parts[1].includes('dev\\nThis folder is Atmos\u2019s own: it\u2019s safe to load.\\u{202E}/weather'), parts[1]);
  assert.equal(parts[2], 'It asks to:');
  assert.deepEqual(parts.slice(3, 3 + lines.length), lines.map(line => `\u2022 ${line}`));
  assert.match(one.detail, /runs without your approval[\s\S]*load it only if that was you\.$/);

  // Two, and one that won't load (main.cjs), and one refused.
  const both = developerFolderQuestion(ready, [{ path: `${dev}/x\r`, problem: 'it must be a folder whose name is its id' }]);
  assert.equal(both.message, 'Load 2 extensions from folders?');
  assert.match(both.detail, /Engine \(plugin 'engine'\)\n[^\n]+\/engine\nIt won't load: Only official, signed extensions can run main-process code \(main\.cjs\)\./);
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
