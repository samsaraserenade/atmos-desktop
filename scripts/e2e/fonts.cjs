// Settings → Appearance → Font on Linux (system-fonts.cjs, font-list.js,
// font-picker.js), with this computer's own fonts as fontconfig lists them:
// Default is JetBrains Mono when installed (else the system's sans-serif:
// a family not installed is skipped), System Sans-serif is fontconfig's
// sans-serif, named, each drawn as said; the list is the installed families in groups (no Windows font that
// isn't installed), each in its own face; search narrows it, the keyboard
// picks one, Esc closes; a monospace family chosen is drawn and saved as
// "system:<family>", and after a reload it's in place before Appearance
// loads (boot/theme.js). Imported fonts: one past 10 MB refused, six of
// 5.2 MB imported and a seventh refused (30 MB together), all six still there
// after a reload (the page's saved state is one localStorage entry).
// Usage: node scripts/e2e/fonts.cjs [outDir]   (on a Wayland display; see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'fonts'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (process.platform !== 'linux' || !process.env.WAYLAND_DISPLAY) { console.error('fonts.cjs: needs Linux and a Wayland display'); process.exit(2); }
const { home, env } = isolatedEnv('atmos-fonts-');
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);

const installed = new Set(execFileSync('fc-list', ['--format', '%{family[0]}\n'], { encoding: 'utf8' }).split('\n').filter(Boolean));
const defaultSans = execFileSync('fc-match', ['sans-serif', '--format', '%{family[0]}'], { encoding: 'utf8' }).trim();
// JetBrains Mono's Nerd Font when it's there (what Atmos's PC has), else
// the first family named Mono.
const monos = [...installed].filter(family => /mono/i.test(family) && /^[\p{L}\p{N} ._&+'(),-]{1,80}$/u.test(family)).sort();
const jetBrains = installed.has('JetBrains Mono') || installed.has('JetBrainsMono Nerd Font');
const DEFAULT_STACK = "'JetBrains Mono', 'JetBrainsMono Nerd Font', sans-serif";
const mono = monos.find(family => family === 'JetBrainsMono Nerd Font') || monos[0];

const checks = {};
const details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => {
  console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } }, null, 2));
  process.exit(3);
}, 240000).unref();

// The faces Chromium really drew a node's text with (not what CSS asks for).
async function drawnWith(page, selector) {
  // Chromium reports what the last frame drew: let a change be drawn first.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    return fonts.map(font => font.familyName);
  } finally { await cdp.detach().catch(() => {}); }
}

