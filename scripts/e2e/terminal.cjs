// The Terminal panel (terminal-panel.js, terminal-host.cjs), on Linux, with
// no plugins (so it's the only panel and Atmos opens on it): a login
// shell in the home folder answering what's typed, without the AppImage's
// environment; Ctrl+R the shell's (history search), not a reload of Atmos;
// Atmos's own key (Alt+\) still Atmos's while it has the
// keyboard, the shell never getting it; Ctrl+Shift+V pasting the
// clipboard and Ctrl+Shift+C copying a selection; tabs (Ctrl+Shift+T, exit
// closing one, Ctrl+Shift+W, the last closing its window); Ctrl+W the shell's, Ctrl+Tab,
// Alt+2, Ctrl+Shift+PageDown and Ctrl+= / Ctrl+0 the terminal's; terminal new from the
// command bar; a reload ending the page's shells; links: a web address and a
// link a program made (OSC 8) opening in the browser on a click, a path shown
// in Files, what's printed never followed past those, and a click's other
// meanings (a double click, a drag, a program's mouse) left alone.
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
/** The middle of a character of `word`, as drawn on the lowest row that has it (`at`: which character). */
const spotOf = (page, word, at = 3) => page.evaluate(({ word, at }) => {
  const rows = [...document.querySelectorAll('.terminal-view:not([hidden]) .xterm-rows > div')].reverse();
  const row = rows.find(element => element.textContent.includes(word));
  if (!row) return null;
  let index = row.textContent.indexOf(word) + at;
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (index < node.length) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 1);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    index -= node.length;
  }
  return null;
}, { word, at });
const shells = pid => spawnSync('pgrep', ['-P', String(pid), '-x', 'bash'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).sort();

(async () => {
  let app;
  try {
    app = await electron.launch({
      executablePath: ELECTRON,
      args: [repo, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu', ...(process.env.WAYLAND_DISPLAY && !process.env.DISPLAY ? ['--ozone-platform=wayland'] : [])],
      cwd: repo,
      env: { ...env, SHELL: '/bin/bash', PS1: '$ ', HISTFILE: path.join(home, '.bash_history'), ATMOS_SESSION: '1' },
    });
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
    const mainPid = app.process().pid;

    // ── It opens, on a shell in the home folder ──
    await page.waitForSelector('.terminal-panel .terminal-view .xterm', { timeout: 15000 });
    check('Atmos opens on the Terminal panel (the only one) with one tab', (await tabCount(page)) === 1);
    check('the shell gives a prompt', !!(await waitForText(page, /\$[\s\u00a0]*$/m)));
    await page.keyboard.type('echo "sum=$((6*7)) dir=$PWD term=$TERM session=${ATMOS_SESSION:-none}"\n');
    const answered = await waitForText(page, /sum=42 dir=\S+ term=\S+ session=\S+/);
    const fields = Object.fromEntries((answered?.match(/sum=42 (dir=\S+ term=\S+ session=\S+)/)?.[1] || '').split(' ').map(pair => pair.split('=')));
    check('typed in, answered by the shell', !!answered, answered);
    check('in the home folder', fields.dir === home, fields);
    check('TERM is xterm-256color', fields.term === 'xterm-256color', fields);
    check('what tells Atmos it\'s in its session left out', fields.session === 'none', fields);
    await page.screenshot({ path: path.join(out, '1-shell.png') });

    // ── Ctrl+R is the shell's, not Atmos's reload ──
    await page.evaluate(() => { window.__notReloaded = true; });
    await page.keyboard.press('Control+r');
    check('Ctrl+R searches the shell\'s history', !!(await waitForText(page, /reverse-i-search/)));
    await sleep(500);
    check('…and Atmos wasn\'t reloaded', await page.evaluate(() => window.__notReloaded === true).catch(() => false));
    await page.keyboard.press('Control+g');

    // ── Atmos's own keys stay Atmos's ──
    await page.locator('.terminal-view:not([hidden]) .xterm').click();
    await page.keyboard.press('Control+Backquote');
    await sleep(500);
    check('Ctrl+` doesn\'t open Settings from the terminal: it has no key', !(await page.evaluate(() => document.querySelector('#settings-menu')?.classList.contains('open') ?? false)));
    await sleep(500);
    await page.locator('.terminal-view:not([hidden]) .xterm').click();
    await page.keyboard.press('Alt+Backslash');
    await sleep(400);
    check('Alt+\\ opens the command bar from the terminal', await page.evaluate(() => document.getElementById('sidebar-footer')?.classList.contains('is-commanding') === true));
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

    // ── Links ── (the browser and the file manager stood in for: nothing here leaves the test)
    await app.evaluate(({ shell }) => {
      globalThis.__opened = [];
      globalThis.__shown = [];
      shell.openExternal = async url => { globalThis.__opened.push(url); };
      shell.showItemInFolder = full => { globalThis.__shown.push(full); };
    });
    fs.writeFileSync(path.join(home, 'links-note.txt'), 'x');
    const taken = async () => {
      await sleep(450); // past the wait for a double click
      return app.evaluate(() => {
        const out = { opened: globalThis.__opened, shown: globalThis.__shown };
        globalThis.__opened = [];
        globalThis.__shown = [];
        return out;
      });
    };
    const pointing = () => page.evaluate(() => !!document.querySelector('.terminal-view:not([hidden]) .xterm-cursor-pointer'));
    /** The pointer brought to `word`, by way of another cell (xterm looks for a link only as it enters a new one): whether it's a link. */
    const reach = async (word, at) => {
      const spot = await spotOf(page, word, at);
      if (!spot) return { spot: null, link: false };
      await page.mouse.move(spot.x, spot.y + 120);
      await sleep(80);
      await page.mouse.move(spot.x, spot.y);
      await page.waitForFunction(() => !!document.querySelector('.terminal-view:not([hidden]) .xterm-cursor-pointer'), null, { timeout: 1200 }).catch(() => {});
      return { spot, link: await pointing() };
    };
    const run = async (command, seen) => {
      await page.keyboard.type(`clear; ${command}`);
      await page.keyboard.press('Enter');
      await waitForText(page, seen);
    };

    await run("echo 'see https://example.com/atmos-link. and more'", /^see https:\/\/example\.com\/atmos-link/m);
    const onWeb = await reach('example.com/atmos-link');
    const onPlain = await reach('and more');
    check('over a web address the pointer says it can be pressed; over other text it doesn\'t', onWeb.link && !onPlain.link, { onWeb, onPlain });
    let at = await reach('example.com/atmos-link');
    await page.screenshot({ path: path.join(out, 'link-hover.png') });
    await page.mouse.click(at.spot.x, at.spot.y);
    let result = await taken();
    check('a click opens it in the browser, without the full stop after it', result.opened.length === 1 && result.opened[0] === 'https://example.com/atmos-link', result);

    at = await reach('example.com/atmos-link');
    await page.mouse.dblclick(at.spot.x, at.spot.y);
    result = await taken();
    check('a double click on it selects a word, and opens nothing', at.link && result.opened.length === 0 && await page.evaluate(() => !!document.querySelector('.terminal-view:not([hidden]) .xterm-selection div')), result);
    at = await reach('example.com/atmos-link');
    await page.mouse.click(at.spot.x, at.spot.y);
    result = await taken();
    check('a click that clears a selection opens nothing', at.link && result.opened.length === 0, { at, result });

    at = await reach('example.com/atmos-link');
    await page.mouse.down();
    await page.mouse.move(at.spot.x + 40, at.spot.y, { steps: 4 });
    await page.mouse.up();
    result = await taken();
    check('a drag along it selects, and opens nothing', at.link && result.opened.length === 0, { at, result });
    at = await reach('and more'); // the selection cleared by a click off the link
    await page.mouse.click(at.spot.x, at.spot.y);
    at = await reach('example.com/atmos-link');
    await page.mouse.click(at.spot.x, at.spot.y, { button: 'right' });
    result = await taken();
    check('a right click on it opens nothing', at.link && result.opened.length === 0, { at, result });
    // Without moving: a right click leaves the link pressable.
    await page.keyboard.down('Control');
    await page.mouse.click(at.spot.x, at.spot.y);
    await page.keyboard.up('Control');
    const ctrlAtOnce = await app.evaluate(() => globalThis.__opened.length);
    result = await taken();
    check('Ctrl+click opens it, at once', ctrlAtOnce === 1 && result.opened.length === 1, { ctrlAtOnce, result });

    // A program that takes the mouse: a click is the program's, Ctrl+click still opens.
    await run("printf '\\033[?1000h'; echo 'see https://example.com/atmos-mouse now'", /^see https:\/\/example\.com\/atmos-mouse/m);
    at = await reach('example.com/atmos-mouse');
    await page.mouse.click(at.spot.x, at.spot.y);
    const taking = await taken();
    await page.keyboard.down('Control');
    await page.mouse.click(at.spot.x, at.spot.y);
    await page.keyboard.up('Control');
    const ctrlTaking = await taken();
    check('in a program that takes the mouse a click is its own, and Ctrl+click opens the link', at.link && taking.opened.length === 0 && ctrlTaking.opened.length === 1, { taking, ctrlTaking });
    await page.keyboard.press('Control+u');
    await run("printf '\\033[?1000l'; echo mouse-off", /^mouse-off/m);

    // A long address wrapped over rows: all of it, from either row.
    const long = `https://example.com/${'long'.repeat(70)}`;
    await run(`echo '${long} end'`, /^https:\/\/example\.com\/long/m);
    at = await reach('longlong', 0);
    await page.mouse.click(at.spot.x, at.spot.y);
    result = await taken();
    check('an address wrapped over rows opens whole', result.opened.length === 1 && result.opened[0] === long, result);

    // A link a program made (OSC 8): where it goes shown, followed only to the web and files.
    // (Its words hyphenated: xterm draws an underlined space as a no-break space.)
    await run("printf '\\033]8;;https://example.com/where-it-goes\\033\\\\press-this-one\\033]8;;\\033\\\\\\n'", /^press-this-one/m);
    at = await reach('press-this-one');
    const titled = await page.evaluate(() => document.querySelector('.terminal-view:not([hidden])').title);
    await page.mouse.click(at.spot.x, at.spot.y);
    result = await taken();
    check('a link a program made: where it goes shows on hover, a click goes there', at.link && titled === 'https://example.com/where-it-goes' && result.opened.length === 1 && result.opened[0] === 'https://example.com/where-it-goes', { titled, result });
    await run("printf '\\033]8;;javascript:alert(1)\\033\\\\script-here\\033]8;;\\033\\\\ \\033]8;;smb://x/y\\033\\\\share-here\\033]8;;\\033\\\\\\n'", /^script-here/m);
    for (const word of ['script-here', 'share-here']) {
      at = await reach(word);
      if (at.spot) await page.mouse.click(at.spot.x, at.spot.y);
    }
    result = await taken();
    check('a link to anything else (javascript:, smb:) is followed nowhere', at.link && result.opened.length === 0 && result.shown.length === 0, result);
    await run(`printf '\\033]8;;file://${require('os').hostname()}${home}/links-note.txt\\033\\\\listed-here\\033]8;;\\033\\\\ \\033]8;;file://elsewhere${home}/links-note.txt\\033\\\\remote-here\\033]8;;\\033\\\\\\n'`, /^listed-here/m);
    at = await reach('listed-here');
    await page.mouse.click(at.spot.x, at.spot.y);
    const fileLink = await taken();
    at = await reach('remote-here');
    await page.mouse.click(at.spot.x, at.spot.y);
    const remoteLink = await taken();
    check('a file:// link of this machine is shown in Files; of another machine\'s, not', fileLink.shown.length === 1 && fileLink.shown[0] === path.join(home, 'links-note.txt') && fileLink.opened.length === 0 && remoteLink.shown.length === 0, { fileLink, remoteLink });

    // Paths: only what's there, whole, shown rather than opened.
    await run("cd ~; echo \"abs $HOME/links-note.txt:12:3 tilde ~/links-note.txt rel ./links-note.txt none no/such/file.txt\"", /^abs /m);
    const paths = {};
    for (const [name, word] of [['abs', 'links-note.txt:12:3'], ['tilde', '~/links-note.txt'], ['rel', './links-note.txt']]) {
      at = await reach(word);
      paths[name] = at.link;
      if (at.spot) await page.mouse.click(at.spot.x, at.spot.y);
      paths[`${name}Shown`] = (await taken()).shown;
    }
    const expected = path.join(home, 'links-note.txt');
    check('a path printed that\'s there, absolute, with ~ or relative to the shell\'s folder, with its line number: shown in Files', ['abs', 'tilde', 'rel'].every(name => paths[name] && paths[`${name}Shown`].length === 1 && paths[`${name}Shown`][0] === expected), paths);
    const onMissing = await reach('no/such/file.txt');
    if (onMissing.spot) await page.mouse.click(onMissing.spot.x, onMissing.spot.y);
    result = await taken();
    check('a path that isn\'t there is no link', !!onMissing.spot && !onMissing.link && result.shown.length === 0, { onMissing, result });
    await page.mouse.move(2, 2);
    await run('echo copyme7531', /^copyme7531/m); // what the tabs' checks below look for, as before these

    // ── For Claude Code and the like: Shift+Enter, files dropped, a program asking for you, the folder of a new tab ──
    await run("read -rsN 3 keys; printf 'keys=%q\\n' \"$keys\"; echo", /./);
    await page.keyboard.type('a');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('b');
    check('Shift+Enter gives a program a new line (Ctrl+J\'s), once', !!(await waitForText(page, /keys=\$'a\\nb'/)), await screen(page));
    await page.keyboard.type('echo shell-$((40+2))');
    await page.keyboard.press('Shift+Enter');
    check('…and is Enter to a shell', !!(await waitForText(page, /^shell-42/m)), await screen(page));
    await page.keyboard.type('echo got=');
    await page.evaluate(() => {
      const drag = new DataTransfer();
      drag.setData('text/uri-list', 'file:///tmp/My%20shot.png\r\n');
      const at = document.querySelector('.terminal-view:not([hidden]) .xterm-screen');
      const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: drag });
      at.dispatchEvent(over);
      window.__dropTaken = over.defaultPrevented;
      at.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: drag }));
    });
    await page.keyboard.press('Enter');
    check('a file dropped on it: its path typed, quoted', !!(await waitForText(page, /^got=\/tmp\/My shot\.png/m)) && await page.evaluate(() => window.__dropTaken), await screen(page));
    const asks = () => page.evaluate(() => [...document.querySelectorAll('.terminal-tab')].map(tab => tab.classList.contains('asks')));
    await run("printf '\\a'; echo rung", /^rung/m);
    check('a bell in the tab you\'re looking at marks nothing', (await asks()).join() === 'false', await asks());
    fs.mkdirSync(path.join(home, 'proj'), { recursive: true });
    await run('cd ~/proj; (sleep 2; printf "\\033]9;done\\007") & echo waits', /^waits/m);
    await page.keyboard.press('Control+Shift+T');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 2, null, { timeout: 10000 }).catch(() => {});
    await waitForText(page, /\$[\s\u00a0]*$/m);
    await page.keyboard.type('echo here=$PWD\n');
    check('a new tab starts in the folder of the one before it', !!(await waitForText(page, new RegExp(`^here=${home}/proj`, 'm'))), await screen(page));
    await page.waitForFunction(() => !!document.querySelector('.terminal-tab.asks'), null, { timeout: 6000 }).catch(() => {});
    const marked = await asks();
    await page.screenshot({ path: path.join(out, 'asks.png') });
    await page.keyboard.press('Alt+1');
    check('a program that notifies in another tab: a dot on it, till you look', marked.join() === 'true,false' && (await asks()).join() === 'false,false', { marked, after: await asks() });
    await page.keyboard.press('Alt+2');
    await page.keyboard.type('exit\n');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 1, null, { timeout: 10000 }).catch(() => {});
    await run('cd ~; echo copyme7531', /^copyme7531/m);

    // ── Tabs ──
    const before = shells(mainPid);
    await page.keyboard.press('Control+Shift+T');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 2, null, { timeout: 10000 }).catch(() => {});
    check('Ctrl+Shift+T opens a second tab, with a shell of its own', (await tabCount(page)) === 2 && (await waitForText(page, /\$[\s\u00a0]*$/m)) !== null);
    for (let i = 0; i < 20 && shells(mainPid).length < before.length + 1; i++) await sleep(100);
    check('…a second shell running', shells(mainPid).length === before.length + 1, { before, after: shells(mainPid) });

    // ── The keys of Linux's terminals: Ctrl alone the shell's (but Ctrl+W); Ctrl+Shift, Ctrl+Tab, Alt+n and Ctrl+= the terminal's ──
    const activeTab = () => page.evaluate(() => [...document.querySelectorAll('.terminal-tab')].findIndex(tab => tab.classList.contains('active')));
    const tabIds = () => page.evaluate(() => [...document.querySelectorAll('.terminal-tab-name')].map(button => button.dataset.tab));
    await page.keyboard.type('echo keepw abc');
    await page.keyboard.press('Control+Backspace');
    await page.keyboard.type('def\n');
    const wordGone = await waitForText(page, /^keepw def$/m);
    check('Ctrl+Backspace deletes a word', !!wordGone && (await tabCount(page)) === 2, await screen(page));
    // Ctrl+W: a full-screen program's own (its alternate screen), else it closes the tab.
    await page.keyboard.type("printf '\\e[?1049h'; read -rsn1 k; printf '\\e[?1049l'; printf 'took=%q\\n' \"$k\"\n");
    await sleep(700);
    await page.keyboard.press('Control+W');
    const programTook = await waitForText(page, /^took=.*027|^took=.*[wW]/m);
    check('Ctrl+W in a full-screen program is the program\'s, the tab still open', !!programTook && (await tabCount(page)) === 2, await screen(page));
    await page.keyboard.press('Control+Shift+T');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 3, null, { timeout: 10000 }).catch(() => {});
    const three = await tabCount(page);
    await page.keyboard.press('Control+W');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 2, null, { timeout: 10000 }).catch(() => {});
    check('Ctrl+W closes the tab', three === 3 && (await tabCount(page)) === 2, { three, now: await tabCount(page) });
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
    check('Ctrl+Shift+W closes the last: no tab left, no "No terminal is open" page (its own window closes; here, the desktop\'s panel, nothing)',
      await page.evaluate(() => document.querySelectorAll('.terminal-tab').length === 0));
    for (let i = 0; i < 30 && shells(mainPid).length; i++) await sleep(100);
    check('…and no shell is left running', shells(mainPid).length === 0, shells(mainPid));
    await page.screenshot({ path: path.join(out, '3-empty.png') });
    // Three at once, before the first's shell has started (25 Dec: a terminal that opened with 3 tabs): still one.
    await page.evaluate(() => { for (let i = 0; i < 3; i += 1) document.querySelector('.terminal-panel').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 1, null, { timeout: 10000 }).catch(() => {});
    await sleep(800); // any others, come
    check('Enter in the panel then opens a new one, and only one however often it\'s asked before the shell starts', (await tabCount(page)) === 1);

    // ── terminal new ──
    await page.keyboard.press('Alt+Backslash');
    await page.waitForFunction(() => document.getElementById('sidebar-footer')?.classList.contains('is-commanding') === true, null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.type('terminal new');
    await sleep(300);
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.terminal-tab').length === 2, null, { timeout: 10000 }).catch(() => {});
    check('terminal new opens a tab', (await tabCount(page)) === 2);

    // ── Light: colours made for a dark terminal still read ──
    {
      const theme = id => page.evaluate(async value => (await import('atmos-core/theme/appearance.js')).setAppTheme(value), id);
      const colourOf = word => page.evaluate(text => {
        const spans = [...document.querySelectorAll('.terminal-view:not([hidden]) .xterm-rows span')].filter(span => span.textContent.trim() === text);
        return spans.length ? getComputedStyle(spans.at(-1)).color.match(/\d+/g).slice(0, 3).map(Number) : null;
      }, word);
      const lum = rgb => rgb.map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const against = (rgb, back) => { const [a, b] = [lum(rgb), lum(back)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
      await page.keyboard.type("clear; printf '\\e[38;2;190;190;190mPALEGREY\\e[0m \\e[38;2;255;255;255;48;2;48;48;48mONDARK\\e[0m\\n'\n");
      await waitForText(page, /^PALEGREY ONDARK/m);
      const dark = await colourOf('PALEGREY');
      await theme('atmos-light');
      await sleep(600);
      const light = await colourOf('PALEGREY'), onDark = await colourOf('ONDARK');
      await page.screenshot({ path: path.join(out, 'terminal-light.png') });
      await theme('atmos-dark');
      await sleep(600);
      const back = await colourOf('PALEGREY');
      check('Light: pale grey is darkened until it reads, white on its own dark strip is left; on Dark, as the program made it',
        String(dark) === '190,190,190' && light && against(light, [228, 229, 233]) >= 4.4 && String(onDark) === '255,255,255' && String(back) === '190,190,190', { dark, light, onDark, back });
    }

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
