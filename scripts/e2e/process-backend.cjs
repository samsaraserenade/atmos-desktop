// A main.cjs in a process of its own ("backend": "process"; extension-process.cjs):
// a bundled probe whose main.cjs says which process it runs in, keeps a secret
// with safeStorage, knows its calling frame, then holds its own thread for two
// seconds (Atmos's main process still answers meanwhile) and ends its process
// (the next call fails at once, saying so; Atmos carries on).
// Usage: node scripts/e2e/process-backend.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'process-backend'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
const { home, env } = isolatedEnv('atmos-process-backend-');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Bundled with this run only (--extensions-root), so its main.cjs runs.
const bundled = path.join(home, 'bundled');
const probe = path.join(bundled, 'plugins', 'process-probe');
fs.mkdirSync(path.join(bundled, 'services'), { recursive: true });
fs.mkdirSync(probe, { recursive: true });
fs.writeFileSync(path.join(probe, 'extension.json'), JSON.stringify({
  apiVersion: 4, displayName: 'Process Probe', backend: 'process',
  permissions: { ipc: true, electron: ['app', 'safeStorage'] }, contributes: { panel: { label: 'Process Probe' } },
}));
fs.writeFileSync(path.join(probe, 'main.cjs'), `
module.exports = async context => {
  context.handle('where', event => ({
    pid: process.pid, utility: !!process.parentPort, userData: context.app.getPath('userData'),
    frame: event.callerFrame?.id ?? null, sender: event.sender?.id ?? null,
  }));
  context.handle('seal', async (_event, text) => {
    if (!context.safeStorage.isEncryptionAvailable()) return { available: false };
    const sealed = await context.safeStorage.encryptString(text);
    return { available: true, differs: sealed.toString('utf8') !== text, back: await context.safeStorage.decryptString(sealed) };
  });
  context.handle('hold', (_event, ms) => { const until = Date.now() + ms; while (Date.now() < until); return 'held'; });
  context.handle('end', () => { setTimeout(() => process.exit(3), 20); return 'ending'; });
};
`);
fs.writeFileSync(path.join(probe, 'panel.js'), `
import atmos from 'atmos-sdk';
window.__where = await atmos.invoke('plugin:process-probe', 'where');
`);

(async () => {
  const checks = {};
  const details = {};
  const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok) details[name] = detail; };
  const app = await electron.launch({ executablePath: ELECTRON, args: [repo, `--extensions-root=${bundled}`, '--no-sandbox', '--disable-gpu'], cwd: repo, env });
  const page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
  const mainPid = await app.evaluate(() => process.pid);
  const call = (name, ...args) => page.evaluate(([n, a]) => window.atmosCore.invokeExtensionAs('plugin:process-probe', 'plugin', 'process-probe', n, ...a).then(value => ({ value }), error => ({ error: String(error?.message || error) })), [name, args]);

  const where = await call('where');
  check('its main.cjs runs in a process of its own, not Atmos\'s main process', where.value?.utility === true && where.value.pid !== mainPid, { where, mainPid });
  check('…with Atmos\'s folder for its data', where.value?.userData === await app.evaluate(({ app: a }) => a.getPath('userData')), where);

  await page.evaluate(async () => (await import('atmos-core/desktop/panel-registry.js')).activatePanelPlugin('process-probe'));
  let fromFrame = null;
  for (let i = 0; i < 100 && !fromFrame; i++) {
    const frame = page.frames().find(f => f.url().includes('ext=plugin%3Aprocess-probe') && f.url().includes('surface=panel'));
    fromFrame = frame ? await frame.evaluate(() => window.__where).catch(() => null) : null;
    if (!fromFrame) await wait(100);
  }
  check('called from its panel\'s frame: the frame is named, the page its sender', typeof fromFrame?.frame === 'string' && Number.isInteger(fromFrame.sender), fromFrame);

  const seal = await call('seal', 'a key');
  check('safeStorage through the main process: sealed, and opened again (or said to be unavailable here)', seal.value?.available === false || (seal.value?.differs === true && seal.value.back === 'a key'), seal);

  // Its thread held for two seconds: Atmos's main process answers meanwhile.
  const held = call('hold', 2000);
  await wait(200);
  const started = Date.now();
  let answers = 0;
  while (Date.now() - started < 1200) { await page.evaluate(() => window.atmosCore.getAppVersion()); answers += 1; }
  const slowest = await (async () => { const t = Date.now(); await page.evaluate(() => window.atmosCore.getAppVersion()); return Date.now() - t; })();
  check('while it holds its own thread, Atmos\'s main process still answers', answers >= 10 && slowest < 500, { answers, slowest });
  check('…and its held call answers once it lets go', (await held).value === 'held');

  check('it ends its own process: said', (await call('end')).value === 'ending');
  await wait(600);
  const after = await call('where');
  check('…a call to it then fails at once, and Atmos carries on', typeof after.error === 'string' && await page.evaluate(() => window.atmosCore.getAppVersion()) !== undefined, after);
  await wait(2500);
  const again = await call('where');
  check('…and it\'s started again, in a new process', Number.isInteger(again.value?.pid) && again.value.pid !== where.value?.pid, again);
  const status = await page.evaluate(() => window.atmosCore.extensionManager?.status?.().catch(() => null) ?? null).catch(() => null);
  details.status = status ? JSON.stringify(status).match(/Stopped: its process ended[^"]*/)?.[0] ?? null : null;

  await app.close();
  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
  const result = { passed: Object.keys(checks).length - failed.length, total: Object.keys(checks).length, checks, details };
  fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