(async () => {
  let app;
  const launch = async () => {
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR },
    });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    return page;
  };
  const appFont = page => page.evaluate(() => document.documentElement.style.getPropertyValue('--app-font-family').trim());
  const openAppearance = async page => {
    await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).toggleSettingsMenu());
    await page.locator('#settings-menu .sm-nav-item[data-page="__appearance__"]').click();
    await page.waitForSelector('#app-font-button', { timeout: 10000 });
    await new Promise(resolve => setTimeout(resolve, 700));
    await page.waitForFunction(() => document.querySelector('#app-font-button').textContent !== 'Default', null, { timeout: 10000 }).catch(() => {});
  };
  try {
    current = 'launching';
    let page = await launch();
    current = 'Default';
    check('Default: JetBrains Mono, then the system\'s sans-serif', await appFont(page) === DEFAULT_STACK, await appFont(page));

    current = 'Appearance';
    await openAppearance(page);
    const labelFaces = await drawnWith(page, '#sm-pages .sm-page:not([hidden]) .sm-page-title');
    check(jetBrains ? 'the text drawn in JetBrains Mono' : `the text drawn in ${defaultSans}`,
      labelFaces.length > 0 && labelFaces.every(face => jetBrains ? /^JetBrains ?Mono/.test(face) : face === defaultSans), labelFaces);
    // A family that isn't installed is skipped, not swapped by fontconfig:
    // Default without JetBrains Mono is the system's sans-serif.
    const kept = await page.evaluate(() => { const button = document.getElementById('app-font-button'); const was = button.style.fontFamily; button.style.fontFamily = "'No Such Font Atmos', sans-serif"; return was; });
    const missingFaces = await drawnWith(page, '#app-font-button');
    check(`a family not installed falls to the system's sans-serif (${defaultSans}, not Liberation)`, missingFaces.length > 0 && missingFaces.every(face => face === defaultSans), missingFaces);
    await page.evaluate(was => { document.getElementById('app-font-button').style.fontFamily = was; }, kept);
    const button = await page.locator('#app-font-button').textContent();
    check('the Font row names it', button === (jetBrains ? 'Default (JetBrains Mono)' : `System Default (${defaultSans})`), button);
    check('no <select> on Linux', await page.locator('#app-font-select').count() === 0);

    current = 'the list';
    await page.click('#app-font-button');
    await page.waitForSelector('.sa-font-pop:popover-open', { timeout: 5000 });
    const list = await page.evaluate(() => ({
      focused: document.activeElement?.classList.contains('sa-font-search'),
      groups: [...document.querySelectorAll('.sa-font-group')].map(group => group.textContent),
      options: [...document.querySelectorAll('.sa-font-option')].map(option => ({ label: option.textContent, font: option.style.fontFamily, selected: option.getAttribute('aria-selected') })),
      inView: (() => { const box = document.querySelector('.sa-font-pop').getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth; })(),
    }));
    const labels = list.options.map(option => option.label);
    check('the search box has the keyboard', list.focused);
    check('grouped: Sans-serif, Serif, Monospace…', ['Atmos', 'Sans-serif', 'Serif', 'Monospace'].every(group => list.groups.includes(group)), list.groups);
    check('every installed family listed, once', labels.length === new Set(labels).size && [...installed].filter(family => /^[\p{L}\p{N} ._&+'(),-]{1,80}$/u.test(family)).every(family => labels.includes(family)), { listed: labels.length, installed: installed.size });
    const windowsOnly = ['Segoe UI', 'Tahoma', 'Consolas', 'Verdana', 'Trebuchet MS', 'Arial', 'Georgia'].filter(family => !installed.has(family));
    check('no Windows font that isn\'t installed', !labels.some(label => windowsOnly.includes(label)), labels.filter(label => windowsOnly.includes(label)));
    check('Default first, chosen; then System Sans-serif, named', list.options[0]?.label === (jetBrains ? 'Default (JetBrains Mono)' : `System Default (${defaultSans})`) && list.options[0].selected === 'true'
      && (!jetBrains || list.options[1]?.label === `System Sans-serif (${defaultSans})`), list.options.slice(0, 2));
    check('each set in its own face', list.options.find(option => option.label === mono)?.font.includes(mono), list.options.find(option => option.label === mono));
    check('the list on screen', list.inView);
    await page.screenshot({ path: path.join(out, 'list.png') });

    current = 'search';
    await page.keyboard.type('MONO');
    const found = await page.$$eval('.sa-font-option', options => options.map(option => option.textContent));
    check('search: by name, any case', found.length > 0 && found.every(label => /mono/i.test(label)) && found.includes(mono), found);
    await page.keyboard.type('zzzz');
    check('nothing matching says so', await page.locator('.sa-font-empty').isVisible());
    await page.keyboard.press('Escape');
    await sleep(100);
    check('Esc closes it, the button has the keyboard', await page.evaluate(() => !document.querySelector('.sa-font-pop').matches(':popover-open') && document.activeElement?.id === 'app-font-button'));

    current = 'picking';
    await page.click('#app-font-button');
    await page.keyboard.type(mono);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Enter');
    await sleep(300);
    const picked = await appFont(page);
    check(`Enter picks ${mono}: monospace after it`, picked === `'${mono}', monospace`, picked);
    check('the button shows it', await page.locator('#app-font-button').textContent() === mono);
    const faces = await drawnWith(page, '#app-font-button');
    // The face's own name can be shorter ("JetBrainsMono NF").
    check('drawn in it', faces.length > 0 && faces.every(face => face.split(' ')[0] === mono.split(' ')[0]), faces);
    await page.screenshot({ path: path.join(out, 'picked.png') });

    current = 'reload';
    await page.keyboard.press('Escape');
    await sleep(1500); // saved
    await page.reload();
    const early = await page.evaluate(() => document.documentElement.style.getPropertyValue('--app-font-family').trim());
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    check('after a reload: in place at once (sans-serif after it until the list comes)', early === `'${mono}', sans-serif` || early === `'${mono}', monospace`, early);
    await page.waitForFunction(m => document.documentElement.style.getPropertyValue('--app-font-family').trim() === `'${m}', monospace`, mono, { timeout: 10000 }).catch(() => {});
    check('then by its kind again', await appFont(page) === `'${mono}', monospace`, await appFont(page));

    current = 'System Sans-serif';
    await openAppearance(page);
    if (jetBrains) {
      await page.click('#app-font-button');
      await page.keyboard.type('system sans');
      await page.keyboard.press('Enter');
      await sleep(300);
      const sansFaces = await drawnWith(page, '#app-font-button');
      check(`System Sans-serif: fontconfig's (${defaultSans}), not Liberation`, await appFont(page) === 'sans-serif' && sansFaces.length > 0 && sansFaces.every(face => face === defaultSans), { font: await appFont(page), sansFaces });
    }

    current = 'back to Default';
    await page.click('#app-font-button');
    await page.keyboard.press('Control+Home');
    await page.keyboard.press('Enter');
    await sleep(300);
    check('Default again', await appFont(page) === DEFAULT_STACK && /Default/.test(await page.locator('#app-font-button').textContent()), await appFont(page));

    // Imported fonts: up to 10 MB each and 30 MB together, all saved in the
    // page's one localStorage entry (about 50M characters on Electron).
    current = 'importing';
    const big = '/usr/share/fonts/noto/NotoSansSignWriting-Regular.ttf';   // 5.2 MB
    const tooBig = '/usr/share/fonts/noto/NotoColorEmoji.ttf';             // 10.2 MiB
    if (fs.existsSync(big) && fs.existsSync(tooBig)) {
      const importFont = async (file, name) => {
        const copy = path.join(home, name);
        fs.copyFileSync(file, copy);
        await page.setInputFiles('#app-font-file', copy);
        await page.waitForFunction(() => /^[✓!]$/.test(document.querySelector('#app-font-import').textContent), null, { timeout: 30000 });
        return page.evaluate(() => { const button = document.querySelector('#app-font-import'); const said = { ok: button.textContent === '✓', title: button.closest('.sa-row').querySelector('.sa-label small').textContent }; button.textContent = '+'; return said; });
      };
      const refused = await importFont(tooBig, 'Emoji.ttf');
      check('past 10 MB refused, saying so', !refused.ok && /max 10MB/.test(refused.title), refused);
      const imported = [];
      for (let index = 1; index <= 6; index++) imported.push(await importFont(big, `Big Font ${index}.ttf`));
      check('six 5.2 MB fonts imported (29.8 MB)', imported.every(result => result.ok), imported);
      check('the last one chosen', await appFont(page) === "'Big Font 6',sans-serif", await appFont(page));
      const seventh = await importFont(big, 'Big Font 7.ttf');
      check('a seventh refused: 30 MB together', !seventh.ok && /30MB together/.test(seventh.title), seventh);
      await page.keyboard.press('Escape');
      await sleep(2000); // saved
      const saved = await page.evaluate(() => (window.atmosCore.shellState.load().raw || '').length);
      await page.reload();
      await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
      await openAppearance(page);
      await page.click('#app-font-button');
      const after = await page.$$eval('.sa-font-option', options => options.map(option => option.textContent).filter(label => label.startsWith('Big Font')));
      check('after a reload all six are there (about 42M characters saved), the last still chosen', after.length === 6 && await appFont(page) === "'Big Font 6',sans-serif", { after, font: await appFont(page), savedCharacters: saved });
      await page.keyboard.press('Escape');
    } else check('the import checks\' fonts are installed (noto-fonts, noto-fonts-emoji)', false);
  } catch (error) {
    details.error = error.stack || String(error);
  }
  current = 'quitting';
  if (app) {
    const exited = new Promise(resolve => app.process().once('exit', resolve));
    app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      details.quit = 'Atmos did not quit within 15 s';
      try { app.process().kill('SIGKILL'); } catch { /* gone */ }
    }
  }
  const total = Object.keys(checks).length;
  const passed = Object.values(checks).filter(Boolean).length;
  const report = { passed, total, checks, details };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(passed === total && !details.error ? 0 : 1);
})();
