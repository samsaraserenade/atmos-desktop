'use strict';
// linux/portal/atmos-portal (the file chooser's portal backend) on a private session bus
// (dbus-run-session), against a stand-in for Atmos's picker socket: what the portal
// asks becomes Atmos's request, Atmos's answer the portal's; with no Atmos there, the
// request goes on to GTK's backend (none on this bus: an error, said as response 2).
// Needs dbus-run-session and python3 with GObject introspection (Arch: python-gobject).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const HELPER = path.join(__dirname, '..', 'portal', 'atmos-portal');
const has = command => { try { execFileSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' }); return true; } catch { return false; } };
const hasGi = () => { try { execFileSync('python3', ['-I', '-c', 'import gi; gi.require_version("Gio", "2.0")'], { stdio: 'ignore' }); return true; } catch { return false; } };
const options = { skip: !(has('dbus-run-session') && hasGi()) && 'needs dbus-run-session and python3 with gi' };

/** A stand-in for Atmos: the requests it was sent, each answered by `reply(request)`. */
async function standIn(runtime, reply) {
  fs.mkdirSync(path.join(runtime, 'atmos'), { recursive: true, mode: 0o700 });
  const asked = [];
  const server = net.createServer(socket => {
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      data += chunk;
      if (!data.includes('\n')) return;
      const request = JSON.parse(data.split('\n')[0]);
      asked.push(request);
      socket.end(`${JSON.stringify(reply(request))}\n`);
    });
  });
  await new Promise(resolve => server.listen(path.join(runtime, 'atmos', 'picker.sock'), resolve));
  return { asked, close: () => server.close() };
}

// A bus of its own with no services to start (so GTK's backend can't be: and never on your display).
function busConfig(runtime) {
  const services = path.join(runtime, 'no-services');
  fs.mkdirSync(services, { recursive: true });
  const file = path.join(runtime, 'bus.conf');
  fs.writeFileSync(file, `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:dir=${runtime}</listen><servicedir>${services}</servicedir>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/></policy></busconfig>`);
  return file;
}

// The portal's side: a Python client making the call with real GVariants (gdbus's text form
// garbled a bytestring inside a variant, 12 Oct), printing the reply as gdbus would.
const CLIENT = `
import json, sys
from gi.repository import Gio, GLib
method, handle, app, parent, title, options, own = json.loads(sys.argv[1])
def value(kind, raw):
    if kind == 'ay': return GLib.Variant.new_bytestring(raw.encode())
    if kind == 'aay': return GLib.Variant('aay', [list(item.encode() + b'\\0') for item in raw])
    if kind == 'a(sa(us))': return GLib.Variant(kind, [(name, [tuple(p) for p in patterns]) for name, patterns in raw])
    return GLib.Variant(kind, raw)
params = GLib.Variant('(osssa{sv})', (handle, app, parent, title, {key: value(kind, raw) for key, (kind, raw) in options.items()}))
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
# The portal's name, as xdg-desktop-portal has it (the backend answers only its owner).
if own:
    bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'RequestName', GLib.Variant('(su)', ('org.freedesktop.portal.Desktop', 4)), None, 0, -1, None)
for _ in range(50):
    owner = bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', GLib.Variant('(s)', ('org.freedesktop.impl.portal.desktop.atmos',)), None, 0, -1, None)
    if owner.unpack()[0]: break
    GLib.usleep(100000)
reply = bus.call_sync('org.freedesktop.impl.portal.desktop.atmos', '/org/freedesktop/portal/desktop', 'org.freedesktop.impl.portal.FileChooser', method, params, None, 0, 10000, None)
print(reply.print_(True))
`;

