#!/usr/bin/env python3
"""Minimal org.freedesktop.FileManager1 D-Bus service forwarding to atmos-files."""
import os
import shutil
import subprocess
import sys
import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib

INTROSPECTION_XML = """
<node>
  <interface name='org.freedesktop.FileManager1'>
    <method name='ShowFolders'>
      <arg type='as' name='URIs' direction='in'/>
      <arg type='s' name='StartupId' direction='in'/>
    </method>
    <method name='ShowItems'>
      <arg type='as' name='URIs' direction='in'/>
      <arg type='s' name='StartupId' direction='in'/>
    </method>
    <method name='ShowItemProperties'>
      <arg type='as' name='URIs' direction='in'/>
      <arg type='s' name='StartupId' direction='in'/>
    </method>
  </interface>
</node>
"""

ATMOS_BIN = os.environ.get("ATMOS_FILES_BIN") or shutil.which("atmos-files") or os.path.expanduser("~/.local/bin/atmos-files")


def launch(args):
    subprocess.Popen(
        [ATMOS_BIN, *args],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )


def on_method_call(_conn, _sender, _obj_path, _iface, method, params, invocation):
    uris, _startup_id = params.unpack()
    uris = [u for u in uris if isinstance(u, str) and u]
    if method == "ShowFolders":
        launch(uris)
    elif method in ("ShowItems", "ShowItemProperties"):
        launch(["--select", *uris])
    invocation.return_value(None)


def on_bus_acquired(conn, _name):
    node = Gio.DBusNodeInfo.new_for_xml(INTROSPECTION_XML)
    conn.register_object(
        "/org/freedesktop/FileManager1",
        node.interfaces[0],
        on_method_call,
        None,
        None,
    )


def main():
    loop = GLib.MainLoop()
    Gio.bus_own_name(
        Gio.BusType.SESSION,
        "org.freedesktop.FileManager1",
        Gio.BusNameOwnerFlags.ALLOW_REPLACEMENT | Gio.BusNameOwnerFlags.REPLACE,
        on_bus_acquired,
        None,
        lambda _conn, _name: loop.quit(),
    )
    loop.run()


if __name__ == "__main__":
    sys.exit(main() or 0)
