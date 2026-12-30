// The window model (windows.cjs, hypr-events.cjs) in the Atmos session, on a
// Wayland display (headless sway will do), against a stand-in for Hyprland in
// this run's own runtime folder: its request socket answers `hyprctl clients
// -j` from a list the run controls, and its event socket sends the events the
// run writes. No compositor is started and no real Hyprland is reached.
//   - the page's list (atmosCore.windows) is Hyprland's: Atmos's own window by
//     process, the others native, most recently focused first;
//   - focus and titles follow events at once, and the page hears of it;
//   - a window opening or moving is read again; one closing goes;
//   - a title meant to break out is shown as text, cleaned, and nothing is
//     sent to Hyprland but reads (no eval);
//   - the event socket going and coming back: the list caught up.
// Usage: node scripts/e2e/windows.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, pageTaskbar } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'windows'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('windows.cjs: needs a Wayland display'); process.exit(2); }
const { home, env, installRoot } = isolatedEnv('atmos-windows-');
pageTaskbar(installRoot); // the page's taskbar (scripts/e2e/shell-taskbar.cjs drives the shell's)
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 180000).unref();

// The stand-in Hyprland.
const HOSTILE = "x'); os.execute('touch /tmp/pwned') --‮\u0007";
const hypr = { clients: [], requests: [], eventSockets: new Set() };
const client = (address, extra) => ({
  address, mapped: true, hidden: false, at: [0, 0], size: [800, 600], workspace: { id: 1, name: '1' }, floating: true,
  class: 'foot', title: 'foot', pid: 1, pinned: false, fullscreen: 0, focusHistoryID: 1, ...extra,
});
const requests = net.createServer(socket => socket.once('data', data => {
  const request = String(data);
  hypr.requests.push(request);
  if (request === 'j/clients') socket.end(JSON.stringify(hypr.clients));
  else socket.end('unknown request');
}));
let events = net.createServer(socket => { hypr.eventSockets.add(socket); socket.on('close', () => hypr.eventSockets.delete(socket)); });
const send = line => { for (const socket of hypr.eventSockets) socket.write(`${line}\n`); };

