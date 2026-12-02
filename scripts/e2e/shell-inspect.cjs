// Super and a right-click (27 October 2026: "you see something you want to
// change, you change it"), in the Atmos session with the shell's windows, on
// a Wayland display (headless sway will do), against the model of Hyprland
// 0.56 (hypr-model.lua: linux/hyprland.lua itself, and the Lua Atmos sends,
// run against windows kept there), in this run's own runtime folder. No
// compositor is started and no real Hyprland is reached.
//   - the taskbar clicked: hyprland.lua says which window and where, through
//     atmos-control's pipe; the taskbar marked with a border; its inspector
//     in a window of its own beside the click, with the keyboard, its size
//     what it draws: the taskbar's Opacity (88 %, as Atmos has it), Tint,
//     Shadow;
//   - its Opacity moved: the taskbar's alone (its level: how see-through,
//     28 Oct); ⟲: as Atmos has it again;
//   - Esc: away below the screen, the mark off, the keyboard back;
//   - the desktop clicked: Background, the wallpaper's own (choose, next,
//     its adjustments);
//   - Settings' window clicked: Settings' Opacity (the windows' 70) and Tint, and the corners of
//     every window, changed at once.
// Usage: node scripts/e2e/shell-inspect.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { spawn } = require('child_process');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { OFF_SCREEN } = require('../../core/js/core/shell-windows.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'shell-inspect'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('shell-inspect.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();
const waitFor = async (fn, test, tries = 50, every = 120) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };

const { home, env } = isolatedEnv('atmos-shell-inspect-');
const runtime = path.join(home, 'run');
const hyprDir = path.join(runtime, 'hypr', 'E2E');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });

// The model of Hyprland, one line each way; what hyprland.lua says through atmos-control reaches Atmos's pipe.
const model = spawn('lua', [path.join(__dirname, 'hypr-model.lua'), path.join(repo, 'linux', 'hyprland.lua')], {
  stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, HOME: home, XDG_STATE_HOME: path.join(home, 'state'), ATMOS_CONTROL: path.join(runtime, 'atmos', 'control'), ATMOS_SNAP_LOG: path.join(home, 'snap.log') },
});
const answers = [];
let buffered = '';
model.stdout.on('data', data => {
  buffered += data;
  for (let at; (at = buffered.indexOf('\n')) >= 0;) { const line = buffered.slice(0, at); buffered = buffered.slice(at + 1); answers.shift()?.(line); }
});
let chain = Promise.resolve();
const ask = text => (chain = chain.then(() => new Promise(resolve => { answers.push(resolve); model.stdin.write(`${text.replace(/\n/g, ' ')}\n`); })));
const windowIn = async address => { const answer = await ask(`window ${address}`); return answer === 'none' ? null : JSON.parse(answer); };
const focusIn = address => ask(`eval local w; for _, c in ipairs(hl.get_windows()) do if c.address == '${address}' then w = c end end; hl.dispatch(hl.dsp.focus({ window = w }))`);

