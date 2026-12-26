'use strict';
// atmos-setup, run again, and atmos-remove, whole, on a pretend computer: a folder in place of /, systemd's own
// `systemctl --root` switching its login screens, and stand-ins for sudo, pacman and mkinitcpio that write down what
// they're asked. What was there before Atmos is there after it, and nothing you changed is lost.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const PROGRAMS = path.join(__dirname, '..', 'programs');
const options = { skip: spawnSync('systemctl', ['--version']).status !== 0 && 'no systemctl' };
const CLAIMS = '[Service]\nExecStart=/bin/true\n[Install]\nAlias=display-manager.service\n';
const LY = '[Service]\nExecStart=/bin/true\n[Install]\nWantedBy=multi-user.target\n';
const roots = [];
test.after(() => { for (const root of roots) fs.rmSync(root, { recursive: true, force: true }); });

function computer({ units = {}, on = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pretend-'));
  roots.push(root);
  const at = file => path.join(root, file);
  const write = (file, text, mode = 0o644) => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text, { mode }); };
  const read = file => { try { return fs.readFileSync(at(file), 'utf8'); } catch { return null; } };
  for (const [name, text] of Object.entries({ greetd: CLAIMS, ...units })) write(`usr/lib/systemd/system/${name}.service`, text);
  write('etc/arch-release', '');
  write('usr/bin/atmos-session', '#!/bin/sh\n', 0o755);
  write('etc/greetd/config.toml', '# as greetd ships it\n');
  write('etc/pam.d/greetd', 'auth include system-login\n');
  write('etc/plymouth/plymouthd.conf', '# as Plymouth ships it\n');
  write('usr/share/plymouth/themes/atmos/atmos.plymouth', '');
  write('usr/lib/initcpio/install/plymouth', '');
  write('var/lib/pacman/local/atmos-desktop-1-1/desc', '');
  const stub = (name, body) => write(`stubs/${name}`, `#!/bin/bash\n${body}\n`, 0o755);
  stub('sudo', '[ "$1" = -v ] && exit 0\nexec "$@"');
  // is-active: nothing runs here.
  stub('systemctl', `[ "$1" = is-active ] && exit 3\nexec /usr/bin/systemctl --root="${root}" "$@" 2>&1`);
  stub('pacman', `echo "$*" >> "${root}/pacman.log"\ncase "$*" in "-Qqe greetd") exit 1;; *--print*) printf 'atmos-desktop\\ngreetd\\n';; "-Q "*) exit 1;; esac`);
  for (const name of ['mkinitcpio', 'lspci', 'unshare']) stub(name, 'exit 0');
  // The programs as they are, every system path in this folder; the question answered from stdin.
  const run = (name, args = [], input = '') => {
    const text = fs.readFileSync(path.join(PROGRAMS, name), 'utf8')
      .replace(/(?<![\w.$}~/])\/(etc|var\/lib|usr\/lib|usr\/share|usr\/bin\/atmos-session(?=" \]| \])|run\/systemd|sys\/module)(?=\/| )/g, `${root}/$1`)
      .replace(/<\/dev\/tty/g, '');
    write(`programs/${name}`, text, 0o755);
    const result = spawnSync('bash', [at(`programs/${name}`), ...args], { input, encoding: 'utf8', env: { PATH: `${at('stubs')}:${process.env.PATH}`, HOME: at('home'), TMPDIR: os.tmpdir() } });
    return { ...result, said: `${result.stdout}${result.stderr}` };
  };
  const systemctl = (...args) => spawnSync('systemctl', [`--root=${root}`, ...args], { encoding: 'utf8' });
  const isOn = name => systemctl('is-enabled', `${name}.service`).stdout.trim() === 'enabled';
  if (on) assert.equal(systemctl('enable', `${on}.service`).status, 0);
  return { root, at, write, read, run, isOn };
}

for (const [on, units] of [['sddm', { sddm: CLAIMS }], ['plasmalogin', { plasmalogin: CLAIMS, sddm: CLAIMS }], ['cosmic-greeter', { 'cosmic-greeter': CLAIMS }], ['one-not-made-yet', { 'one-not-made-yet': CLAIMS }], ['ly@tty2', { 'ly@': LY }]]) {
  test(`${on} is the login screen: Atmos's in its place, and ${on} back after it`, options, () => {
    const pc = computer({ units, on });
    const setup = pc.run('atmos-setup');
    assert.equal(setup.status, 0, setup.said);
    assert.deepEqual([pc.isOn('greetd'), pc.isOn(on)], [true, false], setup.said);
    assert.equal(pc.run('atmos-setup').status, 0, 'and run again');
    const remove = pc.run('atmos-remove', [], 'y\n');
    assert.equal(remove.status, 0, remove.said);
    assert.match(remove.stdout, new RegExp(`Your login screen is ${on} again`));
    assert.deepEqual([pc.isOn('greetd'), pc.isOn(on)], [false, true], remove.said);
    assert.match(pc.read('pacman.log'), /^-Rns --noconfirm atmos-desktop$/m);
  });
}

test('one installed but never switched on stays off', options, () => {
  const pc = computer({ units: { sddm: CLAIMS } });
  assert.equal(pc.run('atmos-setup').status, 0);
  const remove = pc.run('atmos-remove', [], 'y\n');
  assert.match(remove.stdout, /starts at a text console/);
  assert.deepEqual([pc.isOn('greetd'), pc.isOn('sddm')], [false, false]);
});

test('each file as it was after removing; one you changed since, kept when setup runs again', options, () => {
  const pc = computer({ units: { sddm: CLAIMS }, on: 'sddm' });
  assert.equal(pc.run('atmos-setup').status, 0);
  const ours = pc.read('etc/greetd/config.toml');
  assert.match(ours, /set up by atmos-setup/);
  const quiet = pc.run('atmos-setup');
  assert.ok(!fs.existsSync(pc.at('etc/greetd/config.toml.atmos-edited')) && !/had changes/.test(quiet.said), 'nothing changed: nothing kept, nothing said');
  for (const edit of ['one', 'two']) {
    pc.write('etc/greetd/config.toml', `${ours}\n# my own line ${edit}\n`);
    const again = pc.run('atmos-setup');
    assert.match(again.said, /config\.toml had changes: they're kept in .*config\.toml\.atmos-edited/);
    assert.equal(pc.read('etc/greetd/config.toml'), ours);
    assert.match(pc.read('etc/greetd/config.toml.atmos-edited'), new RegExp(`my own line ${edit}`));
  }
  assert.match(pc.read('etc/greetd/config.toml.atmos-edited.~1~'), /my own line one/, 'the one before too');
  // Atmos's own from an older Atmos isn't taken for yours.
  pc.write('etc/plymouth/plymouthd.conf', '# an older Atmos wrote this\n');
  const sum = require('crypto').createHash('sha256').update(pc.read('etc/plymouth/plymouthd.conf')).digest('hex');
  pc.write('var/lib/atmos/written', `${sum}  ${pc.at('etc/plymouth/plymouthd.conf')}\n`);
  assert.equal(pc.run('atmos-setup').status, 0);
  assert.ok(!fs.existsSync(pc.at('etc/plymouth/plymouthd.conf.atmos-edited')));

  assert.equal(pc.run('atmos-remove', [], 'y\n').status, 0);
  assert.equal(pc.read('etc/greetd/config.toml'), '# as greetd ships it\n');
  assert.equal(pc.read('etc/pam.d/greetd'), 'auth include system-login\n');
  assert.equal(pc.read('etc/plymouth/plymouthd.conf'), '# as Plymouth ships it\n');
  assert.equal(pc.read('etc/mkinitcpio.conf.d/atmos-splash.conf'), null);
  assert.match(pc.read('etc/greetd/config.toml.atmos-edited'), /my own line two/, 'yours stays');
  assert.equal(pc.read('var/lib/atmos/written'), null);
});

test('asked first, with the packages that go; no, or --dry-run, changes nothing', options, () => {
  const pc = computer({ units: { sddm: CLAIMS }, on: 'sddm' });
  assert.equal(pc.run('atmos-setup').status, 0);
  for (const [args, input] of [[[], 'n\n'], [[], ''], [['--dry-run'], '']]) {
    const { stdout, status } = pc.run('atmos-remove', args, input);
    assert.equal(status, 0);
    assert.match(stdout, /2 in all:\n +atmos-desktop greetd/);
    assert.ok(pc.isOn('greetd') && !pc.isOn('sddm'));
    assert.ok(!/-Rns/.test(pc.read('pacman.log')));
  }
});
