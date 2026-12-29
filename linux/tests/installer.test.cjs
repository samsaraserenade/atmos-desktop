'use strict';
/**
 * ../install.sh, the release's installer: its demonstration runs through
 * every stage with no terminal, no network and no sudo, and changes nothing.
 * (The real install needs a fresh Arch and a password: tried by hand.)
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '..', '..', 'install.sh');
const run = (...args) => spawnSync('bash', [script, ...args], { encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: '/nonexistent' } });

test('the demonstration reaches Done, plain, with the recommended answers', () => {
  const out = run('--demo', '--yes', '--plain');
  assert.strictEqual(out.status, 0, out.stderr);
  for (const text of ['A T M O S', 'This computer is ready for Atmos.', "Atmos's lock screen", 'Install Firefox',
    'It never touches disks, partitions, the bootloader or your files.', 'Atmos is installed.', 'nothing was changed']) {
    assert.ok(out.stdout.includes(text), `says "${text}"`);
  }
  assert.ok(!out.stdout.includes('\x1b'), 'no escape codes when plain');
  assert.strictEqual(out.stderr, '');
  // Atmos brings its own compositor: no Hyprland from Arch to check, nothing built for it, no plain Hyprland session.
  assert.ok(out.stdout.includes("Atmos's own compositor"), 'says what comes with it');
  assert.ok(!/Hyprland|title bars built|atmos-bars/.test(out.stdout), out.stdout.match(/.*(Hyprland|title bars built|atmos-bars).*/)?.[0]);
});

test('the answers given as options are the ones planned', () => {
  const out = run('--demo', '--yes', '--plain', '--login-screen', '--browser', 'none');
  assert.strictEqual(out.status, 0, out.stderr);
  assert.ok(out.stdout.includes('starting on the login screen'));
  assert.ok(!out.stdout.includes('Install Firefox'));
});

