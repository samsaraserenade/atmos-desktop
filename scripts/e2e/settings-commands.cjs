// rev/theme, rev/font, rev/scale and rev/wallpaper in the Atmos session, on a
// Wayland display (headless sway will do), typed into Atmos's own command
// bar, each checked by the setting it saves (as Settings saves it):
//   - rev/theme <name>: the theme in shell-state.json (the main process's
//     store); rev/theme on its own changes nothing (Enter lists the themes);
//   - rev/font <part of a name>: an installed family (fc-list) in shell-state.json;
//   - rev/scale 150: display.conf's scale, and Hyprland told (a stand-in in
//     this run's own runtime folder; no compositor is started);
//   - rev/wallpaper: the picker; the file chosen remembered (wallpaper-source.json);
//     rev/wallpaper next: the next image of that folder saved as the wallpaper;
//   - a bar a plugin opened with "rev/theme amoled": Enter changes nothing;
//   - Settings lists no commands (it did, on its Atmos page, until 0.25): each
//     is in the command bar, with what it does.
// Usage: node scripts/e2e/settings-commands.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net'), zlib = require('zlib');
const { execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'settings-commands'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('settings-commands.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-settings-commands-');
pageTaskbar(installRoot); // the page's taskbar (scripts/e2e/shell-taskbar.cjs drives the shell's)
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);
const runtime = path.join(home, 'run');
fs.mkdirSync(path.join(runtime, 'hypr', 'E2E'), { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 240000).unref();

// A small PNG of one colour, `size` pixels square (so each file has its own size).
function png(size, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) raw.set([r, g, b], y * (size * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const wallpapers = path.join(home, 'Pictures', 'Wallpapers');
fs.mkdirSync(wallpapers, { recursive: true });
const FILES = { 'sky 1.png': png(16, [30, 90, 200]), 'sky 2.png': png(24, [200, 60, 30]), 'sky 10.png': png(32, [30, 160, 60]) };
for (const [name, bytes] of Object.entries(FILES)) fs.writeFileSync(path.join(wallpapers, name), bytes);

// The stand-in Hyprland: one screen, 3840×2160 at 1.25; evals recorded.
const hypr = { scale: 1.25, evals: [] };
const server = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request === 'j/monitors') {
    socket.end(JSON.stringify([{ name: 'HDMI-A-1', focused: true, width: 3840, height: 2160, refreshRate: 144, scale: hypr.scale }]));
  } else if (request.startsWith('/eval ')) {
    hypr.evals.push(request.slice(6));
    const steps = /scale = (\d+)\/120 \}\)/.exec(request)?.[1];
    if (steps) hypr.scale = Number(steps) / 120;
    socket.end('ok');
  } else socket.end(request === 'j/clients' ? '[]' : 'unknown request');
}));

const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(installRoot, 'shell-state.json'), 'utf8')).coreState?.appearance?.data || {}; } catch { return {}; } };
const source = () => { try { return JSON.parse(fs.readFileSync(path.join(installRoot, 'wallpaper-source.json'), 'utf8')).path; } catch { return null; } };
const until = async (predicate, timeout = 4000) => { const end = Date.now() + timeout; let value; while (Date.now() < end) { value = await predicate(); if (value) return value; await sleep(100); } return value; };

