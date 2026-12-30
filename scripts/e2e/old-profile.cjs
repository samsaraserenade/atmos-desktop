// A computer that has the Atmos before this one, updated to this one, gone back, and updated again: nothing lost, and
// nothing asked again. The Atmos before really runs (from its source), and makes the profile itself:
//   - Sample, an official plugin, from a signed source; Vault, an official service that keeps keys in a file of its own
//     and runs in a process of its own, from the same source;
//   - Skyloom, someone's plugin, approved; Reader, which calls it and Greeter, someone's service; one turned off; one
//     that still waits for a yes; each frame's saved state and its page's own storage.
// Every start after must find the same: what runs, what's approved, what waits, what each kept, and what the start
// before added. The names of the files Atmos keeps are the same after (the one before reads them).
// Usage: ATMOS_OLD=<the Atmos before, its source> node scripts/e2e/old-profile.cjs [outDir]
//   git archive v2.0.28 | tar x -C <folder>, and a link there to this repository's node_modules
const { _electron: electron } = require('playwright-core');
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const repo = path.resolve(__dirname, '../..'), old = process.env.ATMOS_OLD;
if (!old || !fs.existsSync(path.join(old, 'core', 'main.js'))) { console.error('old-profile.cjs: ATMOS_OLD names no Atmos (see its first lines)'); process.exit(2); }
const { createHasher, listFiles } = require('../../core/plugins/plugin-integrity.cjs');
const { signPlugin, trustedKeyEntry } = require('../../core/plugins/plugin-signing.cjs');
const { packFolder } = require('../../core/plugins/plugin-package.cjs');
const { buildIndex } = require('../plugins/pack-plugins.cjs');
let passed = 0, total = 0;
const check = (name, ok, detail) => { total++; if (ok) passed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (fn, ms = 15000) => { const end = Date.now() + ms; for (;;) { const value = await fn().catch(() => null); if (value || Date.now() > end) return value; await sleep(100); } };
setTimeout(() => { console.log('FAIL finished (stalled)'); process.exit(3); }, 170000).unref();

const { home, installRoot, env } = isolatedEnv('atmos-old-profile-');
const write = (folder, files) => { fs.mkdirSync(folder, { recursive: true }); for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), typeof text === 'string' ? text : JSON.stringify(text, null, 2)); };
const key = crypto.generateKeyPairSync('ed25519'), trusted = path.join(home, 'trusted-keys.json'), source = path.join(home, 'source');
fs.writeFileSync(trusted, JSON.stringify({ format: 1, keys: [trustedKeyEntry(key.publicKey, { note: 'e2e test key' })] }));
fs.mkdirSync(source);
function publish(kind, id, files) {
  const dir = path.join(home, 'build', id);
  write(dir, files);
  signPlugin(dir, { kind, id, privateKey: key.privateKey, hasher: createHasher(null) });
  fs.writeFileSync(path.join(source, `${id}-1.0.0.atmos`), packFolder(dir, listFiles));
}
// Each frame counts the starts it remembers: in atmos.state, and in its page's own storage.
const COUNTS = "import atmos from 'atmos-sdk';\nconst kept = await atmos.state.get() ?? {};\nawait atmos.state.set({ starts: (kept.starts ?? 0) + 1 });\nlocalStorage.setItem('starts', String(Number(localStorage.getItem('starts') ?? 0) + 1));\n";
publish('plugin', 'sample', { 'extension.json': { apiVersion: 4, version: '1.0.0', publisher: 'atmos', displayName: 'Sample', contributes: { panel: { label: 'Sample' }, boot: {} } }, 'boot.js': COUNTS, 'panel.js': "document.body.textContent = 'Sample';\n" });
publish('service', 'vault', {
  'extension.json': { apiVersion: 2, version: '1.0.0', publisher: 'atmos', backend: 'process', displayName: 'Vault', requires: { 'extensions.manifest': 1 }, permissions: { node: ['fs', 'path'], electron: ['app'], ipc: true } },
  'main.cjs': "const fs = require('fs'), path = require('path');\nexports.activate = context => {\n  const folder = path.join(context.app.getPath('userData'), 'vault');\n  fs.mkdirSync(folder, { recursive: true });\n  if (!fs.existsSync(path.join(folder, 'keys'))) fs.writeFileSync(path.join(folder, 'keys'), 'the only copy');\n  fs.appendFileSync(path.join(folder, 'starts'), 'x');\n};\n",
});
buildIndex(source, key.privateKey, 'Test source', { featured: ['sample'] });
const theirs = (id, manifest, files) => write(path.join(installRoot, id === 'greeter' ? 'services' : 'plugins', id), { 'extension.json': { apiVersion: 4, version: '0.1.0', publisher: 'someone', displayName: id, ...manifest }, ...files });
const panel = { panel: { label: 'Panel' }, boot: {} };
theirs('greeter', { permissions: {}, exports: { methods: { greet: 'all' } } }, { 'boot.js': "import atmos from 'atmos-sdk';\nawait atmos.expose({ greet: name => `Hello, ${name}` });\n" });
theirs('skyloom', { contributes: panel, permissions: { network: ['api.example.net'], invokes: ['service:location'] }, exports: { methods: { sky: 'all' } } }, { 'boot.js': `${COUNTS}await atmos.expose({ sky: () => 'blue' });\n`, 'panel.js': '' });
theirs('reader', { contributes: panel, dependencies: { 'plugin:skyloom': '^0.1.0', 'service:greeter': '^0.1.0' }, permissions: { invokes: ['plugin:skyloom', 'service:greeter'] } },
  { 'boot.js': "import atmos from 'atmos-sdk';\nconst ask = (ref, method, ...args) => atmos.call(ref, method, ...args).catch(error => `refused: ${error.message}`);\nwindow.__heard = [await ask('plugin:skyloom', 'sky'), await ask('service:greeter', 'greet', 'Rev')];\n", 'panel.js': '' });
