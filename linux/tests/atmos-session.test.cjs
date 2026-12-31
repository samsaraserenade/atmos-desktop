'use strict';
// atmos-session's keyboard layout (ATMOS_SESSION_DRY=1: printed, no
// compositor started), against a stand-in /etc and systemd's table: what
// Settings saved first, then the system's (vconsole.conf's XKB lines, the X11
// file, the console's KEYMAP through the table), else us; only XKB's
// characters pass. And --locked, greetd's first login at boot: told to
// atmos-run, which locks before Atmos starts.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'programs', 'atmos-session');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-session-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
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

test('keyboards the Arch installer offers that systemd\'s table hasn\'t got', () => {
  for (const [keymap, xkb, variant = ''] of [['pl', 'pl'], ['no-latin1', 'no'], ['ca', 'ca', 'multix'], ['cz-qwertz', 'cz'], ['trf', 'tr', 'f'], ['tr_q-latin5', 'tr'], ['de_CH-latin1', 'ch'], ['fr-bepo', 'fr', 'bepo'], ['nl2', 'nl'], ['colemak', 'us', 'colemak'], ['neo', 'de', 'neo']]) {
    assert.deepEqual(layout({ vconsole: `KEYMAP=${keymap}\n` }), [xkb, variant, ''], keymap);
  }
  assert.deepEqual(layout({ vconsole: 'KEYMAP=pl\nXKBLAYOUT=gb\n' }), ['gb', '', ''], 'a layout that\'s named comes first');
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

test('--locked (greetd\'s first login at boot): atmos-run told to lock first; a login at the login screen isn\'t, whatever it inherited', () => {
  const run = (args, env = {}) => spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, ATMOS_SESSION_DRY: '1', ATMOS_ETC: root, ATMOS_KBD_MODEL_MAP: path.join(root, 'none'), ...env },
  });
  const locked = result => /^ATMOS_START_LOCKED=(.*)$/m.exec(result.stdout)?.[1];
  assert.equal(locked(run(['--locked'])), '1');
  assert.equal(locked(run([])), '');
  assert.equal(locked(run([], { ATMOS_START_LOCKED: '1' })), '', 'inherited: not passed on');
  const wrong = run(['--unlocked']);
  assert.equal(wrong.status, 2);
  assert.match(wrong.stderr, /usage: atmos-session \[--locked\]/);
});