/** One call to the helper, as the portal makes it, on a private bus: the reply, printed. */
function call(runtime, method, [handle, app, parent, title, options], { asPortal = true } = {}) {
  const client = path.join(runtime, 'client.py');
  fs.writeFileSync(client, CLIENT);
  const quote = value => `'${value.replace(/'/g, `'\\''`)}'`;
  const script = `python3 -I ${quote(HELPER)} & helper=$!; python3 -I ${quote(client)} ${quote(JSON.stringify([method, handle, app, parent, title, options, asPortal]))}; status=$?; kill $helper; exit $status`;
  return new Promise((resolve, reject) => {
    // Nothing of your session: no display, no bus but this one.
    const env = { ...process.env, XDG_RUNTIME_DIR: runtime, HOME: runtime };
    for (const name of ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'HYPRLAND_INSTANCE_SIGNATURE']) delete env[name];
    execFile('dbus-run-session', [`--config-file=${busConfig(runtime)}`, '--', 'sh', '-c', script], { env, timeout: 20000 }, (error, stdout, stderr) => {
      if (error) reject(Object.assign(error, { stderr })); else resolve(stdout.trim());
    });
  });
}

test('open: the portal\'s request as Atmos\'s, its answer as the portal\'s (the URIs, the filter chosen)', options, async () => {
  const runtime = tempDir(path.join(os.tmpdir(), 'atmos-portal-'));
  const atmos = await standIn(runtime, () => ({ response: 0, uris: ['file:///home/me/b.png'], filter: 0 }));
  try {
    const reply = await call(runtime, 'OpenFile', [
      '/org/freedesktop/portal/desktop/request/1_1/t1', 'org.example.Viewer', '', 'Choose a picture',
      { multiple: ['b', true], accept_label: ['s', '_Open'], filters: ['a(sa(us))', [['Images', [[0, '*.png'], [1, 'image/jpeg']]]]], current_folder: ['ay', '/home/me/Pictures'] },
    ]);
    assert.deepEqual(atmos.asked, [{
      kind: 'open', app: 'org.example.Viewer', title: 'Choose a picture', multiple: true, directory: false,
      filters: [{ name: 'Images', globs: ['*.png'], mimes: ['image/jpeg'] }], acceptLabel: 'Open', currentFolder: '/home/me/Pictures',
    }]);
    assert.match(reply, /^\(uint32 0, \{.*'uris': <\['file:\/\/\/home\/me\/b\.png'\]>/);
    assert.match(reply, /'current_filter': <\('Images', \[\(uint32 0, '\*\.png'\), \(1, 'image\/jpeg'\)\]\)>/);
  } finally { atmos.close(); }
});

test('thousands of files chosen: every one reaches the app', options, async () => {
  const runtime = tempDir(path.join(os.tmpdir(), 'atmos-portal-'));
  const uris = Array.from({ length: 4000 }, (_, index) => `file:///home/me/Pictures/A long folder name, as folders are/IMG_${String(index).padStart(5, '0')}.jpg`.replaceAll(' ', '%20'));
  const atmos = await standIn(runtime, () => ({ response: 0, uris }));
  try {
    const reply = await call(runtime, 'OpenFile', ['/org/freedesktop/portal/desktop/request/1_1/t1', 'org.example.Viewer', '', 'Choose', { multiple: ['b', true] }]);
    assert.match(reply, /^\(uint32 0/);
    assert.equal(reply.match(/IMG_\d{5}\.jpg/g)?.length, 4000);
  } finally { atmos.close(); }
});

