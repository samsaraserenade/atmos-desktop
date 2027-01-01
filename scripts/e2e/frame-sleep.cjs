// Idle plugin frames put to sleep, in a real Atmos: a hidden panel sleeps and comes back when it's shown, its
// saved state kept; a boot frame sleeps only if its extension.json says it may ("sleeps"), and wakes for a command;
// one playing sound stays, and so does one that says it's busy.
// Usage: node scripts/e2e/frame-sleep.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const repo = path.resolve(__dirname, '../..');
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
const { env, installRoot } = isolatedEnv('atmos-frame-sleep-');
const IDLE = 1200;

const extension = (id, contributes, files, { exports = {}, permissions = {} } = {}) => {
  const dir = path.join(installRoot, 'plugins', id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'extension.json'), JSON.stringify({ apiVersion: 4, version: '1.0.0', publisher: 'test', exports, displayName: id, description: id, contributes, permissions }));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
};
const PANEL = `import atmos from 'atmos-sdk';
  const saved = await atmos.state.get() || {};
  await atmos.state.update({ starts: (saved.starts || 0) + 1 });
  window.__starts = (saved.starts || 0) + 1; window.__atmos = atmos;
  document.body.textContent = 'here';
  addEventListener('click', () => { const c = window.__sound = new AudioContext(), o = c.createOscillator(); o.connect(c.destination); o.start(); });`;
const BOOT = "import atmos from 'atmos-sdk'; window.__here = true; atmos.commands?.handle?.('hi', { run: () => 'hello' });";
extension('sleep-quiet', { panel: { label: 'Quiet' } }, { 'panel.js': PANEL });
extension('sleep-boot-stays', { boot: true }, { 'boot.js': BOOT });
extension('sleep-boot-sleeps', { boot: { sleeps: true } }, { 'boot.js': BOOT });

// Waits to be asked; keeps values another reads, with nothing of it running.
extension('sleep-asked', { boot: { starts: 'when-asked' }, settings: { label: 'Asked' } }, {
  'boot.js': "import atmos from 'atmos-sdk'; window.__here = true; atmos.expose({ teams: () => 'told' }); atmos.commands?.handle?.('hi', { run: () => 'hello' });",
  'settings.js': "import atmos from 'atmos-sdk'; window.__atmos = atmos;",
}, { exports: { methods: { teams: 'all' }, config: { teams: 'all' } } });
extension('sleep-reader', { boot: true }, {
  'boot.js': "import atmos from 'atmos-sdk'; window.__atmos = atmos; window.__heard = []; atmos.config.onChange('plugin:sleep-asked', value => window.__heard.push(value));",
}, { permissions: { invokes: ['plugin:sleep-asked', 'plugin:sleep-gone'] } });

