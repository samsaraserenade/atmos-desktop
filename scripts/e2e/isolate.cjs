// A throwaway home for an end-to-end run, so the checks never touch your real
// Atmos settings, approvals or installed extensions.
//
// Atmos finds its install folder from HOME / XDG_CONFIG_HOME on Linux and
// HOME on macOS, and Electron's user-data folder follows the same variables.
// On Windows both come from the real roaming AppData folder, which an
// environment variable cannot fully redirect, so the checks refuse to run
// there: use WSL or a Linux/macOS machine.
const fs = require('fs'), os = require('os'), path = require('path');

/**
 * `keepDisplay`: for the checks that send real X input (keys.cjs,
 * browser.cjs), the X display they were run on (xvfb-run -a's, or a headless
 * sway's own Xwayland) stays; every other check gets none.
 */
function isolatedEnv(prefix, { keepDisplay = false } = {}) {
  if (process.platform === 'win32') {
    console.error('scripts/e2e: run these on Linux/macOS or in WSL; on Windows they would use your real %APPDATA%\\atmos.');
    process.exit(2);
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const installRoot = process.platform === 'darwin'
    ? path.join(home, 'Library', 'Application Support', 'atmos')
    : path.join(home, '.config', 'atmos');
  fs.mkdirSync(installRoot, { recursive: true });
  // Nothing of the session you're in: no Hyprland or sway to talk to (a test that wants
  // one gives its stand-in's), no X display, no session bus (D-Bus: notifications, media
  // players, the keyring, dconf), and gsettings writing to memory.
  // The checks run Atmos with --no-sandbox (containers, root), which on its
  // own refuses every web page (chromium-sandbox.cjs): ATMOS_ALLOW_NO_SANDBOX
  // lets them load, for these tests only (Atmos from source; a packaged one
  // ignores it). browser-no-sandbox.cjs takes it out to check the refusal.
  const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), GSETTINGS_BACKEND: 'memory', DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(home, 'no-session-bus')}`, ATMOS_ALLOW_NO_SANDBOX: '1' };
  for (const name of ['HYPRLAND_INSTANCE_SIGNATURE', ...(keepDisplay ? [] : ['DISPLAY']), 'SWAYSOCK', 'I3SOCK', 'XCURSOR_THEME', 'XCURSOR_SIZE']) delete env[name];
  return { home, installRoot, env };
}

/**
 * Stop, saying why, unless the screen is at 100%: under Playwright at another
 * scale, Atmos's page is put at a pixel ratio of 1 while an extension's frame
 * (a process of its own) isn't, and mouse input never reaches the frame.
 * The single-window e2e run on a 100% display (scripts/e2e/README.md).
 */
async function requireScreenAt100(app, name) {
  const scale = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor);
  if (Math.abs(scale - 1) < 0.001) return;
  console.error(`${name}: needs a display at 100% (this one is at ${Math.round(scale * 100)}%): Playwright's clicks don't reach extensions' frames at other scales`);
  console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`a display at 100% (found ${Math.round(scale * 100)}%)`]: false } }));
  process.exit(2);
}

/**
 * Stop, saying why, unless the screen is `width`×`height` (Electron's
 * points) at `scale`: e2e whose checks depend on the screen (what fits on
 * it, a window's place) and that were measured on one (the shell's:
 * 3840×2160 at 125%, 3072×1728 points; scripts/e2e/README.md). Resolves
 * true, or false once it has said why (the caller closes Atmos and exits 2).
 */
async function requireScreen(app, name, { width, height, scale }) {
  const found = await app.evaluate(({ screen }) => { const shown = screen.getPrimaryDisplay(); return { width: shown.size.width, height: shown.size.height, scale: shown.scaleFactor }; });
  if (found.width === width && found.height === height && Math.abs(found.scale - scale) < 0.001) return true;
  const said = `${found.width}×${found.height} points at ${Math.round(found.scale * 100)}%`;
  console.error(`${name}: needs a screen of ${width}×${height} points at ${Math.round(scale * 100)}% (${Math.round(width * scale)}×${Math.round(height * scale)} pixels), found ${said}: see scripts/e2e/README.md (which display)`);
  console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`the screen it needs (found ${said})`]: false } }));
  return false;
}

/**
 * An extension's saved atmos.state (Atmos 0.12 keeps each in a file of its
 * own in user data, which is the install folder here), or null.
 */
function savedFrameState(installRoot, kind, id) {
  try { return JSON.parse(fs.readFileSync(path.join(installRoot, 'extension-state', `${kind}-${id}.json`), 'utf8')).data ?? null; }
  catch { return null; }
}

/** Forget an extension's saved atmos.state, as if it had never run in frames. */
function forgetFrameState(installRoot, kind, id) {
  fs.rmSync(path.join(installRoot, 'extension-state', `${kind}-${id}.json`), { force: true });
}

/**
 * Atmos's own saved state (persist.js's blob), which the main process keeps in
 * <install root>/shell-state.json (shell-state.cjs): changed as `edit(blob)`
 * says, with Atmos closed, for a run that leaves state as an older Atmos (or
 * an older in-page extension) would have. Until after 0.24.0 this was the page's
 * localStorage 'samsara_v4'; Atmos still reads that once, when the file isn't
 * there yet.
 */
