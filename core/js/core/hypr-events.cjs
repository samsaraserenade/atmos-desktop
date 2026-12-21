'use strict';
/**
 * Hyprland's event socket ($XDG_RUNTIME_DIR/hypr/<signature>/.socket2.sock):
 * one line per event, "name>>data". Read for the window model (windows.cjs).
 *
 * Everything on it is data, and some of it is chosen by apps and web pages
 * (window titles and classes), so the parser is strict. A line is
 * `name>>data`, at most MAX_LINE characters (longer ones are dropped
 * whole). Addresses are hex digits only. Numbers are integers. Titles and
 * classes are cut to a length and lose control characters. An event Atmos
 * doesn't use, or one that doesn't parse, is ignored. Nothing here ever
 * reaches Lua (hypr.cjs takes only addresses it checks itself).
 */
const path = require('path');

const MAX_LINE = 8192;
const MAX_TEXT = 512;
const HEX = /^[0-9a-f]{1,16}$/;
const INT = /^-?\d{1,10}$/;

/** A title or class as shown: no control or bidi-override characters, cut to MAX_TEXT. */
function cleanText(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g, '')
    .slice(0, MAX_TEXT);
}

const addr = value => (HEX.test(value) ? `0x${value}` : null);
const int = value => (INT.test(value) ? Number(value) : null);

/** `data` split at the first `count - 1` commas (the last part keeps its commas: a title). */
function fields(data, count) {
  const out = [];
  let rest = data;
  for (let i = 0; i < count - 1; i += 1) {
    const at = rest.indexOf(',');
    if (at < 0) return null;
    out.push(rest.slice(0, at));
    rest = rest.slice(at + 1);
  }
  out.push(rest);
  return out;
}

/** One line → { type, ... }, or null. */
function parseEvent(line) {
  if (typeof line !== 'string' || line.length > MAX_LINE) return null;
  const at = line.indexOf('>>');
  if (at <= 0) return null;
  const name = line.slice(0, at);
  const data = line.slice(at + 2);
  switch (name) {
    case 'openwindow': {
      const f = fields(data, 4);
      const address = f && addr(f[0]);
      return address ? { type: 'open', address, workspaceName: cleanText(f[1]), class: cleanText(f[2]), title: cleanText(f[3]) } : null;
    }
    case 'closewindow': {
      const address = addr(data);
      return address ? { type: 'close', address } : null;
    }
    case 'activewindowv2': {
      if (data === '' || data === ',') return { type: 'active', address: null };
      const address = addr(data);
      return address ? { type: 'active', address } : null;
    }
    case 'windowtitlev2': {
      const f = fields(data, 2);
      const address = f && addr(f[0]);
      return address ? { type: 'title', address, title: cleanText(f[1]) } : null;
    }
    case 'movewindowv2': {
      const f = fields(data, 3);
      const address = f && addr(f[0]);
      // A special workspace (the minimised one) has no number since Hyprland 0.57: its name stands there.
      const id = f && int(f[1]);
      return address && (id !== null || f[1].startsWith('special:')) ? { type: 'move', address, workspaceId: id, workspaceName: cleanText(f[2]) } : null;
    }
    case 'changefloatingmode': {
      const f = fields(data, 2);
      const address = f && addr(f[0]);
      return address && (f[1] === '0' || f[1] === '1') ? { type: 'floating', address, floating: f[1] === '1' } : null;
    }
    case 'pin': {
      const f = fields(data, 2);
      const address = f && addr(f[0]);
      return address && (f[1] === '0' || f[1] === '1') ? { type: 'pin', address, pinned: f[1] === '1' } : null;
    }
    case 'fullscreen':
      return data === '0' || data === '1' ? { type: 'fullscreen', on: data === '1' } : null;
    case 'urgent': {
      const address = addr(data);
      return address ? { type: 'urgent', address } : null;
    }
    case 'workspacev2': {
      const f = fields(data, 2);
      const id = f && int(f[0]);
      return id !== null && id !== undefined ? { type: 'workspace', workspaceId: id, workspaceName: cleanText(f[1]) } : null;
    }
    // A monitor added or gone (`monitoradded>>NAME`, v2 `ID,NAME,DESCRIPTION`): turned off at its button, a monitor
    // is unplugged, and back, Hyprland's pinned windows -- all of the shell's -- are left on no monitor (25 Oct 2026:
    // the taskbar and the command bar took no clicks after a night with the monitor off; shell-host.cjs monitorBack).
    case 'monitoradded':
    case 'monitorremoved':
    case 'monitoraddedv2':
    case 'monitorremovedv2': {
      const output = cleanText(name.endsWith('v2') ? fields(data, 3)?.[1] ?? '' : data).slice(0, 64);
      return output ? { type: 'monitor', change: name.startsWith('monitoradded') ? 'added' : 'removed', output } : null;
    }
    // Hyprland read its config again (`hyprctl reload`): its Lua starts afresh, and what Atmos told it is gone.
    case 'configreloaded':
      return data === '' ? { type: 'reloaded' } : null;
    // A layer surface mapped or gone (slurp's selection, hyprpicker's frozen frame): its namespace.
    case 'openlayer':
    case 'closelayer': {
      const namespace = cleanText(data).slice(0, 64);
      return namespace ? { type: name, namespace } : null;
    }
    default:
      return null;
  }
}

/** Where the event socket is, or null outside Hyprland (or with an odd signature). */
function eventSocketPath(env = process.env) {
  const signature = env.HYPRLAND_INSTANCE_SIGNATURE;
  const runtime = env.XDG_RUNTIME_DIR;
  if (!signature || !runtime || !/^[A-Za-z0-9_-]{1,128}$/.test(signature)) return null;
  return path.join(runtime, 'hypr', signature, '.socket2.sock');
}

/**
 * Listen: onEvent(event) for each one parsed; onConnect() each time it
 * (re)connects, so the reader can catch up on what it missed. Reconnects
 * with a growing delay (up to 5 s) when Hyprland's socket goes away.
 * Returns { close() }.
 */
function listenForEvents({ socketPath, net = require('net'), onEvent, onConnect = () => {}, warn = console.warn, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let socket = null, timer = null, closed = false, delay = 250, buffer = '', skipping = false;
  function connect() {
    if (closed) return;
    socket = net.createConnection(socketPath);
    socket.setEncoding('utf8');
    socket.on('connect', () => { delay = 250; buffer = ''; skipping = false; try { onConnect(); } catch (error) { warn('[hypr-events] onConnect failed:', error.message); } });
    socket.on('data', chunk => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (skipping) { skipping = false; continue; } // the end of a line too long to keep
        const event = parseEvent(line);
        if (event) { try { onEvent(event); } catch (error) { warn('[hypr-events] a listener failed:', error.message); } }
      }
      // A line with no end in sight: drop what's buffered, and the rest of it when it ends.
      if (buffer.length > MAX_LINE) { buffer = ''; skipping = true; }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      socket = null;
      if (closed) return;
      timer = setTimer(connect, delay);
      timer?.unref?.();
      delay = Math.min(delay * 2, 5000);
    });
  }
  connect();
  return {
    close() {
      closed = true;
      if (timer) clearTimer(timer);
      socket?.destroy();
    },
  };
}

module.exports = { parseEvent, cleanText, eventSocketPath, listenForEvents, MAX_LINE, MAX_TEXT };