const checks = [];
const check = (name, ok, detail = null) => { checks.push({ name, ok: !!ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === null ? '' : `: ${JSON.stringify(detail)}`}`); };
async function launch() {
  const app = await electron.launch({ executablePath: ELECTRON, args: [repo, '--no-sandbox', '--disable-gpu'], cwd: repo, env });
  const page = await atmosWindow(app);
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
  return { app, page };
}
(async () => {
  let s = await launch();
  await s.page.evaluate(async () => { for (const e of await window.atmosCore.listPlugins()) if (e.id.startsWith('sleep-')) await window.atmosCore.approvePlugin('plugin', e.id, e.fingerprint); });
  await s.app.close();
  s = await launch();
  const { page } = s;
  const frame = (id, surface = 'panel') => page.frames().find(f => f.url().includes(`ext=${encodeURIComponent(`plugin:${id}`)}`) && f.url().includes(`surface=${surface}`));
  const until = async (test, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end; await page.waitForTimeout(50)) if (await test()) return true; return false; };
  const show = id => page.evaluate(async name => (await import('atmos-core/desktop/panel-registry.js')).activatePanelPlugin(name), id);
  // Hidden, not closed, as in a window put away: the page's own switching would take the panel out of it.
  const hide = async id => { await (await frame(id).frameElement()).evaluate(el => { window.__held = el.parentElement; document.activeElement?.blur(); window.__held.hidden = true; dispatchEvent(new Event('resize')); }); };
  const back = () => page.evaluate(() => { window.__held.hidden = false; dispatchEvent(new Event('resize')); });
  const starts = id => frame(id)?.evaluate(() => window.__starts).catch(() => null);
  const sleeping = () => page.evaluate(async () => (await import('atmos-core/plugins/plugin-frame-host.js')).listPluginFrameSleep().map(f => ({ of: `${f.extension}/${f.surface}`, asleep: f.sleeping, busy: f.busy, visible: f.visible })));

  await until(() => frame('sleep-boot-stays', 'boot') && frame('sleep-boot-sleeps', 'boot'));
  await until(() => frame('sleep-reader', 'boot'));
  await until(() => frame('sleep-reader', 'boot')?.evaluate(() => !!window.__atmos).catch(() => false));
  const reader = fn => frame('sleep-reader', 'boot').evaluate(fn);
  check('one that waits to be asked isn\'t started', !frame('sleep-asked', 'boot'));
  check('…what it shares can be read all the same: nothing yet', JSON.stringify(await reader(() => window.__atmos.config.get('plugin:sleep-asked'))) === '{}');
  check('…and one that isn\'t installed is null', await reader(() => window.__atmos.config.get('plugin:sleep-gone')) === null);
  await page.evaluate(async () => { const host = document.body.appendChild(Object.assign(document.createElement('div'), { id: 'asked-settings' })); const registry = await import('atmos-core/settings/settings-registry.js'); registry.mountSettingsPanel(registry.listSettingsPanels().find(item => /sleep-asked/.test(item.id)).id, host); });
  await until(() => frame('sleep-asked', 'settings'));
  await until(() => frame('sleep-asked', 'settings').evaluate(() => !!window.__atmos));
  await frame('sleep-asked', 'settings').evaluate(() => window.__atmos.state.update({ teams: ['Rovers'], secret: 'mine' }));
  check('its settings saved: a reader hears what\'s shared, and nothing else', await until(async () => JSON.stringify(await reader(() => window.__heard)) === '[{"teams":["Rovers"]}]'), await reader(() => window.__heard));
  check('…and reads it, still with nothing of it running', JSON.stringify(await reader(() => window.__atmos.config.get('plugin:sleep-asked'))) === '{"teams":["Rovers"]}' && !frame('sleep-asked', 'boot'));
  await page.evaluate(() => document.getElementById('asked-settings').remove());
  check('a call starts it, and is answered', await reader(() => window.__atmos.call('plugin:sleep-asked', 'teams')) === 'told' && !!frame('sleep-asked', 'boot'));
  await show('sleep-quiet');
  await until(async () => await starts('sleep-quiet') === 1);
  await page.evaluate(async ms => (await import('atmos-core/plugins/plugin-frame-host.js')).setPluginFrameSleepThreshold(ms), IDLE);
  await page.waitForTimeout(IDLE * 2);
  check('a panel you look at stays', !!frame('sleep-quiet'), await sleeping());
  check('a boot frame that says it may sleeps', !frame('sleep-boot-sleeps', 'boot'), await sleeping());
  check('…and so does one that was asked, once it\'s idle', !frame('sleep-asked', 'boot'), await sleeping());
  check('…one that doesn\'t say so stays', !!frame('sleep-boot-stays', 'boot'), await sleeping());

  await hide('sleep-quiet');
  check('a hidden panel sleeps', await until(() => !frame('sleep-quiet')), await sleeping());
  await back();
  check('…and is back when you show it, its state kept', await until(async () => await starts('sleep-quiet') === 2), await starts('sleep-quiet'));

  await frame('sleep-quiet').evaluate(() => window.__atmos.surface.setBusy('typing', true));
  await hide('sleep-quiet');
  await page.waitForTimeout(IDLE * 2.5);
  check('a busy one stays', !!frame('sleep-quiet'), await sleeping());
  await frame('sleep-quiet').evaluate(() => window.__atmos.surface.setBusy('typing', false));
  check('…until it isn\'t', await until(() => !frame('sleep-quiet')), await sleeping());

  await back();
  await until(async () => await starts('sleep-quiet') === 3);
  await frame('sleep-quiet').click('body');
  const heard = await until(async () => (await sleeping()).some(f => f.of === 'plugin:sleep-quiet/panel' && f.busy.includes('sound')));
  check('Atmos hears that a page plays sound', heard, await sleeping());
  await hide('sleep-quiet');
  await page.waitForTimeout(IDLE * 2.5);
  check('one playing sound stays, hidden', !!frame('sleep-quiet'), await sleeping());
  await frame('sleep-quiet')?.evaluate(() => window.__sound.close());
  const quiet = await until(async () => !(await sleeping()).some(f => f.busy.includes('sound')), 10000);
  check('Atmos hears it stop', quiet, await sleeping());
  check('…and sleeps once it\'s quiet', await until(() => !frame('sleep-quiet'), 10000), await sleeping());

  // Its window minimised: what panel-window-host.cjs tells the page; the page itself stays visible to Chromium.
  const minimised = away => s.app.evaluate(({ webContents }, on) => { for (const c of webContents.getAllWebContents()) if (c.getURL().startsWith('atmos-app:')) c.send('panel-window:away', on); }, away);
  await back();
  await until(async () => await starts('sleep-quiet') === 4);
  await minimised(true);
  check('a panel in a minimised window sleeps', await until(() => !frame('sleep-quiet')), await sleeping());
  await minimised(false);
  check('…and is back with its window', await until(async () => await starts('sleep-quiet') === 5), await starts('sleep-quiet'));

  await s.app.close();
  const failed = checks.filter(item => !item.ok).length;
  console.log(`${checks.length - failed} of ${checks.length} passed`);
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