theirs('sleeper', { contributes: panel, permissions: {} }, { 'boot.js': COUNTS, 'panel.js': '' });
theirs('stranger', { contributes: panel, permissions: { network: ['*'] } }, { 'boot.js': '', 'panel.js': '' });
const ALL = [['plugin', 'sample'], ['service', 'vault'], ['service', 'greeter'], ['plugin', 'skyloom'], ['plugin', 'reader'], ['plugin', 'sleeper'], ['plugin', 'stranger']];

async function start(which, use) {
  const app = await electron.launch({ executablePath: process.env.ELECTRON_PATH || require('electron'), cwd: which, env,
    args: [which, `--extensions-root=${which}`, `--trusted-keys=${trusted}`, `--extension-source=${source}`, '--no-sandbox', '--disable-gpu'] });
  const said = []; for (const stream of [app.process().stdout, app.process().stderr]) stream.on('data', data => said.push(String(data)));
  try {
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    return await use(page, app, said);
  } finally {
    const child = app.process(), gone = new Promise(done => child.once('exit', done));
    app.evaluate(({ app: self }) => self.quit()).catch(() => {});
    await Promise.race([gone, sleep(6000)]); try { child.kill('SIGKILL'); } catch { /* gone */ }
  }
}
/** A plugin's background frame, by its id: in the desktop's page or the background one. */
const frameOf = (app, id) => app.windows().flatMap(w => w.frames()).find(f => f.url().includes(`%3A${id}&`) && f.url().includes('surface=boot'));
/** What this start found, once every frame that should run has said so. */
async function look(page, app) {
  const heard = await until(async () => await frameOf(app, 'reader')?.evaluate(() => window.__heard));
  const starts = {};
  for (const id of ['sample', 'skyloom']) starts[id] = await until(async () => {
    const seen = await frameOf(app, id)?.evaluate(async () => ({ state: (await (await import('atmos-sdk')).default.state.get())?.starts, page: Number(localStorage.getItem('starts')) }));
    return seen?.state && seen.page ? seen : null;
  });
  const listed = await page.evaluate(async () => [...await window.atmosCore.listPlugins(), ...await window.atmosCore.listServices()].map(e => [`${e.kind}:${e.id}`, `${e.access}/${e.status}/${e.active ? 'runs' : 'off'} ${e.version}`]));
  const wanted = new Set(ALL.map(([kind, id]) => `${kind}:${id}`)), vault = name => { try { return fs.readFileSync(path.join(installRoot, 'vault', name), 'utf8'); } catch { return null; } };
  return { heard, starts, list: Object.fromEntries(listed.filter(([ref]) => wanted.has(ref)).sort()), keys: vault('keys'), vault: vault('starts')?.length ?? 0 };
}
const approvals = () => fs.readFileSync(path.join(installRoot, 'extension-approvals.json'), 'utf8');
const ownFiles = () => fs.readdirSync(installRoot).filter(name => /^(extension|plugin|service)/.test(name) && !name.endsWith('.bak')).sort();