test('the text console blank when the session ends, nothing under the compositor printing there', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-session-console-'));
  try {
    const bin = path.join(root, 'bin'), own = path.join(root, 'own');
    fs.mkdirSync(bin);
    fs.mkdirSync(path.join(own, 'bin'), { recursive: true });
    const said = path.join(root, 'said');
    // Stand-ins for the compositor it starts (Atmos's, in its own folder): what each was
    // given, and where its output goes.
    const standIn = (dir, name) => fs.writeFileSync(path.join(dir, name), `#!/usr/bin/env bash\necho "${name} $* -> $(readlink /proc/$$/fd/1) $(readlink /proc/$$/fd/2)" >> "${said}"\necho 'water drop art'\necho 'more' >&2\n`, { mode: 0o755 });
    for (const name of ['start-hyprland', 'Hyprland']) standIn(path.join(own, 'bin'), name);
    const start = env => {
      fs.rmSync(said, { force: true });
      const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', timeout: 20000, env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, ATMOS_ETC: path.join(root, 'etc'), ATMOS_KBD_MODEL_MAP: path.join(root, 'none'), ATMOS_OWN_COMPOSITOR: own, ...env } });
      assert.equal(result.status, 0, result.stderr);
      return { out: result.stdout, err: result.stderr, said: fs.readFileSync(said, 'utf8') };
    };
    const onConsole = start({ ATMOS_CONSOLE: '/dev/tty1' });
    assert.equal(onConsole.out, '\x1b]P0050506\x1b[0m\x1b[2J\x1b[3J\x1b[H\x1b[?25l', 'the splash\'s colour, cleared, no cursor, and nothing of the compositor\'s');
    assert.equal(onConsole.err, '');
    assert.match(onConsole.said, /^start-hyprland --path \S+ -- --config \S+ -> \/dev\/null \/dev\/null\n$/);
    assert.equal(start({}).out, '', 'not on a console (started from a terminal, say): nothing sent to it');
    assert.equal(start({ ATMOS_CONSOLE: '/dev/pts/3' }).out, '');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the session is Atmos\'s compositor ("Atmos", and greetd\'s --locked login): its folder first on PATH, start-hyprland told which Hyprland; the compositor not installed: it fails (said in the journal)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-session-own-'));
  try {
    const bin = path.join(root, 'bin'), own = path.join(root, 'own'), said = path.join(root, 'said');
    fs.mkdirSync(bin);
    fs.mkdirSync(path.join(own, 'bin'), { recursive: true });
    const standIn = (dir, name, label) => fs.writeFileSync(path.join(dir, name),
      `#!/usr/bin/env bash\necho "${label} $* | PATH=$PATH | CONFIG=$XDG_CONFIG_DIRS | QT=$QT_QPA_PLATFORMTHEME | XDG=$XDG_CURRENT_DESKTOP" >> "${said}"\n`, { mode: 0o755 });
    // Anything else first on PATH as the session finds it: a stock Hyprland's never run.
    for (const name of ['start-hyprland', 'Hyprland', 'sway']) standIn(bin, name, `path-${name}`);
    const fails = () => spawnSync('bash', [SCRIPT], { encoding: 'utf8', timeout: 20000,
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, ATMOS_ETC: path.join(root, 'etc'), ATMOS_KBD_MODEL_MAP: path.join(root, 'none'), ATMOS_OWN_COMPOSITOR: own } });
    for (const name of ['start-hyprland', 'Hyprland']) standIn(path.join(own, 'bin'), name, `own-${name}`);
    const start = (env, args = []) => {
      fs.rmSync(said, { force: true });
      const result = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', timeout: 20000,
        env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, ATMOS_ETC: path.join(root, 'etc'), ATMOS_KBD_MODEL_MAP: path.join(root, 'none'), ATMOS_OWN_COMPOSITOR: own, ...env } });
      assert.equal(result.status, 0, result.stderr);
      return fs.readFileSync(said, 'utf8');
    };
    const ownBin = path.join(own, 'bin');
    const chosen = start({});
    assert.equal(chosen.split('\n')[0].split(' | ')[0], `own-start-hyprland --path ${ownBin}/Hyprland -- --config /usr/share/atmos/hyprland.lua`);
    assert.ok(chosen.includes(`PATH=${ownBin}:${bin}:`), 'its folder first: start-hyprland\'s "Hyprland" and Atmos\'s hyprctl are its own');
    assert.match(chosen, /\| XDG=Hyprland\n$/, 'the portals still take it for Hyprland');
    assert.ok(chosen.includes('| CONFIG=/usr/lib/atmos/xdg:/etc/xdg |'), 'Atmos\'s own defaults (pictures in Files\' viewer), before the system\'s');
    assert.ok(start({ XDG_CONFIG_DIRS: '/x' }).includes('| CONFIG=/usr/lib/atmos/xdg:/x |'));
    assert.ok(start({ QT_QPA_PLATFORMTHEME: '' }).includes('| QT=xdgdesktopportal |'), 'Qt apps ask the desktop for their file windows');
    assert.ok(start({ QT_QPA_PLATFORMTHEME: 'qt6ct' }).includes('| QT=qt6ct |'), 'yours stays');
    assert.match(start({}, ['--locked']), /^own-start-hyprland --path /, 'greetd\'s first login at boot: the same');
    assert.match(start({ ATMOS_COMPOSITOR: 'atmos' }), /^own-start-hyprland --path /, 'asked for by name: the same');
    assert.match(start({ ATMOS_HYPRLAND_CONFIG: '/x/y.lua' }), /^own-start-hyprland --path \S+ -- --config \/x\/y\.lua /);
    assert.match(start({ ATMOS_COMPOSITOR: 'sway' }), /^own-start-hyprland --path /, 'no sway session any more: the same');
    fs.rmSync(path.join(own, 'bin', 'start-hyprland'));
    assert.match(start({}), /^own-Hyprland --config \/usr\/share\/atmos\/hyprland\.lua /, 'no start-hyprland of its own: its Hyprland itself');
    for (const broken of [() => fs.chmodSync(path.join(own, 'bin', 'Hyprland'), 0o644), () => fs.rmSync(own, { recursive: true })]) {
      broken();
      fs.rmSync(said, { force: true });
      const result = fails();
      assert.equal(result.status, 1, 'its Hyprland not a program, or not installed: the session fails (back to the login screen)');
      assert.ok(!fs.existsSync(said), 'nothing else started (a stock Hyprland or sway on PATH)');
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** The GPUs the compositor is told to open on a stand-in /sys: cards as { name: [connector statuses] }. */
function gpus(cards, { battery = false, env = {}, drivers = {}, egl = ['10_nvidia.json', '50_mesa.json'], module = false, key = 'AQ_DRM_DEVICES' } = {}) {
  const sys = path.join(root, `sys-${++machines}`);
  const vendors = path.join(sys, 'egl_vendor.d');
  fs.mkdirSync(vendors, { recursive: true });
  for (const name of egl) fs.writeFileSync(path.join(vendors, name), '{}');
  for (const [card, statuses] of Object.entries(cards)) {
    fs.mkdirSync(path.join(sys, 'class/drm', card, 'device'), { recursive: true });
    const driver = path.join(sys, 'bus/pci/drivers', drivers[card] || 'amdgpu');
    fs.mkdirSync(driver, { recursive: true });
    fs.symlinkSync(driver, path.join(sys, 'class/drm', card, 'device', 'driver'));
    statuses.forEach((status, i) => {
      fs.mkdirSync(path.join(sys, 'class/drm', `${card}-HDMI-A-${i + 1}`), { recursive: true });
      fs.writeFileSync(path.join(sys, 'class/drm', `${card}-HDMI-A-${i + 1}`, 'status'), `${status}\n`);
    });
  }
  fs.mkdirSync(path.join(sys, 'class/power_supply', battery ? 'BAT0' : 'AC'), { recursive: true });
  if (module) fs.mkdirSync(path.join(sys, 'module/nvidia_drm'), { recursive: true });
  const result = spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: root, ATMOS_SESSION_DRY: '1', ATMOS_ETC: root, ATMOS_KBD_MODEL_MAP: path.join(root, 'none'), ATMOS_SYS: sys, ATMOS_EGL_VENDORS: vendors, ...env },
  });
  assert.equal(result.status, 0, result.stderr);
  const value = result.stdout.split('\n').find(line => line.startsWith(`${key}=`)).slice(key.length + 1);
  return key === 'EGL_VENDOR' ? path.basename(value) : value;
}

