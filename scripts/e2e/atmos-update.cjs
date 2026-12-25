// Atmos updating itself (core/js/core/atmos-update.cjs), through Settings →
// Atmos, with a local source whose signed index names Atmos 99.0.0 and its
// AppImage ("installers"). Unpackaged, --update-test-appimage=<file> is the
// AppImage Atmos runs from, which an update replaces, and
// --update-test-install=<record> gets the relaunch from it instead of one
// being made.
//
//  1. The check finds 99.0.0, downloads (copies) and checks the AppImage by
//     itself: "Atmos 99.0.0 is ready to install … installs when you quit";
//     the Atmos button's dot says it's ready. "Update Atmos automatically"
//     is on.
//  2. Switched off, the row says Restart to install. Switched on again.
//  3. Quitting puts the checked AppImage in place of <file>, executable,
//     nothing left beside it, and doesn't start Atmos again.
//  4. The next start (still 99.0.0's predecessor, within the grace for an
//     attempt just made) finds the download again without copying it;
//     Restart to update puts it in place and starts Atmos again from <file>.
//  5. Restart to apply (the extensions' restart) with an update waiting
//     installs it instead of relaunching.
//  6. The source's AppImage changed after the index was signed: "It
//     couldn't be downloaded … doesn't match the signed index", with Try
//     again, and nothing is put in place on quit.
//  7. Automatic updates off from the start: "Atmos 99.0.0 is available"
//     with Download; Download makes it ready; quitting installs nothing.
//  8. The source unreachable at the next check: the update waiting stands,
//     its download is kept, and it installs on quit. At a new start with
//     the source unreachable: "Couldn't check", the download kept, and
//     ready again from it once the source is back.
//
// Usage: node scripts/e2e/atmos-update.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const crypto = require('crypto'), fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'atmos-update'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
const { trustedKeyEntry } = require(path.join(repo, 'core/js/core/extension-signing.cjs'));
const { buildIndex, installerEntry } = require(path.join(repo, 'scripts/extensions/pack-extensions.cjs'));
fs.mkdirSync(out, { recursive: true });