function editSavedState(installRoot, edit) {
  const file = path.join(installRoot, 'shell-state.json');
  let blob = {};
  try { blob = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* nothing saved yet */ }
  edit(blob);
  fs.writeFileSync(file, JSON.stringify(blob));
}

/**
 * The Atmos window's page. Not app.firstWindow(): Atmos also opens hidden
 * pages of its own at startup (moving or cleaning up extension storage),
 * which Playwright lists as windows too, and they close again.
 */
async function atmosWindow(app, { timeout = 30000 } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const page = app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/index.html'));
    if (page) return page;
    if (Date.now() > deadline) throw new Error('the Atmos window did not open');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/**
 * The desktop page's own taskbar, not the shell's windows (shell-host.cjs):
 * what Settings → Display's "The taskbar as a window of its own" saves when
 * turned off. For the session tests that drive the page's taskbar against a
 * stand-in Hyprland; scripts/e2e/shell-taskbar.cjs drives the shell's.
 */
function pageTaskbar(installRoot) {
  fs.mkdirSync(installRoot, { recursive: true });
  fs.writeFileSync(path.join(installRoot, 'display.conf'), 'shell-windows 0\n');
}

/**
 * A panel in Atmos's own window, for a check that needs one: in the session
 * with the shell's windows every bundled panel has a window of its own
 * (step 6c), so the community fixture Hello Frame (fixtures/plugins) is
 * installed before launch (`installCommunityPanel`), then approved and shown
 * once Atmos is up (`showCommunityPanel`, which resolves its panel id).
 * A community panel gets a window of its own, even one approved while Atmos
 * runs, unless its title is one of Atmos's own: the copy's is ("Atmos Hello
 * Frame"), so it stays in Atmos's window. `ownWindow`: its own title, and a
 * window (shell-community.cjs).
 */
function installCommunityPanel(installRoot, { ownWindow = false } = {}) {
  const target = path.join(installRoot, 'plugins', 'hello-frame');
  fs.cpSync(path.join(__dirname, 'fixtures', 'plugins', 'hello-frame'), target, { recursive: true });
  if (ownWindow) return;
  // A community panel gets a window of its own, unless its title is one of
  // Atmos's own (main.js _panelWindowSpecs, communityWindowTitle): this one's
  // is, so it stays in Atmos's window for the checks that need one there.
  const manifestFile = path.join(target, 'extension.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  manifest.contributes.panel.label = 'Atmos Hello Frame';
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
}
async function showCommunityPanel(page) {
  return page.evaluate(async () => {
    const entry = (await window.atmosCore.listPlugins()).find(item => item.id === 'hello-frame');
    if (entry && entry.status !== 'active') await window.atmosCore.approveExtension('plugin', 'hello-frame', entry.fingerprint);
    const registry = await import('atmos-core/core/panel-registry.js');
    for (let i = 0; i < 100 && !registry.listPanelPlugins().some(panel => panel.id === 'hello-frame'); i++) await new Promise(resolve => setTimeout(resolve, 100));
    registry.activatePanelPlugin('hello-frame');
    return registry.listPanelPlugins().some(panel => panel.id === 'hello-frame') ? 'hello-frame' : null;
  });
}

/**
 * The page the sidebar is in: with the shell's windows, its own window (a
 * child window of Atmos's page, step 7a), else Atmos's window (`page`).
 * Resolves once its sidebar is there (or `page` after `timeout`).
 */
async function sidebarPage(app, page, { timeout = 15000 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const candidate of app.windows()) {
      if (candidate.isClosed() || candidate === page) continue;
      if (await candidate.evaluate(() => document.documentElement.classList.contains('atmos-surface-sidebar') && !!document.getElementById('settings-drawer')).catch(() => false)) return candidate;
    }
    if (await page.evaluate(() => document.documentElement.dataset.shell === undefined && !!document.getElementById('settings-drawer')).catch(() => false)) return page;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  return page;
}

/**
 * Settings' page: its own window's in the Atmos session with the shell's
 * windows (step 7b: a child window of Atmos's page, holding #settings-menu),
 * else Atmos's page (Settings over it). Open Settings first.
 */
async function settingsPage(app, page, { timeout = 15000 } = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    for (const candidate of app.windows()) {
      if (candidate.isClosed() || candidate === page) continue;
      if (await candidate.evaluate(() => document.documentElement.classList.contains('atmos-surface-settings') && !!document.getElementById('settings-menu')).catch(() => false)) return candidate;
    }
    if (await page.evaluate(() => document.documentElement.dataset.shell === undefined && !!document.getElementById('settings-menu')).catch(() => false)) return page;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  return page;
}

module.exports = { requireScreenAt100, requireScreen, settingsPage, sidebarPage, installCommunityPanel, showCommunityPanel, pageTaskbar, editSavedState, isolatedEnv, savedFrameState, forgetFrameState, atmosWindow };
