// Atmos Files: programs (an AppImage, a jar) shown with their own icon, name and version, read in the sandbox and
// never run (files-programs.cjs). Its own home (isolate.cjs); ATMOS_E2E_PROGRAMS=<folder> adds yours, hard-linked.
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow, optionalExtensionsRoot } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'files-programs'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('files-programs.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (fn, test, tries = 80, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };
let current = 'starting';
let cleanUp = () => {};
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); cleanUp(); process.exit(3); }, 300000).unref();
const getAttr = file => { try { return execFileSync('/usr/bin/getfattr', ['-n', 'user.xdg.tags', '--only-values', '--', file], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return null; } };

// Pictures of many shapes (wide, tall, square, a panorama), two videos, and things that aren't pictures.
// A test AppImage (a runtime header, then a squashfs with a .desktop, .DirIcon and an AppRun that must never run)
// and a jar; with ATMOS_E2E_PROGRAMS, your own programs hard-linked in beside them (looked at, never changed).
function runtime(end) {
  const head = Buffer.alloc(end);
  head.writeUInt32BE(0x7f454c46, 0); head[4] = 2; head[5] = 1; head[6] = 1;
  head[8] = 0x41; head[9] = 0x49; head[10] = 2;
  head.writeBigUInt64LE(BigInt(end - 128), 0x28); head.writeUInt16LE(64, 0x3a); head.writeUInt16LE(2, 0x3c);
  return head;
}
function plantHome(home) {
  const apps = path.join(home, 'Applications'), work = path.join(home, 'work');
  fs.mkdirSync(apps, { recursive: true });
  const icon = path.join(work, 'icon.png');
  fs.mkdirSync(path.join(work, 'root', 'usr'), { recursive: true });
  execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=128x128', '-frames:v', '1', icon]);
  fs.copyFileSync(icon, path.join(work, 'root', 'usr', 'app.png'));
  fs.symlinkSync('usr/app.png', path.join(work, 'root', '.DirIcon'));
  fs.writeFileSync(path.join(work, 'root', 'app.desktop'), '[Desktop Entry]\nName=Test App\nIcon=app\nX-AppImage-Version=1.2.3\n');
  fs.writeFileSync(path.join(work, 'root', 'AppRun'), `#!/bin/sh\ntouch ${path.join(home, 'RAN')}\n`, { mode: 0o755 });
  execFileSync('mksquashfs', [path.join(work, 'root'), path.join(work, 'image'), '-quiet', '-noappend', '-all-root']);
  fs.writeFileSync(path.join(apps, 'Test.AppImage'), Buffer.concat([runtime(4096), fs.readFileSync(path.join(work, 'image'))]), { mode: 0o755 });
  fs.mkdirSync(path.join(work, 'jar', 'META-INF'), { recursive: true });
  fs.writeFileSync(path.join(work, 'jar', 'META-INF', 'MANIFEST.MF'), 'Manifest-Version: 1.0\nImplementation-Title: Jar Thing\nImplementation-Version: 9.9\n');
  fs.copyFileSync(icon, path.join(work, 'jar', 'logo.png'));
  execFileSync('bsdtar', ['--format', 'zip', '-cf', path.join(apps, 'thing-9.9.jar'), '-C', path.join(work, 'jar'), 'META-INF', 'logo.png']);
  fs.writeFileSync(path.join(apps, 'readme.txt'), 'not a program');
  fs.rmSync(work, { recursive: true, force: true });
  const own = process.env.ATMOS_E2E_PROGRAMS;
  if (own) for (const name of fs.readdirSync(own)) { try { fs.linkSync(path.join(own, name), path.join(apps, name)); } catch { /* another file system: left out */ } }
}

(async () => {
  const { home, env } = isolatedEnv('atmos-files-programs-');
  plantHome(home);
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [] };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 1920, height: 1200, refreshRate: 60, scale: 1, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(() => {});
  await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
  await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
  const xdg = { XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_CONFIG_HOME: path.join(home, '.config'), XDG_STATE_HOME: path.join(home, '.local', 'state') };
  fs.mkdirSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0'), { recursive: true });
  fs.writeFileSync(path.join(xdg.XDG_CONFIG_HOME, 'gtk-3.0', 'bookmarks'), ['Applications'].map(name => `file://${path.join(home, name)}\n`).join(''));
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ...xdg, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E', ATMOS_FILE_INDEX_DELAY_MS: '0' },
  });
  const child = app.process();
  cleanUp = () => {
    try { child.kill('SIGKILL'); } catch { /* gone */ }
    requests.close(); events.close();
    if (process.env.ATMOS_E2E_KEEP_HOME === '1') { console.error(`files-programs.cjs: the run's home kept: ${home}`); return; }
    try { fs.rmSync(home, { recursive: true, force: true }); } catch { /* left */ }
  };
  try {
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [1920, 1200], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });

    current = 'the index';
    await page.evaluate(async () => (await import('atmos-core/files/files-panel.js')).showFiles());
    const files = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files')) || null, Boolean, 100, 100);
    // The index's switch is Files' own (its ⋯ menu).
    await files.waitForFunction(() => !!window.atmosCore?.files?.setIndex, null, { timeout: 30000 });
    await files.evaluate(() => window.atmosCore.files.setIndex({ on: true }));
    if (!files) throw new Error('no Files window');
    await files.setViewportSize({ width: 1400, height: 900 }).catch(() => {});
    const ready = await waitFor(() => files.evaluate(() => window.atmosCore.files.indexStatus()), status => status?.state === 'ready' && !!status.stats, 200, 100);
    check('the index on and ready', ready?.state === 'ready', ready);

    current = 'programs';
    await files.locator('.files-place', { hasText: 'Applications' }).first().click();
    const rows = await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item')].map(row => ({
      name: row.querySelector('.files-name')?.textContent, sub: row.querySelector('.files-sub')?.textContent || '',
      thumb: !!row.querySelector('.files-thumb'), src: row.querySelector('.files-thumb')?.getAttribute('src') || '',
    }))), list => Array.isArray(list) && list.length > 1 && list.every(row => row.thumb || row.name === 'readme.txt'), 100, 150);
    await sleep(300);
    await files.screenshot({ path: path.join(out, '10-applications.png') });
    const appRow = rows.find(row => row.name === 'Test App'), jar = rows.find(row => row.name === 'Jar Thing');
    check('an AppImage shows its own icon and name, its file and version after it', appRow?.thumb && appRow.sub === 'Test.AppImage · 1.2.3', rows);
    check('a jar shows its own icon and its manifest\'s name and version', jar?.thumb && jar.sub === 'thing-9.9.jar · 9.9', rows);
    check('a plain file keeps its name and icon', rows.some(row => row.name === 'readme.txt' && !row.thumb && !row.sub), rows);
    check('nothing inside a program ran', !fs.existsSync(path.join(home, 'RAN')));
    // Your own programs too, when the run is pointed at them (ATMOS_E2E_PROGRAMS): only looked at, in the picture.
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, String(error.stack || error));
  } finally {
    const passed = Object.values(checks).filter(Boolean).length;
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ passed, total: Object.keys(checks).length, checks, details }, null, 2));
    console.log(JSON.stringify({ passed, total: Object.keys(checks).length, details }, null, 1));
    await app.close().catch(() => {});
    cleanUp();
    process.exit(passed === Object.keys(checks).length ? 0 : 1);
  }
})();
