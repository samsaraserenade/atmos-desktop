// For cloud-test.sh: what Atmos's page shows, read over its DevTools port
// (Settings, the command bar, the switcher open). node cloud-test-state.cjs <port>
const { chromium } = require(require('path').join(__dirname, '..', 'node_modules', 'playwright-core'));
(async () => {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.argv[2] || 9222}`, { timeout: 10000 });
  const pages = browser.contexts().flatMap(c => c.pages());
  const page = pages.find(p => p.url().startsWith('atmos-app://local/index.html'));
  const state = page ? await page.evaluate(async () => ({
    settings: !!document.querySelector('#settings-menu.open'),
    commandBar: (await import('atmos-core/core/command-bar.js')).isCommandBarOpen(),
    switcher: !!document.querySelector('#task-view.open'),
  })) : { error: 'no Atmos page', pages: pages.map(p => p.url()) };
  console.log(JSON.stringify(state));
  await browser.close().catch(() => {});
  process.exit(0);
})().catch(error => { console.log(JSON.stringify({ error: error.message })); process.exit(0); });