(async () => {
  try {
    // The Atmos before: installed, approved, turned off, as someone does it.
    await start(old, async page => {
      await page.evaluate(async () => {
        const core = window.atmosCore;
        await core.extensionManager.checkForUpdates();
        for (const [kind, id] of [['plugin', 'sample'], ['service', 'vault']]) await core.extensionManager.install(kind, id);
        const list = [...await core.listPlugins(), ...await core.listServices()];
        for (const id of ['greeter', 'skyloom', 'reader', 'sleeper']) { const e = list.find(item => item.id === id); await (core.approvePlugin ?? core.approveExtension)(e.kind, e.id, e.fingerprint); }
        await (core.setPluginEnabled ?? core.setExtensionEnabled)('plugin', 'sleeper', false);
      });
    });
    let last = await start(old, look);
    // Official ones installed wait for a yes once more, where Atmos asks for it.
    if (Object.values(last.list).some(what => /pending|needs|approval/.test(what))) await start(old, async page => page.evaluate(async () => {
      const core = window.atmosCore;
      for (const e of [...await core.listPlugins(), ...await core.listServices()]) if (['sample', 'vault'].includes(e.id) && !e.active) await (core.approvePlugin ?? core.approveExtension)(e.kind, e.id, e.fingerprint);
    }));
    last = await start(old, look);
    check('the Atmos before: what was installed and approved runs, what was turned off or waits doesn\'t', last.heard?.join() === 'blue,Hello, Rev' && last.keys === 'the only copy' && last.vault > 0 && last.starts.sample && last.starts.skyloom
      && ['plugin:sample', 'service:vault', 'service:greeter', 'plugin:skyloom', 'plugin:reader'].every(ref => /\/runs/.test(last.list[ref])) && ['plugin:sleeper', 'plugin:stranger'].every(ref => /\/off/.test(last.list[ref])), last);
    const approved = approvals(), files = ownFiles();
    for (const [name, which] of [['updated', repo], ['gone back', old], ['updated again', repo]]) {
      const now = await start(which, look);
      check(`${name}: the same run, wait and stay off`, JSON.stringify(now.list) === JSON.stringify(last.list), { now: now.list, before: last.list });
      check(`${name}: they still reach each other`, now.heard?.join() === 'blue,Hello, Rev', now.heard);
      check(`${name}: the keys are there, and their service ran`, now.keys === 'the only copy' && now.vault > last.vault, [now.keys, now.vault, last.vault]);
      check(`${name}: what each kept is there, and goes on`, ['sample', 'skyloom'].every(id => now.starts[id]?.state > last.starts[id].state && now.starts[id].page > last.starts[id].page), { now: now.starts, before: last.starts });
      check(`${name}: nothing approved is asked again, and nothing new is approved`, approvals() === approved);
      last = now;
    }
    const after = ownFiles().filter(name => !files.includes(name)), lost = files.filter(name => !fs.existsSync(path.join(installRoot, name)));
    check('the files Atmos keeps have the names they had', !lost.length && !after.length, { lost, after });
  } catch (error) { check('ran to the end', false, error.message.slice(0, 900)); }
  finally { fs.rmSync(home, { recursive: true, force: true }); console.log(`${passed}/${total}`); process.exit(passed === total ? 0 : 1); }
})();
