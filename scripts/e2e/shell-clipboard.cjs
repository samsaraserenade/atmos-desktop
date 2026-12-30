// Clipboard history, Super+V (clipboard-history.cjs; pages/flyout.js kind
// 'clipboard'; system/clipboard/clipboard-main.cjs), in the Atmos session on a Wayland display (headless
// sway: its clipboard, through wl-copy and wl-paste, is the one watched),
// against a stand-in Hyprland in this run's own runtime folder (clients,
// monitors at 3840×2160 ×1.25, eval recorded). No real Hyprland is reached,
// and the clipboard is the headless sway's, never your session's.
//   - what's copied (wl-copy) is listed, newest first: text, and a picture
//     with its thumbnail; a copy again goes to the top; a hostile text drawn
//     as text;
//   - `clipboard` (Super+V) over a terminal: the flyout above the taskbar's
//     right end with the keyboard; ↓ and Enter put that item on the
//     clipboard, the flyout goes, the keyboard back to the terminal, and
//     Hyprland is told Ctrl+Shift+V for it (Ctrl+V for another app);
//   - pinned: kept through Clear all and in clipboard.json (0600), nothing
//     else on disk; Delete removes the item the keyboard is on;
//   - `clipboard` again closes it; off (Settings' switch) forgets the rest,
//     says so, and Turn on brings it back.
// Usage: node scripts/e2e/shell-clipboard.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { spawn, execFileSync } = require('child_process');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { lua } = require('../../core/system/windows/hypr.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-clipboard'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-clipboard.cjs: needs a Wayland display'); process.exit(2); }
const { home, installRoot, env } = isolatedEnv('atmos-shell-clipboard-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
const wlEnv = { ...env, WAYLAND_DISPLAY: display };

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 180000).unref();

const SCREEN = { width: 3072, height: 1728 };
const say = word => fs.writeFileSync(path.join(runtime, 'atmos', 'control'), `${word}\n`);
// The copies this run makes: wl-copy in the foreground, each ending as the next takes the clipboard (or killed at the end, by its own pid).
const copies = [];
function copy(data, type = 'text/plain;charset=utf-8') {
  const child = spawn('/usr/bin/wl-copy', ['--foreground', '--type', type], { env: wlEnv, stdio: ['pipe', 'ignore', 'ignore'] });
  copies.push(child);
  child.stdin.end(data);
}
const pasted = () => { try { return execFileSync('/usr/bin/wl-paste', ['--no-newline'], { env: wlEnv, timeout: 3000 }).toString(); } catch { return null; } };

