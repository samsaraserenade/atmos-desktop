'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { controlPath, readCommands, listenForControl, stampFile, fileReplaced, snapLayoutsOf, installFileOf } = require('./session-control.cjs');

test('the pipe is in the runtime folder', () => {
  assert.equal(controlPath({ XDG_RUNTIME_DIR: '/run/user/1000' }), '/run/user/1000/atmos/control');
  assert.equal(controlPath({}, 1000), '/run/user/1000/atmos/control');
  assert.equal(controlPath({}, null), null);
});

test('only whole lines with a known word', () => {
  assert.deepEqual(readCommands('play-pause\nnext\n'), { commands: ['play-pause', 'next'], rest: '' });
  assert.deepEqual(readCommands('prev'), { commands: [], rest: 'prev' });
  assert.deepEqual(readCommands('ious\nreload\n', 'prev'), { commands: ['previous', 'reload'], rest: '' });
  assert.deepEqual(readCommands('shutdown\nrm -rf /\n  next  \n').commands, ['next'], 'nothing else, ever');
  assert.equal(readCommands('x'.repeat(20000)).rest.length, 'open-folder '.length + 8192 + 1, 'a line without an end is not kept whole (at most an open-folder line\'s length)');
});

test('listens on a real named pipe, made 0600, replacing a plain file', { skip: process.platform !== 'linux' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-control-'));
  const file = path.join(dir, 'atmos', 'control');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, 'not a pipe');
  const heard = [];
  const channel = listenForControl({ file, onCommand: word => heard.push(word), mkfifo: target => execFileSync('mkfifo', [target]) });
  try {
    assert.ok(channel);
    const stat = fs.statSync(file);
    assert.ok(stat.isFIFO());
    assert.equal(stat.mode & 0o777, 0o600);
    execFileSync('bash', ['-c', 'printf "next\\nbogus\\n" > "$1"; printf "play-pause\\n" > "$1"', '_', file]);
    for (let i = 0; i < 50 && heard.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(heard, ['next', 'play-pause']);
  } finally {
    channel?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a replaced AppImage is told from the one Atmos started from', () => {
  const stat = { ino: 7, mtimeMs: 1000, size: 50 };
  const before = stampFile('/a.AppImage', () => stat);
  assert.deepEqual(before, { ino: 7, mtimeMs: 1000, size: 50 });
  assert.equal(stampFile(null), null, 'not an AppImage (from source)');
  assert.equal(stampFile('/gone', () => { throw new Error('ENOENT'); }), null);
  assert.equal(fileReplaced(before, { ...stat }), false);
  assert.equal(fileReplaced(before, { ...stat, ino: 8 }), true, 'install puts a new file in place');
  assert.equal(fileReplaced(before, { ...stat, mtimeMs: 2000 }), true);
  assert.equal(fileReplaced(before, null), false, 'gone is not newer');
  assert.equal(fileReplaced(null, { ...stat }), false, 'nothing stamped at start');
});

test('the snap preview\'s words, for each zone hyprland.lua says, and atmos-control passes them on', () => {
  const { SNAP_ZONES } = require('./hypr.cjs');
  const words = ['none', ...SNAP_ZONES].map(zone => `snap-preview-${zone}`);
  assert.deepEqual(readCommands(`${words.join('\n')}\nsnap-preview-middle\nsnap-preview-\n`).commands, words);
  const script = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'linux', 'atmos-control'), 'utf8');
  const accepted = script.match(/case "\$\{1:-\}" in\n\s*([^)]+)\)/)[1].split('|');
  for (const word of words) assert.ok(accepted.includes(word), word);
  const lua = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'linux', 'hyprland.lua'), 'utf8');
  assert.match(lua, /atmosTell\("snap-preview-" \.\. \(zone or "none"\)\)/, 'hyprland.lua says them so');
  assert.match(lua, /hl\.exec_cmd\(CONTROL \.\. word\)/, 'through atmos-control without the plugin');
});

test('every word atmos-control sends Atmos is one Atmos takes, and the other way round', () => {
  const { CONTROL_COMMANDS } = require('./session-control.cjs');
  const script = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', '..', 'linux', 'atmos-control'), 'utf8');
  // The case that lets a word through to the pipe (its first branch ends ";;").
  const line = script.split('\n').find(text => /^\s+play-pause\|.*\) ;;$/.test(text));
  assert.ok(line, 'atmos-control\'s list of words');
  const sent = line.trim().replace(/\) ;;$/, '').split('|');
  const taken = [...CONTROL_COMMANDS];
  // 12 Oct: "square" was sent and dropped, so pages kept a stale edge.
  assert.deepEqual(sent.filter(word => !taken.includes(word)), [], 'sent but not taken');
  assert.deepEqual(taken.filter(word => !sent.includes(word)), [], 'taken but never sent');
});

