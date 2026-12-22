# A pretend player on the session bus for now-playing.cjs: MPRIS as Spotify shares it. Reads lines on stdin:
# {"name", "app", "title", "artist", "status", "position", "art"}: that player as it is from now on; {"name", "gone": true}.
# Prints each method called on one. The bus is the check's own (DBUS_SESSION_BUS_ADDRESS).
import json, sys, threading
from gi.repository import Gio, GLib
XML = '''<node><interface name="org.mpris.MediaPlayer2"><property name="Identity" type="s" access="read"/></interface>
<interface name="org.mpris.MediaPlayer2.Player"><method name="PlayPause"/><method name="Next"/><method name="Previous"/>
<method name="SetPosition"><arg type="o" direction="in"/><arg type="x" direction="in"/></method>
<property name="PlaybackStatus" type="s" access="read"/><property name="Metadata" type="a{sv}" access="read"/>
<property name="Position" type="x" access="read"/><property name="Rate" type="d" access="read"/>
<property name="CanControl" type="b" access="read"/><property name="CanPause" type="b" access="read"/><property name="CanPlay" type="b" access="read"/>
<property name="CanSeek" type="b" access="read"/><property name="CanGoNext" type="b" access="read"/><property name="CanGoPrevious" type="b" access="read"/>
</interface></node>'''
NODE = Gio.DBusNodeInfo.new_for_xml(XML)
players = {}
def value(state, name):
    V = GLib.Variant
    if name == 'Identity': return V('s', state['app'])
    if name == 'PlaybackStatus': return V('s', state['status'])
    if name == 'Position': return V('x', int(state.get('position', 0) * 1e6))
    if name == 'Rate': return V('d', 1.0)
    if name == 'Metadata': return V('a{sv}', {'xesam:title': V('s', state['title']), 'xesam:artist': V('as', [state['artist']]), 'mpris:length': V('x', 200000000), 'mpris:trackid': V('o', '/track/1'), 'mpris:artUrl': V('s', state.get('art', ''))})
    return V('b', name != 'CanGoPrevious' or state.get('previous', True))
def say(state):
    names = ['PlaybackStatus', 'Metadata', 'CanGoPrevious']
    state['bus'].emit_signal(None, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'PropertiesChanged', GLib.Variant('(sa{sv}as)', ('org.mpris.MediaPlayer2.Player', {n: value(state, n) for n in names}, [])))
def called(state, method, args):
    print(json.dumps([state['name'], method, *args]), flush=True)
    if method == 'PlayPause': state['status'] = 'Paused' if state['status'] == 'Playing' else 'Playing'
    if method == 'Next': state['title'] = 'Another one'
    if method == 'SetPosition': state['position'] = args[1] / 1e6
    say(state)
def take(line):
    wanted = json.loads(line)
    state = players.get(wanted['name'])
    if wanted.get('gone'):
        if state: state['bus'].close_sync(None); del players[wanted['name']]
        return
    if state: state.update(wanted); say(state); return
    state = players[wanted['name']] = dict(wanted)
    address = Gio.dbus_address_get_for_bus_sync(Gio.BusType.SESSION, None)
    bus = state['bus'] = Gio.DBusConnection.new_for_address_sync(address, Gio.DBusConnectionFlags.AUTHENTICATION_CLIENT | Gio.DBusConnectionFlags.MESSAGE_BUS_CONNECTION, None, None)
    def method(_c, _s, _p, _i, name, params, invocation): invocation.return_value(None); called(state, name, list(params.unpack()))
    for interface in NODE.interfaces: bus.register_object('/org/mpris/MediaPlayer2', interface, method, lambda _c, _s, _p, _i, name: value(state, name), None)
    bus.call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'RequestName', GLib.Variant('(su)', ('org.mpris.MediaPlayer2.' + wanted['name'], 0)), None, 0, -1, None)
def lines():
    for line in sys.stdin: GLib.idle_add(take, line)
threading.Thread(target=lines, daemon=True).start()
GLib.MainLoop().run()
