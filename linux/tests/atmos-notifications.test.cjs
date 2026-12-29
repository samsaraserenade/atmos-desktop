'use strict';
// linux/programs/atmos-notifications on a private session bus (dbus-run-session): what an app sends,
// what it's told back, and the name left to a program that has it already.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFile, execFileSync } = require('node:child_process');

const HELPER = path.join(__dirname, '..', 'programs', 'atmos-notifications');
const works = (...command) => { try { execFileSync(command[0], command.slice(1), { stdio: 'ignore' }); return true; } catch { return false; } };
const skip = !(works('dbus-run-session', '--', 'true') && works('python3', '-I', '-c', 'import gi; gi.require_version("Gio", "2.0")')) && 'needs dbus-run-session and python3 with gi';

const SCENARIO = `
import json, subprocess, sys
from gi.repository import Gio, GLib
NAME, PATH = 'org.freedesktop.Notifications', '/org/freedesktop/Notifications'
start = lambda: subprocess.Popen(['python3', '-I', sys.argv[1]], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
helper = start()
bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
other = Gio.DBusConnection.new_for_address_sync(Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, None), Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, None, None)
def ready():
    return bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner', GLib.Variant('(s)', (NAME,)), None, 0, -1, None).unpack()[0]
for _ in range(200):
    if ready(): break
    GLib.usleep(25000)
heard = {'app': [], 'another': []}
for who, connection in (('app', bus), ('another', other)):
    connection.signal_subscribe(NAME, NAME, None, PATH, None, 0, lambda c, s, p, i, name, params, who: heard[who].append([name, *params.unpack()]), who)
def call(method, params=None):
    return bus.call_sync(NAME, PATH, NAME, method, params, None, 0, 3000, None).unpack()
def notify(title, replaces=0, actions=(), hints={}):
    return call('Notify', GLib.Variant('(susssasa{sv}i)', ('Chat', replaces, 'icon', title, 'Body', list(actions), hints, -1)))[0]
read = lambda: json.loads(helper.stdout.readline())
def say(**message):
    helper.stdin.write(json.dumps(message) + '\\n'); helper.stdin.flush()
def settle():
    for _ in range(30):
        while GLib.MainContext.default().iteration(False): pass
        GLib.usleep(10000)
out = {'can': call('GetCapabilities')[0], 'who': call('GetServerInformation')[0]}
picture = GLib.Variant('(iiibiiay)', (512, 256, 2048, True, 8, 4, bytes(256 * 2048)))
first = notify('One', 0, ['default', 'Open'], {'image-data': picture, 'desktop-entry': GLib.Variant('s', 'org.chat'), 'suppress-sound': GLib.Variant('b', True)})
out['first'] = read()
import os
import base64, struct, tempfile
def size(png):
    return list(struct.unpack('>II', base64.b64decode(png)[16:24])) if png else None
pictures = [out['first'].pop('picture')]
folder = tempfile.mkdtemp(); svg = folder + '/a picture.svg'
open(svg, 'w').write('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="red"/></svg>')
short = GLib.Variant('(iiibiiay)', (512, 256, 2048, True, 8, 4, bytes(100)))
for hints in ({'image-path': GLib.Variant('s', 'file://' + svg.replace(' ', '%20'))}, {'image-data': short}, {'image-path': GLib.Variant('s', 'mail-unread')}, {'image-path': GLib.Variant('s', '/dev/zero')}):
    notify('P', 0, [], hints); pictures.append(read()['picture'])
out['pictures'] = [size(png) for png in pictures]
out['pid'] = out['first'].pop('pid') == os.getpid()
out['same'] = notify('One again', first, ['default', 'Open']) == first and read()['title'] == 'One again'
second = notify('Two', 999); out['second'] = [second, read()['silent']]
say(op='click', id=first); say(op='gone', id=first, reason=2)
say(op='click', id=second); say(op='gone', id=77, reason=1)
call('CloseNotification', GLib.Variant('(u)', (second,))); out['close'] = read()
say(op='gone', id=second, reason=3)
settle()
out['heard'] = heard
rival = start(); out['rival'] = rival.wait(5)
helper.stdin.close(); out['ends'] = helper.wait(5)
print(json.dumps(out))
`;

test('an app\'s notification handed over, its click and its end told to that app alone', { skip }, async () => {
  const env = { ...process.env };
  for (const name of ['DISPLAY', 'WAYLAND_DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'HYPRLAND_INSTANCE_SIGNATURE']) delete env[name];
  const out = JSON.parse(await new Promise((resolve, reject) => {
    execFile('dbus-run-session', ['--', 'python3', '-I', '-c', SCENARIO, HELPER], { env, timeout: 30000 }, (error, stdout, stderr) => (error ? reject(new Error(`${error.message}\n${stderr}`)) : resolve(stdout)));
  }));
  assert.deepEqual([out.can, out.who], [['body', 'actions'], 'Atmos']);
  assert.deepEqual(out.first, { type: 'notify', id: 1, app: 'Chat', entry: 'org.chat', title: 'One', body: 'Body', silent: true });
  assert.deepEqual(out.pictures, [[64, 32], [64, 64], null, null, null], 'small: the pixels it came with, a file; not a short one, a name, or what isn\'t a picture');
  assert.equal(out.pid, true);
  assert.equal(out.same, true);
  assert.deepEqual(out.second, [6, false]);
  assert.deepEqual(out.close, { type: 'close', id: 6 });
  assert.deepEqual(out.heard, { app: [['ActionInvoked', 1, 'default'], ['NotificationClosed', 1, 2], ['NotificationClosed', 6, 3]], another: [] });
  assert.deepEqual([out.rival, out.ends], [3, 0], 'another has the name: left to it; Atmos gone: it ends');
});