test('an app\'s window\'s maximise button (its title bar drawn by the compositor): its snap layouts at a point, and left; an address and two integers only', () => {
  const lines = ['snap-layouts 0x55aa10 1203 38', 'snap-layouts 0x1 -11 0', 'snap-layouts-leave 0x55aa10'];
  const bad = ['snap-layouts 0x55aa10 1203', 'snap-layouts 0X1 1 1', 'snap-layouts 0x1 1.5 2', 'snap-layouts 0x1 1 2 3', 'snap-layouts 0x1 1 2; rm -rf ~',
    'snap-layouts 0x1 1234567 1', 'snap-layouts-leave', 'snap-layouts-leave 0x1 now', ' snap-layouts 0x1 1 1', 'snap-layouts 0x' + 'f'.repeat(17) + ' 1 1'];
  assert.deepEqual(readCommands(`${[...lines, ...bad].join('\n')}\n`).commands, lines);
  assert.deepEqual(snapLayoutsOf(lines[0]), { address: '0x55aa10', at: { x: 1203, y: 38 } });
  assert.deepEqual(snapLayoutsOf(lines[1]), { address: '0x1', at: { x: -11, y: 0 } });
  assert.deepEqual(snapLayoutsOf(lines[2]), { address: '0x55aa10', leave: true });
  for (const other of [...bad, 'next', 'open-folder /tmp', null, 7]) assert.equal(snapLayoutsOf(other), null, String(other));
  // The compositor writes them so (src/atmos/look.hpp snapLayoutsLine, snapLayoutsLeaveLine).
  const look = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'compositor', 'hyprland', 'src', 'atmos', 'look.hpp'), 'utf8');
  assert.match(look, /"snap-layouts \{\} \{\} \{\}\\n"/);
  assert.match(look, /"snap-layouts-leave \{\}\\n"/);
});

test('install: one .atmos file, as a path or a file:// URI, one line', () => {
  assert.deepEqual(readCommands('install /home/a/notes-0.1.0.atmos\ninstall file:///tmp/x%20y.atmos\n').commands,
    ['install /home/a/notes-0.1.0.atmos', 'install file:///tmp/x%20y.atmos']);
  assert.equal(installFileOf('install /home/a/notes-0.1.0.atmos'), '/home/a/notes-0.1.0.atmos');
  assert.deepEqual(readCommands('install /etc/passwd\ninstall notes.atmos\ninstall /a/b.atmos\u0007\n').commands, [], 'nothing but an absolute .atmos');
  assert.equal(installFileOf('open-folder /a.atmos'), null);
  assert.equal(installFileOf('install /a.atmosx'), null);
});

test('the atmos command: "do" lines and wallpaper files, with an id; answers written for it alone', () => {
  const { atmosCommandOf, replyPath, writeReply, readCommands: read } = require('./session-control.cjs');
  assert.deepEqual(atmosCommandOf('do abc123def theme dark'), { id: 'abc123def', text: 'theme dark' });
  assert.deepEqual(atmosCommandOf('wallpaper-file abc123def /home/me/a b.jpg'), { id: 'abc123def', file: '/home/me/a b.jpg' });
  for (const bad of ['do ab theme', 'do ABC123DEF theme', 'do abc123def ', 'do abc123def \u0007x', 'wallpaper-file abc123def relative.jpg', 'do abc123def ' + 'x'.repeat(600)]) {
    assert.equal(atmosCommandOf(bad), null, bad);
  }
  assert.deepEqual(read('do abc123def volume 40\nwallpaper-file abc123def /x.png\ndo nope\n').commands, ['do abc123def volume 40', 'wallpaper-file abc123def /x.png']);
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-reply-'));
  const pipe = path.join(home, 'control');
  assert.equal(replyPath(pipe, '../etc'), null);
  assert.equal(writeReply(pipe, 'abc123def', true, 'Theme · Atmos Dark\nmore'), true);
  assert.equal(fs.readFileSync(path.join(home, 'replies', 'abc123def'), 'utf8'), 'ok Theme · Atmos Dark more\n');
  assert.equal(fs.statSync(path.join(home, 'replies')).mode & 0o777, 0o700);
  fs.rmSync(home, { recursive: true, force: true });
});
