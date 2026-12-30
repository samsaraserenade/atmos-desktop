// Sandboxed extensions copied in by hand, as someone sharing one would:
// the Atmos button's dot and Settings → Extensions say they wait for approval; Review
// opens each one's card, which says what it shares and flags that it can
// read the location and shares with every extension; approving loads it at
// once (and one approved earlier that needed it), with no restart;
// what another extension may use of it names what that gives; its icon is
// in Settings; after a restart both load as usual. One with full access only
// to show web pages is warned about as that, not as full access to your computer.
// Usage: node scripts/e2e/approval.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'approval'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
const { home, installRoot, env } = isolatedEnv('atmos-approval-');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, { timeout = 15000, every = 100 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check().catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) return value;
    await wait(every);
  }
}

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>';
function write(folder, files) {
  fs.mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
}

// Skyloom: reads the location, shares a snapshot and its events with every extension.
write(path.join(installRoot, 'plugins', 'skyloom'), {
  'extension.json': {
    apiVersion: 4, engines: { atmos: '>=0.16.0' }, version: '0.1.0', displayName: 'Skyloom',
    contributes: { panel: { label: 'Sky', icon: 'icon.svg' }, boot: {} },
    permissions: { invokes: ['service:location'] },
    exports: { methods: { snapshot: { with: 'all', description: "The sky's colours now, without your location" } }, events: { sky: 'all' } },
  },
  'icon.svg': ICON,
  'boot.js': "import atmos from 'atmos-sdk';\nawait atmos.expose({ snapshot: () => ({ palette: ['#224466', '#ffcc88'] }) });\n",
  'panel.js': "document.body.textContent = 'Skyloom panel';\n",
});
// Sky Reader: needs Skyloom, and can't read the location itself.
write(path.join(installRoot, 'plugins', 'sky-reader'), {
  'extension.json': {
    apiVersion: 4, engines: { atmos: '>=0.16.0' }, version: '0.1.0', displayName: 'Sky Reader',
    contributes: { panel: { label: 'Reader' } },
    dependencies: { 'plugin:skyloom': '^0.1.0' },
    permissions: { invokes: ['plugin:skyloom'] },
  },
  'panel.js': [
    "import atmos from 'atmos-sdk';",
    'const results = {};',
    "results.snapshot = await atmos.call('plugin:skyloom', 'snapshot').catch(error => `refused: ${error.message}`);",
    "results.location = await atmos.location.get().then(() => 'read', error => error.name);",
    'window.__results = results;',
    "document.body.textContent = 'Sky Reader panel';",
  ].join('\n'),
});

// Full access only to show web pages (as Atmos Browser): its frames in an origin of their own.
// Its warning says what it can do, not "full access to your computer"; one in the shared origin keeps that.
for (const [id, isolation] of [['web-only', 'origin'], ['web-shared', undefined]]) {
  write(path.join(installRoot, 'plugins', id), {
    'extension.json': {
      apiVersion: 4, engines: { atmos: '>=0.16.0' }, version: '0.1.0', displayName: id === 'web-only' ? 'Web Only' : 'Web Shared',
      contributes: { panel: { label: 'Web' } }, permissions: { web: true }, ...(isolation ? { isolation } : {}),
    },
    'panel.js': "document.body.textContent = 'web';\n",
  });
}

