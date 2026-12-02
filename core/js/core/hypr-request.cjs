'use strict';
/**
 * Asking Hyprland directly, on its request socket
 * ($XDG_RUNTIME_DIR/hypr/<signature>/.socket.sock), as hyprctl does: one
 * request a connection ("/eval <lua>", "j/clients"), its answer read until
 * Hyprland closes it. For what's asked many times a second (extensions'
 * effects: where the windows are, their art): a process started for each
 * (`hyprctl`) cost a fork and an exec every time; this costs a connection.
 *
 *   requestSocketPath(env) → path | null    outside Hyprland, null
 *   createHyprRequest({ socketPath }) → request(text) → Promise<string>
 *     rejects if it can't connect, Hyprland says nothing within `timeoutMs`,
 *     or the answer passes MAX_ANSWER; the error's `asked` is true once the
 *     request was sent (Hyprland may have run it: don't ask again another way)
 */
const path = require('path');

const MAX_ANSWER = 1024 * 1024;

/** Where Hyprland's request socket is, or null outside Hyprland (or with an odd signature). */
function requestSocketPath(env = process.env) {
  const signature = env.HYPRLAND_INSTANCE_SIGNATURE;
  const runtime = env.XDG_RUNTIME_DIR;
  if (!signature || !runtime || !/^[A-Za-z0-9_-]{1,128}$/.test(signature)) return null;
  return path.join(runtime, 'hypr', signature, '.socket.sock');
}

function createHyprRequest({ socketPath, net = require('net'), timeoutMs = 2000 }) {
  return function request(text) {
    return new Promise((resolve, reject) => {
      if (!socketPath) { reject(new Error('not in Hyprland')); return; }
      const chunks = [];
      let size = 0, done = false, asked = false;
      const socket = net.createConnection(socketPath);
      const finish = (error, value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        socket.destroy();
        if (error) { error.asked = asked; reject(error); } else resolve(value);
      };
      const timer = setTimeout(() => finish(new Error('Hyprland didn’t answer')), timeoutMs);
      timer.unref?.();
      socket.on('connect', () => { asked = true; socket.write(String(text)); });
      socket.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_ANSWER) { finish(new Error('Hyprland’s answer is too long')); return; }
        chunks.push(chunk);
      });
      socket.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8')));
      socket.on('close', () => finish(null, Buffer.concat(chunks).toString('utf8')));
      socket.on('error', error => finish(error));
    });
  };
}

module.exports = { requestSocketPath, createHyprRequest, MAX_ANSWER };
