'use strict';
// atmos-session's keyboard layout (ATMOS_SESSION_DRY=1: printed, no
// compositor started), against a stand-in /etc and systemd's table: what
// Settings saved first, then the system's (vconsole.conf's XKB lines, the X11
// file, the console's KEYMAP through the table), else us; only XKB's
// characters pass.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, 'atmos-session');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-session-'));
let machines = 0;

// A few of systemd's rows (/usr/share/systemd/kbd-model-map), as written there.
const MAP = `# Originally generated from system-config-keyboard's model list.
# consolelayout\t\txlayout\txmodel\t\txvariant\txoptions
uk\t\t\tgb\tpc105\t\t-\t\tterminate:ctrl_alt_bksp\t\t\t\ten-GB
de-latin1-nodeadkeys\tde\tpc105\t\tnodeadkeys\tterminate:ctrl_alt_bksp\t\t\t\tde-DE
ru\t\t\tru,us\tpc105\t\t-\t\tterminate:ctrl_alt_bksp,grp:shifts_toggle,grp_led:scroll\tru-RU,ru
`;

/** The layout chosen on a machine with these files (null: not there). */
function layout({ vconsole = null, xorg = null, display = null, map = MAP, env = {} } = {}) {
  const dir = path.join(root, String(++machines));
  const etc = path.join(dir, 'etc'), home = path.join(dir, 'home');
  fs.mkdirSync(path.join(etc, 'X11', 'xorg.conf.d'), { recursive: true });
  fs.mkdirSync(path.join(home, '.config', 'atmos'), { recursive: true });
  if (vconsole !== null) fs.writeFileSync(path.join(etc, 'vconsole.conf'), vconsole);
  if (xorg !== null) fs.writeFileSync(path.join(etc, 'X11', 'xorg.conf.d', '00-keyboard.conf'), xorg);
  if (display !== null) fs.writeFileSync(path.join(home, '.config', 'atmos', 'display.conf'), display);
  const table = path.join(dir, 'kbd-model-map');
  if (map !== null) fs.writeFileSync(table, map);
  const result = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: home, ATMOS_SESSION_DRY: '1', ATMOS_ETC: etc, ATMOS_KBD_MODEL_MAP: table, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  const out = Object.fromEntries(result.stdout.trim().split('\n').map(line => line.split(/=(.*)/s).slice(0, 2)));
  return [out.XKB_DEFAULT_LAYOUT, out.XKB_DEFAULT_VARIANT, out.XKB_DEFAULT_OPTIONS];
}

const XORG = `# Written by systemd-localed(8), read by systemd-localed and Xorg.
Section "InputClass"
        Identifier "system-keyboard"
        MatchIsKeyboard "on"
        Option "XkbLayout" "fr"
        Option "XkbModel" "pc105"
        Option "XkbVariant" "azerty"
        Option "XkbOptions" "terminate:ctrl_alt_bksp"
EndSection
`;

test('nothing said anywhere: us', () => {
  assert.deepEqual(layout(), ['us', '', '']);
  assert.deepEqual(layout({ map: null, vconsole: 'KEYMAP=uk\n' }), ['us', '', ''], 'no table to read the console\'s keymap with');
});

test('the system\'s: vconsole.conf\'s XKB lines (systemd 258+), then the X11 file, then the console\'s KEYMAP through systemd\'s table', () => {
  assert.deepEqual(layout({ vconsole: 'FONT=default8x16\nKEYMAP=uk\nXKBLAYOUT=gb\nXKBMODEL=pc105\nXKBOPTIONS=terminate:ctrl_alt_bksp\n' }), ['gb', '', 'terminate:ctrl_alt_bksp']);
  assert.deepEqual(layout({ vconsole: 'XKBLAYOUT="de"\nXKBVARIANT="nodeadkeys"\n' }), ['de', 'nodeadkeys', ''], 'quoted');
  assert.deepEqual(layout({ xorg: XORG }), ['fr', 'azerty', 'terminate:ctrl_alt_bksp']);
  assert.deepEqual(layout({ vconsole: 'KEYMAP=uk\n' }), ['gb', '', ''], 'the console\'s uk is X11\'s gb');
  assert.deepEqual(layout({ vconsole: 'KEYMAP=de-latin1-nodeadkeys\n' }), ['de', 'nodeadkeys', '']);
  assert.deepEqual(layout({ vconsole: 'KEYMAP=ru\n' }), ['ru,us', '', ''], 'two layouts');
  assert.deepEqual(layout({ vconsole: 'KEYMAP=nowhere\n' }), ['us', '', ''], 'a keymap not in the table');
  assert.deepEqual(layout({ vconsole: 'XKBLAYOUT=gb\n', xorg: XORG }), ['gb', '', 'terminate:ctrl_alt_bksp'], 'vconsole.conf first; the options from the X11 file when it has none');
});

test('what Settings chose comes first, with its own variant; the system\'s options kept', () => {
  const vconsole = 'XKBLAYOUT=gb\nXKBVARIANT=extd\nXKBOPTIONS=grp:alt_shift_toggle\n';
  assert.deepEqual(layout({ vconsole, display: 'scale 1.25\nkeyboard-layout de\n' }), ['de', '', 'grp:alt_shift_toggle']);
  assert.deepEqual(layout({ vconsole, display: 'keyboard-layout us\nkeyboard-variant dvorak\ncursor-size 24\n' }), ['us', 'dvorak', 'grp:alt_shift_toggle']);
  assert.deepEqual(layout({ vconsole, display: 'scale 1.25\n' }), ['gb', 'extd', 'grp:alt_shift_toggle'], 'nothing chosen: the system\'s');
});

test('only XKB\'s characters: anything else is passed over', () => {
  for (const bad of ['keyboard-layout gb"; os.exit() --', 'keyboard-layout GB', 'keyboard-layout a,b,c,d,e', 'keyboard-layout ../x', 'keyboard-layout $(reboot)']) {
    assert.deepEqual(layout({ display: bad }), ['us', '', ''], bad);
  }
  assert.deepEqual(layout({ display: 'keyboard-layout de\nkeyboard-variant no"dead' }), ['de', '', ''], 'a bad variant: none');
  assert.deepEqual(layout({ vconsole: 'XKBLAYOUT=gb\nXKBOPTIONS=grp:alt_shift_toggle;reboot\n' }), ['gb', '', ''], 'bad options: none');
  assert.deepEqual(layout({ vconsole: 'XKBLAYOUT=gb\n', env: { XKB_DEFAULT_VARIANT: 'stale', XKB_DEFAULT_OPTIONS: 'stale' } }), ['gb', '', ''], 'nothing inherited from before');
});