const key = crypto.generateKeyPairSync('ed25519');
const checks = [];
const check = (name, ok, detail = null) => { checks.push({ name, ok: !!ok, detail }); console.error(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === null ? '' : `: ${JSON.stringify(detail)}`}`); };
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/**
 * A home with a trusted test key, a source naming Atmos 99.0.0 and its AppImage, and the AppImage Atmos "runs
 * from" (<home>/Applications/Atmos.AppImage), which an update replaces.
 */
const RUNNING = 'the AppImage Atmos runs from';
async function world(prefix) {
  const iso = isolatedEnv(prefix);
  const trustedFile = path.join(iso.home, 'trusted-keys.json');
  fs.writeFileSync(trustedFile, JSON.stringify({ format: 1, keys: [trustedKeyEntry(key.publicKey, { note: 'e2e test key' })] }));
  const source = path.join(iso.home, 'source');
  fs.mkdirSync(source, { recursive: true });
  const appImage = path.join(source, 'Atmos-99.0.0.AppImage');
  fs.writeFileSync(appImage, crypto.randomBytes(3 * 1024 * 1024));
  // As a release names it (pack:extensions): this machine's architecture.
  const entry = await installerEntry(appImage, { platform: 'linux', arch: process.arch });
  buildIndex(source, key.privateKey, 'Test source', { core: { version: '99.0.0', installers: [entry] } });
  const target = path.join(iso.home, 'Applications', 'Atmos.AppImage');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, RUNNING);
  const record = path.join(iso.home, 'relaunch.json');
  const download = path.join(iso.installRoot, 'atmos-updates', 'Atmos-99.0.0.AppImage');
  return { ...iso, trustedFile, source, appImage, entry, target, record, download };
}
/** Whether the AppImage in place is 99.0.0's, executable, with nothing left beside it; or still the running one. */
const installed = w => fs.readFileSync(w.target).length === w.entry.size && sha(w.target) === w.entry.sha256
  && (fs.statSync(w.target).mode & 0o111) === 0o111 && JSON.stringify(fs.readdirSync(path.dirname(w.target))) === '["Atmos.AppImage"]';
const untouched = w => fs.readFileSync(w.target, 'utf8') === RUNNING;
const runningAgain = w => { fs.writeFileSync(w.target, RUNNING); fs.rmSync(w.record, { force: true }); };

async function launch(w) {
  const stand = [`--update-test-appimage=${w.target}`];
  const app = await electron.launch({
    executablePath: ELECTRON,
    // Its own source alone: never the official one on GitHub (9 October: reached over the network, it answered for
    // Atmos, so "offline at a new start" read "Up to date" instead of "Couldn't check").
    args: [repo, `--trusted-keys=${w.trustedFile}`, `--extension-source=${w.source}`, `--update-test-install=${w.record}`, '--no-built-in-sources', ...stand, '--no-sandbox', '--disable-gpu'],
    cwd: repo, env: w.env,
  });
  const logs = []; app.process().stdout.on('data', d => logs.push(String(d))); app.process().stderr.on('data', d => logs.push(String(d)));
  const page = await atmosWindow(app);
  await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
  await page.waitForTimeout(600);
  return { app, page, logs };
}

/** Settings → Atmos, where its version and updates are. */
async function openManager(page) {
  await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openAtmosSettings());
  await page.waitForSelector('.sm-manager-row[data-key="atmos"]', { timeout: 10000 });
}
/** Check the sources now: "Check now" when Atmos is up to date, the manager itself when an update is shown. */
async function checkNow(page) {
  const link = await page.$('.sm-manager-row[data-key="atmos"] [data-manager-action="check"]');
  if (link) return link.click();
  return page.evaluate(() => window.atmosCore.extensionManager.checkForUpdates());
}
const atmosRow = page => page.evaluate(() => {
  const row = document.querySelector('.sm-manager-row[data-key="atmos"]');
  const auto = document.querySelector('.sm-manager-row[data-key="atmos-auto"] input[type="checkbox"]');
  return {
    // Up to date or not is said by the icon's tooltip; what's on offer by the row's text.
    text: row ? `${row.innerText} ${[...row.querySelectorAll('[title]')].map(el => el.title).join(' ')}`.replace(/\s+/g, ' ').trim() : null,
    buttons: row ? [...row.querySelectorAll('button')].map(b => b.textContent.trim()) : [],
    auto: auto ? auto.checked : null,
  };
});
const waitRow = (page, pattern) => page.waitForFunction(source => {
  const row = document.querySelector('.sm-manager-row[data-key="atmos"]');
  return row && new RegExp(source).test(row.innerText);
}, pattern.source, { timeout: 30000 });
// What the Atmos button's dot says (atmos-status.js): not a session here, so no taskbar to draw it on.
const dotSaid = page => page.evaluate(async () => {
  let now = null;
  (await import('atmos-core/core/atmos-status.js')).onAtmosDot(value => { now = value; });
  return now?.said || null;
});
const readRecord = w => { try { return JSON.parse(fs.readFileSync(w.record, 'utf8')); } catch { return null; } };
const quit = async s => { await s.app.close(); };
const exited = app => new Promise(resolve => {
  if (app.process().exitCode !== null) return resolve(true);
  app.process().once('exit', () => resolve(true));
  setTimeout(() => resolve(false), 15000);
});

(async () => {
  const w = await world('atmos-update-');

  // 1. Downloaded and checked by itself.
  let s = await launch(w);
  await openManager(s.page);
  await checkNow(s.page);
  await waitRow(s.page, /ready to install/);
  let row = await atmosRow(s.page);
  await s.page.screenshot({ path: path.join(out, '1-ready.png') });
  check('1 ready to install, installs on quit', /Atmos 99\.0\.0 is ready to install/.test(row.text) && /installs when you quit Atmos/.test(row.text), row);
  check('1 Restart to update offered', row.buttons.includes('Restart to update'), row.buttons);
  check('1 automatic updates on by default', row.auto === true, row.auto);
  check('1 the Atmos button\'s dot says so', /Atmos 99\.0\.0 is ready: restart to update/.test(await dotSaid(s.page) || ''), await dotSaid(s.page));
  check('1 the AppImage downloaded and matching', fs.existsSync(w.download) && sha(w.download) === w.entry.sha256);
  check('1 nothing in place before quitting', untouched(w));

  // 2. Off: Restart to install; on again.
  await s.page.click('.sm-manager-row[data-key="atmos-auto"] .sm-toggle');
  await waitRow(s.page, /Restart to install it/);
  row = await atmosRow(s.page);
  check('2 off: restart to install, not on quit', row.auto === false && /Restart to install it/.test(row.text), row);
  check('2 the setting is saved', JSON.parse(fs.readFileSync(path.join(w.installRoot, 'atmos-update.json'), 'utf8')).auto === false);
  await s.page.click('.sm-manager-row[data-key="atmos-auto"] .sm-toggle');
  await waitRow(s.page, /installs when you quit/);
  check('2 on again', (await atmosRow(s.page)).auto === true);

  // 3. Quitting puts it in place.
  await quit(s);
  check('3 quitting puts the checked AppImage in place, executable, nothing left beside it', installed(w));
  check('3 and doesn\'t start Atmos again', readRecord(w) === null, readRecord(w));
  const attempt = JSON.parse(fs.readFileSync(path.join(w.installRoot, 'atmos-update.json'), 'utf8')).attempt;
  check('3 the attempt is recorded', attempt?.version === '99.0.0' && attempt?.from === require(path.join(repo, 'package.json')).version, attempt);

  // 4. Next start: found again; Restart to update.
  runningAgain(w);
  const before = fs.statSync(w.download).mtimeMs;
  s = await launch(w);
  await openManager(s.page);
  await checkNow(s.page);
  await waitRow(s.page, /ready to install/);
  check('4 the download is used again, not copied again', fs.statSync(w.download).mtimeMs === before);
  await s.page.screenshot({ path: path.join(out, '4-ready-again.png') });
  await s.page.click('.sm-manager-row[data-key="atmos"] [data-manager-action="install-atmos"]');
  check('4 Restart to update quits Atmos', await exited(s.app));
  check('4 Restart to update: in place, and Atmos started again from it', installed(w) && readRecord(w)?.relaunchFrom === w.target, readRecord(w));
  await s.app.close().catch(() => {});

  // 5. Restart to apply, with an update waiting, installs it.
  runningAgain(w);
  s = await launch(w);
  await openManager(s.page);
  await checkNow(s.page);
  await waitRow(s.page, /ready to install/);
  await s.page.evaluate(() => window.atmosCore.restartAtmos()).catch(() => {});
  check('5 Restart to apply quits Atmos', await exited(s.app));
  check('5 Restart to apply installs the update instead of relaunching', installed(w) && readRecord(w)?.relaunchFrom === w.target, readRecord(w));
  await s.app.close().catch(() => {});

  // 6. An AppImage that doesn't match the signed index.
  const w6 = await world('atmos-update-bad-');
  fs.writeFileSync(w6.appImage, crypto.randomBytes(w6.entry.size)); // same size, other bytes
  s = await launch(w6);
  await openManager(s.page);
  await checkNow(s.page);
  await waitRow(s.page, /couldn't be downloaded/);
  row = await atmosRow(s.page);
  await s.page.screenshot({ path: path.join(out, '6-mismatch.png') });
  check('6 refused with the reason', /doesn't match the signed index/.test(row.text), row.text);
  check('6 Try again offered', row.buttons.includes('Try again'), row.buttons);
  check('6 nothing kept', !fs.existsSync(w6.download) && !fs.readdirSync(path.dirname(w6.download)).some(name => name.endsWith('.part')));
  await quit(s);
  check('6 nothing put in place on quit', untouched(w6) && readRecord(w6) === null);

  // 7. Automatic updates off from the start.
  const w7 = await world('atmos-update-manual-');
  fs.writeFileSync(path.join(w7.installRoot, 'atmos-update.json'), JSON.stringify({ format: 1, auto: false }));
  s = await launch(w7);
  await openManager(s.page);
  await checkNow(s.page);
  await waitRow(s.page, /is available/);
  row = await atmosRow(s.page);
  await s.page.screenshot({ path: path.join(out, '7-available.png') });
  check('7 available, not downloaded', row.buttons.includes('Download') && !fs.existsSync(w7.download), row);
  await s.page.click('.sm-manager-row[data-key="atmos"] [data-manager-action="get-atmos"]');
  await waitRow(s.page, /ready to install/);
  row = await atmosRow(s.page);
  check('7 Download makes it ready, to install on restart', /Restart to install it/.test(row.text), row.text);
  await quit(s);
  check('7 nothing put in place on quit with automatic updates off', untouched(w7));

  // 8. The source unreachable at the next check: the update waiting stands.
  const w8 = await world('atmos-update-offline-');
  s = await launch(w8);
  await openManager(s.page);
  await checkNow(s.page);
  await waitRow(s.page, /ready to install/);
  fs.renameSync(w8.source, `${w8.source}-gone`);
  await checkNow(s.page);
  await s.page.waitForTimeout(1500);
  row = await atmosRow(s.page);
  check('8 offline: the update waiting stands', /ready to install/.test(row.text), row.text);
  check('8 offline: its download is kept', fs.existsSync(w8.download));
  await quit(s);
  check('8 offline: it still installs on quit', installed(w8));
  // A new session whose first check can't reach the source: the download stays for later.
  runningAgain(w8);
  fs.writeFileSync(path.join(w8.installRoot, 'atmos-update.json'), JSON.stringify({ format: 1 })); // as if never attempted
  s = await launch(w8);
  await openManager(s.page);
  await checkNow(s.page);
  await s.page.waitForTimeout(1500);
  row = await atmosRow(s.page);
  check('8 offline at a new start: says it couldn\'t check', /Couldn't check/.test(row.text), row.text);
  check('8 offline at a new start: the download is kept', fs.existsSync(w8.download));
  fs.renameSync(`${w8.source}-gone`, w8.source);
  await checkNow(s.page);
  await waitRow(s.page, /ready to install/);
  check('8 back online: ready again from the kept download', true);
  await quit(s);

  const failed = checks.filter(item => !item.ok);
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ checks, failed: failed.length }, null, 2));
  console.log(JSON.stringify({ passed: checks.length - failed.length, failed: failed.map(item => item.name) }, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
