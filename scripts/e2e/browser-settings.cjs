// Atmos Browser's settings on its new tab (Atmos Browser 1.4.0; Settings →
// Browser until then), on a Wayland display (headless sway will do), with
// settings planted as Atmos 0.24.0 left them:
//   - kept where they were, nothing migrated or reset: the search engine and
//     the tabs' choices in the browser's saved state (extension-state/
//     plugin-browser.json, `settings`), links, downloads and blocking in
//     browser/options.json, a site's permission in browser/sites.json: the
//     new tab's "Browser settings" card shows each as planted, and a change
//     made there lands in the same file;
//   - rev/browser-settings (the engine's command, as the bar and the ⋯ menu
//     run it) opens a new tab with that card unfolded and the keyboard in it;
//     the card stays folded or open as left, and a new tab still puts the
//     keyboard in the address bar; a private tab has no settings card;
//   - the new tab lists Bookmarks, then Most visited, then History, as rows, each in a card (1.5.1);
//   - the "Browser shortcuts" card: folded, and when opened the same rows,
//     labels and keys as Settings → Hotkeys' "Atmos Browser" (one table:
//     keymap.mjs, through the SDK's atmos.shortcuts);
//   - Settings has no Browser page any more, and opens on Appearance; Atmos
//     at the top of its page list is a button (folded at first, a dot for
//     no keyring) that unfolds the version and updates, and stays as left.
// Usage: node scripts/e2e/browser-settings.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { startPages } = require('./browser-pages.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'browser-settings'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });

const checks = {}, details = {};
const check = (name, ok, detail) => {
  checks[name] = !!ok;
  if (detail !== undefined) details[name] = detail;
  console.error(`${ok ? 'PASS' : 'FAIL'} ${name}`);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, { timeout = 10000, every = 150 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn().catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) return value;
    await sleep(every);
  }
}
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

// ── As Atmos 0.24.0 (Atmos Browser 1.3.0) left them: none of them the defaults ──
const iso = isolatedEnv('atmos-browser-settings-');
for (const name of Object.keys(iso.env)) if (/^(https?|all|no)_proxy$/i.test(name)) delete iso.env[name];
const stateFile = path.join(iso.installRoot, 'extension-state', 'plugin-browser.json');
const optionsFile = path.join(iso.installRoot, 'browser', 'options.json');
const sitesFile = path.join(iso.installRoot, 'browser', 'sites.json');
const PLANTED = {
  settings: { searchEngine: 'brave', putAwayAfterMinutes: 60, maxLoadedTabs: 5 },
  options: { openLinks: false, askWhereToSave: false, blockAds: false },
  site: { origin: 'https://maps.example', name: 'geolocation', value: 'allow' },
};
fs.mkdirSync(path.dirname(stateFile), { recursive: true });
fs.mkdirSync(path.dirname(optionsFile), { recursive: true });
fs.writeFileSync(stateFile, JSON.stringify({ format: 1, kind: 'plugin', id: 'browser', data: { settings: PLANTED.settings } }));
fs.writeFileSync(optionsFile, JSON.stringify(PLANTED.options));
fs.writeFileSync(sitesFile, JSON.stringify({ format: 1, permissions: { [PLANTED.site.origin]: { [PLANTED.site.name]: PLANTED.site.value } }, zoom: {} }));
const plantedFiles = { state: fs.readFileSync(stateFile, 'utf8'), options: fs.readFileSync(optionsFile, 'utf8'), sites: fs.readFileSync(sitesFile, 'utf8') };

