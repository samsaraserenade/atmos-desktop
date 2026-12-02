'use strict';
// atmos-lock's lock screen config (ATMOS_LOCK_DRY=1: printed, nothing locked),
// from a stand-in ~/.config/atmos/lock: the theme's colours, font, corners and
// wallpaper as hyprlock's variables, ahead of hyprlock.conf; anything missing
// or wrong Atmos Dark's; every variable hyprlock.conf uses given. And `wait`
// and the usage outside a session.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'atmos-lock');
const TEMPLATE = path.join(__dirname, 'hyprlock.conf');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-lock-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
let looks = 0;

/** The config printed for a lock/ folder holding `conf` (null: none) and `files`; { variables, source }. */
function config({ conf = null, files = {}, pam = false } = {}) {
  const dir = path.join(root, String(++looks), 'lock');
  fs.mkdirSync(dir, { recursive: true });
  if (conf !== null) fs.writeFileSync(path.join(dir, 'look.conf'), conf);
  for (const [name, body] of Object.entries(files)) {
    if (typeof body === 'object') fs.symlinkSync(body.link, path.join(dir, name));
    else fs.writeFileSync(path.join(dir, name), body);
  }
  const pamFile = path.join(root, `pam-${looks}`);
  if (pam) fs.writeFileSync(pamFile, '');
  const result = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, ATMOS_LOCK_DRY: '1', ATMOS_LOCK_LOOK: dir, ATMOS_LOCK_TEMPLATE: TEMPLATE, ATMOS_LOCK_PAM: pamFile },
  });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trim().split('\n').filter(line => !line.startsWith('#'));
  return {
    dir,
    variables: Object.fromEntries(lines.filter(line => line.startsWith('$')).map(line => /^\$(\w+) = ?(.*)$/.exec(line).slice(1))),
    source: lines.at(-1),
  };
}

const DARK = {
  atmos_wallpaper: '', atmos_font: 'Noto Sans', atmos_text: 'rgba(ffffffff)', atmos_text_dim: 'rgba(ffffffb3)', atmos_text_faint: 'rgba(ffffff66)',
  atmos_workspace: 'rgba(050506ff)', atmos_veil: 'rgba(05050666)', atmos_glass: 'rgba(1616188c)', atmos_edge: 'rgba(ffffff2e)',
  atmos_tint: 'rgba(8b7cf6ff)', atmos_fail: 'rgba(f87171ff)', atmos_shadow: 'rgba(00000040)', atmos_corners: '10', atmos_pam: 'hyprlock',
};

test('nothing saved yet: Atmos Dark, hyprlock.conf after it; the lock screen\'s own PAM service once the package has put it there', () => {
  const none = config();
  assert.deepEqual(none.variables, DARK);
  assert.equal(none.source, `source = ${TEMPLATE}`);
  assert.equal(config({ pam: true }).variables.atmos_pam, 'atmos-lock');
});

test('your theme and wallpaper: its colours as hyprlock\'s, its font and corners, the still Atmos made; a glow under a light theme\'s text', () => {
  const look = config({
    conf: '# written by Atmos\nink 15,15,18\nsurface 255,255,255\nworkspace 228,229,233\ntint #6D5BD0\nnegative #f87171\nfont JetBrainsMono Nerd Font\ncorners 16\nwallpaper wallpaper.jpg\n',
    files: { 'wallpaper.jpg': 'jpeg' },
  });
  assert.deepEqual(look.variables, {
    ...DARK, atmos_wallpaper: path.join(look.dir, 'wallpaper.jpg'), atmos_font: 'JetBrainsMono Nerd Font',
    atmos_text: 'rgba(0f0f12ff)', atmos_text_dim: 'rgba(0f0f12b3)', atmos_text_faint: 'rgba(0f0f1266)', atmos_workspace: 'rgba(e4e5e9ff)',
    atmos_veil: 'rgba(e4e5e966)', atmos_glass: 'rgba(ffffff8c)', atmos_edge: 'rgba(0f0f122e)', atmos_tint: 'rgba(6d5bd0ff)',
    atmos_shadow: 'rgba(ffffff33)', atmos_corners: '16',
  });
});

test('anything that isn\'t right is Atmos Dark\'s: no value reaches hyprlock\'s config unchecked', () => {
  const bad = config({
    conf: 'ink 300,0,0\nsurface 1,2\ntint violet\nfont $(reboot)\ncorners 99\nwallpaper ../../etc/passwd\nworkspace 5,5,6\nsource = /tmp/evil\n$atmos_pam = other\n',
  });
  assert.deepEqual(bad.variables, DARK);
  for (const font of ['Mono#comment', 'a\\nb', 'Font $x', 'x'.repeat(65)]) assert.equal(config({ conf: `font ${font}\n` }).variables.atmos_font, 'Noto Sans', font);
  // The wallpaper: a file of Atmos's own in that folder, never a link, never one that isn't there.
  assert.equal(config({ conf: 'wallpaper wallpaper.jpg\n' }).variables.atmos_wallpaper, '', 'not there');
  assert.equal(config({ conf: 'wallpaper wallpaper.jpg\n', files: { 'wallpaper.jpg': { link: '/etc/hostname' } } }).variables.atmos_wallpaper, '', 'a link');
  assert.equal(config({ conf: 'wallpaper Wallpaper.JPG\n', files: { 'Wallpaper.JPG': 'x' } }).variables.atmos_wallpaper, '', 'not its name');
  // look.conf itself a link: not read.
  const linked = config({ files: { 'look.conf': { link: path.join(root, 'elsewhere.conf') } } });
  assert.deepEqual(linked.variables, DARK);
});

test('every $atmos_ variable hyprlock.conf uses is given', () => {
  const used = new Set([...fs.readFileSync(TEMPLATE, 'utf8').matchAll(/\$(atmos_\w+)/g)].map(match => match[1]));
  const given = Object.keys(config().variables);
  for (const name of used) assert.ok(given.includes(name), name);
});

test('outside the Atmos session: wait and lock say so, and fail; anything else is a usage error', () => {
  const env = { PATH: process.env.PATH, HOME: root };
  for (const args of [['wait'], []]) {
    const result = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env });
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, /not in the Atmos session/);
  }
  const wrong = spawnSync('bash', [SCRIPT, 'unlock'], { encoding: 'utf8', env });
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /usage: atmos-lock \[suspend\|wait\]/);
});