(async () => {
  let app;
  try {
    await new Promise(resolve => server.listen(path.join(runtime, 'hypr', 'E2E', '.socket.sock'), resolve));
    current = 'launching';
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    await sleep(800);
    // Type a command into Atmos's bar and press Enter on what it offers first.
    const command = async (text, { wait = 500 } = {}) => {
      await page.evaluate(async () => (await import('atmos-core/launcher/command-bar.js')).openCommandBar());
      await sleep(300);
      await page.keyboard.type(text);
      await sleep(wait);
      const offered = await page.evaluate(() => [...document.querySelectorAll('.command-bar-item-title')].map(el => el.textContent));
      await page.keyboard.press('Enter');
      await sleep(400);
      return offered;
    };
    const closeBar = () => page.evaluate(async () => (await import('atmos-core/launcher/command-bar.js')).closeBar());

    current = 'rev/theme';
    let offered = await command('theme light');
    check('rev/theme light: the theme saved as Settings saves it (shell-state.json)', await until(() => saved().theme === 'atmos-light'), { offered, saved: saved() });
    check('…and shown', await page.evaluate(() => document.documentElement.dataset.appTheme) === 'atmos-light');
    offered = await command('theme');
    await closeBar();
    await sleep(600);
    check('rev/theme on its own changes nothing: Enter lists the themes', saved().theme === 'atmos-light', { offered, saved: saved() });
    await command('theme amo');
    check('rev/theme amo: AMOLED Black', await until(() => saved().theme === 'amoled'), saved());

    current = 'rev/colour';
    await command('colour positive efeff2');
    check('rev/colour positive efeff2: saved, and what every app reads', await until(() => saved().colours?.positive === '#efeff2')
      && await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--color-positive').trim()) === '#efeff2', saved());
    await command('colour positive reset');
    check('…and reset: the theme\'s own', await until(() => !saved().colours?.positive), saved());

    current = 'rev/font';
    const family = execFileSync('fc-list', [':', 'family'], { encoding: 'utf8' }).split('\n').map(line => line.split(',')[0].trim())
      .filter(name => /^[A-Za-z][A-Za-z ]{3,30}$/.test(name)).sort()[0];
    offered = await command(`font ${family.slice(0, Math.max(4, family.length - 2)).toLowerCase()}`, { wait: 1200 });
    const font = await until(() => saved().font?.startsWith('system:') && saved().font);
    check('rev/font: an installed family, found by part of its name, saved; the theme AMOLED Black still', font && font.toLowerCase().includes(family.slice(0, 4).toLowerCase())
      && saved().theme === 'amoled', { family, offered, saved: saved() });
    check('…drawn black as AMOLED Black is', await page.evaluate(() => document.documentElement.dataset.appTheme) === 'amoled');

    current = 'rev/scale';
    offered = await command('scale 150', { wait: 1000 });
    const conf = await until(() => { try { return /scale 1\.5\b/.test(fs.readFileSync(path.join(installRoot, 'display.conf'), 'utf8')); } catch { return false; } });
    check('rev/scale 150: display.conf\'s scale saved as Settings → Appearance saves it', conf, { offered, evals: hypr.evals });
    check('…and Hyprland told (the scale and the mouse, in one eval)', hypr.evals.some(lua => lua.includes('scale = 180/120') && lua.includes('sensitivity = 120/180 - 1')), hypr.evals);

    current = 'rev/wallpaper';
    // Atmos's own dialog, not the page's file input: from the launcher's window nobody has clicked in this page (23 Dec).
    await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, path.join(wallpapers, 'sky 1.png'));
    await command('wallpaper');
    check('rev/wallpaper: the picker; the file chosen remembered', await until(() => source() === path.join(wallpapers, 'sky 1.png')), source());
    const stored = () => page.evaluate(async () => (await (await import('atmos-core/shared/persist.js')).loadAsset('wallpaper:image'))?.size ?? null);
    check('…and sky 1 saved as the wallpaper', await until(async () => (await stored()) === FILES['sky 1.png'].length), await stored());
    await command('wallpaper next');
    check('rev/wallpaper next: the next image of the folder (natural order: sky 2) remembered', await until(() => source() === path.join(wallpapers, 'sky 2.png')), source());
    check('…and sky 2 saved as the wallpaper', await until(async () => (await stored()) === FILES['sky 2.png'].length), await stored());
    await command('wallpaper next');
    check('…then sky 10', await until(() => source() === path.join(wallpapers, 'sky 10.png')), source());

    current = 'from a plugin';
    const before = saved().theme;
    await page.evaluate(async () => (await import('atmos-core/launcher/command-bar.js')).openCommandBar('rev/theme light', { source: 'plugin:dice' }));
    await sleep(500);
    const chosen = await page.evaluate(() => document.querySelector('.command-bar-item.active, .command-bar-item[aria-selected="true"]')?.textContent || null);
    await page.keyboard.press('Enter');
    await sleep(800);
    check('a bar a plugin opened with "rev/theme light": Enter changes nothing', saved().theme === before, { before, after: saved().theme, chosen });
    await closeBar();

    current = 'the commands, in the command bar';
    // What Settings → Atmos listed until 0.25, each found in the bar by its name.
    const LABELS = { theme: 'Theme', font: 'Font', scale: 'Display scale', wallpaper: 'Wallpaper', reload: 'Reload Atmos', restack: 'Put Atmos\u2019s windows right' };
    const described = {};
    for (const name of ['theme', 'font', 'scale', 'wallpaper', 'reload', 'restack']) {
      await page.evaluate(async text => (await import('atmos-core/launcher/command-bar.js')).openCommandBar(text), `rev/${name.slice(0, 4)}`);
      await sleep(400);
      described[name] = await page.evaluate(wanted => {
        const item = [...document.querySelectorAll('#command-bar-list .command-bar-item')]
          .find(row => row.querySelector('.command-bar-item-title')?.firstChild?.textContent.trim() === wanted);
        return item ? wanted : null;
      }, LABELS[name]);
      await closeBar();
    }
    // rev/restack is offered only with the shell's windows (Atmos's own to put right); this run has none.
    const inShell = await page.evaluate(async () => (await import('atmos-core/desktop/taskbar.js')).inShell === true);
    const listedHere = Object.entries(described).filter(([name]) => name !== 'restack' || inShell);
    check('every command Settings listed is in the command bar (restacking with the shell\'s windows)',
      listedHere.every(([, sub]) => typeof sub === 'string' && sub.length > 3) && (inShell || described.restack === null), { described, inShell });

    current = 'Settings';
    await page.evaluate(async () => (await import('atmos-core/settings/settings-menu.js')).openSettingsPage('hotkeys'));
    await sleep(800);
    const settingsText = await page.evaluate(() => ({ codes: document.querySelectorAll('#settings-menu code').length, hotkeys: !!document.querySelector('.sm-hotkeys') }));
    check('Settings lists no commands (Keyboard has the keys only)', settingsText.hotkeys && settingsText.codes === 0, settingsText);
    await page.screenshot({ path: path.join(out, '01-settings.png') });
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