(async () => {
  const pages = await startPages();
  const A = pages.http('alpha.test');
  const B = pages.http('beta.test');
  let app = null;
  let current = 'start';
  try {
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, '--no-sandbox', '--host-resolver-rules=MAP *.test 127.0.0.1', ...(process.env.E2E_ELECTRON_ARGS || '').split(/\s+/).filter(Boolean)],
      cwd: repo, env: iso.env, colorScheme: 'no-override',
    });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('atmos-app://local/index.html'));
      win?.setBounds({ x: 0, y: 0, width: 1400, height: 900 });
    });
    await page.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('browser'));
    const panel = () => until(async () => {
      const frame = page.frames().find(f => f.url().includes('ext=plugin%3Abrowser') && f.url().includes('surface=panel'));
      return frame && await frame.evaluate(() => !!window.__browserPanel) ? frame : null;
    }, { timeout: 20000 });
    const engine = async (fn, arg) => (await panel()).evaluate(new Function('arg', `const engine = window.__browserPanel.engine; return (${fn})(engine, arg);`), arg);

    current = 'the settings card, as planted';
    const before = await engine(e => ({ settings: e.settings(), options: e.options() }));
    check('the engine reads what 0.24.0 saved, unchanged', JSON.stringify(before.settings) === JSON.stringify(PLANTED.settings)
      && JSON.stringify(before.options) === JSON.stringify(PLANTED.options), before);
    await engine(e => e.runCommand('browser-settings'));
    const drawn = await until(async () => (await panel()).evaluate(() => {
      const settingsCard = document.querySelector('.br-ntp-settings');
      if (!settingsCard || !settingsCard.open || !settingsCard.querySelector('.br-ntp-settings-body select')) return null;
      const byLabel = label => settingsCard.querySelector(`[aria-label="${label}"]`);
      return {
        searchEngine: byLabel('Search engine')?.value,
        openLinks: byLabel('Open links in Atmos Browser')?.checked,
        askWhereToSave: byLabel('Ask where to save each file')?.checked,
        blockAds: byLabel('Block ads and trackers')?.checked,
        putAway: byLabel('Put away tabs left for')?.value,
        maxLoaded: byLabel('Most tabs kept loaded')?.value,
        sites: [...settingsCard.querySelectorAll('.br-site-row')].map(row => row.innerText.replace(/\s+/g, ' ')),
        focused: settingsCard.contains(document.activeElement),
        active: `${document.activeElement?.tagName}.${document.activeElement?.className || ''}`,
      };
    }), { timeout: 10000 });
    details.drawn = drawn;
    check('rev/browser-settings: a new tab with its settings card unfolded, the keyboard in it', drawn?.focused === true && await engine(e => e.selected().kind) === 'new', drawn);
    check('the card shows every setting as 0.24.0 saved it (no migration, no reset)', drawn && drawn.searchEngine === 'brave' && drawn.openLinks === false
      && drawn.askWhereToSave === false && drawn.blockAds === false && drawn.putAway === '60' && drawn.maxLoaded === '5'
      && drawn.sites.some(text => text.includes('https://maps.example') && /location: allowed/i.test(text)), drawn);
    check('the files are as planted: reading them wrote nothing', fs.readFileSync(stateFile, 'utf8') === plantedFiles.state
      && fs.readFileSync(optionsFile, 'utf8') === plantedFiles.options && fs.readFileSync(sitesFile, 'utf8') === plantedFiles.sites);

    current = 'a change, where it always went';
    await (await panel()).evaluate(() => {
      const settingsCard = document.querySelector('.br-ntp-settings');
      const set = (label, apply) => { const el = settingsCard.querySelector(`[aria-label="${label}"]`); apply(el); el.dispatchEvent(new Event('change', { bubbles: true })); };
      set('Most tabs kept loaded', el => { el.value = '20'; });
      set('Ask where to save each file', el => { el.checked = true; });
    });
    const saved = await until(() => Promise.resolve((() => {
      const state = readJson(stateFile)?.data?.settings;
      const options = readJson(optionsFile);
      return state?.maxLoadedTabs === 20 && options?.askWhereToSave === true ? { state, options } : null;
    })()), { timeout: 10000 });
    check('a change in the card is saved where it always was: the browser\'s saved state, Core\'s options.json',
      saved && saved.state.searchEngine === 'brave' && saved.state.putAwayAfterMinutes === 60 && saved.options.openLinks === false && saved.options.blockAds === false,
      saved || { state: readJson(stateFile), options: readJson(optionsFile) });
    // In columns, two in the width the new tab has here; no label wraps.
    const layout = await (await panel()).evaluate(() => {
      const sections = [...document.querySelectorAll('.br-ntp-settings-body .atmos-section')];
      const lefts = new Set(sections.map(section => Math.round(section.getBoundingClientRect().left)));
      const wrapped = [...document.querySelectorAll('.br-ntp-settings-body .atmos-label > span')]
        .filter(label => label.getClientRects().length > 1 || label.getBoundingClientRect().height > parseFloat(getComputedStyle(label).lineHeight) * 1.5).map(label => label.textContent);
      return { columns: lefts.size, sections: sections.length, wrapped };
    });
    check('the settings in two columns, no label wrapping', layout.columns === 2 && layout.sections === 5 && layout.wrapped.length === 0, layout);
    // Folded, it stays folded (each viewer's choice).
    await (await panel()).evaluate(() => document.querySelector('.br-ntp-settings > summary').click());
    const folded = await (await panel()).evaluate(() => ({ open: document.querySelector('.br-ntp-settings').open, kept: localStorage.getItem('br:ntp-settings-open') }));
    check('folded with a click on its header, and kept folded', folded.open === false && folded.kept === '0', folded);

    current = 'the lists';
    await engine((e, url) => e.navigate(e.selectedId(), url), `${A}/`);
    await until(async () => (await engine(e => e.selected().url)).startsWith(A) && !(await engine(e => e.selected().loading)));
    await engine(e => e.toggleBookmark(e.selectedId()));
    await engine((e, url) => e.navigate(e.selectedId(), url), `${B}/`);
    await until(async () => (await engine(e => e.selected().url)).startsWith(B) && !(await engine(e => e.selected().loading)));
    await sleep(600);
    await engine(e => e.runCommand('new-tab'));
    const lists = await until(async () => (await panel()).evaluate(() => {
      const ntp = document.querySelector('.br-ntp');
      const lists = [...(ntp?.querySelectorAll('.br-ntp-list') || [])].map(list => ({ list: list.dataset.list, rows: list.querySelectorAll('.br-row').length }));
      return lists.length === 3 && lists.every(list => list.rows > 0) ? {
        headings: [...ntp.querySelectorAll('.br-ntp-card-title')].map(title => title.textContent.trim()),
        lists, tiles: ntp.querySelectorAll('.br-tile').length,
        settingsOpen: !!ntp.querySelector('.br-ntp-settings')?.open,
        aside: ntp.querySelector('.br-ntp-settings .br-ntp-card-aside')?.textContent,
        keyboard: document.activeElement?.classList.contains('br-address-input') ? 'address' : `${document.activeElement?.tagName}.${document.activeElement?.className || ''}`,
      } : null;
    }), { timeout: 10000 });
    // Each a card (1.5.1), from the top left: the lists, then the settings and the shortcuts.
    check('the new tab lists Bookmarks, then Most visited, then History, as rows in cards (no tiles), then its settings and shortcuts', lists
      && JSON.stringify(lists.headings) === JSON.stringify(['Bookmarks', 'Most visited', 'History', 'Browser settings', 'Browser shortcuts'])
      && JSON.stringify(lists.lists.map(list => list.list)) === JSON.stringify(['bookmarks', 'most-visited', 'history']) && lists.tiles === 0, lists);
    check('a new tab: the settings card folded as it was left, headed by the search engine and ads; the keyboard in the address bar',
      lists && lists.settingsOpen === false && lists.aside === 'Brave Search · ads allowed' && lists.keyboard === 'address', lists);
    // Left open, a new tab shows it open, and still gives the address bar the keyboard.
    await (await panel()).evaluate(() => document.querySelector('.br-ntp-settings > summary').click());
    await engine(e => e.runCommand('new-tab'));
    const reopened = await until(async () => (await panel()).evaluate(() => {
      const card = document.querySelector('.br-ntp-settings');
      return card?.querySelector('.br-ntp-settings-body select') ? { open: card.open, keyboard: document.activeElement?.classList.contains('br-address-input') ? 'address' : document.activeElement?.tagName } : null;
    }), { timeout: 8000 });
    check('left open: the next new tab shows it open, the keyboard still in the address bar', reopened && reopened.open === true && reopened.keyboard === 'address', reopened);
    await (await panel()).evaluate(() => document.querySelector('.br-ntp-settings > summary').click());

    current = 'the shortcuts card';
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsMenu());
    await sleep(600);
    const settings = await page.evaluate(() => ({
      nav: [...document.querySelectorAll('#settings-menu .sm-nav-label')].map(label => label.textContent.trim()),
      active: document.querySelector('#settings-menu .sm-nav-item.active .sm-nav-label')?.textContent.trim(),
      atmos: document.querySelector('#sm-atmos')?.innerText.replace(/\s+/g, ' '),
    }));
    check('Settings opens on Appearance, Atmos at the top of its page list, no Browser page, Hotkeys there', settings.active === 'Appearance'
      && !settings.nav.includes('Browser') && !settings.nav.includes('Atmos') && settings.nav.includes('Hotkeys') && /Version \d/.test(settings.atmos || ''), settings);
    // Atmos at the top: the wordmark a button, what's under it folded at first, a dot for what shouldn't wait.
    const header = () => page.evaluate(() => {
      const toggle = document.querySelector('#settings-menu .sm-atmos-toggle');
      const panel = document.querySelector('#settings-menu .sm-atmos-panel');
      return { expanded: toggle?.getAttribute('aria-expanded'), attention: toggle?.dataset.attention || null, inert: panel?.inert, height: Math.round(panel?.getBoundingClientRect().height || 0),
        dot: getComputedStyle(toggle.querySelector('.sm-atmos-dot')).display, kept: localStorage.getItem('atmos:settings-atmos-open'), label: toggle?.getAttribute('aria-label') };
    });
    const foldedHeader = await header();
    await page.click('#settings-menu .sm-atmos-toggle');
    await sleep(400);
    const openHeader = await header();
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).closeSettingsMenu());
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsMenu());
    await sleep(500);
    const keptHeader = await header();
    await page.focus('#settings-menu .sm-atmos-toggle');
    await page.keyboard.press('Enter');
    await sleep(400);
    const byKey = await header();
    check('Atmos at the top: folded at first (a dot: no keyring here), unfolded by a click, kept open, folded again with Enter',
      foldedHeader.expanded === 'false' && foldedHeader.inert === true && foldedHeader.height === 0 && foldedHeader.attention === 'keyring' && foldedHeader.dot === 'block'
      && openHeader.expanded === 'true' && openHeader.inert === false && openHeader.height > 40 && openHeader.dot === 'none' && openHeader.kept === '1'
      && keptHeader.expanded === 'true' && byKey.expanded === 'false' && byKey.kept === '0', { foldedHeader, openHeader, keptHeader, byKey });
    await page.screenshot({ path: path.join(out, '02-settings.png') });
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsPage('hotkeys'));
    await sleep(500);
    const hotkeys = await page.evaluate(() => {
      const section = [...document.querySelectorAll('.sm-hotkeys .sa-section')].find(item => item.querySelector('.sa-heading')?.textContent === 'Atmos Browser');
      return [...(section?.querySelectorAll('.sm-keys-row') || [])].map(row => [row.querySelector('.sa-label').textContent.trim(), [...row.querySelectorAll('kbd')].map(key => key.textContent).join(' ')]);
    });
    await page.screenshot({ path: path.join(out, '03-hotkeys.png') });
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).closeSettingsMenu());
    const card = await (await panel()).evaluate(() => {
      const details = document.querySelector('.br-ntp-shortcuts');
      if (!details) return null;
      const folded = !details.open;
      details.open = true;
      return {
        folded,
        rows: [...details.querySelectorAll('.br-ntp-shortcut')].map(row => [row.querySelector('.br-ntp-shortcut-label').textContent.trim(), [...row.querySelectorAll('kbd')].map(key => key.textContent).join(' ')]),
      };
    });
    details.card = card;
    check('the browser\'s shortcuts card: folded at first, then the same rows and keys as Settings → Hotkeys\' Atmos Browser (21)',
      card && card.folded && card.rows.length === 21 && JSON.stringify(card.rows) === JSON.stringify(hotkeys), { card, hotkeys });
    await sleep(300);
    await page.screenshot({ path: path.join(out, '04-new-tab.png') });

    // The settings card open, as you see it.
    await (await panel()).evaluate(() => { const card = document.querySelector('.br-ntp-settings'); card.open = true; card.scrollIntoView({ block: 'start' }); });
    await sleep(500);
    await page.screenshot({ path: path.join(out, '05-settings-card.png') });

    current = 'a private tab';
    await engine(e => e.runCommand('new-private-tab'));
    const privateTab = await until(async () => (await panel()).evaluate(() => (document.querySelector('.br-private-note') ? {
      settings: !!document.querySelector('.br-ntp-settings'), lists: [...document.querySelectorAll('.br-ntp-list')].map(list => list.dataset.list),
      card: !!document.querySelector('.br-ntp-shortcuts'),
    } : null)));
    check('a private tab: bookmarks only, its shortcuts, no settings', privateTab && !privateTab.settings
      && JSON.stringify(privateTab.lists) === JSON.stringify(['bookmarks']) && privateTab.card, privateTab);
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    await pages.close?.();
    fs.rmSync(iso.home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
