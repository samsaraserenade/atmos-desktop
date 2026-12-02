// What's wired to what (bindings.js: values along wires at a level, any setting an input; SDK 1.13
// atmos.bindings), with Settings' board gone (27 Oct: the look is changed where you see it), in Atmos's own
// window on a Wayland display (headless sway will do), with only the Graph Probe fixture bundled (fixtures-graph:
// a colour, a number and a glass input, a number output) -- no other extension, nothing that reaches the network:
//   - Settings → Appearance: no board, no ports; the settings that are inputs still marked so (the wallpaper's
//     adjustments, the theme, the corners); the probe's three inputs and its output registered; one Glass
//   - the probe's frames told their inputs and the custom properties they make; its background glass wired the
//     first time it's seen (the Glass, all of it)
//   - its output wired to the wallpaper's vignette: the vignette follows what the probe gives, the setting says
//     what it's from and rests; what it gave last is kept through a reload and a restart
//   - a wire's level: the probe told the glass that far from solid
//   - the look's Glass changed on Atmos Dark (Settings → Appearance): Atmos Dark (mine) made and chosen, Atmos Dark
//     unchanged
//   - after a restart: the wires, their levels and the theme as left; saved as bindings 4, appearance 4
// Then in the Atmos session with the shell's windows, against a stand-in Hyprland, the probe installed as a
// sandboxed extension (approved by the test), so its boot frame is the background window's and its panel a
// window of its own: each told its inputs through the relay as they change (a colour variable wired to its
// accent on the desktop's side), and what its boot frame gives its output reaching the desktop's bindings.
// Usage: node scripts/e2e/settings-graph.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const fixtures = path.join(__dirname, 'fixtures-graph');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'settings-graph'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
const { home, env, installRoot } = isolatedEnv('atmos-graph-');

const checks = {}, details = {};
const check = (name, ok, detail) => {
  checks[name] = !!ok;
  if (detail !== undefined) details[name] = detail;
  console.error(`${ok ? 'PASS' : 'FAIL'} ${name}`);
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn, { timeout = 10000, every = 150 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await fn().catch(() => undefined);
    if (value) return value;
    if (Date.now() > deadline) return value;
    await sleep(every);
  }
}

let app = null, page = null;
const errors = [];
async function launch() {
  app = await electron.launch({
    executablePath: ELECTRON, args: [repo, `--extensions-root=${fixtures}`, '--no-sandbox', '--disable-gpu'], cwd: repo, env, colorScheme: 'no-override',
  });
  page = await atmosWindow(app);
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('atmos-app://local/index.html'));
    win?.setBounds({ x: 0, y: 0, width: 1600, height: 1000 });
  });
  await page.setViewportSize({ width: 1600, height: 1000 }).catch(() => {});
}
// Settings → Appearance (27 Oct: no board; what's wired into a setting said on it).
const openSettings = async () => {
  await page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).openSettingsPage('appearance'));
  return until(() => page.evaluate(() => !!document.querySelector('#sm-pages [data-port][data-input="wallpaper#vignette"]')));
};
const closeSettings = () => page.evaluate(async () => (await import('atmos-core/core/settings-menu.js')).closeSettingsMenu());
const graphNow = () => page.evaluate(async () => {
  const graph = await import('atmos-core/core/bindings.js');
  const appearance = await import('atmos-core/core/appearance.js');
  const engine = await import('/system/wallpaper/engine.js');
  const state = engine.getState();
  const root = getComputedStyle(document.documentElement);
  return {
    variables: graph.listVariables().filter(variable => variable.type !== 'glass').map(({ id, type, label, spec, value, targets }) => ({ id, type, label, spec, value, targets })),
    blurFrom: graph.sourceOf('wallpaper', 'blur'), saturationFrom: graph.sourceOf('wallpaper', 'saturation'), vignetteFrom: graph.sourceOf('wallpaper', 'vignette'),
    backgroundFrom: graph.sourceOf('plugin:graph-probe', 'background'),
    levels: Object.fromEntries(graph.links().filter(link => link.source === 'glass').map(link => [`${link.target}#${link.input}`, link.level ?? 100])),
    wallpaperBlur: state.glassBlur, saturation: state.glassSaturation, vignette: state.vignette,
    shellBlur: root.getPropertyValue('--shell-blur').trim(), shellOpacity: root.getPropertyValue('--shell-opacity').trim(),
    theme: appearance.getAppTheme(), themeLabel: appearance.getThemeColours()?.label,
    level: graph.sourceValue('plugin:graph-probe/level'),
  };
});
const probe = () => until(async () => {
  const frame = page.frames().find(f => f.url().includes('ext=plugin%3Agraph-probe') && f.url().includes('surface=boot'));
  return frame && await frame.evaluate(() => !!window.__probe) ? frame : null;
}, { timeout: 20000 });
const probeNow = async () => (await probe()).evaluate(() => JSON.parse(JSON.stringify(window.__probe)));
const row = input => `#sm-pages [data-port][data-input="${input}"]`;
const rowState = input => page.evaluate(selector => {
  const element = document.querySelector(selector);
  if (!element) return null;
  return {
    wired: element.classList.contains('is-wired'), chip: element.querySelector('[data-wired-chip]')?.textContent.replace(/\s+/g, ' ').trim() || null,
    resting: element.querySelector(':scope > .sa-control')?.inert === true,
  };
}, row(input));
// bindings.js's own calls, in the page.
const bindings = (name, ...args) => page.evaluate(async ([call, given]) => (await import('atmos-core/core/bindings.js'))[call](...given), [name, args]);