test('save: the name and folder asked; save-files: its names; cancelled: response 1', options, async () => {
  const runtime = tempDir(path.join(os.tmpdir(), 'atmos-portal-'));
  const atmos = await standIn(runtime, request => (request.kind === 'save' ? { response: 0, uris: ['file:///home/me/report.pdf'] } : { response: 1 }));
  try {
    const saved = await call(runtime, 'SaveFile', ['/org/freedesktop/portal/desktop/request/1_1/t2', 'org.example.Writer', '', 'Save as', { current_name: ['s', 'report.pdf'], current_folder: ['ay', '/home/me/Documents'] }]);
    assert.match(saved, /^\(uint32 0, \{.*'uris': <\['file:\/\/\/home\/me\/report\.pdf'\]>/);
    assert.match(saved, /'writable': <true>/);
    const cancelled = await call(runtime, 'SaveFiles', ['/org/freedesktop/portal/desktop/request/1_1/t3', 'org.example.Writer', '', 'Save files', { files: ['aay', ['a.txt', 'b.txt']] }]);
    assert.equal(cancelled, '(uint32 1, @a{sv} {})');
    assert.deepEqual(atmos.asked.map(request => [request.kind, request.currentName || null, request.currentFolder || null, request.files || null]), [
      ['save', 'report.pdf', '/home/me/Documents', null],
      ['save-files', null, null, ['a.txt', 'b.txt']],
    ]);
  } finally { atmos.close(); }
});

test('no Atmos, or Atmos turning it down: the request goes on to GTK\'s backend (none on this bus: response 2)', options, async () => {
  const runtime = tempDir(path.join(os.tmpdir(), 'atmos-portal-'));
  assert.equal(await call(runtime, 'OpenFile', ['/org/freedesktop/portal/desktop/request/1_1/t4', 'app', '', 'Open', {}]), '(uint32 2, @a{sv} {})');
  const atmos = await standIn(runtime, () => ({ response: 2, error: 'EINVAL' }));
  try {
    assert.equal(await call(runtime, 'OpenFile', ['/org/freedesktop/portal/desktop/request/1_1/t5', 'app', '', 'Open', {}]), '(uint32 2, @a{sv} {})');
    assert.equal(atmos.asked.length, 1);
  } finally { atmos.close(); }
});

// The helper's own parts, without D-Bus: loaded as a module beside a stand-in for gi (no
// GObject needed: a GLib.Variant that keeps what it was given), so these run wherever python3 does.
const STUB_GI = {
  '__init__.py': 'def require_version(*args):\n    pass\n',
  'repository/__init__.py': [
    'class Variant:',
    '    def __init__(self, kind, value):',
    '        self.kind, self.value = kind, value',
    'class GLib:',
    '    Variant = Variant',
    'class Gio:',
    '    pass',
  ].join('\n'),
};
const PARTS = `
import importlib.machinery, importlib.util, json, sys
stubs, helper, path = sys.argv[1:4]
sys.path.insert(0, stubs)
loader = importlib.machinery.SourceFileLoader('atmos_portal', helper)
portal = importlib.util.module_from_spec(importlib.util.spec_from_loader('atmos_portal', loader))
loader.exec_module(portal)
out = {}
request = {'kind': 'open', 'title': 'Open'}
# Closed before it was asked: Atmos never asked.
asked = portal.Asked('/r/1')
asked.close()
out['closed first'] = portal.ask_atmos(asked, request, path)
# Closed while it connected (Close came before there was a socket to shut): nothing sent either.
class ClosedAsItConnects(portal.Asked):
    def __setattr__(self, name, value):
        if name == 'sock' and value is not None:
            object.__setattr__(self, 'closed', True)
        object.__setattr__(self, name, value)
out['closed connecting'] = portal.ask_atmos(ClosedAsItConnects('/r/2'), request, path)
# Open: asked, and its answer.
out['open'] = portal.ask_atmos(portal.Asked('/r/3'), request, path)
# Atmos's filter index, in the list the helper sent: that filter given back as the app's own.
sent = {'kind': 'open', 'filters': [{'name': n, 'globs': ['*.' + n], 'mimes': []} for n in ('a', 'b', 'c')]}
for index in (2, 3, True, None):
    results = portal.results_of({'response': 0, 'uris': ['file:///x'], 'filter': index}, sent)[1]
    out['filter %r' % (index,)] = results['current_filter'].value if 'current_filter' in results else None
print(json.dumps(out))
`;
const hasPython = { skip: !has('python3') && 'needs python3' };

test('Request.Close before Atmos is asked: nothing sent, no chooser (cancelled); Atmos\'s filter index is the app\'s own', hasPython, async () => {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-portal-'));
  const stubs = path.join(runtime, 'stubs');
  for (const [file, text] of Object.entries(STUB_GI)) {
    fs.mkdirSync(path.dirname(path.join(stubs, 'gi', file)), { recursive: true });
    fs.writeFileSync(path.join(stubs, 'gi', file), text);
  }
  fs.writeFileSync(path.join(runtime, 'parts.py'), PARTS);
  const atmos = await standIn(runtime, () => ({ response: 0, uris: ['file:///home/me/a.txt'] }));
  try {
    const stdout = await new Promise((resolve, reject) => execFile('python3', ['-I', path.join(runtime, 'parts.py'), stubs, HELPER, path.join(runtime, 'atmos', 'picker.sock')], { timeout: 10000 },
      (error, out, stderr) => (error ? reject(Object.assign(error, { stderr })) : resolve(out))));
    const out = JSON.parse(stdout);
    assert.deepEqual(out['closed first'], { response: 1 });
    assert.deepEqual(out['closed connecting'], { response: 1 });
    assert.deepEqual(out.open, { response: 0, uris: ['file:///home/me/a.txt'] });
    assert.equal(atmos.asked.length, 1, 'only the open one reached Atmos');
    assert.deepEqual(out['filter 2'], ['c', [[0, '*.c']]]);
    assert.equal(out['filter 3'], null, 'past the end: none');
    assert.equal(out['filter True'], null, 'not a number: none');
    assert.equal(out['filter None'], null);
  } finally {
    atmos.close();
    fs.rmSync(runtime, { recursive: true, force: true });
  }
});

test('only the desktop portal may ask: another program on the session bus is refused, and Atmos never asked', options, async () => {
  const runtime = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-portal-')));
  const atmos = await standIn(runtime, () => ({ uris: ['file:///home/me/secret.txt'] }));
  try {
    await assert.rejects(call(runtime, 'OpenFile', ['/org/freedesktop/portal/desktop/request/1_1/t1', 'evil.app', '', 'Open', {}], { asPortal: false }),
      error => /AccessDenied/.test(error.stderr));
    assert.deepEqual(atmos.asked, []);
  } finally {
    atmos.close();
    fs.rmSync(runtime, { recursive: true, force: true });
  }
});

test('nothing asked for a while: gone, D-Bus starting it again for the next; never while a chooser is open', options, async () => {
  const runtime = tempDir(path.join(os.tmpdir(), 'atmos-portal-'));
  const config = busConfig(runtime);
  fs.writeFileSync(path.join(runtime, 'no-services', 'atmos.service'), `[D-BUS Service]\nName=org.freedesktop.impl.portal.desktop.atmos\nExec=${path.join(runtime, 'helper.sh')}\n`);
  fs.writeFileSync(path.join(runtime, 'helper.sh'), `#!/bin/sh\necho start >>"${runtime}/starts"\npython3 -I "${HELPER}"\necho end >>"${runtime}/starts"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(runtime, 'client.py'), CLIENT.replace('range(50)', 'range(0)'));
  fs.mkdirSync(path.join(runtime, 'atmos'), { recursive: true });
  // The first chooser stays open 3 s, longer than the 1 s it rests here.
  let slow = true;
  const server = net.createServer(socket => socket.once('data', () => { setTimeout(() => socket.end('{"response":0,"uris":["file:///a"]}\n'), slow ? 3000 : 0); slow = false; }));
  await new Promise(resolve => server.listen(path.join(runtime, 'atmos', 'picker.sock'), resolve));
  const ask = n => `python3 -I "${runtime}/client.py" '${JSON.stringify(['OpenFile', `/org/freedesktop/portal/desktop/request/1_1/i${n}`, 'a', '', 'Open', {}, true])}'`;
  const env = { ...process.env, XDG_RUNTIME_DIR: runtime, HOME: runtime, ATMOS_PORTAL_IDLE_SECONDS: '1' };
  for (const name of ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS']) delete env[name];
  try {
    const said = await new Promise((resolve, reject) => execFile('dbus-run-session', [`--config-file=${config}`, '--', 'sh', '-c', `${ask(1)}; sleep 3; ${ask(2)}`], { env, timeout: 20000 }, (error, stdout, stderr) => (error ? reject(Object.assign(error, { stderr })) : resolve(stdout))));
    assert.equal((said.match(/file:\/\/\/a/g) || []).length, 2, said);
    assert.deepEqual(fs.readFileSync(path.join(runtime, 'starts'), 'utf8').trim().split('\n').slice(0, 3), ['start', 'end', 'start']);
  } finally { server.close(); }
});
