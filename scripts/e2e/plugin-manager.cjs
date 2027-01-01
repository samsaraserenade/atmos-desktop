// The plugin manager with Sample (an official-style fixture,
// scripts/e2e/fixtures/official), through Settings → Extensions:
//
//  1. A local source (a folder with a signed index.json and .atmos packages,
//     as pack:extensions writes them). Settings → Plugins has Sample
//     Available; Install stages it, and the Atmos button's dot turns the
//     attention colour and asks for a restart.
//  2. After the restart it loads as Official from the installed folder. A
//     value saved in its state stands in for its data.
//  3. 0.9.1 is published: the update shows (nothing downloads until
//     Update), Update, restart: 0.9.1 runs, and the kept 0.9.0 stays
//     through that first session and is gone at the next start.
//  4. Remove, keeping its data (the default): its card says it's removed at
//     the restart, dimmed, and it stops at once; Undo keeps it (it starts
//     again at the restart); removed again, restart: gone. Install again:
//     its saved value is still there.
//  5. Remove, deleting its data: after reinstalling, the value is gone.
//  6. A package changed on the source after its index was signed is refused
//     with the reason shown.
//  7. The index names a newer Atmos: "Atmos 99.0.0 is available" on the
//     page and on the Atmos button's dot.
//  8. A signed 0.9.4 whose background frame fails to load: it loads, its
//     frame fails, Settings says the update didn't start; at the next start
//     the kept 0.9.1 runs instead.
//
// Usage: node scripts/e2e/plugin-manager.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const crypto = require('crypto'), fs = require('fs'), os = require('os'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'extension-manager'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
const { createHasher, listFiles } = require(path.join(repo, 'core/plugins/plugin-integrity.cjs'));
const { signPlugin, trustedKeyEntry } = require(path.join(repo, 'core/plugins/plugin-signing.cjs'));
const { packFolder } = require(path.join(repo, 'core/plugins/plugin-package.cjs'));
const { bundleFilters, copyBundled, buildIndex } = require(path.join(repo, 'scripts/plugins/pack-plugins.cjs'));
fs.mkdirSync(out, { recursive: true });
const { home, env, installRoot: cfg } = isolatedEnv('atmos-manager-');
const userData = cfg; // Electron's user data and the install folder are both ~/.config/atmos here

const key = crypto.generateKeyPairSync('ed25519');
const trustedFile = path.join(home, 'trusted-keys.json');
fs.writeFileSync(trustedFile, JSON.stringify({ format: 1, keys: [trustedKeyEntry(key.publicKey, { note: 'e2e test key' })] }));

// The source: Sample packed and signed as pack:extensions does.
const source = path.join(home, 'source');
fs.mkdirSync(source, { recursive: true });
function publish(version, { broken = false } = {}) {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-pack-'));
  const dir = path.join(staging, 'sample');
  copyBundled(path.join(__dirname, 'fixtures', 'official'), 'plugins', 'sample', dir, bundleFilters(repo));
  const manifest = path.join(dir, 'extension.json');
  fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace(/"version": "[^"]+"/, `"version": "${version}"`));
  // Signed and verified, but its background frame throws as it loads.
  if (broken) fs.writeFileSync(path.join(dir, 'boot.js'), "throw new Error('broken on purpose');\n");
  signPlugin(dir, { kind: 'plugin', id: 'sample', privateKey: key.privateKey, hasher: createHasher(null) });
  fs.writeFileSync(path.join(source, `sample-${version}.atmos`), packFolder(dir, listFiles));
  fs.rmSync(staging, { recursive: true, force: true });
  buildIndex(source, key.privateKey, 'Test source', { featured: ['sample'] });
}
publish('0.9.0');

// Bundled plugins as in the repo (Sample isn't one).
const bundled = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-bundled-'));
for (const kind of ['plugins', 'services']) {
  if (!fs.existsSync(path.join(repo, kind))) continue;
  fs.cpSync(path.join(repo, kind), path.join(bundled, kind), { recursive: true, filter: src => !/node_modules|[\\/]tests[\\/]|_to_delete|backups/.test(src) });
}
for (const id of fs.existsSync(path.join(repo, 'services')) ? fs.readdirSync(path.join(repo, 'services')) : []) {
  const nm = path.join(repo, 'services', id, 'node_modules');
  if (fs.existsSync(nm)) fs.symlinkSync(nm, path.join(bundled, 'services', id, 'node_modules'), 'dir');
}