(async () => {
  const sockets = new Set();
  const send = line => { for (const socket of sockets) socket.write(`${line}\n`); };
  let lastFocus = null;
  const afterwards = async () => {
    const focused = await ask('focused');
    if (focused !== lastFocus && focused !== 'none') { lastFocus = focused; send(`activewindowv2>>${focused.slice(2)}`); }
    send('movewindowv2>>0,1,1');
  };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', async data => {
    const request = String(data);
    if (request === 'j/clients') socket.end(await ask('clients'));
    else if (request === 'j/monitors') socket.end(monitors);
    else if (request.startsWith('/eval ')) { const answer = await ask(`eval ${request.slice(6)}`); socket.end(answer === 'ok' ? 'ok' : answer); void afterwards(); }
    else socket.end('unknown request');
  }));
  const events = net.createServer(socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  let app;
  try {
    await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
    await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland', '--mute-audio'],
      cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await app.evaluate(() => process.pid);
    await ask(`map 0xa1 ${pid} 0 0 3072 1728 1 1 atmos ATMOS`);
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    send('activewindowv2>>a1');
    lastFocus = '0xa1';
    const desktop = (fn, arg) => page.evaluate(fn, arg);

    current = 'the taskbar\'s window';
    await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/shell.html?surface=taskbar')) || null, Boolean);
    await ask(`map 0xa2 ${pid} 0 1674 3072 54 1 1 atmos Atmos Taskbar`);
    send('openwindow>>a2,1,atmos,Atmos Taskbar');
    await afterwards();
    await sleep(1200);
    await ask('tick');
    // The taskbar where Atmos keeps it (the shell places it); what the click finds is wherever it is.
    const bar = await windowIn('0xa2');
    const barPoint = { x: 1500, y: bar.at[1] + Math.floor(bar.size[1] / 2) };

    // The inspector's window, once the desktop page opens it: Hyprland maps it, Atmos hears of it.
    let inspectorPage = null;
    const inspector = async () => {
      if (inspectorPage && !inspectorPage.isClosed()) return inspectorPage;
      inspectorPage = await waitFor(async () => {
        for (const w of app.windows()) {
          if (w.isClosed()) continue;
          if (await w.evaluate(() => document.documentElement.classList.contains('atmos-surface-inspector')).catch(() => false)) return w;
        }
        return null;
      }, Boolean, 60, 100);
      if (!inspectorPage?.evaluate) throw new Error('no inspector window');
      await ask(`map 0xc9 ${pid} 0 0 320 240 1 1 atmos Atmos Inspector`);
      send('openwindow>>c9,1,atmos,Atmos Inspector');
      await afterwards();
      return inspectorPage;
    };
    const drawn = async () => (await inspector()).evaluate(() => {
      const card = document.querySelector('.look-inspector');
      if (!card) return null;
      const value = key => document.querySelector(`[data-li-slider="${key}"]`)?.value ?? null;
      return {
        title: card.querySelector('.li-title')?.textContent, glass: value('glass'), tint: value('tint'), corners: value('corners'),
        shadow: document.querySelector('[data-li-toggle="shadow"]')?.checked ?? null,
        wallpaper: [...card.querySelectorAll('[data-li-wallpaper]')].map(button => button.dataset.liWallpaper),
        adjustments: card.querySelectorAll('.li-wallpaper .sa-row').length,
        width: Math.ceil(card.getBoundingClientRect().width), height: Math.ceil(card.getBoundingClientRect().height),
      };
    });
    const inspectAt = async point => {
      await ask(`pointer ${point.x} ${point.y}`);
      const answer = await ask('key SUPER + mouse:273');
      if (answer !== 'ok') throw new Error(`the bind: ${answer}`);
    };

    current = 'the taskbar inspected';
    await inspectAt(barPoint);
    await inspector();
    const placed = await waitFor(() => windowIn('0xc9'), w => w?.at?.[1] < 1728, 60, 100);
    const taskbarDrawn = await waitFor(drawn, value => value?.title === 'Taskbar', 40, 100);
    const marked = await waitFor(() => windowIn('0xa2'), w => w?.border === '2', 30, 100);
    const has = await ask('focused');
    await inspectorPage.screenshot({ path: path.join(out, 'inspector-taskbar.png') }).catch(() => {});
    check('Super and a right-click on the taskbar: its inspector, Opacity 88 % as Atmos has it, Tint none, Shadow off',
      taskbarDrawn?.glass === '88' && taskbarDrawn?.tint === '0' && taskbarDrawn?.shadow === false && taskbarDrawn?.corners === null, taskbarDrawn);
    check('…in a window of its own beside the click (above the taskbar, right of the pointer), its size what it draws, with the keyboard',
      placed?.at?.[0] === barPoint.x + 14 && placed.at[1] + placed.size[1] <= bar.at[1] && placed.size[0] === taskbarDrawn?.width && placed.size[1] === taskbarDrawn?.height && has === '0xc9',
      { placed, taskbarDrawn, has, barPoint });
    check('…the taskbar marked meanwhile (a border, by property)', marked?.border === '2', marked);

    current = 'its Opacity moved';
    await inspectorPage.evaluate(() => {
      const input = document.querySelector('[data-li-slider="glass"]');
      input.value = '70';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const level = await desktop(async () => (await import('atmos-core/core/bindings.js')).levelOf('taskbar', 'glass'));
    const shownLevel = await inspectorPage.evaluate(() => document.querySelector('[data-li-slider="glass"]').nextElementSibling.textContent);
    await inspectorPage.click('[data-li-reset]');
    const reset = await desktop(async () => (await import('atmos-core/core/bindings.js')).levelOf('taskbar', 'glass'));
    const others = await desktop(async () => { const b = await import('atmos-core/core/bindings.js'); return [b.levelOf('menus', 'glass'), b.levelOf('settings', 'glass')]; });
    check('its Opacity moved: the taskbar\'s at once (70 %: 30 see-through), nothing else\'s; ⟲: 88 % again', level === 30 && shownLevel === '70%' && reset === 12 && others.join() === '12,30', { level, shownLevel, reset, others });

    current = 'Esc';
    await inspectorPage.keyboard.press('Escape');
    const away = await waitFor(() => windowIn('0xc9'), w => w?.at?.[1] >= 1728, 40, 100);
    const unmarked = await waitFor(() => windowIn('0xa2'), w => w?.border === 'unset', 30, 100);
    const back = await waitFor(() => ask('focused'), value => value === '0xa1', 30, 100);
    check('Esc: away below the screen, the mark off, the keyboard back where it was',
      away?.at?.[1] >= 1728 + OFF_SCREEN - 1 && unmarked?.border === 'unset' && back === '0xa1', { away, unmarked, back });

    current = 'the desktop inspected';
    await inspectAt({ x: 1500, y: 600 });
    const background = await waitFor(drawn, value => value?.title === 'Background', 40, 100);
    await sleep(300);
    await inspectorPage.screenshot({ path: path.join(out, 'inspector-background.png') }).catch(() => {});
    check('the desktop: Background, the wallpaper\'s own (another, the next) and its adjustments; no glass of its own',
      background?.wallpaper?.join() === 'choose,next' && background.adjustments > 0 && background.glass === null, background);
    await inspectorPage.keyboard.press('Escape');
    await waitFor(() => windowIn('0xc9'), w => w?.at?.[1] >= 1728, 40, 100);

    current = 'Settings\' window inspected';
    await desktop(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsMenu());
    await waitFor(async () => {
      for (const w of app.windows()) if (!w.isClosed() && await w.evaluate(() => document.documentElement.classList.contains('atmos-surface-settings')).catch(() => false)) return true;
      return false;
    }, Boolean, 60, 100);
    await ask(`map 0xd5 ${pid} 400 200 1200 800 1 1 atmos Settings`);
    send('openwindow>>d5,1,atmos,Settings');
    await focusIn('0xd5');
    await afterwards();
    await sleep(1200);
    const settingsAt = await windowIn('0xd5');
    await inspectAt({ x: settingsAt.at[0] + 300, y: settingsAt.at[1] + 300 });
    const settingsDrawn = await waitFor(drawn, value => value?.title === 'Settings', 40, 100);
    await sleep(300);
    await inspectorPage.screenshot({ path: path.join(out, 'inspector-settings.png') }).catch(() => {});
    await inspectorPage.evaluate(() => {
      const input = document.querySelector('[data-li-slider="corners"]');
      input.value = '16';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const corners = await desktop(async () => [(await import('atmos-core/core/appearance.js')).getWindowCorners(), getComputedStyle(document.documentElement).getPropertyValue('--window-radius').trim()]);
    check('Settings\' window: its Opacity (the windows\' 70) and Tint, and the corners every window has; the corners changed at once',
      settingsDrawn?.glass === '70' && settingsDrawn.tint === '0' && settingsDrawn.corners !== null && corners[0] === 16 && corners[1] === '16px', { settingsDrawn, corners });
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
    model.kill();
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, failed: Object.keys(checks).filter(name => !checks[name]), details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
