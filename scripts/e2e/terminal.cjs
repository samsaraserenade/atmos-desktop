// The Terminal panel (terminal-panel.js, terminal-host.cjs), on Linux, with
// no extensions (so it's the only panel and Atmos opens on it): a login
// shell in the home folder answering what's typed, without the AppImage's
// environment; Ctrl+R the shell's (history search), not a reload of Atmos;
// Atmos's own keys (Ctrl+Shift+`, Alt+\) still Atmos's while it has the
// keyboard, the shell never getting them; Ctrl+Shift+V pasting the
// clipboard and Ctrl+Shift+C copying a selection; tabs (Ctrl+Shift+T, exit
// closing one, Ctrl+Shift+W, the empty state); Ctrl+W the shell's, Ctrl+Tab,
// Alt+2, Ctrl+Shift+PageDown and Ctrl+= / Ctrl+0 the terminal's; rev/terminal new from the
// command bar; a reload ending the page's shells.
// Usage: node scripts/e2e/terminal.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { spawnSync } = require('child_process');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');

const repo = path.resolve(__dirname, '../..');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'terminal'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
const { home, env } = isolatedEnv('atmos-terminal-');
const noBundled = path.join(home, 'no-bundled');
fs.mkdirSync(noBundled);

const checks = {};
const details = {};
const check = (name, ok, detail) => { checks[name] = !!ok; if (!ok && detail !== undefined) details[name] = detail; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The shown tab's text, as xterm draws it. */
const screen = page => page.evaluate(() => document.querySelector('.terminal-view:not([hidden]) .xterm-rows')?.innerText || '');
async function waitForText(page, pattern, timeout = 10000) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const text = await screen(page);
    if (pattern.test(text)) return text;
    if (Date.now() > deadline) return null;
    await sleep(100);
  }
}
const tabCount = page => page.evaluate(() => document.querySelectorAll('.terminal-tab').length);
/** The shells Atmos's main process started (its children running bash). */
const shells = pid => spawnSync('pgrep', ['-P', String(pid), '-x', 'bash'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).sort();

(async () => {
  let app;
  try {
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', ...(process.env.WAYLAND_DISPLAY && !process.env.DISPLAY ? ['--ozone-platform=wayland'] : [])],
      cwd: repo,
      env: { ...env, SHELL: '/bin/bash', PS1: '$ ', HISTFILE: path.join(home, '.bash_history'), APPDIR: '/tmp/.mount_Atmos.e2e', PATH: `/tmp/.mount_Atmos.e2e:${process.env.PATH}` },
    });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    const mainPid = app.process().pid;

    // ── It opens, on a shell in the home folder ──
    await page.waitForSelector('.terminal-panel .terminal-view .xterm', { timeout: 15000 });
    check('Atmos opens on the Terminal panel (the only one) with one tab', (await tabCount(page)) === 1);
    check('the shell gives a prompt', !!(await waitForText(page, /\$[\s\u00a0]*$/m)));
    await page.keyboard.type('echo "sum=$((6*7)) dir=$PWD term=$TERM app=${APPDIR:-none} path=${PATH%%:*}"\n');
    const answered = await waitForText(page, /sum=42 dir=\S+ term=\S+ app=\S+ path=\S+/);
    const fields = Object.fromEntries((answered?.match(/sum=42 (dir=\S+ term=\S+ app=\S+ path=\S+)/)?.[1] || '').split(' ').map(pair => pair.split('=')));
    check('typed in, answered by the shell', !!answered, answered);
    check('in the home folder', fields.dir === home, fields);
    check('TERM is xterm-256color', fields.term === 'xterm-256color', fields);
    check('the AppImage\'s environment left out (APPDIR, its folder in PATH)', fields.app === 'none' && fields.path !== '/tmp/.mount_Atmos.e2e', fields);
    await page.screenshot({ path: path.join(out, '1-shell.png') });

    // ── Ctrl+R is the shell's, not Atmos's reload ──
    await page.evaluate(() => { window.__notReloaded = true; });
    await page.keyboard.press('Control+r');
    check('Ctrl+R searches the shell\'s history', !!(await waitForText(page, /reverse-i-search/)));
    await sleep(500);
    check('…and Atmos wasn\'t reloaded', await page.evaluate(() => window.__notReloaded === true).catch(() => false));
    await page.keyboard.press('Control+g');

    // ── Atmos's own keys stay Atmos's ──
    const sidebarBefore = await page.evaluate(() => document.body.classList.contains('drawer-open'));
    await page.keyboard.press('Control+Shift+Backquote');
    await sleep(400);
    check('Ctrl+Shift+` opens or closes the sidebar from the terminal', (await page.evaluate(() => document.body.classList.contains('drawer-open'))) !== sidebarBefore);
    await page.keyboard.press('Control+Shift+Backquote');
    await sleep(400);
    await page.locator('.terminal-view:not([hidden]) .xterm').click();
    await page.keyboard.down('Alt');
    await page.keyboard.press('Backquote');
    await sleep(300);
    check('Alt+` shows the switcher from the terminal', await page.evaluate(() => !!document.querySelector('.task-view-card')));
    await page.keyboard.up('Alt');
    await sleep(400);
    await page.locator('.terminal-view:not([hidden]) .xterm').click();
    await page.keyboard.press('Control+Backquote');
    await sleep(500);
    check('Ctrl+` opens Settings from the terminal', await page.evaluate(() => !!document.querySelector('#settings-menu .sm-nav-item.active')));
    await page.keyboard.press('Control+Backquote');
    await sleep(500);
    await page.locator('.terminal-view:not([hidden]) .xterm').click();
    await page.keyboard.press('Alt+Backslash');
    await sleep(400);
    check('Alt+\\ opens the command bar from the terminal', await page.evaluate(() => !!document.getElementById('command-bar-field')?.isConnected));
    await page.keyboard.press('Escape');
    await sleep(300);
    await page.locator('.terminal-view:not([hidden]) .xterm').click();
    await page.keyboard.type('echo "line=[$READLINE_LINE]keys-clean"\n');
    const clean = await waitForText(page, /keys-clean/);
    check('the shell never got Atmos\'s keys (no ` or \\ typed into it)', !!clean && !/echo [^\n]*[`\\¬~]/.test(clean.split('\n').reverse().find(line => line.includes('keys-clean')) || ''), clean);

    // ── Paste and copy ──
    await app.evaluate(({ clipboard }) => clipboard.writeText('echo "pasted=$((2+3))"'));
    await page.keyboard.press('Control+Shift+V');
    await page.keyboard.press('Enter');
    check('Ctrl+Shift+V pastes the clipboard', !!(await waitForText(page, /pasted=5/)));
    await page.keyboard.type('echo copyme7531\n');
    await waitForText(page, /^copyme7531/m);
    // Double-click the word as the shell printed it (its own line) to select it.
    const box = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.terminal-view:not([hidden]) .xterm-rows > div')];
      const row = rows.find(element => element.innerText.trim() === 'copyme7531');
      const range = document.createRange();
      range.selectNodeContents(row);
      const rect = range.getBoundingClientRect();
      return rect.width ? { x: rect.left + 8, y: rect.top + rect.height / 2 } : null;
    });
    if (box) await page.mouse.dblclick(box.x, box.y);
    await page.keyboard.press('Control+Shift+C');
    await sleep(300);
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText());
    check('Ctrl+Shift+C copies the selection', copied === 'copyme7531', copied);

    // ── Tabs ──
    const before = shells(mainPid);
    await page.keyboard.press('Control+Shift+T');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 2, null, { timeout: 10000 }).catch(() => {});
    check('Ctrl+Shift+T opens a second tab, with a shell of its own', (await tabCount(page)) === 2 && (await waitForText(page, /\$[\s\u00a0]*$/m)) !== null);
    for (let i = 0; i < 20 && shells(mainPid).length < before.length + 1; i++) await sleep(100);
    check('…a second shell running', shells(mainPid).length === before.length + 1, { before, after: shells(mainPid) });

    // ── The keys of Linux's terminals: Ctrl alone the shell's; Ctrl+Shift, Ctrl+Tab, Alt+n and Ctrl+= the terminal's ──
    const activeTab = () => page.evaluate(() => [...document.querySelectorAll('.terminal-tab')].findIndex(tab => tab.classList.contains('active')));
    const tabIds = () => page.evaluate(() => [...document.querySelectorAll('.terminal-tab-name')].map(button => button.dataset.tab));
    await page.keyboard.type('echo keepw abc');
    await page.keyboard.press('Control+W');
    await page.keyboard.type('def\n');
    const wordGone = await waitForText(page, /^keepw def$/m);
    check('Ctrl+W is the shell\'s (it deleted a word), the tab still open', !!wordGone && (await tabCount(page)) === 2, await screen(page));
    await page.keyboard.press('Control+Tab');
    const afterNext = await activeTab();
    await page.keyboard.press('Alt+2');
    const afterAlt = await activeTab();
    await page.keyboard.press('Control+Shift+Tab');
    const afterPrevious = await activeTab();
    check('Ctrl+Tab and Ctrl+Shift+Tab go round the tabs, Alt+2 to the second', afterNext === 0 && afterAlt === 1 && afterPrevious === 0, { afterNext, afterAlt, afterPrevious });
    const order = await tabIds();
    await page.keyboard.press('Control+Shift+PageDown');
    const moved = await tabIds();
    check('Ctrl+Shift+PageDown moves the tab right', JSON.stringify(moved) === JSON.stringify([order[1], order[0]]) && (await activeTab()) === 1, { order, moved });
    const textSize = () => page.evaluate(() => getComputedStyle(document.querySelector('.terminal-view:not([hidden]) .xterm-rows')).fontSize);
    const usual = await textSize();
    await page.keyboard.press('Control+Equal');
    await sleep(200);
    const bigger = await textSize();
    await page.keyboard.press('Control+0');
    await sleep(200);
    check('Ctrl+= makes the text bigger, Ctrl+0 back', parseFloat(bigger) > parseFloat(usual) && (await textSize()) === usual, { usual, bigger });
    // Back to the new tab (now the first), which the exit below closes.
    await page.keyboard.press('Alt+1');
    await page.screenshot({ path: path.join(out, '2-tabs.png') });
    await page.keyboard.type('exit\n');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 1, null, { timeout: 10000 }).catch(() => {});
    check('exit closes its tab, the first one showing again', (await tabCount(page)) === 1 && /copyme7531/.test(await screen(page)));
    await page.keyboard.press('Control+Shift+W');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 0, null, { timeout: 10000 }).catch(() => {});
    check('Ctrl+Shift+W closes the last: the empty state', await page.evaluate(() => !document.querySelector('.terminal-empty').hidden));
    for (let i = 0; i < 30 && shells(mainPid).length; i++) await sleep(100);
    check('…and no shell is left running', shells(mainPid).length === 0, shells(mainPid));
    await page.screenshot({ path: path.join(out, '3-empty.png') });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 1, null, { timeout: 10000 }).catch(() => {});
    check('Enter there opens a new one', (await tabCount(page)) === 1);

    // ── rev/terminal new ──
    await page.keyboard.press('Alt+Backslash');
    await page.waitForFunction(() => !!document.getElementById('command-bar-field')?.isConnected, null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.type('terminal new');
    await sleep(300);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 2, null, { timeout: 10000 }).catch(() => {});
    check('rev/terminal new opens a tab', (await tabCount(page)) === 2);

    // ── A reload ends the page's shells ──
    const running = shells(mainPid);
    await page.evaluate(() => window.atmosCore.reloadAtmos());
    await sleep(1500);
    const page2 = await atmosWindow(app);
    await page2.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    await page2.waitForSelector('.terminal-panel .terminal-view .xterm', { timeout: 15000 }).catch(() => {});
    await sleep(800);
    const after = shells(mainPid);
    check('a reload ends the page\'s shells (the new page has one of its own)', running.length === 2 && after.length === 1 && !running.includes(after[0]), { running, after });
  } catch (error) {
    details.error = error.stack || String(error);
  }
  await app?.close().catch(() => {});
  const total = Object.keys(checks).length;
  const passed = Object.values(checks).filter(Boolean).length;
  const report = { passed, total, checks, details };
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(passed === total && !details.error ? 0 : 1);
})();
