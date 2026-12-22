// The lock screen's look (lock-look.cjs, system/wallpaper/lock-look.js), in
// the Atmos session (ATMOS_SESSION=1) on a Wayland display (headless sway will
// do), with a runtime folder of its own: once Atmos is up, lock/look.conf in
// its folder (0600, the folder 0700) has Atmos Dark's colours, its font (one
// fontconfig has: the stack's first installed family) and corners, and names wallpaper.jpg, a JPEG of the wallpaper at the
// screen's own pixels; linux/atmos-lock (ATMOS_LOCK_DRY) makes hyprlock's
// variables of them; Atmos Light reaches it; the wallpaper removed, the still
// goes and look.conf no longer names it. Outside the session nothing is
// written. The still is saved in the output folder to look at.
// Usage: node scripts/e2e/lock-look.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'lock-look'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('lock-look.cjs: needs a Wayland display (headless sway will do)'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-lock-look-');
pageTaskbar(installRoot);
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);
const runtime = path.join(home, 'run');
fs.mkdirSync(runtime, { mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
const lockDir = path.join(installRoot, 'lock');

const checks = {};
const details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
const step = name => { current = name; };
const atmosLog = fs.createWriteStream(path.join(out, 'atmos.log'));
setTimeout(() => {
  console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false }, details: { log: path.join(out, 'atmos.log') } }, null, 2));
  process.exit(3);
}, 150000).unref();
async function until(fn, timeout = 10000) {
  const deadline = Date.now() + timeout;
  for (;;) { const value = await fn(); if (value) return value; if (Date.now() > deadline) return null; await sleep(100); }
}
const readLook = () => { try { return fs.readFileSync(path.join(lockDir, 'look.conf'), 'utf8'); } catch { return ''; } };
const lookValue = (text, name) => new RegExp(`^${name} (.+)$`, 'm').exec(text)?.[1] ?? null;
/** A JPEG's size, from its first SOF marker; null if it isn't one. */
function jpegSize(file) {
  const bytes = fs.readFileSync(file);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1], length = bytes.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7) };
    at += 2 + length;
  }
  return null;
}
function launch(session) {
  return electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ...(session ? { ATMOS_SESSION: '1' } : {}), XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: '' },
  });
}

(async () => {
  let app;
  try {
    step('outside the session');
    app = await launch(false);
    let page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    await sleep(4000);
    check('outside the session nothing is written', !fs.existsSync(lockDir), fs.existsSync(lockDir) && fs.readdirSync(lockDir));
    await app.close();

    step('in the session');
    app = await launch(true);
    app.process().stdout.pipe(atmosLog);
    app.process().stderr.pipe(atmosLog);
    page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    const screen = await app.evaluate(({ screen: displays }) => {
      const { size, scaleFactor } = displays.getPrimaryDisplay();
      return { width: Math.round(size.width * scaleFactor), height: Math.round(size.height * scaleFactor) };
    });
    // Atmos comes with no wallpaper: one of its own, set as you would.
    await page.evaluate(async () => {
      const canvas = new OffscreenCanvas(1920, 1080), draw = canvas.getContext('2d');
      draw.fillStyle = '#446688'; draw.fillRect(0, 0, 1920, 1080);
      await (await import('./system/wallpaper/engine.js')).setWallpaper(new File([await canvas.convertToBlob()], 'blue.png', { type: 'image/png' }));
    });
    const first = await until(() => /^wallpaper wallpaper\.jpg$/m.test(readLook()) && readLook(), 15000);
    check('look.conf written, naming the still', !!first, readLook());
    check('Atmos Dark\'s colours, a font, its corners', lookValue(first, 'ink') === '255,255,255' && lookValue(first, 'workspace') === '5,5,6'
      && lookValue(first, 'surface') === '22,22,24' && lookValue(first, 'tint') === '#080807' && /^\S/.test(lookValue(first, 'font') || '') && lookValue(first, 'corners') === '6', first);
    // The family drawn, as fontconfig names it: one it has, or a generic one (27 Oct: Default's first name,
    // "JetBrains Mono", isn't installed where its Nerd Font is, and the lock screen fell back to another font).
    const font = lookValue(first, 'font') || '';
    const fontKnown = ['sans-serif', 'serif', 'monospace'].includes(font) || spawnSync('fc-list', ['-q', font]).status === 0;
    check('its font is one fontconfig has (or a generic family)', fontKnown, font);
    const still = path.join(lockDir, 'wallpaper.jpg');
    const size = fs.existsSync(still) ? jpegSize(still) : null;
    check('the still: a JPEG of the wallpaper at the screen\'s own pixels', size && size.width === screen.width && size.height === screen.height, { size, screen });
    if (fs.existsSync(still)) fs.copyFileSync(still, path.join(out, 'still.jpg'));
    check('yours alone: the folder 0700, its files 0600', (fs.statSync(lockDir).mode & 0o777) === 0o700
      && ['look.conf', 'wallpaper.jpg'].every(name => (fs.statSync(path.join(lockDir, name)).mode & 0o777) === 0o600));

    step('atmos-lock');
    const dry = spawnSync('bash', [path.join(repo, 'linux', 'atmos-lock')], {
      encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: home, ATMOS_LOCK_DRY: '1', ATMOS_LOCK_LOOK: lockDir, ATMOS_LOCK_TEMPLATE: path.join(repo, 'linux', 'hyprlock.conf') },
    });
    check('atmos-lock makes hyprlock\'s variables of it', dry.status === 0 && dry.stdout.includes(`$atmos_wallpaper = ${still}`) && dry.stdout.includes('$atmos_tint = rgba(080807ff)')
      && dry.stdout.includes(`$atmos_font = ${lookValue(first, 'font')}`), dry.stdout + dry.stderr);

    step('Atmos Light');
    await page.evaluate(async () => (await import('atmos-core/core/appearance.js')).setAppTheme('atmos-light'));
    const light = await until(() => lookValue(readLook(), 'ink') === '15,15,18' && readLook(), 10000);
    check('the theme changed reaches it, the still kept', !!light && lookValue(light, 'workspace') === '228,229,233' && /^wallpaper wallpaper\.jpg$/m.test(light) && fs.existsSync(still), readLook());

    step('no wallpaper');
    await page.evaluate(async () => (await import('./system/wallpaper/engine.js')).removeWallpaper());
    const removed = await until(() => !/^wallpaper /m.test(readLook()) && !fs.existsSync(still), 10000);
    check('the wallpaper removed: the still gone, look.conf no longer names it', !!removed, { look: readLook(), still: fs.existsSync(still) });
  } catch (error) {
    check(`finished (failed at: ${current})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    const total = Object.keys(checks).length;
    const passed = Object.values(checks).filter(Boolean).length;
    const report = { passed, total, checks, details, home };
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    fs.rmSync(home, { recursive: true, force: true });
    process.exit(passed === total ? 0 : 1);
  }
})();