/**
 * The Atmos session with the shell's windows, against a stand-in Hyprland (its sockets in the run's own runtime
 * folder: `clients`, `monitors`, `eval` answered), the probe a sandboxed extension installed in this home and
 * approved here, nothing bundled.
 */
async function inTheSession() {
  if (!process.env.WAYLAND_DISPLAY) { check('the session part: a Wayland display', false, 'run on one (headless sway will do)'); return; }
  const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
  const iso = isolatedEnv('atmos-graph-session-');
  const runtime = path.join(iso.home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  // Nothing bundled; the probe installed as a sandboxed extension (no tier or publisher of Atmos's).
  const bundled = path.join(iso.home, 'bundled');
  for (const kind of ['plugins', 'services']) fs.mkdirSync(path.join(bundled, kind), { recursive: true });
  const installed = path.join(iso.installRoot, 'plugins', 'graph-probe');
  fs.cpSync(path.join(fixtures, 'plugins', 'graph-probe'), installed, { recursive: true });
  const manifest = JSON.parse(fs.readFileSync(path.join(installed, 'extension.json'), 'utf8'));
  delete manifest.tier;
  delete manifest.publisher;
  manifest.contributes.panel.label = 'Graph Probe Window';
  fs.writeFileSync(path.join(installed, 'extension.json'), JSON.stringify(manifest, null, 2));
  const clients = [];
  const monitors = JSON.stringify([{ name: 'DP-1', width: 1920, height: 1080, refreshRate: 60, scale: 1, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    socket.end(request === 'j/clients' ? JSON.stringify(clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(() => {});
  await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
  await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
  let session = null;
  const launchSession = async () => {
    session = await electron.launch({
      executablePath: ELECTRON, args: [repo, `--extensions-root=${bundled}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'], cwd: repo,
      env: { ...iso.env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
    });
    const pid = await session.evaluate(() => process.pid);
    clients.length = 0;
    clients.push({ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [1920, 1080], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 });
    const page = await atmosWindow(session);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });
    return page;
  };
  const quitSession = async () => {
    if (!session) return;
    const exited = new Promise(resolve => session.process().once('exit', resolve));
    session.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) {
      try { session.process().kill('SIGKILL'); } catch { /* gone */ }
    }
    session = null;
  };
  try {
    // Approved while Atmos runs (its boot frame then the desktop window's), then started again: its boot frame the
    // background window's.
    let desktop = await launchSession();
    const approved = await desktop.evaluate(async () => {
      const entry = (await window.atmosCore.listPlugins()).find(item => item.id === 'graph-probe');
      if (entry && entry.status !== 'active') await window.atmosCore.approveExtension('plugin', 'graph-probe', entry.fingerprint);
      const graph = await import('atmos-core/core/bindings.js');
      for (let i = 0; i < 100 && !graph.getTarget('plugin:graph-probe'); i++) await new Promise(resolve => setTimeout(resolve, 100));
      return { access: entry?.access, target: graph.getTarget('plugin:graph-probe') };
    });
    check('session: the probe, a sandboxed extension approved while Atmos runs, has its inputs registered in the desktop window',
      approved.access === 'sandboxed' && approved.target?.inputs.length === 3, approved);
    await quitSession();
    desktop = await launchSession();
    const sessionErrors = [];
    desktop.on('pageerror', error => sessionErrors.push(error.message));
    // Its boot frame: the background window's.
    const background = await until(async () => session.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/background.html')));
    const boot = () => until(async () => {
      const frame = background?.frames().find(f => f.url().includes('ext=plugin%3Agraph-probe') && f.url().includes('surface=boot'));
      return frame && await frame.evaluate(() => !!window.__probe?.inputs?.accent) ? frame : null;
    }, { timeout: 20000 });
    const bootFrame = await boot();
    const first = bootFrame && await bootFrame.evaluate(() => JSON.parse(JSON.stringify(window.__probe)));
    // Where its frames are, if not there: each window and its frames.
    const where = first ? null : await Promise.all(session.windows().filter(w => !w.isClosed()).map(async w => ({
      url: w.url(), frames: await Promise.all(w.frames().map(async f => ({ url: f.url().slice(0, 140), probe: await f.evaluate(() => (window.__probe ? JSON.stringify(window.__probe).slice(0, 200) : null)).catch(error => `! ${error.message.slice(0, 80)}`) }))),
    })));
    check('session: its boot frame in the background window, its inputs read through the relay (accent, speed, the Glass)',
      first?.inputs.accent === '#8edccd' && first.inputs.speed === 3 && first.inputs.background?.opacity === 70, first || where);
    if (!first) throw new Error('its boot frame never read its inputs');
    await desktop.evaluate(async () => {
      const graph = await import('atmos-core/core/bindings.js');
      const id = graph.addVariable('colour', { value: '#112233' });
      graph.bind(id, 'plugin:graph-probe#accent');
    });
    const pushed = await until(async () => {
      const now = await (await boot()).evaluate(() => JSON.parse(JSON.stringify(window.__probe)));
      return now.inputs.accent === '#112233' && now.vars.accent === '#112233' ? now : null;
    });
    check('session: a colour variable wired to its accent in the desktop window: its boot frame there told (and the custom property)', !!pushed, pushed);
    const given = await (await boot()).evaluate(() => window.__probeSet(64));
    const reached = await until(() => desktop.evaluate(async () => (await import('atmos-core/core/bindings.js')).sourceValue('plugin:graph-probe/level') === 64));
    check('session: what its boot frame gives its output (64) reaches the desktop\'s bindings through the relay', given === 'set' && reached, { given, reached });
    // Its panel: a window of its own; its frame never asks (panel.js), so what it has is what it's told: its custom
    // properties from the start, and each change after.
    await desktop.evaluate(async () => (await import('atmos-core/core/panel-registry.js')).activatePanelPlugin('graph-probe'));
    const panelSees = want => until(async () => {
      for (const win of session.windows()) {
        if (win.isClosed() || !win.url().startsWith('atmos-app://local/panel.html')) continue;
        const frame = win.frames().find(f => f.url().includes('ext=plugin%3Agraph-probe') && f.url().includes('surface=panel'));
        const seen = frame && await frame.evaluate(() => ({ inputs: document.getElementById('inputs')?.textContent || '', accent: document.getElementById('accent')?.textContent || '' }));
        if (seen && want(seen)) return seen;
      }
      return null;
    }, { timeout: 20000 });
    const atStart = await panelSees(seen => seen.accent === '#112233');
    await desktop.evaluate(async () => {
      const graph = await import('atmos-core/core/bindings.js');
      graph.setVariable(graph.sourceOf('plugin:graph-probe', 'accent'), { value: '#445566' });
    });
    const changed = await panelSees(seen => seen.accent === '#445566' && seen.inputs.includes('#445566'));
    check('session: its panel in a window of its own, never asking: --atmos-input-accent the wired colour from the start, and a change told (onInputs)', !!atStart && !!changed, { atStart, changed });
    check('session: no page errors', sessionErrors.length === 0, sessionErrors);
  } finally {
    await quitSession();
    requests.close();
    events.close();
    fs.rmSync(iso.home, { recursive: true, force: true });
  }
}

(async () => {
  let step = 'launch';
  try {
    await launch();
    step = 'what\'s there';
    await openSettings();
    const there = await page.evaluate(async () => {
      const graph = await import('atmos-core/core/bindings.js');
      const appearance = await import('atmos-core/core/appearance.js');
      return {
        board: !!document.querySelector('.sm-board, #sm-board-host'), dots: document.querySelectorAll('#settings-menu .sa-port').length,
        wallpaper: [...document.querySelectorAll('#sm-pages [data-port][data-input^="wallpaper#"]')].map(element => element.dataset.input),
        look: ['appearance#theme', 'appearance#corners'].filter(port => document.querySelector(`#sm-pages [data-port][data-input="${port}"]`)),
        probe: graph.getTarget('plugin:graph-probe')?.inputs.map(input => input.port), output: !!graph.getSource('plugin:graph-probe/level'),
        glasses: appearance.listGlass().map(glass => glass.id),
        gone: ['app-shell-blur', 'app-glass-windows', 'app-glass-add'].filter(id => document.getElementById(id)),
      };
    });
    check('Settings → Appearance: no board, no ports; the wallpaper\'s seven adjustments, the theme and the corners still inputs; no Blur or Glass Windows of their own',
      !there.board && there.dots === 0 && there.wallpaper.length === 7 && there.wallpaper.includes('wallpaper#vignette') && there.look.length === 2 && !there.gone.length, there);
    check('the probe\'s three inputs and its output registered; one Glass',
      JSON.stringify(there.probe) === JSON.stringify(['plugin:graph-probe#accent', 'plugin:graph-probe#speed', 'plugin:graph-probe#background']) && there.output && there.glasses.join() === 'glass', there);

    step = 'its frames told their inputs';
    const told = await until(async () => { const now = await probeNow(); return now.vars.accent ? now : null; });
    check('the probe\'s frame told its inputs as they start (its glass wired as it was first seen: the Glass, all of it, 70%, 30 px) and the custom properties they make',
      told?.inputs.accent === '#8edccd' && told.inputs.speed === 3 && told.inputs.background?.opacity === 70 && told.inputs.background.blur === 30
      && told.vars.accent === '#8edccd' && told.vars.speed === '3' && told.vars.background === '0.70' && told.vars.backgroundBlur === '30px', told);
    await bindings('setOwnValue', 'plugin:graph-probe', 'speed', 7);
    const speed = await until(async () => { const now = await probeNow(); return now.inputs.speed === 7 ? now : null; });
    check('its speed set (its own value): told 7', speed?.vars.speed === '7' && speed.changed?.includes('speed'), speed);

    step = 'the probe\'s output on the vignette';
    const set = await (await probe()).evaluate(() => window.__probeSet(42));
    const refused = await (await probe()).evaluate(() => window.__probeSet('lots'));
    const given = await until(async () => { const now = await graphNow(); return now.level === 42 ? now : null; });
    check('the probe gives its output a value (42); one not of its kind refused', set === 'set' && /TypeError/.test(refused) && !!given, { set, refused, given });
    await bindings('bind', 'plugin:graph-probe/level', 'wallpaper#vignette');
    const wired = await until(async () => { const now = await graphNow(); return now.vignetteFrom === 'plugin:graph-probe/level' && now.vignette === 42 ? now : null; });
    await page.evaluate(selector => document.querySelector(selector)?.closest('details')?.setAttribute('open', ''), row('wallpaper#vignette'));
    const vignetteRow = await until(async () => { const state = await rowState('wallpaper#vignette'); return state?.wired ? state : null; });
    await (await probe()).evaluate(() => window.__probeSet(77));
    const followed = await until(async () => { const now = await graphNow(); return now.vignette === 77 ? now : null; });
    check('its output wired to the wallpaper\'s vignette: 42, then 77 as it gives it; the vignette\'s row says what from, its control resting',
      !!wired && !!followed && /From Graph Probe/.test(vignetteRow?.chip || '') && vignetteRow.resting, { wired, followed, vignetteRow });
    await page.screenshot({ path: path.join(out, 'wired.png') });
    // × on what it says: unwired, the vignette its own again; wired again for the restart.
    await page.click(`${row('wallpaper#vignette')} [data-unwire-input]`);
    const own = await until(async () => { const now = await graphNow(); return !now.vignetteFrom ? now : null; });
    const ownRow = await rowState('wallpaper#vignette');
    check('× there: unwired, the vignette its own again (25), its control back', own?.vignette === 25 && ownRow && !ownRow.wired && !ownRow.chip && !ownRow.resting, { own, ownRow });
    await bindings('bind', 'plugin:graph-probe/level', 'wallpaper#vignette');
    await until(async () => { const now = await graphNow(); return now.vignette === 77 ? now : null; });

    step = 'a wire\'s level';
    await bindings('setLevel', 'plugin:graph-probe#background', 50);
    const halfway = await until(async () => { const now = await probeNow(); return now.inputs.background?.opacity === 50 ? now : null; });
    check('the probe\'s glass wire at 50 (28 Oct: how see-through): the probe told the glass at 50%, the Blur as it is (30 px)',
      halfway?.inputs.background.blur === 30 && halfway.vars.background === '0.50' && (await graphNow()).levels['plugin:graph-probe#background'] === 50, halfway);

    step = 'a change to Atmos Dark';
    await closeSettings();
    await page.reload();
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    await openSettings();
    const before = await graphNow();
    // Appearance → Theme's Blur, the theme's (the opacities are each surface's, yours on every theme).
    await page.evaluate(() => {
      const slider = document.querySelector('#sm-pages #app-glass-blur');
      slider.value = '50';
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const forked = await until(async () => { const now = await graphNow(); return now.theme !== 'atmos-dark' ? now : null; });
    // Yours, and still dark: the mode as it was (29 Oct: no theme names on Settings).
    const cardsNow = await until(() => page.evaluate(() => (document.querySelector('#settings-menu #app-mode .active')?.dataset.value === 'dark' ? { atmos: true } : null)));
    await page.evaluate(async () => (await import('atmos-core/core/appearance.js')).setAppTheme('atmos-dark'));
    const atmosDark = await graphNow();
    await page.evaluate(async id => (await import('atmos-core/core/appearance.js')).setAppTheme(id), forked?.theme);
    const mine = await graphNow();
    check('the look\'s Blur changed on Atmos Dark (50, Settings → Appearance → Theme): Atmos Dark (mine) made and chosen (50 px), the mode still Dark, Atmos Dark itself as it was (30 px), the menus\' opacity theirs on both (0.88); the vignette still on the output after a reload (77)',
      before.theme === 'atmos-dark' && before.vignette === 77 && forked?.themeLabel === 'Atmos Dark (mine)' && forked.shellBlur === '50px' && cardsNow?.atmos
      && atmosDark.shellBlur === '30px' && mine.shellBlur === '50px' && atmosDark.shellOpacity === '0.88' && mine.shellOpacity === '0.88', { before, forked, cardsNow, atmosDark, mine });

    step = 'after a restart';
    await closeSettings();
    await app.close();
    app = null;
    await launch();
    await sleep(1500);
    const again = await graphNow();
    const probeAgain = await until(async () => { const now = await probeNow(); return now.inputs.background?.opacity === 50 && now.inputs.background.blur === 50 ? now : null; });
    check('after a restart: the vignette on the probe\'s output (77, what it gave last, kept), Atmos Dark (mine) chosen, the probe\'s background at 50 with its Blur (50 px)',
      again.vignetteFrom === 'plugin:graph-probe/level' && again.vignette === 77 && again.themeLabel === 'Atmos Dark (mine)' && !!probeAgain, { again, probeAgain });
    // Atmos's own saved state: the blob as the page wrote it (shell-state.cjs).
    const saved = JSON.parse(fs.readFileSync(path.join(installRoot, 'shell-state.json'), 'utf8'));
    const coreState = saved?.coreState || {};
    check('saved: bindings version 4 (the links naming their inputs and their levels, what\'s been seen), appearance version 4 (the themes holding the look, their font and corners too)',
      coreState.bindings?.version === 4 && coreState.bindings.data.links.every(link => typeof link.input === 'string')
      && coreState.bindings.data.links.some(link => link.target === 'plugin:graph-probe' && link.level === 50) && coreState.bindings.data.seen.includes('plugin:graph-probe#background')
      && coreState.appearance?.version === 4 && coreState.appearance.data.glass === undefined && coreState.appearance.data.fontFamily === undefined
      && coreState.appearance.data.customThemes?.[0]?.glass?.glass?.blur === 50 && coreState.appearance.data.customThemes[0].glass.glass.opacity === undefined,
      { bindings: coreState.bindings?.version, appearance: coreState.appearance?.version, themes: coreState.appearance?.data?.customThemes });

    check('no page errors', errors.length === 0, errors);
    await app.close();
    app = null;

    step = 'the session: the probe\'s frames in other windows';
    await inTheSession();
  } catch (error) {
    check(`ran through (stopped at: ${step})`, false, error.stack || String(error));
  } finally {
    await app?.close().catch(() => {});
    const passed = Object.values(checks).filter(Boolean).length;
    const report = { home, passed, total: Object.keys(checks).length, checks, details };
    fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ passed, total: report.total, checks }, null, 2));
    fs.rmSync(home, { recursive: true, force: true });
    process.exit(passed === report.total ? 0 : 1);
  }
})();
