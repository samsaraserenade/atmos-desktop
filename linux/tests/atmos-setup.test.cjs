'use strict';
// atmos-setup's greetd config (ATMOS_SETUP_GREETD=<config there now>: what it
// would write, printed, nothing else done): you signed in when the computer
// starts, onto Atmos's lock screen, unless the login screen was chosen
// (--login-screen), which the config remembers by one line of its own; a run
// over its own config keeps what it says (27 Oct: a comment beginning like
// that line read as the choice, and the lock screen at boot was gone).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'programs', 'atmos-setup');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-setup-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const me = os.userInfo().username;
let configs = 0;

/** What atmos-setup would write over `before` (null: no config yet), with `args`. */
function written(before, args = []) {
  const file = path.join(root, `config-${++configs}.toml`);
  if (before !== null) fs.writeFileSync(file, before);
  const result = spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, ATMOS_SETUP_GREETD: file } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
const atBoot = config => (/^\[initial_session\]\ncommand = "\/usr\/bin\/atmos-session --locked"\nuser = "([^"]+)"$/m.exec(config)?.[1] ? 'lock' : 'login');

const OLD = `# greetd, set up by atmos-setup: tuigreet asks who you are and remembers the
# session (Atmos).
[terminal]
vt = 1

[default_session]
command = "tuigreet --time --remember --remember-session --asterisks --sessions /usr/share/wayland-sessions --cmd /usr/bin/atmos-session"
user = "greeter"
`;

test('the lock screen at boot by default: you signed in by greetd, tuigreet kept for after you log out', () => {
  const config = written(null);
  assert.equal(atBoot(config), 'lock');
  assert.match(config, new RegExp(`^user = "${me}"$`, 'm'));
  assert.match(config, /^\[default_session\]\ncommand = "tuigreet /m);
  assert.equal(atBoot(written(OLD)), 'lock', 'a config from before (1.0) gets it too');
});

test('a run over its own config keeps what it chose, either way', () => {
  const lock = written(null);
  assert.equal(atBoot(written(lock)), 'lock', 'the lock screen stays (it went on 27 Oct)');
  assert.equal(written(lock), lock, 'written the same: nothing to put in place');
  const login = written(lock, ['--login-screen']);
  assert.equal(atBoot(login), 'login');
  assert.equal(atBoot(written(login)), 'login', 'the login screen chosen stays chosen');
  assert.equal(atBoot(written(login, ['--lock-screen'])), 'lock', 'until --lock-screen');
});

test('only that line, whole, is the choice: a comment that mentions --login-screen isn\'t', () => {
  for (const line of ['# atmos-setup --login-screen: tuigreet at the start too.', '# atmos-setup --login-screen: tuigreet when the computer starts (atmos-setup --lock-screen: Atmos\'s lock screen).',
    '#  atmos-setup: the login screen when the computer starts (chosen with --login-screen)']) {
    assert.equal(atBoot(written(`${OLD}\n${line}\n`)), 'lock', line);
  }
});

test('NVIDIA\'s packages only beside its driver: nvidia-utils blocks nouveau, and alone it would leave the card with none', () => {
  const found = (name, files) => {
    const dir = path.join(root, name);
    for (const file of files) { fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true }); fs.writeFileSync(path.join(dir, file), ''); }
    const result = spawnSync('bash', [SCRIPT], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: root, ATMOS_SETUP_NVIDIA: '1', ATMOS_SYS: path.join(dir, 'sys'), ATMOS_MODULES: path.join(dir, 'modules') } });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim().split('\n').pop();
  };
  assert.equal(found('nouveau', ['modules/6.1/kernel/drivers/gpu/drm/nouveau/nouveau.ko.zst', 'modules/6.1/kernel/drivers/video/fbdev/nvidia/nvidiafb.ko.zst']), 'none');
  assert.equal(found('open', ['modules/6.1/extramodules/nvidia.ko.zst']), 'driver', 'nvidia-open');
  assert.equal(found('dkms', ['modules/6.1/updates/dkms/nvidia.ko.zst']), 'driver', 'an older one, from the AUR');
  assert.equal(found('loaded', ['sys/module/nvidia/version']), 'driver');
});

test('an update started by 2.0.27\'s installer leaves your own login screen; a new install, one cut short, or a screen asked for goes on', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'programs', 'atmos-setup'), 'utf8');
  const screens = /^login_screens\(\) \{\n[\s\S]*?^\}/m.exec(text)[0];
  const part = /^KEPT=\n[\s\S]*?^if \[ -n "\$KEPT" \][\s\S]*?^fi$/m.exec(text)[0];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-kept-'));
  try {
    const link = path.join(dir, 'display-manager.service'), log = path.join(dir, 'pacman.log'), state = path.join(dir, '.local/state/atmos');
    fs.mkdirSync(state, { recursive: true });
    const stays = ({ dm = 'gdm', last = ['installed', 'upgraded'], from = '1', boot = '', due = false, greetd = false }) => {
      for (const file of [link, path.join(state, 'setup-due')]) fs.rmSync(file, { force: true });
      if (dm) fs.symlinkSync(`/usr/lib/systemd/system/${dm}.service`, link);
      if (due) fs.writeFileSync(path.join(state, 'setup-due'), '');
      fs.writeFileSync(log, last.map(what => `[2026-12-29T18:00:00+0000] [ALPM] ${what} atmos-desktop (2.0.27-1)\n[2026-12-29T18:00:00+0000] [ALPM] upgraded linux (1 -> 2)\n`).join(''));
      const body = `${screens}\n${part}`.replaceAll('/etc/systemd/system', dir).replaceAll('/var/log/pacman.log', log);
      const result = spawnSync('bash', ['-c', `set -euo pipefail\nwarn() { :; }\nsystemctl() { ${greetd ? 'true' : 'false'}; }\nBOOT=${boot}\n${body}\necho "goes on"`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, ATMOS_FROM_INSTALL: from } });
      assert.strictEqual(result.stderr, ''); assert.strictEqual(result.status, 0);
      return result.stdout !== 'goes on\n';
    };
    assert.strictEqual(stays({}), true, 'GDM kept, Atmos updated (issue #10)');
    assert.strictEqual(stays({ last: ['upgraded', 'reinstalled'] }), true, 'the same version built from source (dev-install.sh)');
    assert.strictEqual(stays({ last: ['installed'] }), false, 'a new install beside GDM');
    assert.strictEqual(stays({ last: [] }), false, 'nothing in pacman\'s log');
    assert.strictEqual(stays({ due: true }), false, 'an install cut short');
    assert.strictEqual(stays({ boot: 'lock' }), false, 'asked for');
    assert.strictEqual(stays({ from: '' }), false, 'atmos-setup run by you');
    assert.strictEqual(stays({ dm: 'greetd', greetd: true }), false, 'Atmos\'s own');
    assert.strictEqual(stays({ dm: '' }), false, 'no login screen');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