async function launch() {
  const noBundled = path.join(home, 'no-bundled');
  fs.mkdirSync(noBundled, { recursive: true });
  const app = await electron.launch({ executablePath: ELECTRON, args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu'], cwd: repo, env });
  const page = await atmosWindow(app);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
  return { app, page, errors };
}
const list = page => page.evaluate(async () => Object.fromEntries((await window.atmosCore.listPlugins())
  .filter(item => item.access === 'sandboxed').map(item => [item.id, `${item.status}/${item.active ? 'active' : 'off'}`])));
// What the Atmos button's dot says (atmos-status.js): not a session here, so no taskbar to draw it on.
const dot = page => page.evaluate(async () => {
  let now = null;
  (await import('atmos-core/desktop/atmos-status.js')).onAtmosDot(value => { now = value; });
  return now;
});
// An extension's own page in the store (6 Dec): one card at a time.
async function card(page, id) {
  const key = `plugin:${id}`;
  await page.evaluate(async name => (await import('atmos-core/settings/settings-menu.js')).openExtensionCard('plugin', name), id);
  return until(() => page.evaluate(at => document.querySelector(`.sm-extension-card[data-key="${at}"]`)?.innerText.replace(/\s+/g, ' ').trim() || null, key));
}
const approve = async (page, id) => { await card(page, id); await page.click(`.sm-extension-card[data-key="plugin:${id}"] [data-trust-action="approve"]`); };
const frameFor = (page, ext, surface) => page.frames().find(f => f.url().includes(`ext=${encodeURIComponent(ext)}`) && f.url().includes(`surface=${surface}`));

(async () => {
  const r = { home };
  let s = await launch();
  r.before = await list(s.page);
  r.dotBefore = await until(async () => { const value = await dot(s.page); return value.state === 'attention' ? value : null; }, { timeout: 5000 }) || await dot(s.page);

  // Settings → Extensions lists both with Review.
  await s.page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openExtensionManager());
  r.managerWaiting = await until(() => s.page.evaluate(() => {
    const heading = [...document.querySelectorAll('.sm-manager-heading')].find(item => /Waiting for your approval/.test(item.textContent));
    return heading ? heading.nextElementSibling.innerText.replace(/\s+/g, ' ').trim() : null;
  }));
  await s.page.screenshot({ path: path.join(out, '10-waiting.png') });

  // Review: Skyloom's own card, with what it shares and the flag.
  await s.page.evaluate(() => document.querySelector('.sm-manager-row[data-key="plugin:skyloom"] [data-manager-action="review"]')?.click());
  r.reviewOpened = await until(() => s.page.evaluate(() => {
    const item = document.querySelector('.sm-extension-card[data-key="plugin:skyloom"]');
    return item ? { highlighted: item.classList.contains('sm-card-highlight'), page: document.querySelector('.sm-nav-item.active .sm-nav-label')?.textContent.trim() } : null;
  }));
  r.skyloomPrompt = await card(s.page, 'skyloom');
  const warning = async id => { await card(s.page, id.replace('plugin:', '')); return s.page.evaluate(key => document.querySelector(`.sm-extension-card[data-key="${key}"] .sm-trust-warning`)?.textContent.replace(/\s+/g, ' ').trim() || null, id); };
  r.webOnlyWarning = await warning('plugin:web-only');
  r.webSharedWarning = await warning('plugin:web-shared');
  r.webWarningsRight = /only to show web pages/.test(r.webOnlyWarning || '') && !/full access to your computer/.test(r.webOnlyWarning || '')
    && /full access to your computer/.test(r.webSharedWarning || '');
  await card(s.page, 'skyloom');
  r.skyloomCaution = await s.page.evaluate(() => document.querySelector('.sm-extension-card[data-key="plugin:skyloom"] .sm-trust-caution')?.textContent || null);
  await s.page.screenshot({ path: path.join(out, '20-review.png') });

  // Sky Reader first: it needs Skyloom, which isn't approved, so it waits for a restart.
  await approve(s.page, 'sky-reader');
  r.readerAlone = await until(async () => { const text = await card(s.page, 'sky-reader'); return /Restart Atmos to apply/.test(text || '') ? text : null; });
  r.afterReaderAlone = await list(s.page);

  // Skyloom: loads now, and brings Sky Reader with it.
  await approve(s.page, 'skyloom');
  r.afterSkyloom = await until(async () => { const now = await list(s.page); return now.skyloom === 'approved/active' && now['sky-reader'] === 'approved/active' ? now : null; }) || await list(s.page);
  r.panels = await until(() => s.page.evaluate(async () => {
    const ids = (await import('atmos-core/desktop/panel-registry.js')).listPanelPlugins().map(item => item.id);
    return ids.includes('skyloom') && ids.includes('sky-reader') ? ids : null;
  }));
  r.bootFrame = !!(await until(async () => frameFor(s.page, 'plugin:skyloom', 'boot'), { timeout: 5000 }));
  await wait(500);
  r.skyloomCard = await card(s.page, 'skyloom');
  r.readerCard = await card(s.page, 'sky-reader');
  await s.page.evaluate(() => document.querySelectorAll('.sm-extension-card details').forEach(details => { details.open = true; }));
  r.readerDetails = await card(s.page, 'sky-reader');
  r.skyloomDetails = await card(s.page, 'skyloom');
  // Its own icon at the head of its page: Skyloom has one, Sky Reader doesn't.
  await card(s.page, 'skyloom');
  r.icon = await until(() => s.page.evaluate(() => !!document.querySelector('.sx-hero-icon .atmos-extension-icon, .sx-hero-icon img')), { timeout: 5000 });
  await s.page.screenshot({ path: path.join(out, '30-approved.png') });
  r.dotAfter = await dot(s.page);

  // Sky Reader's panel: Skyloom's shared snapshot, and no location of its own.
  await s.page.evaluate(async () => (await import('atmos-core/desktop/panel-registry.js')).activatePanelPlugin('sky-reader'));
  const reader = await until(async () => frameFor(s.page, 'plugin:sky-reader', 'panel'));
  r.readerPanel = reader ? await until(() => reader.evaluate(() => window.__results)) : 'no frame';
  r.errors1 = s.errors;
  await s.app.close();

  // 2. Restart: both load as any approved extension does.
  s = await launch();
  r.afterRestart = await list(s.page);
  r.dotAfterRestart = await dot(s.page);
  r.errors2 = s.errors;
  await s.app.close();
  console.log(JSON.stringify(r, null, 2));
  const both = state => state?.skyloom === 'approved/active' && state?.['sky-reader'] === 'approved/active';
  const checks = {
    'copied in by hand, both are off and wait for approval': r.before.skyloom === 'pending/off' && r.before['sky-reader'] === 'pending/off',
    'the Atmos button and Settings say so': r.dotBefore?.state === 'attention' && /Skyloom/.test(r.managerWaiting || '') && /Sky Reader/.test(r.managerWaiting || ''),
    'Review opens its page': r.reviewOpened?.highlighted === true && r.reviewOpened.page === 'Extensions',
    'it says it can know the location, and shares with any extension': /Know your location/.test(r.skyloomPrompt || '') && /Any extension can call snapshot\(\)/.test(r.skyloomPrompt || '') && /could pass that on/.test(r.skyloomCaution || ''),
    'web pages only is warned about as that, full access as full access': r.webWarningsRight,
    'one approved before what it needs stays off': /Approved/.test(r.readerAlone || '') && /off$/.test(r.afterReaderAlone?.['sky-reader'] || ''),
    'approving Skyloom starts it at once, and Sky Reader with it': both(r.afterSkyloom) && !!r.panels && r.bootFrame,
    'their pages say they run, and what one gets from the other': /running now/.test(r.skyloomCard || '') && /Used by Sky Reader/.test(r.skyloomCard || '') && /Skyloom: snapshot/.test(r.readerCard || ''),
    'its icon is on its page': r.icon === true,
    'Sky Reader gets the shared snapshot, and never the location itself': r.readerPanel?.snapshot?.palette?.length === 2 && r.readerPanel.location === 'AtmosPermissionError',
    'started again, both load': both(r.afterRestart),
    'no errors in the page': !r.errors1.length && !r.errors2.length,
  };
  for (const [name, ok] of Object.entries(checks)) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (Object.values(checks).some(ok => !ok)) process.exit(1);
})().catch(error => { console.error(error); process.exit(1); });