const hypr = { clients: [], evals: [], eventSockets: new Set() };
const client = (address, extra) => ({
  address, mapped: true, hidden: false, at: [0, 0], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true,
  class: 'foot', title: 'foot', pid: 1, pinned: false, fullscreen: 0, focusHistoryID: 5, ...extra,
});
const MONITORS = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  if (request === 'j/clients') socket.end(JSON.stringify(hypr.clients));
  else if (request === 'j/monitors') socket.end(MONITORS);
  else if (request.startsWith('/eval ')) { hypr.evals.push(request.slice(6)); socket.end('ok'); }
  else socket.end('unknown request');
}));
const events = net.createServer(socket => { hypr.eventSockets.add(socket); socket.on('close', () => hypr.eventSockets.delete(socket)); });
const send = line => { for (const socket of hypr.eventSockets) socket.write(`${line}\n`); };
const setClient = (address, patch) => { hypr.clients = hypr.clients.map(item => (item.address === address ? { ...item, ...patch } : item)); };
const placesOf = (address, evals) => evals.filter(text => text.includes(`'${address}'`)).map(text => {
  const size = /resize\(\{ x = (\d+), y = (\d+)/.exec(text), at = /move\(\{ x = (-?\d+), y = (-?\d+)/.exec(text);
  return size && at ? { width: +size[1], height: +size[2], x: +at[1], y: +at[2], text } : null;
}).filter(Boolean);
// Above the taskbar, its right edge 8 points in from the screen's.
const isShown = place => place.y + place.height === SCREEN.height - 54 - 8 && place.x + place.width === SCREEN.width - 8 && place.y > 0;
const isHidden = place => place.y > SCREEN.height + 1000;
const until = async (predicate, timeout = 4000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await predicate()) return true; await sleep(50); } return false; };
const placed = (address, fits, also = '', from = 0) => until(() => placesOf(address, hypr.evals.slice(from)).some(place => fits(place) && place.text.includes(also)));
const told = (text, from = 0) => until(() => hypr.evals.slice(from).some(item => item.includes(text)));

(async () => {
  let app;
  try {
    // The headless sway's clipboard, which this run owns: it must take copies (data-control), or there's nothing to check.
    copy('probe');
    if (!(await until(() => pasted() === 'probe', 3000))) { console.error('shell-clipboard.cjs: wl-copy and wl-paste don\'t work on this display'); process.exit(2); }
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    current = 'launching';
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${path.join(home, 'none')}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    // A terminal has the keyboard; a browser beside it; Atmos's windows as Hyprland would list them.
    hypr.clients = [
      client('0xa1', { title: 'ATMOS', class: 'atmos', pid, size: [3072, 1728], focusHistoryID: 3 }),
      client('0xa2', { title: 'Atmos Taskbar', class: 'atmos', pid, at: [0, 1674], size: [3072, 54], pinned: true, focusHistoryID: 4 }),
      client('0xa5', { title: 'Atmos Flyout', class: 'atmos', pid, at: [8, 1728 + 4000], size: [240, 120], pinned: true, focusHistoryID: 5 }),
      client('0xb1', { title: 'foot', class: 'foot', pid: 777, focusHistoryID: 0 }),
      client('0xb2', { title: 'Firefox', class: 'firefox', pid: 778, focusHistoryID: 1 }),
    ];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    send('activewindowv2>>b1');
    let flyout = null;
    for (let i = 0; i < 100 && !flyout; i++) { flyout = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=flyout')); if (!flyout) await sleep(100); }
    check('the flyouts\' window is there', !!flyout);

    current = 'copying';
    const pngBase64 = await app.evaluate(({ nativeImage }) => {
      const width = 64, height = 40, bitmap = Buffer.alloc(width * height * 4);
      for (let i = 0; i < width * height; i++) bitmap.set([40, 120, 220, 255], i * 4); // BGRA
      return nativeImage.createFromBitmap(bitmap, { width, height }).toPNG().toString('base64');
    });
    const HOSTILE = '<img src=x onerror="document.title=\'pwned\'">';
    const listed = () => flyout.evaluate(() => [...document.querySelectorAll('.clipboard-item')].map(item => ({
      id: item.dataset.id, text: item.querySelector('.clipboard-text')?.textContent ?? null,
      picture: item.querySelector('img.clipboard-picture')?.naturalWidth ?? null, pinned: item.classList.contains('is-pinned'),
    })));
    for (const [data, type] of [['first', undefined], [Buffer.from(pngBase64, 'base64'), 'image/png'], ['second', undefined], [HOSTILE, undefined]]) {
      copy(data, type);
      await sleep(400);
    }
    copy('second');
    await sleep(500);

    current = 'Super+V';
    let mark = hypr.evals.length;
    say('clipboard');
    check('Super+V over a terminal: the flyout above the taskbar\'s right end, given the keyboard', await placed('0xa5', isShown, lua.focusWindow('0xa5'), mark), placesOf('0xa5', hypr.evals.slice(mark)).map(({ text, ...place }) => place));
    setClient('0xa5', { focusHistoryID: 0 }); setClient('0xb1', { focusHistoryID: 1 });
    send('activewindowv2>>a5');
    await flyout.waitForSelector('.clipboard-item', { timeout: 4000 }).catch(() => {});
    let items = await listed();
    check('what was copied, newest first (what was on it as Atmos started too): a copy again at the top, the picture with its thumbnail', JSON.stringify(items.map(item => item.text ?? `picture ${item.picture}`)) === JSON.stringify(['second', HOSTILE, 'picture 64', 'first', 'probe']), items);
    check('…a hostile text drawn as text', items[1]?.text === HOSTILE && await flyout.evaluate(() => !document.querySelector('.clipboard-item img:not(.clipboard-picture)')), items);
    check('…the keyboard on the newest', await flyout.evaluate(() => document.activeElement?.closest('.clipboard-item')?.querySelector('.clipboard-text')?.textContent) === 'second');
    const box = await flyout.evaluate(() => { const rect = document.querySelector('.flyout-window').getBoundingClientRect(); return { width: Math.ceil(rect.width), height: Math.ceil(rect.height) }; });
    check('…the window the size it draws', await placed('0xa5', place => isShown(place) && Math.abs(place.width - box.width) <= 1 && Math.abs(place.height - box.height) <= 1, '', mark), { box, places: placesOf('0xa5', hypr.evals.slice(mark)).map(({ text, ...place }) => place) });
    // The stand-in doesn't size windows: the screenshot's at the size Atmos asked for.
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows().find(win => win.getTitle() === 'Atmos Flyout')?.setSize(size.width, size.height), box);
    await sleep(300);
    await flyout.screenshot({ path: path.join(out, 'clipboard.png') }).catch(() => {});

    current = 'pasting';
    mark = hypr.evals.length;
    for (let i = 0; i < 3; i++) await flyout.keyboard.press('ArrowDown');
    await flyout.keyboard.press('Enter');
    check('↓↓↓ and Enter: that item on the clipboard', await until(() => pasted() === 'first'), pasted());
    check('…the flyout goes, the keyboard back to the terminal', await placed('0xa5', isHidden, lua.focusWindow('0xb1'), mark), hypr.evals.slice(mark));
    check('…and Hyprland pastes it there: Ctrl+Shift+V in a terminal', await told(lua.paste('0xb1', 'terminal'), mark), hypr.evals.slice(mark));
    setClient('0xa5', { focusHistoryID: 5 }); setClient('0xb1', { focusHistoryID: 0 });
    send('activewindowv2>>b1');
    await sleep(600);

    current = 'over a browser';
    setClient('0xb2', { focusHistoryID: 0 }); setClient('0xb1', { focusHistoryID: 1 });
    send('activewindowv2>>b2');
    await sleep(200);
    mark = hypr.evals.length;
    say('clipboard');
    await placed('0xa5', isShown, '', mark);
    await flyout.waitForSelector('.clipboard-item', { timeout: 4000 }).catch(() => {});
    items = await listed();
    check('chosen again: it\'s the newest now', items[0]?.text === 'first', items);
    const picture = items.find(item => item.picture);
    await flyout.click(`.clipboard-item[data-id="${picture.id}"] .clipboard-paste`);
    check('a picture clicked: on the clipboard as PNG', await until(() => {
      try { return execFileSync('/usr/bin/wl-paste', ['--list-types'], { env: wlEnv, timeout: 3000 }).toString().split('\n').includes('image/png'); } catch { return false; }
    }));
    check('…and Ctrl+V for another app', await told(lua.paste('0xb2', 'plain'), mark), hypr.evals.slice(mark));
    send('activewindowv2>>b2');
    await sleep(600);

    current = 'pin, clear, delete';
    say('clipboard');
    await flyout.waitForSelector('.clipboard-item', { timeout: 4000 }).catch(() => {});
    await sleep(300);
    items = await listed();
    const second = items.find(item => item.text === 'second');
    await flyout.hover(`.clipboard-item[data-id="${second.id}"]`);
    await flyout.click(`.clipboard-item[data-id="${second.id}"] [data-pin]`);
    await until(async () => (await listed()).find(item => item.id === second.id)?.pinned);
    const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(installRoot, 'clipboard.json'), 'utf8')); } catch { return null; } };
    const mode = (() => { try { return fs.statSync(path.join(installRoot, 'clipboard.json')).mode & 0o777; } catch { return null; } })();
    // Sealed with safeStorage where there's a keyring; with none (as here, headless), kept in
    // memory until Atmos quits: never in plain text either way (clipboard-history.cjs, Q13).
    const file = saved();
    check('pinned: never in plain text in clipboard.json (sealed, or only in memory without a keyring), yours alone', file && !JSON.stringify(file).includes('second') && (file.sealed === undefined || typeof file.sealed === 'string') && file.pins === undefined && mode === 0o600, { saved: file, mode: mode?.toString(8) });
    await flyout.click('[data-clear]');
    await until(async () => (await listed()).length === 1);
    items = await listed();
    check('Clear all: the pinned one stays', items.length === 1 && items[0].text === 'second' && items[0].pinned, items);
    check('…and with only pins left, no Clear all', await flyout.evaluate(() => !document.querySelector('[data-clear]')));
    copy('third');
    await until(async () => (await listed()).length === 2);
    items = await listed();
    check('a copy while it\'s open: drawn at once', items[0]?.text === 'third', items);
    await flyout.focus(`.clipboard-item[data-id="${items[0].id}"] .clipboard-paste`);
    await flyout.keyboard.press('Delete');
    await until(async () => (await listed()).length === 1);
    check('Delete removes the item the keyboard is on', JSON.stringify((await listed()).map(item => item.text)) === '["second"]', await listed());

    current = 'Super+V again';
    mark = hypr.evals.length;
    say('clipboard');
    check('Super+V again closes it, the keyboard back', await placed('0xa5', isHidden, lua.focusWindow('0xb2'), mark), hypr.evals.slice(mark));
    await sleep(400);

    current = 'off';
    const off = await page.evaluate(() => window.atmosCore.clipboardHistory.setOn(false));
    copy('while off');
    await sleep(600);
    say('clipboard');
    await flyout.waitForSelector('[data-turn-on]', { timeout: 4000 }).catch(() => {});
    check('off (Settings\' switch): said so, with Turn on, nothing listed', off?.on === false && await flyout.evaluate(() => !!document.querySelector('[data-turn-on]') && !document.querySelector('.clipboard-item')) && saved()?.on === false);
    await flyout.click('[data-turn-on]');
    await flyout.waitForSelector('.clipboard-item', { timeout: 4000 }).catch(() => {});
    items = await listed();
    check('Turn on: what\'s on the clipboard now kept again, the pin still there, nothing copied while off', items.some(item => item.text === 'second' && item.pinned) && items.every(item => item.text !== 'while off' || items[0] === item), items);
    await flyout.keyboard.press('Escape');
    await sleep(300);
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    if (app) {
      const exited = new Promise(resolve => app.process().once('exit', resolve));
      app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
      if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
        try { app.process().kill('SIGKILL'); } catch { /* gone */ }
      }
    }
    for (const child of copies) { if (child.exitCode === null) { try { child.kill(); } catch { /* gone */ } } }
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
