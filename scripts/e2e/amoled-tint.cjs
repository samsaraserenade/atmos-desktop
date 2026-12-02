// AMOLED Black, tinted (11 Nov: "fix amoled so I can change the tint"), on a Wayland display (headless sway will do):
//   - on AMOLED, Settings → Appearance's Tint sliders and Accent are there to change; its opacity, blur and font
//     colour stay Atmos's (solid black, white text);
//   - untinted, it's black where it was: the menus, Settings, the bars' colour;
//   - the Bars at 40 % of the accent: the menus and what the title bars are told solid in black with the accent in
//     it; Settings (a window) still black until the Windows have a tint;
//   - an accent picked on AMOLED makes AMOLED Black (mine), still drawn black, with that accent.
// Usage: node scripts/e2e/amoled-tint.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow, optionalExtensionsRoot } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'amoled-tint'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('amoled-tint.cjs: needs a Wayland display'); process.exit(2); }
const { home, env } = isolatedEnv('atmos-amoled-tint-');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 180000).unref();

(async () => {
  let app = null;
  try {
    app = await electron.launch({ executablePath: ELECTRON, args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'], cwd: repo, env: { ...env, HYPRLAND_INSTANCE_SIGNATURE: '' } });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    const look = () => page.evaluate(() => {
      const root = document.documentElement;
      const css = name => root.style.getPropertyValue(name).trim();
      const $ = selector => document.querySelector(selector);
      const menu = $('.ctx-menu-surface');
      const settings = $('#settings-menu .sm-sidebar');
      return {
        theme: root.dataset.appTheme, surface: css('--surface-rgb'), panelTint: css('--panel-tint-rgb'), accent: css('--accent'),
        menu: menu ? getComputedStyle(menu).backgroundColor : null, settings: settings ? getComputedStyle(settings).backgroundColor : null,
        controls: {
          barsTint: $('#app-bars-tint')?.disabled, windowsTint: $('#app-windows-tint')?.disabled, barsOpacity: $('#app-bars-opacity')?.disabled,
          accent: $('#app-accent-own')?.disabled, accents: [...document.querySelectorAll('#app-accents [data-accent]')].every(button => !button.disabled),
          text: $('#app-colour-text')?.disabled, positive: $('#app-colour-positive')?.disabled,
        },
      };
    });

    current = 'AMOLED, untinted';
    await page.evaluate(async () => {
      const appearance = await import('atmos-core/core/appearance.js');
      appearance.setMode('amoled');
      (await import('atmos-core/core/settings-menu.js')).openSettingsPage('appearance');
    });
    await sleep(800);
    const black = await look();
    check('AMOLED: its Tint sliders and accent there to change; its opacity and font colour Atmos\'s',
      black.theme === 'amoled' && black.controls.barsTint === false && black.controls.windowsTint === false && black.controls.accent === false && black.controls.accents
        && black.controls.positive === false && black.controls.barsOpacity === true && black.controls.text === true, black);
    check('…untinted: black where it was (the menus\' colour, Settings)', black.surface === '0,0,0' && black.panelTint === '0,0,0' && black.settings === 'rgb(0, 0, 0)', black);
    await page.screenshot({ path: path.join(out, '01-amoled.png') });

    current = 'the Bars tinted';
    // As the slider does (Settings → Appearance → Bars → Tint).
    await page.evaluate(() => {
      const slider = document.querySelector('#app-bars-tint');
      slider.value = '40';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(400);
    const tinted = await look();
    const [r, g, b] = tinted.surface.split(',').map(Number);
    const accent = tinted.accent.replace('#', '').match(/../g).map(hex => parseInt(hex, 16));
    const near = (value, want) => Math.abs(value - want) <= 2;
    check('the Bars at 40 % of the accent: the menus\' (and the title bars\') colour black with 40 % of the accent in it',
      tinted.theme === 'amoled' && near(r, accent[0] * 0.4) && near(g, accent[1] * 0.4) && near(b, accent[2] * 0.4), { tinted, accent });
    const menuDrawn = await page.evaluate(() => {
      const menu = document.querySelector('.ctx-menu-surface');
      menu.classList.add('visible');
      const colour = getComputedStyle(menu).backgroundColor;
      menu.classList.remove('visible');
      return colour;
    });
    check('…the menu drawn in it, solid', menuDrawn === `rgb(${tinted.surface.split(',').join(', ')})`, { menuDrawn, surface: tinted.surface });
    check('…Settings (a window\'s) still black, until the Windows have a tint', tinted.settings === 'rgb(0, 0, 0)' && tinted.panelTint === '0,0,0', tinted);
    const shellTold = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--surface-rgb').replace(/\s+/g, ''));
    check('…what the shell and the title bars are told is that colour', shellTold === tinted.surface, { shellTold, surface: tinted.surface });
    await page.evaluate(() => {
      const slider = document.querySelector('#app-windows-tint');
      slider.value = '25';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(400);
    const windows = await look();
    check('the Windows at 25 %: Settings drawn in black with a quarter of the accent', windows.panelTint !== '0,0,0' && windows.settings === `rgb(${windows.panelTint.split(',').join(', ')})`, windows);
    await page.screenshot({ path: path.join(out, '02-tinted.png') });

    current = 'an accent of your own';
    await page.evaluate(() => {
      const own = document.querySelector('#app-accent-own');
      own.value = '#ff4d6d';
      own.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sleep(400);
    const picked = await page.evaluate(async () => {
      const appearance = await import('atmos-core/core/appearance.js');
      return { theme: appearance.getAppTheme(), label: appearance.getThemeColours()?.label, drawn: document.documentElement.dataset.appTheme, accent: document.documentElement.style.getPropertyValue('--accent'), mode: appearance.getMode() };
    });
    check('an accent picked on AMOLED: AMOLED Black (mine), chosen, still drawn black, with it', picked.label === 'AMOLED Black (mine)' && picked.drawn === 'amoled' && picked.accent === '#ff4d6d' && picked.mode === 'amoled', picked);
    const after = await look();
    check('…the tint follows the new accent', after.surface !== tinted.surface && after.surface.split(',').map(Number)[0] > after.surface.split(',').map(Number)[2], after);
    await page.screenshot({ path: path.join(out, '03-accent.png') });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
