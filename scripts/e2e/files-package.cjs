// A .atmos file in Files (core/system/files/package.js), in the Atmos session with the shell's windows, on a Wayland
// display (headless sway will do), against a stand-in Hyprland in this run's own runtime folder:
//   - opened in Files, it shows in the preview: its name, icon, what it asks for, and Install; nothing is installed yet;
//   - Install: it runs at once, and Open opens its window; no dialog of the system's asks or says anything;
//   - a newer one whose panel is now its own title bar: Update, live, its open window opened again with it;
//   - the one before it: Go back; one that can't be installed says why, with no button;
//   - `atmos-control install <file>` (another app opening one) shows it in Files too.
// Usage: node scripts/e2e/files-package.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { packFolder } = require('../../core/plugins/plugin-package.cjs');
const { listFiles } = require('../../core/plugins/plugin-integrity.cjs');
const { isolatedEnv, atmosWindow, extensionsRoot } = require('./isolate.cjs');
const repo = path.resolve(__dirname, '../..'), out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'files-package'));
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('files-package.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);
let passed = 0, total = 0;
const check = (name, ok, detail) => { total++; if (ok) passed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (fn, ms = 5000) => { const end = Date.now() + ms; for (;;) { const value = await fn().catch(() => null); if (value || Date.now() > end) return value; await sleep(100); } };
setTimeout(() => { console.log('FAIL finished (stalled)'); process.exit(3); }, 100000).unref();

const { home, env } = isolatedEnv('atmos-files-package-');
const runtime = path.join(home, 'run'), hyprDir = path.join(runtime, 'hypr', 'E2E'), DIR = path.join(home, 'Packages');
fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 }); fs.mkdirSync(DIR);
function pack(version, { titleBar = false, manifest = {}, name = `tally-${version}.atmos` } = {}) {
  const from = path.join(home, 'build', name); fs.mkdirSync(from, { recursive: true });
  fs.writeFileSync(path.join(from, 'extension.json'), JSON.stringify({ apiVersion: 4, version, publisher: 'someone', displayName: 'Tally', description: 'Counts things.', contributes: { panel: { label: 'Tally', icon: 'icon.svg', titleBar } }, permissions: { folders: 'write' }, ...manifest }));
  fs.writeFileSync(path.join(from, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="currentColor"><path d="M4 4v16M9 4v16M14 4v16M19 4v16"/></svg>');
  fs.writeFileSync(path.join(from, 'panel.js'), `import atmos from 'atmos-sdk'; document.body.innerHTML = '<p id="v">${version}</p>'; document.body.dataset.bar = String(!!atmos.surface.windowControls);`);
  fs.writeFileSync(path.join(DIR, name), packFolder(from, listFiles));
}
pack('1.0.0'); pack('1.1.0', { titleBar: true }); pack('2.0.0', { manifest: { publisher: 'Atmos' }, name: 'bad-2.0.0.atmos' });

(async () => {
  const monitors = JSON.stringify([{ name: 'DP-1', width: 1920, height: 1080, refreshRate: 60, scale: 1, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => { const asked = String(data); socket.end(asked === 'j/clients' ? '[]' : asked === 'j/monitors' ? monitors : asked.startsWith('/eval ') ? 'ok' : 'unknown request'); }));
  const events = net.createServer(() => {});
  await new Promise(done => requests.listen(path.join(hyprDir, '.socket.sock'), done)); await new Promise(done => events.listen(path.join(hyprDir, '.socket2.sock'), done));
  let app;
  try {
    app = await electron.launch({ executablePath: process.env.ELECTRON_PATH || require('electron'), args: [repo, `--extensions-root=${extensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'], cwd: repo,
      env: { ...env, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' } });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    await app.evaluate(({ dialog }) => { globalThis.__asked = 0; dialog.showMessageBox = async () => { globalThis.__asked++; return { response: 0 }; }; });
    const windowOf = id => app.windows().find(w => !w.isClosed() && w.url().startsWith(`atmos-app://local/panel.html?panel=${id}`));
    await page.evaluate(where => window.atmosCore.panelWindow.open('files', { path: where }), DIR);
    const files = await until(async () => { const w = windowOf('files'); return w && await w.locator('.files-view').count() ? w : null; }, 20000);
    await app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) if (w.getTitle() === 'Files') w.setSize(1240, 760); });
    const row = name => files.getByText(name, { exact: false }).first(), look = files.locator('.files-package');
    const show = async name => { await row(name).dblclick(); await until(async () => (await files.getAttribute('.files-preview', 'aria-label')).includes(name) && await look.locator('h3, .files-package-problem').count()); await sleep(150); };
    await until(() => row('tally-1.0.0').count());
    await show('tally-1.0.0');
    const text = () => look.innerText(), installed = () => page.evaluate(async () => (await window.atmosCore.listPlugins()).find(p => p.id === 'tally')?.version ?? null);
    check('opened, it shows what it is and what it asks for', /Tally/.test(await text()) && /Counts things/.test(await text()) && /folder/i.test(await text()) && /Not signed/.test(await text()) && await look.locator('img').count() === 1, await text());
    check('and installs nothing by itself', await installed() === null);
    await files.screenshot({ path: path.join(out, 'install.png') });
    await look.locator('button', { hasText: 'Install' }).click();
    check('Install: it runs at once', await until(async () => /Installed, and running/.test(await text())) && await installed() === '1.0.0', await text());
    await look.locator('button', { hasText: 'Open' }).click();
    const frameOf = async () => { const w = windowOf('tally'); for (const f of w?.frames() || []) if (f.url().includes('surface=panel')) return await f.evaluate(() => ({ version: document.querySelector('#v')?.textContent, bar: document.body.dataset.bar })); return null; };
    check('Open opens its window', await until(async () => (await frameOf())?.version === '1.0.0'), app.windows().map(w => [w.url(), w.frames().map(f => f.url())]));
    await show('tally-1.1.0');
    check('a newer one: Update', await look.locator('button', { hasText: 'Update' }).count() === 1 && /You have 1\.0\.0/.test(await text()) && /nothing new/.test(await text()), await text());
    check('what it already may do is folded away, there when asked for', !/folder/i.test(await text()) && await look.locator('summary').click().then(text).then(said => /folder/i.test(said)), await text());
    await look.locator('summary').click();
    await files.screenshot({ path: path.join(out, 'update.png') });
    await look.locator('button', { hasText: 'Update' }).click();
    check('updated live, its window open again with its own title bar', await until(async () => { const f = await frameOf(); return f?.version === '1.1.0' && f.bar === 'true'; }), [await frameOf().catch(e => e.message), await text()]);
    await show('tally-1.0.0'); check('the one before it: Go back', await look.locator('button', { hasText: 'Go back to 1.0.0' }).count() === 1, await text());
    await show('tally-1.1.0'); check('the one that runs: Installed, with nothing about installing it', /Installed/.test(await text()) && !/Install it only/.test(await text()) && await look.locator('button.primary').count() === 0, await text());
    await show('bad-2.0.0'); check('one that can’t be installed says why, with no button', /signed with one of Atmos/.test(await text()) && await look.locator('button').count() === 0, await text());
    await files.screenshot({ path: path.join(out, 'bad.png') });
    const control = fs.readdirSync(runtime, { recursive: true }).map(name => path.join(runtime, String(name))).find(name => { try { return fs.statSync(name).isFIFO(); } catch { return false; } });
    if (control) { fs.writeFileSync(control, `install ${path.join(DIR, 'tally-1.0.0.atmos')}\n`); check('from another app: Files shows it', await until(async () => (await files.getAttribute('.files-preview', 'aria-label')).includes('tally-1.0.0') && /Go back/.test(await text())), await files.getAttribute('.files-preview', 'aria-label')); }
    else check('from another app: Files shows it', false, 'no control channel');
    check('no dialog, ever', await app.evaluate(() => globalThis.__asked) === 0);
  } catch (error) { check('ran to the end', false, error.message.slice(0, 900)); }
  finally {
    const child = app?.process(); app?.evaluate(({ app: self }) => self.quit()).catch(() => {});
    await sleep(1500); try { child?.kill('SIGKILL'); } catch { /* gone */ }
    requests.close(); events.close(); fs.rmSync(home, { recursive: true, force: true });
    console.log(`${passed}/${total}`); process.exit(passed === total ? 0 : 1);
  }
})();
