'use strict';
// The terminal panel's pure parts (terminal-model.js), and that its shells
// are Atmos's own: no plugin can reach them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const load = () => import('./terminal-model.js');

test('the theme follows Atmos\'s', async () => {
  const { terminalTheme } = await load();
  const dark = terminalTheme({ light: false, ink: ' 255, 255, 255', background: '5,5,6' });
  assert.equal(dark.foreground, 'rgb(255, 255, 255)');
  assert.equal(dark.background, 'rgb(5, 5, 6)');
  assert.equal(dark.cursor, dark.foreground);
  assert.equal(dark.selectionBackground, 'rgba(255, 255, 255, 0.25)');
  assert.equal(dark.red, '#f87171');
  assert.equal(dark.brightBlue, '#93c5fd');
  const light = terminalTheme({ light: true, ink: '24,24,27', background: '244,244,245' });
  assert.equal(light.foreground, 'rgb(24, 24, 27)');
  assert.notEqual(light.red, dark.red, 'deeper on light');
  assert.equal(terminalTheme({ ink: 'nonsense' }).foreground, 'rgb(255, 255, 255)', 'a fallback, never "rgb(NaN…)"');
  for (const theme of [dark, light]) {
    for (const name of ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white']) {
      assert.match(theme[name], /^#[0-9a-f]{6}$/);
      assert.match(theme[`bright${name[0].toUpperCase()}${name.slice(1)}`], /^#[0-9a-f]{6}$/);
    }
  }
});

test('a big paste goes in pieces, in order, never cut inside a character', async () => {
  const { pieces } = await load();
  assert.deepEqual(pieces('ls'), ['ls']);
  const big = 'x' + '\u{1F986}'.repeat(100000);
  const sent = pieces(big);
  assert.equal(sent.join(''), big);
  assert.ok(sent.every(piece => piece.length <= 60000 && !/[\uD800-\uDBFF]$/.test(piece)));
});

test('the terminal\'s keys, by place; the rest is the shell\'s', async () => {
  const { tabKeyAction } = await load();
  const key = (code, extra = {}) => ({ ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, code, key: '', ...extra });
  assert.equal(tabKeyAction(key('KeyC')), 'copy');
  assert.equal(tabKeyAction(key('KeyV')), 'paste');
  assert.equal(tabKeyAction(key('KeyT')), 'new');
  assert.equal(tabKeyAction(key('KeyW')), 'close');
  assert.equal(tabKeyAction(key('', { shiftKey: false, key: 'PageDown' })), 'next');
  assert.equal(tabKeyAction(key('', { shiftKey: false, key: 'PageUp' })), 'previous');
  assert.equal(tabKeyAction(key('KeyC', { shiftKey: false })), null, 'Ctrl+C interrupts');
  assert.equal(tabKeyAction(key('KeyR', { shiftKey: false })), null, 'Ctrl+R searches history');
  assert.equal(tabKeyAction(key('KeyV', { shiftKey: false })), null);
  assert.equal(tabKeyAction(key('KeyC', { altKey: true })), null);
  assert.equal(tabKeyAction(key('KeyC', { ctrlKey: false })), null);
  assert.equal(tabKeyAction(null), null);
});

test('letters go by what\'s typed, whatever the layout: AZERTY\'s Z is where W is', async () => {
  const { tabKeyAction } = await load();
  const ctrl = (code, letter, shiftKey = false) => tabKeyAction({ ctrlKey: true, shiftKey, altKey: false, metaKey: false, code, key: letter });
  assert.equal(ctrl('KeyW', 'z'), null, 'Ctrl+Z suspends');
  assert.equal(ctrl('KeyZ', 'w'), 'close');
  assert.equal(ctrl('KeyQ', 'A', true), 'select-all');
  assert.equal(ctrl('KeyW', 'ц'), 'close', 'no Latin letter: by its place');
});

test('the keys of Linux\'s terminals: Ctrl+Shift for the terminal\'s, Ctrl alone the shell\'s', async () => {
  const { tabKeyAction, zoomedSize } = await load();
  const key = (code, extra = {}) => ({ ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, code, key: '', ...extra });
  const ctrl = (code, extra) => key(code, { ctrlKey: true, ...extra });
  // 25 Dec: Ctrl+W closes the tab, as in every other app here; Ctrl+Backspace deletes the word.
  assert.equal(tabKeyAction(ctrl('KeyW')), 'close');
  assert.equal(tabKeyAction(ctrl('Backspace')), 'delete-word');
  // The shell's: Ctrl+N is history's next, Ctrl+T transposes; editors use them too.
  for (const code of ['KeyN', 'KeyT', 'KeyA', 'KeyL', 'KeyD', 'KeyZ']) assert.equal(tabKeyAction(ctrl(code)), null, `Ctrl+${code.slice(3)} is the shell's`);
  assert.equal(tabKeyAction(ctrl('KeyA', { shiftKey: true })), 'select-all');
  assert.equal(tabKeyAction(ctrl('Insert')), 'copy');
  assert.equal(tabKeyAction(key('Insert', { shiftKey: true, key: 'Insert' })), 'paste');
  assert.equal(tabKeyAction(ctrl('Tab')), 'next');
  assert.equal(tabKeyAction(ctrl('Tab', { shiftKey: true })), 'previous');
  assert.equal(tabKeyAction(ctrl('PageDown')), 'next', 'by its place too');
  assert.equal(tabKeyAction(ctrl('PageDown', { shiftKey: true })), 'move-right');
  assert.equal(tabKeyAction(ctrl('PageUp', { shiftKey: true })), 'move-left');
  assert.deepEqual(tabKeyAction(key('Digit3', { altKey: true })), { tab: 3 });
  assert.equal(tabKeyAction(key('Digit0', { altKey: true })), null);
  assert.equal(tabKeyAction(key('Digit3', { altKey: true, ctrlKey: true })), null, 'AltGr (Ctrl+Alt) types, never ours');
  assert.equal(tabKeyAction(key('KeyB', { altKey: true })), null, 'Alt+B: a word back, the shell\'s');
  assert.equal(tabKeyAction(ctrl('Equal')), 'zoom-in');
  assert.equal(tabKeyAction(ctrl('Equal', { shiftKey: true })), 'zoom-in', 'Ctrl++ on a US layout');
  assert.equal(tabKeyAction(ctrl('NumpadAdd')), 'zoom-in');
  assert.equal(tabKeyAction(ctrl('Minus')), 'zoom-out');
  assert.equal(tabKeyAction(ctrl('Minus', { shiftKey: true })), null, 'Ctrl+_ undoes, in the shell');
  assert.equal(tabKeyAction(ctrl('Digit0')), 'zoom-reset');
  assert.equal(tabKeyAction(key('PageUp', { shiftKey: true, key: 'PageUp' })), 'page-up');
  assert.equal(tabKeyAction(key('End', { shiftKey: true, key: 'End' })), 'bottom');
  assert.equal(tabKeyAction(key('PageUp', { key: 'PageUp' })), null, 'PageUp alone: the program\'s');
  assert.equal(tabKeyAction(ctrl('KeyC', { metaKey: true, shiftKey: true })), null);
  assert.equal(zoomedSize(13, 'zoom-in'), 14);
  assert.equal(zoomedSize(8, 'zoom-out'), 8, 'never below 8');
  assert.equal(zoomedSize(32, 'zoom-in'), 32, 'nor above 32');
  assert.equal(zoomedSize(20, 'zoom-reset'), 13);
});

test('tab names', async () => {
  const { tabLabel } = await load();
  assert.equal(tabLabel({ title: '', number: 2 }), 'Terminal 2');
  assert.equal(tabLabel({ title: '  you@atmos:~  ', number: 1 }), 'you@atmos:~');
  assert.equal(tabLabel({ title: 'x'.repeat(40), number: 1 }).length, 28);
});

test('a paste carries no control characters but tab and the line ends', async () => {
  const { pasteText } = await load();
  // Pastejacking: the clipboard ends bracketed paste itself, and the rest would run as typed.
  assert.equal(pasteText('echo hi\x1b[201~rm -rf ~\n'), 'echo hi[201~rm -rf ~\n');
  assert.equal(pasteText('a\x9b201~b'), 'a201~b', 'C1\'s CSI too');
  assert.equal(pasteText('one\ntwo\r\nthree\tfour\n'), 'one\ntwo\r\nthree\tfour\n', 'several lines and tabs, as they were');
  assert.equal(pasteText('\x00\x03\x04\x07\x08\x0b\x0c\x0e\x1b\x1f\x7f\x80\x9f'), '');
  assert.equal(pasteText('café ✓ 😀 →'), 'café ✓ 😀 →', 'text past C1 is kept');
  assert.equal(pasteText(null), '');
  // Both ways a paste reaches the shell: Ctrl+Shift+V (and Shift+Insert), and
  // a paste event (the middle button, a menu), caught before xterm's own listener.
  const panel = fs.readFileSync(path.join(__dirname, 'terminal-panel.js'), 'utf8');
  assert.match(panel, /const text = pasteText\(await api\.paste\(\)\);\n {2}if \(text\) term\.paste\(text\);/);
  assert.match(panel, /el\.addEventListener\('paste', event => \{\n {4}event\.preventDefault\(\);\n {4}event\.stopPropagation\(\);\n {4}const text = pasteText\(event\.clipboardData\?\.getData\('text\/plain'\)\);\n {4}if \(text\) term\.paste\(text\);\n {2}\}, true\);/);
  assert.equal([...panel.matchAll(/\.paste\(/g)].length, 4, 'api.paste(), the two term.paste() above and a drop\'s (droppedText: no control characters), nothing else');
});

test('the shells are Atmos\'s own: no plugin, frame or web page reaches them', () => {
  const core = path.join(__dirname, '..', '..');
  const read = file => fs.readFileSync(path.join(core, file), 'utf8');
  // Only the Atmos page's preload offers them, and only Core's terminal panel uses them.
  for (const file of ['plugins/plugin-bridge.js', 'plugins/plugin-frame-host.js', 'sdk/atmos-sdk.js']) {
    assert.doesNotMatch(read(file), /terminal[:.](open|write|paste)|atmosCore\??\.terminal|node-pty/, file);
  }
  const users = fs.readdirSync(core, { recursive: true }).filter(file => /\.(m?js|cjs)$/.test(file) && !file.includes('.test.') && file !== 'preload.js')
    .filter(file => /atmosCore\??\.terminal/.test(read(file)));
  assert.deepEqual(users, ['system/terminal/terminal-panel.js']);
  // main.js, and terminal-main.cjs, moved out of it: every terminal channel through the gate (Atmos's page only), node-pty only in main.
  const main = read('main.js') + read('system/terminal/terminal-main.cjs');
  const channels = [...main.matchAll(/(?:_page|ipcMain)\.(?:handle|on)\('(terminal:[^']+)'/g)].map(match => match[0]);
  assert.ok(channels.length >= 7);
  for (const channel of channels) assert.match(channel, /^_page\./, channel);
  assert.doesNotMatch(read('preload.js'), /node-pty|child_process/);
});

test('what can be pressed in a line: web addresses, without what ended the sentence', async () => {
  const { linksIn } = await load();
  const web = text => linksIn(text).filter(link => link.kind === 'web').map(link => link.target);
  assert.deepEqual(web('see https://example.com/a.'), ['https://example.com/a']);
  assert.deepEqual(web('(https://example.com/a), http://b.org:8080/c?d=e&f=g#h!'), ['https://example.com/a', 'http://b.org:8080/c?d=e&f=g#h']);
  assert.deepEqual(web('https://en.wikipedia.org/wiki/Foo_(bar) and (https://en.wikipedia.org/wiki/Foo_(bar))'), ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://en.wikipedia.org/wiki/Foo_(bar)']);
  assert.deepEqual(web('│ https://example.com/a │'), ['https://example.com/a'], 'a full-screen program\'s frame isn\'t part of it');
  assert.deepEqual(web('"https://example.com/a" <https://example.com/b>'), ['https://example.com/a', 'https://example.com/b']);
  assert.deepEqual(web('nothing here, https:// nor xhttp://example.com nor ftp://example.com'), []);
  const [link] = linksIn('at https://example.com/a.');
  assert.deepEqual([link.start, link.end], [3, 24], 'by where it is in the line, the full stop left out');
});

test('what can be pressed in a line: anything that may be a path, with a slash', async () => {
  const { linksIn } = await load();
  const paths = text => linksIn(text).filter(link => link.kind === 'path').map(link => link.target);
  assert.deepEqual(paths('/etc/hosts ~/notes.txt ./a ../b core/main.js ../..'), ['/etc/hosts', '~/notes.txt', './a', '../b', 'core/main.js', '../..']);
  assert.deepEqual(paths('core/main.js:12:3 (core/x.js:9) core/y.js: core/z.js.'), ['core/main.js', 'core/x.js', 'core/y.js', 'core/z.js']);
  assert.deepEqual(paths('word README.md / // ~root/x'), [], 'no slash, only slashes, another\'s home');
  assert.deepEqual(paths('see https://example.com/a/b/c'), [], 'an address is not a path too');
  assert.equal(paths(Array.from({ length: 40 }, (_, i) => `a/${i}`).join(' ')).length, 16, 'a bounded number asked for');
  const [link] = linksIn('x core/main.js:12: y');
  assert.deepEqual([link.start, link.end], [2, 17], 'the line number pressed with it, not the colon after');
  assert.deepEqual(paths('/home/r/Atmos\\ Public/ and "/home/r/My Files/a.txt" x=\'~/a b/c\':3'), ['/home/r/Atmos Public/', '/home/r/My Files/a.txt', '~/a b/c'], 'a space escaped or quoted, as a shell prints it');
  assert.deepEqual(paths("it's /etc/hosts and don't"), ['/etc/hosts'], 'an apostrophe isn\'t a quote');
  assert.deepEqual(linksIn('"a b/c" d').map(l => [l.start, l.end]), [[1, 6]], 'a quoted path pressed without its quotes');
  assert.deepEqual(linksIn(''), []);
  assert.deepEqual(linksIn(undefined), []);
});

test('what a link goes to: the web and files, nothing else a program might print', async () => {
  const { linkTarget } = await load();
  assert.deepEqual(linkTarget('https://example.com/a b'), { kind: 'web', href: 'https://example.com/a%20b' });
  assert.equal(linkTarget('mailto:a@example.com').kind, 'web');
  assert.deepEqual(linkTarget('file:///home/r/a.txt'), { kind: 'file' });
  for (const refused of ['javascript:alert(1)', 'data:text/html,x', 'atmos-app://local/', 'smb://x/y', 'vscode://file/x', 'not a uri', '', null]) {
    assert.equal(linkTarget(refused), null, String(refused));
  }
});

test('a press on a link: a click opens it, but not what a click means otherwise', async () => {
  const { linkPress } = await load();
  assert.equal(linkPress({}), 'soon', 'waits to see it isn\'t a double click');
  assert.equal(linkPress({ ctrl: true }), 'now');
  assert.equal(linkPress({ clicks: 2 }), null, 'a double click selects a word');
  assert.equal(linkPress({ clicks: 3 }), null);
  assert.equal(linkPress({ dragged: true }), null, 'a drag selects');
  assert.equal(linkPress({ dragged: true, ctrl: true }), null);
  assert.equal(linkPress({ hadSelection: true }), null, 'a click to clear a selection');
  assert.equal(linkPress({ hadSelection: true, ctrl: true }), 'now');
  assert.equal(linkPress({ mouseTaken: true }), null, 'the click is the program\'s');
  assert.equal(linkPress({ mouseTaken: true, ctrl: true }), 'now');
  for (const button of [1, 2]) assert.equal(linkPress({ button }), null, 'middle pastes; right is its own');
  assert.equal(linkPress({ otherModifier: true }), null, 'Shift extends a selection; Alt moves the cursor');
  assert.equal(linkPress({ otherModifier: true, ctrl: true }), null);
});

test('Shift+Enter is a new line; with Ctrl or alone, Enter is the program\'s', async () => {
  const { tabKeyAction } = await load();
  const enter = extra => ({ type: 'keydown', key: 'Enter', code: 'Enter', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...extra });
  assert.equal(tabKeyAction(enter({ shiftKey: true })), 'new-line');
  assert.equal(tabKeyAction(enter()), null);
  assert.equal(tabKeyAction(enter({ altKey: true })), null);
});

test('what asks for you: a message (OSC 9, 777 notify, 99), not progress, nor a question of the terminal\'s own', async () => {
  const { asksForYou } = await load();
  assert.deepEqual([[9, 'Claude is waiting for you'], [777, 'notify;Claude Code;Done'], [99, 'i=1:d=0:p=title;Done']].map(([code, data]) => asksForYou(code, data)), [true, true, true]);
  assert.deepEqual([[9, '4;1;50'], [9, '4;0;'], [9, ''], [777, 'precmd'], [99, 'i=1:p=?;'], [99, 'i=1:p=close;'], [0, 'title']].map(([code, data]) => asksForYou(code, data)), [false, false, false, false, false, false, false]);
});

test('files dropped are typed as paths, quoted where the shell needs it; one that could run something is left out', async () => {
  const { droppedText, uriListPaths } = await load();
  assert.equal(droppedText(['/home/a/x.png', "/home/a/My cat's $(rm).png"]), "/home/a/x.png '/home/a/My cat'\\''s $(rm).png' ");
  assert.equal(droppedText(['/home/a/x\nrm -rf y', 'relative', null]), '');
  assert.deepEqual(uriListPaths('# from Files\r\nfile:///home/a/My%20cat.png\r\nhttps://example.com/x\r\nfile:///bad%ZZ\r\n'), ['/home/a/My cat.png']);
});