async function launch() {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${bundled}`, `--trusted-keys=${trustedFile}`, `--extension-source=${source}`, '--no-sandbox', '--disable-gpu'],
    cwd: repo, env,
  });
  const logs = []; app.process().stdout.on('data', d => logs.push(String(d))); app.process().stderr.on('data', d => logs.push(String(d)));
  const page = await atmosWindow(app);
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/TUNNEL|Failed to load resource|rate fetch|ERR_NAME|net::/.test(m.text())) errors.push(m.text()); });
  await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
  await page.waitForTimeout(600);
  return { app, page, logs, errors };
}
const sample = page => page.evaluate(async () => {
  const p = (await window.atmosCore.listPlugins()).find(item => item.id === 'sample');
  return p ? `${p.access}/${p.status}/${p.active ? 'active' : 'off'} ${p.source} ${p.version}` : null;
});
// What the Atmos button's dot says (atmos-status.js): not a session here, so no taskbar to draw it on.
const dot = page => page.evaluate(async () => {
  let now = null;
  (await import('atmos-core/desktop/atmos-status.js')).onAtmosDot(value => { now = value; });
  return now;
});
/** Open Settings → Plugins. */
async function openManager(page, shot) {
  await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openPluginManager());
  await page.waitForSelector('#sm-header-actions .sx-tabs', { timeout: 10000 });
  await page.waitForTimeout(300);
  if (shot) await page.screenshot({ path: path.join(out, shot) });
}
const rows = page => page.evaluate(() => [...document.querySelectorAll('#settings-menu-list .sm-manager-heading, #settings-menu-list .sm-manager-row, #settings-menu-list .sm-manager-source, #settings-menu-list .sm-manager-problem')]
  .map(el => el.innerText.replace(/\s+/g, ' ').trim()));
/** A button on a plugin's own page (the store, 6 Dec): opened first when it isn't. */
async function press(page, key, action) {
  const selector = `.sx-detail [data-key="${key}"] [data-manager-action="${action}"]`;
  if (!(await page.$(selector))) {
    const [kind, id] = key.split(':');
    await page.evaluate(async ([k, i]) => (await import('atmos-core/settings/settings-menu.js')).openPluginCard(k, i), [kind, id]);
    await page.waitForSelector(selector, { timeout: 20000 });
  }
  await page.click(selector);
}
/** Sample offered to install again (the check has read the source). */
async function installable(page) {
  for (let at = 0; at < 100; at += 1) {
    if (await page.evaluate(async () => (await window.atmosCore.extensionManager.status()).status.packages.some(item => item.id === 'sample' && item.action === 'install'))) return;
    await page.waitForTimeout(200);
  }
  throw new Error('Sample isn\'t offered to install');
}
// An update offered: the Updates tab's count.
const updateOffered = () => !!document.querySelector('#sm-header-actions .sx-tabs .sx-pill');
const waitFor = (page, fn, arg) => page.waitForFunction(fn, arg, { timeout: 20000 });
const sampleState = async page => {
  const frame = page.frames().find(f => f.url().includes('ext=plugin%3Asample') && f.url().includes('surface=boot'));
  if (!frame) return 'no frame';
  return frame.evaluate(async () => (await (await import('atmos-sdk')).default.state.get()).e2eMarker ?? null);
};
/** What's installed waits for you: approve Sample (a sandboxed one loads at once). */
async function approveSample(page) {
  await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openPluginCard('plugin', 'sample'));
  await page.waitForSelector('.sm-extension-card[data-key="plugin:sample"] [data-trust-action="approve"]', { state: 'attached', timeout: 20000 });
  await page.evaluate(() => document.querySelector('.sm-extension-card[data-key="plugin:sample"] [data-trust-action="approve"]').click());
  for (let at = 0; at < 100 && !page.frames().some(f => f.url().includes('ext=plugin%3Asample') && f.url().includes('surface=boot')); at += 1) await page.waitForTimeout(200);
  await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).closeSettingsMenu());
}
async function setSampleState(page, value) {
  const frame = page.frames().find(f => f.url().includes('ext=plugin%3Asample') && f.url().includes('surface=boot'));
  await frame.evaluate(async v => (await import('atmos-sdk')).default.state.update({ e2eMarker: v }), value);
  await page.waitForTimeout(800); // the page saves state after 250 ms
}

const r = { home };
(async () => {

  // 1. Available → Install.
  let s = await launch();
  r['1-before'] = await sample(s.page);
  await openManager(s.page);
  await s.page.click('#sm-header-actions [data-manager-action="check"]'); // the Plugins page's own
  await waitFor(s.page, () => [...document.querySelectorAll('.sx-card')].some(card => /Sample/.test(card.textContent)));
  // The store (6 Dec): featured, its banner from the source (checked against the signed index), and its page.
  await waitFor(s.page, () => document.querySelector('.sx-featured .sx-banner.sx-has-media'));
  await s.page.screenshot({ path: path.join(out, '10-available.png') });
  r['1-available'] = await rows(s.page);
  r['1-featuredBanner'] = true;
  if (await s.page.evaluate(() => !!document.querySelector('.sx-card .sx-about, .sx-card .sx-line'))) throw new Error('a card on the front has a description: that\'s for its page');
  await s.page.click('.sx-featured .sx-name');
  await waitFor(s.page, () => document.querySelector('.sx-detail .sx-shot img:not([hidden])') && document.querySelector('.sx-detail .sx-hero-banner.sx-has-media'));
  r['1-page'] = await s.page.evaluate(() => ({
    links: [...document.querySelectorAll('.sx-detail [data-store-link]')].map(link => link.dataset.storeLink),
    about: document.querySelectorAll('.sx-detail .sx-about').length,
    badge: document.querySelector('.sx-detail .sx-badge')?.textContent.trim(),
  }));
  await s.page.screenshot({ path: path.join(out, '12-page.png') });
  await s.page.click('.sx-detail [data-store-back]');
  await press(s.page, 'plugin:sample', 'install');
  await waitFor(s.page, () => /Waiting for a restart|when Atmos restarts/.test(document.getElementById('settings-menu-list').textContent));
  await s.page.screenshot({ path: path.join(out, '11-pending.png') });
  r['1-pending'] = await rows(s.page);
  r['1-dot'] = await dot(s.page);
  r['1-errors'] = s.errors;
  await s.app.close();

  // 2. Installed and running; save a value in its state.
  s = await launch();
  r['2-after'] = await sample(s.page);
  r['2-dot'] = await dot(s.page);
  await approveSample(s.page);
  r['2-approved'] = await sample(s.page);
  await setSampleState(s.page, 'kept');
  r['2-state'] = await sampleState(s.page);
  await s.app.close();

  // 3. An update.
  publish('0.9.1');
  s = await launch();
  await openManager(s.page);
  await s.page.click('#sm-header-actions [data-manager-action="check"]'); // the Plugins page's own
  await waitFor(s.page, updateOffered);
  await s.page.screenshot({ path: path.join(out, '30-update.png') });
  // Its own page while installed (7 Dec): the switch, Details, Access.
  await s.page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openPluginCard('plugin', 'sample'));
  await s.page.waitForSelector('.sx-detail .sx-own', { timeout: 20000 });
  await s.page.screenshot({ path: path.join(out, '31-installed-page.png') });
  r['3-page'] = await s.page.evaluate(() => ({ access: document.querySelectorAll('.sx-detail .sx-access li').length, versionLines: [...document.querySelectorAll('.sx-detail .sx-own li')].filter(li => /^Version /.test(li.textContent)).length }));
  r['3-update'] = await rows(s.page);
  r['3-dot'] = await dot(s.page);
  r['3-downloadedBeforeUpdate'] = fs.existsSync(path.join(userData, 'extension-staging')) ? fs.readdirSync(path.join(userData, 'extension-staging')) : [];
  await press(s.page, 'plugin:sample', 'install');
  await waitFor(s.page, () => /Updates to 0\.9\.1 when Atmos restarts/.test(document.getElementById('settings-menu-list').textContent));
  await s.app.close();
  s = await launch();
  r['3-after'] = await sample(s.page);
  r['3-previousKept'] = fs.existsSync(path.join(userData, 'extension-previous', 'plugins', 'sample'));
  r['3-state'] = await sampleState(s.page);
  await s.app.close();
  s = await launch();
  r['3-previousGoneNextStart'] = !fs.existsSync(path.join(userData, 'extension-previous', 'plugins', 'sample'));

  // 4. Remove, keeping its data (the default choice).
  await openManager(s.page);
  r['4-page'] = await rows(s.page);
  await press(s.page, 'plugin:sample', 'ask-remove');
  await s.page.screenshot({ path: path.join(out, '40-remove-confirm.png') });
  r['4-confirm'] = await s.page.evaluate(() => document.querySelector('.sm-manager-confirm')?.innerText.replace(/\s+/g, ' ').trim());
  r['4-defaultChoice'] = await s.page.evaluate(() => document.querySelector('.sm-manager-confirm input:checked')?.value);
  r['4-runningBefore'] = await sampleState(s.page) !== 'no frame';
  await press(s.page, 'plugin:sample', 'remove');
  // Its card says so at once, dimmed, with Undo; a sandboxed one stops now.
  const removingCard = () => s.page.evaluate(() => document.querySelector('.sm-removing[data-key="plugin:sample"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null);
  await waitFor(s.page, () => /It has stopped/.test(document.querySelector('.sm-removing[data-key="plugin:sample"]')?.textContent || ''));
  await s.page.screenshot({ path: path.join(out, '41-removing.png') });
  r['4-removing'] = await removingCard();
  r['4-stoppedNow'] = await sampleState(s.page) === 'no frame';
  r['4-noProblem'] = !(await s.page.evaluate(() => [...document.querySelectorAll('.sm-manager-problem')].some(el => /Sample/.test(el.textContent))));
  r['4-notTwice'] = !/Waiting for a restart/.test(await s.page.evaluate(() => document.getElementById('settings-menu-list').textContent));
  // Undo: kept, and it starts again at the restart.
  await press(s.page, 'plugin:sample', 'cancel');
  await waitFor(s.page, () => /Kept\. It starts again when Atmos restarts/.test(document.querySelector('.sm-extension-card[data-key="plugin:sample"]')?.textContent || ''));
  r['4-undone'] = (await s.page.evaluate(async () => (await window.atmosCore.extensionManager.status()).status.pending.length)) === 0;
  // And removed again.
  await press(s.page, 'plugin:sample', 'ask-remove');
  await press(s.page, 'plugin:sample', 'remove');
  await waitFor(s.page, () => /Its settings and data are kept/.test(document.querySelector('.sm-removing[data-key="plugin:sample"]')?.textContent || ''));
  r['4-removingAgain'] = await removingCard();
  await s.app.close();
  s = await launch();
  r['4-afterRemove'] = await sample(s.page);
  r['4-folderGone'] = !fs.existsSync(path.join(cfg, 'plugins', 'sample'));
  await openManager(s.page);
  await s.page.click('#sm-header-actions [data-manager-action="check"]'); // the Plugins page's own
  await installable(s.page);
  await press(s.page, 'plugin:sample', 'install');
  await waitFor(s.page, () => /Waiting for a restart|when Atmos restarts/.test(document.getElementById('settings-menu-list').textContent));
  await s.app.close();
  s = await launch();
  r['4-reinstalled'] = await sample(s.page);
  r['4-stateKept'] = await sampleState(s.page);

  // 5. Remove, deleting its data.
  await openManager(s.page);
  await press(s.page, 'plugin:sample', 'ask-remove');
  await s.page.check('.sm-manager-confirm input[value="delete"]');
  await press(s.page, 'plugin:sample', 'remove');
  await waitFor(s.page, () => /Its settings and data go with it/.test(document.querySelector('.sm-removing[data-key="plugin:sample"]')?.textContent || ''));
  await s.app.close();
  s = await launch();
  r['5-afterRemove'] = await sample(s.page);
  await s.page.waitForTimeout(500);
  await openManager(s.page);
  await s.page.click('#sm-header-actions [data-manager-action="check"]'); // the Plugins page's own
  await installable(s.page);
  await press(s.page, 'plugin:sample', 'install');
  await waitFor(s.page, () => /Waiting for a restart|when Atmos restarts/.test(document.getElementById('settings-menu-list').textContent));
  await s.app.close();
  s = await launch();
  r['5-reinstalled'] = await sample(s.page);
  r['5-stateAfterDelete'] = await sampleState(s.page);

  // 6. A package changed on the source after the index was signed.
  publish('0.9.2');
  fs.appendFileSync(path.join(source, 'sample-0.9.2.atmos'), 'x');
  await openManager(s.page);
  await s.page.click('#sm-header-actions [data-manager-action="check"]'); // the Plugins page's own
  await waitFor(s.page, updateOffered);
  await press(s.page, 'plugin:sample', 'install');
  await waitFor(s.page, () => document.querySelector('[data-key="plugin:sample"] .sm-trust-error:not([hidden])'));
  await s.page.screenshot({ path: path.join(out, '60-refused.png') });
  r['6-error'] = await s.page.evaluate(() => document.querySelector('[data-key="plugin:sample"] .sm-trust-error:not([hidden])')?.textContent);
  r['6-pending'] = await s.page.evaluate(async () => (await window.atmosCore.extensionManager.status()).status.pending.length);

  // 7. The source's signed index names a newer Atmos: the Atmos button's dot
  //    and the top of Settings (Atmos's block, above the page list) say so,
  //    with an Update button (not pressed: it runs the installer).
  fs.rmSync(path.join(source, 'sample-0.9.2.atmos'));
  buildIndex(source, key.privateKey, 'Test source', { core: { version: '99.0.0' } });
  await s.page.click('#sm-header-actions [data-manager-action="check"]'); // the Plugins page's own
  await s.page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openAtmosSettings());
  await waitFor(s.page, () => /Atmos 99\.0\.0 is available/.test(document.getElementById('sm-atmos').textContent));
  await s.page.screenshot({ path: path.join(out, '70-atmos-update.png') });
  r['7-atmosRow'] = await s.page.evaluate(() => document.querySelector('.sm-manager-row[data-key="atmos"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null);
  r['7-update'] = await s.page.evaluate(() => !!document.querySelector('.sm-manager-row[data-key="atmos"] [data-manager-action="update-atmos"]'));
  r['7-dot'] = await dot(s.page);
  r['errors'] = s.errors;

  // 8. An update that loads but doesn't start: its background frame throws.
  //    (Removed and installed again since step 2, so it's asked for again: approved here.)
  await approveSample(s.page);
  buildIndex(source, key.privateKey, 'Test source');
  publish('0.9.4', { broken: true });
  await openManager(s.page);
  await s.page.click('#sm-header-actions [data-manager-action="check"]'); // the Plugins page's own
  await waitFor(s.page, updateOffered);
  await press(s.page, 'plugin:sample', 'install');
  await waitFor(s.page, () => /Updates to 0\.9\.4 when Atmos restarts/.test(document.getElementById('settings-menu-list').textContent));
  await s.app.close();
  s = await launch();
  r['8-loaded'] = await sample(s.page);
  const failedRecord = async () => (await s.page.evaluate(async () => (await window.atmosCore.extensionManager.status()).status.applied))
    .find(record => record.id === 'sample' && record.failed) || null;
  for (let i = 0; i < 50 && !(await failedRecord()); i++) await s.page.waitForTimeout(200);
  r['8-recorded'] = await failedRecord();
  await openManager(s.page);
  r['8-says'] = await s.page.evaluate(() => [...document.querySelectorAll('.sm-manager-problem')].map(el => el.textContent.trim()).find(text => /sample/.test(text)) || null);
  await s.app.close();
  s = await launch();
  r['8-next'] = await sample(s.page);
  r['8-state'] = await sampleState(s.page);
  await s.app.close();
  // What this script checks of an update that fails (the rest is read from its report).
  r.ok = r['1-featuredBanner'] === true && r['1-page']?.links?.length === 2 && r['1-page']?.about === 2 && r['1-page']?.badge === 'Signed'
    && r['3-previousKept'] === true
    && r['4-runningBefore'] === true && r['4-stoppedNow'] === true && r['4-notTwice'] === true && r['4-noProblem'] === true && r['4-undone'] === true
    && /Removed when Atmos restarts/.test(r['4-removing'] || '') && r['4-afterRemove'] === null && r['3-previousGoneNextStart'] === true
    && /installed 0\.9\.4$/.test(r['8-loaded'] || '') && r['8-recorded']?.failed === true
    && /didn't start/.test(r['8-says'] || '') && /previous 0\.9\.1$/.test(r['8-next'] || '');

  console.log(JSON.stringify(r, null, 1));
  if (!r.ok) process.exit(1);
})().catch(e => { console.log(JSON.stringify(r, null, 1)); console.error(e); process.exit(1); });