test('the compositor opens only the GPUs a screen is on: an iGPU without one would load Mesa for nothing', () => {
  assert.equal(gpus({ card1: ['disconnected', 'disconnected'], card2: ['connected', 'disconnected'] }), '/dev/dri/card2', 'the screen on the card: the iGPU left out');
  assert.equal(gpus({ card0: ['connected'], card1: ['connected'] }), '', 'a screen on each: both (nothing said)');
  assert.equal(gpus({ card0: ['connected'], card1: ['disconnected'], card2: ['connected'] }), '/dev/dri/card0:/dev/dri/card2', 'two of three');
  assert.equal(gpus({ card1: ['disconnected'], card2: ['disconnected'] }), '', 'no screen seen (switched off): all of them');
  assert.equal(gpus({ card0: ['connected'] }), '', 'one GPU: nothing to leave out');
  assert.equal(gpus({ card0: ['connected'], card1: ['disconnected'] }, { battery: true }), '', 'a laptop keeps its other GPU (its external ports)');
  assert.equal(gpus({ card1: ['disconnected'], card2: ['connected'] }, { env: { ATMOS_ALL_GPUS: '1' } }), '', 'ATMOS_ALL_GPUS=1: all');
  assert.equal(gpus({ card1: ['disconnected'], card2: ['connected'] }, { env: { AQ_DRM_DEVICES: '/dev/dri/card1' } }), '/dev/dri/card1', 'your own kept');
});

test('every screen on NVIDIA: EGL asks only NVIDIA\'s library (Mesa\'s would load its software GPU and LLVM)', () => {
  const egl = (cards, options = {}) => gpus(cards, { key: 'EGL_VENDOR', ...options });
  const nvidia = { card2: 'nvidia' };
  assert.equal(egl({ card1: ['disconnected'], card2: ['connected'] }, { drivers: nvidia }), '10_nvidia.json', 'the iGPU idle, the screen on NVIDIA');
  assert.equal(egl({ card0: ['connected'] }, { drivers: { card0: 'nvidia' } }), '10_nvidia.json', 'NVIDIA alone');
  assert.equal(egl({ card1: ['connected'], card2: ['connected'] }, { drivers: nvidia }), '', 'a screen on the iGPU too: Mesa needed');
  assert.equal(egl({ card0: ['connected'] }), '', 'AMD alone: Mesa');
  assert.equal(egl({ card1: ['disconnected'], card2: ['connected'] }, { drivers: nvidia, egl: ['50_mesa.json'] }), '', 'no NVIDIA library to name');
  assert.equal(egl({ card2: ['connected'] }, { drivers: nvidia, battery: true }), '', 'a laptop: left as it is');
  assert.equal(egl({ card2: ['connected'] }, { drivers: nvidia, env: { ATMOS_ALL_GPUS: '1' } }), '', 'ATMOS_ALL_GPUS=1: left as it is');
  assert.equal(egl({ card2: ['connected'] }, { drivers: nvidia, env: { __EGL_VENDOR_LIBRARY_FILENAMES: '/x/mine.json' } }), 'mine.json', 'yours kept');
});

test('apps are sent to NVIDIA only when it draws every screen, not on a laptop whose screen is on the other GPU', () => {
  const glx = (cards, options = {}) => gpus(cards, { key: 'GLX_VENDOR', module: true, ...options });
  const drivers = { card1: 'nvidia' };
  assert.equal(glx({ card0: ['connected'], card1: ['disconnected'] }, { drivers, battery: true }), '', 'a hybrid laptop');
  assert.equal(glx({ card0: ['connected'], card1: ['connected'] }, { drivers, battery: true }), '', 'its external screen on NVIDIA');
  assert.equal(glx({ card0: ['disconnected'], card1: ['connected'] }, { drivers }), 'nvidia', 'the iGPU idle');
  assert.equal(glx({ card1: ['connected'] }, { drivers, battery: true }), 'nvidia', 'a laptop with NVIDIA alone');
  assert.equal(glx({ card1: ['disconnected'] }, { drivers }), 'nvidia', 'no screen seen, NVIDIA alone');
  assert.equal(glx({ card0: ['disconnected'], card1: ['disconnected'] }, { drivers }), '', 'no screen seen, two GPUs');
  assert.equal(glx({ card1: ['connected'] }, { drivers, module: false }), '', 'its driver not loaded');
});
