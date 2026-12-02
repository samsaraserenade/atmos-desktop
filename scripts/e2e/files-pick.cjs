// Atmos Files as the file chooser (docs/ATMOS_FILES.md, "The file chooser"),
// in the Atmos session with the shell's windows, on a Wayland display at
// 125% (headless sway will do, Atmos's windows floating: scripts/e2e/README.md),
// against a stand-in Hyprland in this run's own runtime folder, in a home
// of its own. As the portal helper (linux/atmos-portal) asks, on Atmos's
// picker socket ($XDG_RUNTIME_DIR/atmos/picker.sock):
//   - the socket is there, yours only;
//   - open, with a filter: Files' picker window titled as asked, saying
//     which app asks, the filter's files and every folder shown, a folder
//     gone into, a file chosen: its file URI and the filter given back; the
//     window gone; an answer without the request's nonce refused; the same
//     app's second request meanwhile refused (its first 400 ms, which take
//     no keys or clicks, waited out before each picker is used);
//   - several files, with Ctrl;
//   - a folder (directory): this folder, chosen;
//   - save: the name given ready, a name already there asked about, the
//     path given back; save-files: the folder's paths for the names;
//   - Cancel, and Esc: cancelled; hanging up: the window goes;
//   - what isn't a request: refused, no window.
// And "Show in folder" from elsewhere in Atmos (shell.showItemInFolder, as
// Atmos Browser's downloads use it): Files there, the file chosen.
// Usage: node scripts/e2e/files-pick.cjs [outDir]
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path'), net = require('net');
const { isolatedEnv, atmosWindow, requireScreen } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const { optionalExtensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'files-pick'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
if (!process.env.WAYLAND_DISPLAY) { console.error('files-pick.cjs: needs a Wayland display'); process.exit(2); }
const display = path.isAbsolute(process.env.WAYLAND_DISPLAY) ? process.env.WAYLAND_DISPLAY : path.join(process.env.XDG_RUNTIME_DIR, process.env.WAYLAND_DISPLAY);

const checks = {}, details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const waitFor = async (fn, test, tries = 60, every = 150) => { let value; for (let i = 0; i < tries; i++) { value = await fn().catch(error => ({ error: String(error.message) })); if (test(value)) return value; await sleep(every); } return value; };
let current = 'starting';
setTimeout(() => { console.log(JSON.stringify({ passed: 0, total: 1, checks: { [`finished (stalled at: ${current})`]: false } })); process.exit(3); }, 300000).unref();

/** A request on the picker socket: { answer: <promise of its one line>, hangUp }. */
function ask(socketPath, request) {
  const socket = net.createConnection(socketPath);
  let got = '';
  const answer = new Promise(resolve => {
    socket.setEncoding('utf8');
    socket.on('data', chunk => { got += chunk; });
    socket.on('end', () => resolve(got ? JSON.parse(got) : null));
    socket.on('error', error => resolve({ error: error.code }));
  });
  socket.write(`${typeof request === 'string' ? request : JSON.stringify(request)}\n`);
  return { answer, hangUp: () => socket.destroy() };
}

(async () => {
  const { home, env } = isolatedEnv('atmos-files-pick-');
  const docs = path.join(home, 'Documents');
  fs.mkdirSync(path.join(docs, 'Inner'), { recursive: true });
  for (const name of ['notes.txt', 'b.png', 'c.png', 'keep.pdf']) fs.writeFileSync(path.join(docs, name), name);
  fs.writeFileSync(path.join(docs, 'Inner', 'deep.png'), 'deep');
  const runtime = path.join(home, 'run');
  const hyprDir = path.join(runtime, 'hypr', 'E2E');
  fs.mkdirSync(hyprDir, { recursive: true, mode: 0o700 });
  const hypr = { clients: [], evals: [], sockets: new Set() };
  const monitors = JSON.stringify([{ name: 'DP-1', width: 3840, height: 2160, refreshRate: 60, scale: 1.25, focused: true }]);
  const requests = net.createServer(socket => socket.once('data', data => {
    const request = String(data);
    if (request.startsWith('/eval ')) hypr.evals.push(request.slice(6));
    socket.end(request === 'j/clients' ? JSON.stringify(hypr.clients) : request === 'j/monitors' ? monitors : request.startsWith('/eval ') ? 'ok' : 'unknown request');
  }));
  const events = net.createServer(socket => { hypr.sockets.add(socket); socket.on('close', () => hypr.sockets.delete(socket)); });
  await new Promise(resolve => requests.listen(path.join(hyprDir, '.socket.sock'), resolve));
  await new Promise(resolve => events.listen(path.join(hyprDir, '.socket2.sock'), resolve));
  const xdg = { XDG_DATA_HOME: path.join(home, '.local', 'share'), XDG_CACHE_HOME: path.join(home, '.cache'), XDG_CONFIG_HOME: path.join(home, '.config'), XDG_STATE_HOME: path.join(home, '.local', 'state') };
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [repo, `--extensions-root=${optionalExtensionsRoot()}`, '--no-sandbox', '--disable-gpu', '--ozone-platform=wayland'],
    cwd: repo,
    env: { ...env, ...xdg, ATMOS_SESSION: '1', XDG_RUNTIME_DIR: runtime, WAYLAND_DISPLAY: display, HYPRLAND_INSTANCE_SIGNATURE: 'E2E' },
  });
  const child = app.process();
  // Errors in Atmos's pages, said with the report.
  const pageErrors = [];
  app.on('window', w => { w.on('pageerror', error => pageErrors.push(`${w.url().slice(0, 60)}: ${String(error.stack || error).slice(0, 400)}`)); w.on('console', message => { if (message.type() === 'error') pageErrors.push(`${w.url().slice(0, 60)} console: ${message.text().slice(0, 300)}`); }); });
  // Atmos's own log, beside the screenshots.
  const log = fs.createWriteStream(path.join(out, 'atmos.log'));
  child.stdout?.pipe(log); child.stderr?.pipe(log);
  const exited = new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); });
  try {
    if (!(await requireScreen(app, 'files-pick.cjs', { width: 3072, height: 1728, scale: 1.25 }))) return;
    const pid = await app.evaluate(() => process.pid);
    hypr.clients = [{ address: '0xa1', mapped: true, hidden: false, at: [0, 0], size: [3072, 1728], workspace: { id: 1, name: '1' }, floating: true, class: 'atmos', title: 'ATMOS', pid, pinned: false, fullscreen: 0, focusHistoryID: 0 }];
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 60000 });

    current = 'the socket';
    const socketPath = path.join(runtime, 'atmos', 'picker.sock');
    const socketStat = await waitFor(async () => fs.statSync(socketPath), stat => !!stat?.isSocket?.(), 40, 150);
    check('Atmos\'s picker socket is there, yours only', socketStat?.isSocket?.() && (socketStat.mode & 0o777) === 0o600, socketStat?.mode?.toString(8));

    // (Each picker is a window of its own: the last one's page may still be listed a moment after it closed.)
    // (Its first 400 ms take no keys or clicks, so an app can't time a request under your typing: waited out.)
    const pickerPage = async () => {
      const found = await waitFor(async () => {
        for (const page of app.windows().filter(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files-pick')).reverse()) {
          if (await page.evaluate(() => !!document.querySelector('.files-pickbar') && document.querySelectorAll('.files-item').length > 0).catch(() => false)) return page;
        }
        return null;
      }, Boolean, 100, 100);
      if (found) await sleep(450);
      return found;
    };
    const pickerGone = () => waitFor(async () => !app.windows().some(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files-pick')), Boolean, 60, 100);
    const names = picker => picker.evaluate(() => [...document.querySelectorAll('.files-item .files-name')].map(el => el.textContent).sort());
    const itemNamed = (picker, name) => picker.locator('.files-item', { has: picker.locator('.files-name', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).first();

    current = 'open, with a filter';
    let request = ask(socketPath, { kind: 'open', app: 'org.example.Viewer', title: 'Choose a picture', filters: [{ name: 'Images', globs: ['*.png'] }, { name: 'All files', globs: ['*'] }], currentFolder: docs });
    let picker = await pickerPage();
    check('a request to open: Files\' picker, a window of its own, titled as asked', !!picker && await picker.evaluate(() => document.querySelector('.panel-titlebar-label')?.textContent) === 'Choose a picture');
    if (!picker) throw new Error('no picker');
    const asker = await picker.evaluate(() => document.querySelector('.files-pick-asker')?.textContent);
    check('…saying who asks, by its app id', asker === 'org.example.Viewer asks to open a file', asker);
    const again = await ask(socketPath, { kind: 'open', app: 'org.example.Viewer', title: 'Again' }).answer;
    check('…and that app\'s second request meanwhile refused (to GTK\'s dialog)', again?.response === 2 && again.error === 'EBUSY', again);
    const stale = await picker.evaluate(() => window.atmosCore.files.pickAnswer('not-this-request', null).then(() => 'answered', error => error.message));
    check('…an answer without this request\'s nonce: refused, the request still open', stale === 'EACCES' && await Promise.race([request.answer.then(() => false), sleep(300).then(() => true)]), stale);
    const shown = await waitFor(() => names(picker), list => list.includes('b.png'));
    check('…in the folder asked, the filter\'s files and every folder shown (not the rest)', shown.includes('b.png') && shown.includes('c.png') && shown.includes('Inner') && !shown.includes('notes.txt') && !shown.includes('keep.pdf'), shown);
    await picker.screenshot({ path: path.join(out, 'open.png') });
    await itemNamed(picker, 'Inner').dblclick();
    await waitFor(() => names(picker), list => list.includes('deep.png'));
    await picker.keyboard.press('Alt+ArrowUp');
    await waitFor(() => names(picker), list => list.includes('b.png'));
    await itemNamed(picker, 'c.png').click();
    const ready = await picker.evaluate(() => ({ disabled: document.querySelector('.files-pick-accept').disabled, label: document.querySelector('.files-pick-accept').textContent, chosen: document.querySelector('.files-pick-chosen').textContent }));
    check('…a folder gone into and back; a file chosen: Open ready, what it takes said beside it', !ready.disabled && ready.label === 'Open' && ready.chosen === 'c.png', ready);
    await picker.click('.files-pick-accept');
    let answer = await request.answer;
    check('…Open: its file URI given back, and the filter it was chosen under', answer?.response === 0 && JSON.stringify(answer.uris) === JSON.stringify([`file://${docs}/c.png`]) && answer.filter === 0, answer);
    check('…and the picker\'s window gone', await pickerGone());

    current = 'several files';
    await sleep(Number(process.env.PICK_GAP || 0));
    request = ask(socketPath, { kind: 'open', multiple: true, currentFolder: docs });
    picker = await pickerPage();
    await waitFor(() => names(picker), list => list.includes('notes.txt'));
    await itemNamed(picker, 'b.png').click();
    await itemNamed(picker, 'notes.txt').click({ modifiers: ['Control'] });
    await picker.click('.files-pick-accept');
    answer = await request.answer;
    check('several files, with Ctrl: each given back', answer?.response === 0 && JSON.stringify([...answer.uris].sort()) === JSON.stringify([`file://${docs}/b.png`, `file://${docs}/notes.txt`]), answer);
    await pickerGone();

    current = 'a folder';
    request = ask(socketPath, { kind: 'open', directory: true, currentFolder: docs });
    picker = await pickerPage();
    const folderShown = await waitFor(() => names(picker), list => list.includes('Inner'));
    await picker.click('.files-pick-accept');
    answer = await request.answer;
    check('a folder asked for: only folders shown; Choose takes this folder', !folderShown.includes('b.png') && answer?.response === 0 && JSON.stringify(answer.uris) === JSON.stringify([`file://${docs}`]), { folderShown, answer });
    await pickerGone();

    current = 'save';
    request = ask(socketPath, { kind: 'save', title: 'Save the report', currentName: 'report.pdf', currentFolder: docs });
    picker = await pickerPage();
    const saveBar = await picker.evaluate(() => ({ name: document.querySelector('.files-pick-name input').value, focused: document.activeElement === document.querySelector('.files-pick-name input'), label: document.querySelector('.files-pick-accept').textContent }));
    check('save: the name given ready, with the keyboard; Save', saveBar.name === 'report.pdf' && saveBar.focused && saveBar.label === 'Save', saveBar);
    await picker.fill('.files-pick-name input', 'keep.pdf');
    await picker.press('.files-pick-name input', 'Enter');
    const replace = await waitFor(() => picker.evaluate(() => document.querySelector('.files-dialog h2')?.textContent || null), Boolean, 30, 100);
    check('…a name already there: asked first', /Replace .keep\.pdf./.test(replace || ''), replace);
    await picker.click('.files-dialog-actions button.primary');
    answer = await request.answer;
    check('…replaced: its path given back (the file itself left to the app)', answer?.response === 0 && JSON.stringify(answer.uris) === JSON.stringify([`file://${docs}/keep.pdf`]) && fs.readFileSync(path.join(docs, 'keep.pdf'), 'utf8') === 'keep.pdf', answer);
    await pickerGone();
    request = ask(socketPath, { kind: 'save-files', files: ['one.txt', 'two.txt'], currentFolder: path.join(docs, 'Inner') });
    picker = await pickerPage();
    await picker.click('.files-pick-accept');
    answer = await request.answer;
    check('save-files: the folder\'s paths for the names', answer?.response === 0 && JSON.stringify(answer.uris) === JSON.stringify([`file://${docs}/Inner/one.txt`, `file://${docs}/Inner/two.txt`]), answer);
    await pickerGone();

    current = 'where it was last';
    // Asked with nothing better than your home (Atmos's own wallpaper picker, a page's file input): where you
    // last chose from (Inner, just now), not home.
    request = ask(socketPath, { kind: 'open', currentFolder: home });
    picker = await pickerPage();
    const lastShown = await waitFor(() => names(picker), list => list.includes('deep.png'), 30, 100);
    check('asked to start in your home: in the folder you last chose from instead', lastShown.includes('deep.png') && !lastShown.includes('Documents'), lastShown);
    await picker.click('.files-pick-cancel').catch(() => {});
    await request.answer;
    await pickerGone();

    current = 'cancel';
    request = ask(socketPath, { kind: 'open', currentFolder: docs });
    picker = await pickerPage();
    await picker.click('.files-pick-cancel').catch(() => {});
    const cancelled = await request.answer;
    await pickerGone();
    request = ask(socketPath, { kind: 'open', currentFolder: docs });
    picker = await pickerPage();
    await picker.evaluate(() => document.querySelector('.files-scroller')?.focus());
    // (The window closes as Esc is handled: the press may end with its page gone.)
    await picker.keyboard.press('Escape').catch(() => {});
    const escaped = await request.answer;
    check('Cancel, and Esc: cancelled', cancelled?.response === 1 && escaped?.response === 1, { cancelled, escaped });
    await pickerGone();
    request = ask(socketPath, { kind: 'open', currentFolder: docs });
    picker = await pickerPage();
    request.hangUp();
    check('hanging up: the picker\'s window goes', await pickerGone());

    current = 'refused';
    const before = app.windows().length;
    const refused = await ask(socketPath, { kind: 'format-disk' }).answer;
    const garbled = await ask(socketPath, 'not a request').answer;
    await sleep(500);
    check('what isn\'t a request: refused, and no window', refused?.response === 2 && garbled?.response === 2 && app.windows().length === before, { refused, garbled });

    current = 'Show in folder';
    await app.evaluate(({ shell }, file) => shell.showItemInFolder(file), path.join(docs, 'c.png'));
    const files = await waitFor(async () => app.windows().find(w => !w.isClosed() && w.url().startsWith('atmos-app://local/panel.html?panel=files&')) || app.windows().find(w => !w.isClosed() && /panel=files$/.test(w.url())) || null, Boolean, 100, 100);
    const chosen = files ? await waitFor(() => files.evaluate(() => [...document.querySelectorAll('.files-item[aria-selected="true"] .files-name, .files-item.selected .files-name')].map(el => el.textContent)), list => list.includes('c.png'), 60, 150) : null;
    check('"Show in folder" from elsewhere in Atmos: Files there, the file chosen', !!files && chosen?.includes?.('c.png'), { files: !!files, chosen });
    if (files) await files.screenshot({ path: path.join(out, 'show-in-folder.png') });
  } catch (error) {
    const windows = await Promise.all(app.windows().filter(w => !w.isClosed()).map(async w => ({ url: w.url().slice(0, 80), probe: w.url().includes('files-pick') ? await w.evaluate(async where => new Promise(resolve => { let n = 0; const off = window.atmosCore.files.onChunk((r, e) => { if (r === 998) n += e.length; }); window.atmosCore.files.list(998, where).then(() => setTimeout(() => { off(); resolve(`chunks ${n}`); }, 300), e => resolve(`ERR ${e.message}`)); }), docs).catch(e => String(e.message)) : null, state: await w.evaluate(() => ({ bar: !!document.querySelector('.files-pickbar'), items: document.querySelectorAll('.files-item').length, crumbs: document.querySelector('.files-crumbs')?.textContent, body: document.querySelector('.files-body')?.innerText?.slice(0, 200), bodyHtml: document.querySelector('.files-body')?.innerHTML?.slice(0, 400), count: document.querySelector('.files-count')?.textContent, size: [innerWidth, innerHeight], hidden: document.hidden, label: document.querySelector('.panel-titlebar-label')?.textContent, notice: document.querySelector('.files-notice')?.textContent, error: document.querySelector('.files-error, .files-empty')?.textContent })).catch(e => String(e.message).slice(0, 80)) })));
    check(`finished (stalled at: ${current})`, false, { error: error.stack || String(error), windows, pageErrors });
  } finally {
    await app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => {});
    if (!(await Promise.race([exited.then(() => true), sleep(15000).then(() => false)]))) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
    requests.close(); events.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  const total = Object.keys(checks).length, passed = Object.values(checks).filter(Boolean).length;
  console.log(JSON.stringify({ passed, total, checks, details }, null, 2));
  process.exit(passed === total ? 0 : 1);
})();
