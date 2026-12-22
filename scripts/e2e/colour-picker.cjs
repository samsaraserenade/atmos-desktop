'use strict';
// Settings' colours in Atmos's own picker (colour-picker.js): opened, dragged, typed, closed, and what it changes.
//   node scripts/e2e/colour-picker.cjs [out]
const path = require('node:path');
const fs = require('node:fs');
const { _electron: electron } = require('playwright-core');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const root = path.resolve(__dirname, '..', '..');
const out = process.argv[2] || path.join(root, 'dist', 'e2e-colour-picker');
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, seen) => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(seen)}`}`); };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const { env, home } = isolatedEnv('atmos-colour-');
  const noBundled = path.join(home, 'no-bundled');
  fs.mkdirSync(noBundled);
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu'], cwd: root, env, colorScheme: 'no-override' });
  try {
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    await page.setViewportSize({ width: 1500, height: 1200 }).catch(() => {});
    await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsPage('appearance'));
    await pause(700);
    const now = () => page.evaluate(() => {
      const pop = document.querySelector('.sa-colour-pop:popover-open');
      const box = pop?.getBoundingClientRect();
      return { open: !!pop, ink: getComputedStyle(document.documentElement).getPropertyValue('--ink-rgb').trim(), hex: document.querySelector('#app-colour-text-value').textContent,
        text: pop?.querySelector('.sa-colour-text').value, inside: !!box && box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
        knob: getComputedStyle(document.querySelector('.sm-toggle-thumb')).backgroundColor, settings: document.querySelector('#settings-menu').classList.contains('open') };
    });
    const swatch = page.locator('.sa-colour:has(#app-colour-text)');
    await swatch.click(); await pause(150);
    let seen = await now();
    check('the swatch opens Atmos\'s picker, all of it in the window, at the colour it is', seen.open && seen.inside && seen.text === '#FFFFFF', seen);
    const hex = page.locator('.sa-colour-pop:popover-open .sa-colour-text');
    await hex.fill('#fff700'); await pause(400); // a knob's colour fades in
    seen = await now();
    check('a typed hex is the font colour at once, and the knobs take it', seen.hex === '#FFF700' && seen.knob === 'rgb(255, 247, 0)', seen);
    await hex.fill('#ff'); await pause(100);
    seen = await now();
    check('half a hex changes nothing', seen.hex === '#FFF700', seen);
    const area = await page.locator('.sa-colour-pop:popover-open .sa-colour-area').boundingBox();
    await page.mouse.move(area.x + area.width / 2, area.y + 1); await page.mouse.down();
    await page.mouse.move(area.x - 40, area.y - 40, { steps: 4 }); await pause(100);
    const white = await now();
    await page.mouse.move(area.x + area.width + 40, area.y - 40, { steps: 4 }); await page.mouse.up(); await pause(150);
    seen = await now();
    check('dragged past the corners: white, then the full colour, its hue kept through the white', white.hex === '#FFFFFF' && seen.hex === '#FFF700' && seen.open, { white, seen });
    await page.screenshot({ path: path.join(out, 'dark.png') });
    await page.locator('.sa-colour-pop:popover-open .sa-colour-hue').focus();
    await page.keyboard.press('End'); await pause(150);
    seen = await now();
    check('the hue bar, from the keyboard', seen.hex === '#FF0000', seen);
    await page.keyboard.press('Escape'); await pause(150);
    seen = await now();
    check('Escape closes the picker, not Settings', !seen.open && seen.settings, seen);
    await swatch.click(); await pause(150); const first = await now();
    await swatch.click(); await pause(150); seen = await now();
    check('the swatch again closes it', first.open && !seen.open, { first, seen });
    await page.locator('#app-colour-text-reset').click(); await pause(400);
    seen = await now();
    check('Reset is the mode\'s own again', seen.hex === '#FFFFFF' && seen.knob === 'rgb(255, 255, 255)', seen);
    await page.evaluate(async () => (await import('atmos-core/core/appearance.js')).setMode('light')); await pause(300);
    await page.locator('.sa-colour:has(#app-colour-tint)').click(); await pause(200);
    seen = await now();
    check('light: white knobs', seen.knob === 'rgb(255, 255, 255)', seen);
    await page.screenshot({ path: path.join(out, 'light.png') });
  } finally { await app.close().catch(() => {}); }
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error('FAIL', error); process.exit(1); });