test('on a terminal with room it is one screen, and what was in the terminal is there again after', t => {
  if (spawnSync('sh', ['-c', 'command -v script']).status !== 0) return t.skip('needs script');
  const out = spawnSync('script', ['-qec', `stty rows 24 cols 80; bash '${script}' --demo`, '/dev/null'],
    { input: 'q', encoding: 'utf8', timeout: 60000, env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', LC_ALL: 'C.UTF-8' } });
  assert.strictEqual(out.status, 0, out.stdout.slice(-400));
  const [before, screen, after] = out.stdout.split(/\x1b\[\?1049[hl]/);
  assert.ok(!before.includes('A T M O S') && screen.includes('A T M O S'), 'on a screen of its own');
  assert.match(after, /Left\. Nothing was changed\./);
});

test('an option it does not know stops it, and --help says how', () => {
  assert.strictEqual(run('--nonsense').status, 2);
  assert.strictEqual(run('--browser', 'netscape').status, 2);
  const help = run('--help');
  assert.strictEqual(help.status, 0);
  assert.ok(help.stdout.includes('--dry-run'));
});

test('every line fits an 80-column console', () => {
  const out = spawnSync('bash', [script, '--demo', '--yes', '--plain'], { encoding: 'utf8', timeout: 60000, env: { ...process.env, COLUMNS: '80', TERM: 'linux' } });
  const long = out.stdout.split('\n').filter(line => line.length > 80);
  assert.deepStrictEqual(long, []);
});

test('a sound card that needs its own firmware is given it, in pacman\'s one step; no other, nor one that has it', () => {
  const text = fs.readFileSync(script, 'utf8');
  const look = /^  checking "Sound"\n([\s\S]*?^  fi)$/m.exec(text)[1];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-sound-'));
  try {
    fs.mkdirSync(path.join(dir, 'snd_sof'));
    const said = (modules, installed) => spawnSync('bash', ['-uc', `result() { echo "$1: $3"; }\npacman() { for p in ${installed} -; do [ "$p" = "$2" ] && return 0; done; return 1; }\nSOUND_FIRMWARE=\n${look.replace('/sys/module/', `${modules}/`)}\necho "[$SOUND_FIRMWARE]"`], { encoding: 'utf8' }).stdout.trim().split('\n');
    assert.deepStrictEqual(said(dir, ''), ['ok: PipeWire comes with Atmos, and firmware for this sound card', '[sof-firmware]']);
    assert.deepStrictEqual(said(dir, 'pipewire sof-firmware'), ['ok: PipeWire', '[]']);
    assert.deepStrictEqual(said('/nonexistent', ''), ['ok: PipeWire comes with Atmos', '[]']);
    assert.strictEqual(said(dir, 'pulseaudio')[0], 'bad: PulseAudio is installed');
    assert.match(text, /-Syu --noconfirm atmos-install\/atmos-desktop \$SOUND_FIRMWARE;/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an update leaves a login screen that isn\'t Atmos\'s alone, and sets up nothing; a new install, one cut short, or one asked for, sets it up', () => {
  const text = fs.readFileSync(script, 'utf8');
  const look = /^  checking "Login screen"\n([\s\S]*?)^  checking "Sandbox"/m.exec(text)[1];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-greets-'));
  try {
    const atmos = '# greetd, set up by atmos-setup: tuigreet asks who you are and remembers the\n';
    const said = ({ here = true, dm = '', greetd = null, on = greetd !== null, due = false, boot = '' }) => {
      const config = path.join(dir, 'config.toml'), link = path.join(dir, 'display-manager.service'), waits = path.join(dir, 'setup-due');
      for (const file of [config, link, waits]) fs.rmSync(file, { force: true });
      if (greetd !== null) fs.writeFileSync(config, greetd);
      if (dm) fs.symlinkSync(`/usr/lib/systemd/system/${dm}.service`, link);
      if (due) fs.writeFileSync(waits, '');
      const part = look.replaceAll('/etc/greetd/config.toml', config).replaceAll('/etc/systemd/system/display-manager.service', link).replaceAll('/etc/systemd/system/multi-user', `${dir}/multi-user`);
      const result = spawnSync('bash', ['-uc', `result() { echo "$3"; }\npacman() { ${here ? 'echo "atmos-desktop 2.0.27-1"' : 'return 1'}; }\nsystemctl() { ${on ? 'true' : 'false'}; }\nOLD_DM= UPDATING= KEEP=0 BOOT=${boot} SETUP_DUE=${waits}\n${part}\necho "$KEEP"`], { encoding: 'utf8' });
      assert.strictEqual(result.stderr, '');
      return result.stdout.trim().split('\n');
    };
    assert.deepStrictEqual(said({ dm: 'gdm' }), ['yours, gdm: it stays', '1'], 'the package alone, beside GNOME (issue #10)');
    assert.deepStrictEqual(said({ dm: 'sddm', greetd: atmos, on: false }), ['yours, sddm: it stays', '1'], 'gone back to their own since');
    assert.deepStrictEqual(said({ greetd: '[terminal]\nvt = 1\n' }), ['yours: it stays', '1'], 'a greetd of their own');
    assert.deepStrictEqual(said({}), ['yours: it stays', '1'], 'none: the console, on purpose');
    assert.deepStrictEqual(said({ greetd: atmos }), ['Atmos\'s, already', '0'], 'Atmos\'s: kept up to date');
    assert.deepStrictEqual(said({ here: false, dm: 'gdm' }), ['Atmos\'s, in place of gdm (kept, switched off)', '0'], 'a new install');
    assert.deepStrictEqual(said({ here: false }), ['comes with Atmos', '0']);
    assert.strictEqual(said({ dm: 'gdm', due: true })[1], '0', 'an install cut short is finished');
    assert.strictEqual(said({ dm: 'gdm', boot: 'lock' })[1], '0', 'asked for');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  // Written before pacman begins, gone only as setup ends.
  assert.match(text, /\[ "\$KEEP" = 1 \] \|\| : >"\$SETUP_DUE"\n  step "Updating Arch with Atmos"/);
  assert.match(text, /\[ "\$KEEP" = 1 \] \|\| step "Setting up the desktop"/);
  const setup = fs.readFileSync(path.join(__dirname, '..', 'programs', 'atmos-setup'), 'utf8');
  assert.ok(setup.indexOf('rm -f "$HOME/.local/state/atmos/setup-due"') > setup.indexOf('── 5. The boot splash'));
});

test('another program called atmos: said before anything is changed, with how to remove it; Atmos\'s own, or none, says nothing', () => {
  const text = fs.readFileSync(script, 'utf8');
  const look = /^  checking "Name"\n([\s\S]*?^  fi)$/m.exec(text)[1];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-name-'));
  try {
    const bin = path.join(dir, 'atmos');
    const said = (there, owner, found = '') => {
      fs.rmSync(bin, { force: true });
      if (there) fs.writeFileSync(bin, '');
      return spawnSync('bash', ['-uc', `result() { echo "$1: $4"; }\npacman() { ${owner ? `echo ${owner}` : 'return 1'}; }\ncommand() { [ -n "${found}" ] && echo "${found}"; }\n${look.replaceAll('[ -e /usr/bin/atmos ]', `[ -e ${bin} ]`)}`], { encoding: 'utf8' }).stdout.trim();
    };
    assert.match(said(true, 'omarchy-atmos'), /^bad: The package omarchy-atmos .* sudo pacman -R omarchy-atmos\./);
    assert.match(said(true, ''), /^bad: .*sudo rm \/usr\/bin\/atmos/);
    assert.match(said(false, '', '/home/me/.local/bin/atmos'), /^warn: \/home\/me\/\.local\/bin\/atmos is another program/);
    assert.strictEqual(said(true, 'atmos-desktop', '/usr/bin/atmos'), '');
    assert.strictEqual(said(false, ''), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a download is installed only if Atmos signed its checksum: no list, no signature, another key or another file stops it', () => {
  const text = fs.readFileSync(script, 'utf8');
  const verify = /^verify\(\) \{[\s\S]*?^\}/m.exec(text)[0];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-verify-'));
  try {
    fs.writeFileSync(path.join(dir, 'p'), 'the package');
    const sum = crypto.createHash('sha256').update('the package').digest('hex');
    const atmos = crypto.generateKeyPairSync('ed25519');
    const other = crypto.generateKeyPairSync('ed25519');
    const RELEASE_KEY = atmos.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    // `here` is the version installed, `release` the one asked for.
    const check = ({ here = '', release = 'desktop-latest' } = {}) => spawnSync('bash', ['-c', `${verify}\npacman() { [ -n "$HERE" ] && echo "atmos-desktop $HERE"; }\nverify "$1/p"`, 'bash', dir],
      { env: { ...process.env, HERE: here, RELEASE: release, OLDEST: '2.0.25', LOG: '/dev/null', PACKAGE_FILE: 'p', RELEASE_KEY, BASE: `file://${dir}` }, timeout: 60000 }).status;
    const named = (hash, version = '2.0.25-1') => `${hash}  atmos-desktop-${version}-x86_64.pkg.tar.zst\n${hash}  p\n`;
    const sums = (line, key = atmos.privateKey) => {
      fs.writeFileSync(path.join(dir, 'SHA256SUMS'), line);
      fs.writeFileSync(path.join(dir, 'SHA256SUMS.sig'), crypto.sign(null, Buffer.from(line), key));
    };
    assert.strictEqual(check(), 2, 'no SHA256SUMS');
    sums(named(sum)); assert.strictEqual(check(), 0);
    assert.strictEqual(check({ here: '2.0.25-1' }), 0, 'the same again');
    assert.strictEqual(check({ here: '2.0.26-1' }), 4, 'older than the one here');
    assert.strictEqual(check({ release: 'v2.0.25' }), 0);
    assert.strictEqual(check({ release: 'v2.0.26' }), 4, 'not the release asked for');
    sums(named(sum, '2.0.9-1')); assert.strictEqual(check(), 4, 'older than any signed release');
    assert.strictEqual(check({ release: 'v2.0.9' }), 0, 'an older one, asked for');
    sums(`${sum}  p\n`); assert.strictEqual(check(), 2, 'no version signed');
    sums(`${sum}  another\n`); assert.strictEqual(check(), 2, 'not in it');
    sums(named('0'.repeat(64))); assert.strictEqual(check(), 1, 'another file');
    sums(named(sum), other.privateKey); assert.strictEqual(check(), 3, 'another key');
    sums(named('0'.repeat(64))); fs.writeFileSync(path.join(dir, 'SHA256SUMS'), named(sum));
    assert.strictEqual(check(), 3, 'the list changed after it was signed');
    fs.rmSync(path.join(dir, 'SHA256SUMS.sig')); assert.strictEqual(check(), 2, 'no signature');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  const { keys } = JSON.parse(fs.readFileSync(path.join(__dirname, '../../core/trusted-keys.json'), 'utf8'));
  const key = /^RELEASE_KEY=(\S+)$/m.exec(text)[1];
  assert.ok(keys.some(entry => entry.release && !entry.revoked && entry.publicKey === key), "the installer's key is the one Atmos trusts");
  const unchecked = /elif \[ "\$checked" = 2 \]; then([\s\S]*?)\n    else/.exec(text)[1];
  assert.match(unchecked, /^\s*stop "/);
  assert.match(/^stop\(\) \{.*$/m.exec(text)[0], /exit 1; \}$/);
});

test('Arch and Atmos are updated in one step: a library Arch moved on, which the Atmos here holds back, goes with the Atmos built for it', t => {
  const has = name => spawnSync('sh', ['-c', `command -v ${name}`]).status === 0;
  if (!['pacman', 'repo-add', 'bsdtar', 'unshare'].every(has) || spawnSync('unshare', ['-r', 'true']).status !== 0) return t.skip('needs pacman and user namespaces');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-together-'));
  try {
    const made = (name, version, lines = []) => {
      const at = fs.mkdtempSync(path.join(dir, 'pkg-'));
      fs.writeFileSync(path.join(at, '.PKGINFO'), [`pkgname = ${name}`, `pkgbase = ${name}`, `pkgver = ${version}`, 'pkgdesc = x', 'url = x', 'builddate = 1', 'packager = x', 'size = 1', 'arch = any', ...lines, ''].join('\n'));
      const file = path.join(dir, `${name}-${version}-any.pkg.tar.zst`);
      assert.strictEqual(spawnSync('bsdtar', ['--zstd', '-cf', file, '.PKGINFO'], { cwd: at }).status, 0);
      return file;
    };
    const lib = version => made('lib', `${version}-1`, [`provides = libx.so=${version}-64`]);
    const atmos = (version, needs) => made('atmos-desktop', `${version}-1`, [`depend = libx.so=${needs}-64`]);
    const old = [lib(1), atmos('1.0', 1)];
    const arch = path.join(dir, 'arch');
    fs.mkdirSync(arch);
    const next = lib(2);
    fs.copyFileSync(next, path.join(arch, path.basename(next)));
    assert.strictEqual(spawnSync('repo-add', ['-q', path.join(arch, 'arch.db.tar.gz'), path.join(arch, path.basename(next))]).status, 0);
    for (const where of ['root', 'db', 'cache', 'work']) fs.mkdirSync(path.join(dir, where));
    const conf = path.join(dir, 'pacman.conf');
    fs.writeFileSync(conf, `[options]\nArchitecture = auto\nSigLevel = Optional TrustAll\nLocalFileSigLevel = Optional TrustAll\n[arch]\nServer = file://${arch}\n`);
    const together = /^together\(\) \{[\s\S]*?^\}/m.exec(fs.readFileSync(script, 'utf8'))[0].replaceAll('/etc/pacman.conf', conf).replaceAll('/var/lib/pacman', path.join(dir, 'db'));
    const bash = line => spawnSync('bash', ['-c', `sudo() { if [ "$1" = pacman ]; then shift; unshare -r pacman --root "$D/root" --dbpath "$D/db" --cachedir "$D/cache" --logfile /dev/null --disable-sandbox "$@"; else "$@"; fi; }
WORK=$D/work PACKAGE_FILE=atmos-desktop-x86_64.pkg.tar.zst
${together}
${line}`], { encoding: 'utf8', timeout: 60000, env: { ...process.env, LC_ALL: 'C', D: dir } });
    const here = () => bash('sudo pacman -Q').stdout.trim().split('\n').sort().join(', ');
    const first = bash(`sudo pacman --config "${conf}" -U --noconfirm ${old.join(' ')}`);
    assert.strictEqual(first.status, 0, first.stderr);
    assert.notStrictEqual(bash(`sudo pacman --config "${conf}" -Syu --noconfirm`).status, 0, 'by itself Arch\'s update is refused');
    // An Atmos that isn't built for the new library either: refused, and nothing changed.
    assert.notStrictEqual(bash(`together ${atmos('1.5', 1)}`).status, 0);
    assert.strictEqual(here(), 'atmos-desktop 1.0-1, lib 1-1');
    const done = bash(`together ${atmos('2.0', 2)}`);
    assert.strictEqual(done.status, 0, done.stdout + done.stderr);
    assert.strictEqual(here(), 'atmos-desktop 2.0-1, lib 2-1');
    assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'db', 'sync')).filter(name => name.startsWith('atmos-install')), [], 'its own list gone again');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the long step says where pacman has got to', () => {
  const source = fs.readFileSync(script, 'utf8').match(/^moving\(\) \{[\s\S]*?^\}/m)[0];
  const at = log => spawnSync('bash', ['-c', `${source}\nLOG=$(mktemp); printf '%s' "$0" >"$LOG"; moving 1; rm "$LOG"`, log], { encoding: 'utf8' });
  const begun = ' core downloading...\nPackages (12) a-1  b-1  c-1\n';
  assert.deepEqual([at(' core downloading...\n').stdout, at(begun).stdout], ['', '']);
  assert.equal(at(`${begun} a-1-any downloading...\n b-1-any downloading...\n`).stdout, ': 2 of 12, downloading');
  const last = at(`${begun} a-1-any downloading...\ninstalling a...\nupgrading mesa...\n`);
  assert.deepEqual([last.stdout, last.stderr], [': 2 of 12, mesa', '']);
});

test('the terminal closed: before anything is changed it leaves; once pacman is at work the step is finished, and what follows runs', t => {
  if (spawnSync('sh', ['-c', 'command -v python3']).status !== 0) return t.skip('needs python3, for a terminal to close');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-hangup-'));
  try {
    const text = fs.readFileSync(script, 'utf8');
    const part = pattern => pattern.exec(text)[0];
    const run = changing => {
      const at = fs.mkdtempSync(path.join(dir, 'run-'));
      // The step's own command dies of a hangup, as pacman does, whatever it was started with.
      fs.writeFileSync(path.join(at, 'work.py'), `import signal, time, sys\nsignal.signal(signal.SIGHUP, lambda *a: sys.exit(9))\nopen('${at}/began', 'w').close()\ntime.sleep(1)\nopen('${at}/done', 'w').close()\n`);
      fs.writeFileSync(path.join(at, 'part.sh'), `set -uo pipefail
PLAIN=0 YES=0 SCREEN=0 COLS=76 IN= WIPE= C_ACCENT= C_RESET= C_DIM= C_OK= C_BAD= G_OK=+ G_BAD=x SPIN=(1 2) DOWNLOADING= STEP= LOG=${at}/log
: >"$LOG"; pad() { printf %s "$1"; }; clock() { :; }; moving() { :; }; nap() { sleep "$1"; }
${part(/^CHANGING=0[\s\S]*?^trap hung HUP$/m)}
${part(/^step\(\) \{[\s\S]*?^\}/m)}
CHANGING=${changing}
step Doing Done python3 ${at}/work.py && echo "$YES" >${at}/after
`);
      fs.writeFileSync(path.join(at, 'term.py'), `import os, pty, time\npid, fd = pty.fork()\nif pid == 0: os.execvp('bash', ['bash', '${at}/part.sh'])\nwhile not os.path.exists('${at}/began'): time.sleep(.02)\nos.close(fd); time.sleep(2)\n`);
      assert.strictEqual(spawnSync('python3', [path.join(at, 'term.py')], { timeout: 20000 }).status, 0);
      return { done: fs.existsSync(path.join(at, 'done')), after: fs.existsSync(path.join(at, 'after')) && fs.readFileSync(path.join(at, 'after'), 'utf8').trim() };
    };
    assert.deepStrictEqual(run(1), { done: true, after: '1' }, 'finished, and nothing asked after');
    assert.strictEqual(run(0).after, false, 'nothing begun: left');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