(async () => {
  let app;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    current = 'launching';
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const atmosPid = await app.evaluate(() => process.pid);
    hypr.clients = [
      client('0xa1', { title: 'ATMOS', class: 'atmos', pid: atmosPid, fullscreen: 2, floating: false, focusHistoryID: 0 }),
      client('0xb2', { title: 'Steam', class: 'steam', workspace: { id: 2, name: '2' }, floating: false, pid: 777, focusHistoryID: 1 }),
    ];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    await page.evaluate(() => { window.__windowsSeen = []; window.atmosCore.windows.onChange(list => window.__windowsSeen.push(list)); });
    const list = () => page.evaluate(() => window.atmosCore.windows.list());
    const until = async (predicate, timeout = 3000) => {
      const end = Date.now() + timeout;
      let value;
      while (Date.now() < end) { value = await list(); if (predicate(value)) return value; await sleep(50); }
      return value;
    };

    current = 'the first read';
    let windows = await until(value => Array.isArray(value) && value.length === 2);
    check('the page\'s list is Hyprland\'s: Atmos\'s window by process, the rest native, most recent first',
      windows?.map(w => `${w.address}:${w.kind}`).join(' ') === '0xa1:atmos 0xb2:native' && windows[0].active === true && windows[1].workspace.id === 2, windows);

    current = 'focus and titles';
    send('activewindowv2>>b2');
    windows = await until(value => value?.[0]?.address === '0xb2');
    check('focus follows the event at once, most recent first', windows?.[0]?.address === '0xb2' && windows[0].active && !windows[1].active, windows);
    send(`windowtitlev2>>b2,${HOSTILE}`);
    windows = await until(value => value?.[0]?.title?.startsWith('x\''));
    check('a title meant to break out is kept as text, cleaned of control and bidi characters',
      windows?.[0]?.title === "x'); os.execute('touch /tmp/pwned') --", windows?.[0]?.title);
    const heard = await page.evaluate(() => window.__windowsSeen.length);
    check('the page hears of each change (windows:changed)', heard >= 2, heard);

    current = 'a window opening, one closing';
    // As Hyprland would now list them: Steam focused, with its new title.
    hypr.clients = [{ ...hypr.clients[0], focusHistoryID: 1 }, { ...hypr.clients[1], title: "x'); os.execute('touch /tmp/pwned') --", focusHistoryID: 0 }];
    hypr.clients = [...hypr.clients, client('0xc3', { title: 'Momentum Mod', class: 'momentum', workspace: { id: 2, name: '2' }, floating: false, pid: 888, focusHistoryID: 2 })];
    const reads = hypr.requests.filter(request => request === 'j/clients').length;
    send('openwindow>>c3,2,momentum,Momentum Mod');
    send('movewindowv2>>c3,2,2');
    windows = await until(value => value?.some(w => w.address === '0xc3'));
    check('a window opening is read again from Hyprland, a burst of events in one read',
      windows?.some(w => w.address === '0xc3' && w.class === 'momentum') && hypr.requests.filter(request => request === 'j/clients').length === reads + 1,
      { windows, reads: hypr.requests.filter(request => request === 'j/clients').length - reads });
    hypr.clients = hypr.clients.filter(c => c.address !== '0xc3');
    send('closewindow>>c3');
    windows = await until(value => value && !value.some(w => w.address === '0xc3'));
    check('a window closing goes at once', windows && !windows.some(w => w.address === '0xc3'), windows);
    const before = await list();
    send('closewindow>>0xzz'); send('openwindow>>nonsense'); send(`windowtitlev2>>b2,${'y'.repeat(20000)}`);
    await sleep(300);
    windows = await list();
    check('lines that don\'t parse change nothing', JSON.stringify(windows) === JSON.stringify(before) && before.length === 2 && before[0].active, { before, windows });

    current = 'the event socket going and coming back';
    for (const socket of hypr.eventSockets) socket.destroy();
    await new Promise(resolve => events.close(resolve));
    fs.rmSync(path.join(hyprDir, '.socket2.sock'), { force: true });
    hypr.clients = [hypr.clients[0], client('0xd4', { title: 'foot', class: 'foot', pid: 999, focusHistoryID: 1 })];
    events = net.createServer(socket => { hypr.eventSockets.add(socket); socket.on('close', () => hypr.eventSockets.delete(socket)); });
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    windows = await until(value => value?.some(w => w.address === '0xd4'), 8000);
    check('Hyprland\'s socket back: reconnected, and the list caught up', windows?.map(w => w.address).join(' ') === '0xa1 0xd4', windows);

    current = 'nothing but reads';
    // Atmos's check of the rules Hyprland runs, as it starts (hypr.cjs luaReport), is a read too: it changes nothing.
    const report = `/eval ${require('../../core/system/windows/hypr.cjs').lua.luaReport()}`;
    // And what it says of its own as it starts: the shell's windows not paused, and its desktop window marked (no shadow).
    const own = request => request === '/eval if atmosShell and atmosShell.pause then atmosShell.pause(false) end'
      || (request.startsWith("/eval local w; for _, c in ipairs(hl.get_windows()) do if c.address == '0xa1' then w = c end end;") && request.includes("atmosWindows[w.address] = 'desktop'"));
    check('Atmos sent Hyprland nothing but reads, and what it says of its own window (never another\'s)', hypr.requests.length > 0 && hypr.requests.every(request => request === 'j/clients' || request === report || own(request)), [...new Set(hypr.requests)]);
    check('nothing ran from the title', !fs.existsSync('/tmp/pwned'));
  } catch (error) {
    check(`finished (stalled at: ${current})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
