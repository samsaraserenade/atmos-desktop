'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net');
const { requestSocketPath, createHyprRequest, MAX_ANSWER } = require('./hypr-request.cjs');

test('Hyprland\'s request socket: under the runtime folder, by the signature; none outside Hyprland or for an odd one', () => {
  assert.equal(requestSocketPath({ XDG_RUNTIME_DIR: '/run/user/1000', HYPRLAND_INSTANCE_SIGNATURE: 'abc_123' }), '/run/user/1000/hypr/abc_123/.socket.sock');
  assert.equal(requestSocketPath({ XDG_RUNTIME_DIR: '/run/user/1000' }), null);
  assert.equal(requestSocketPath({ XDG_RUNTIME_DIR: '/run/user/1000', HYPRLAND_INSTANCE_SIGNATURE: '../x' }), null);
});

async function server(t, answer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-hypr-request-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const socketPath = path.join(dir, '.socket.sock');
  const asked = [];
  const srv = net.createServer(socket => socket.once('data', data => { asked.push(String(data)); answer(socket, String(data)); }));
  await new Promise(resolve => srv.listen(socketPath, resolve));
  t.after(() => srv.close());
  return { socketPath, asked };
}

test('one request a connection, as hyprctl sends it; the whole answer, until Hyprland closes it', async t => {
  const { socketPath, asked } = await server(t, (socket, text) => { socket.write('error: atmos-'); socket.end(`effects 0 1674 ${text.length}`); });
  const request = createHyprRequest({ socketPath });
  assert.equal(await request('/eval atmosEffects.report()'), 'error: atmos-effects 0 1674 27');
  assert.deepEqual(asked, ['/eval atmosEffects.report()']);
});

test('no Hyprland, no answer in time, or an answer past 1 MB: refused', async t => {
  // `asked`: whether Hyprland was sent it (and may have run it), so a caller knows if hyprctl may be tried instead.
  await assert.rejects(createHyprRequest({ socketPath: null })('x'), error => /not in Hyprland/.test(error.message) && !error.asked);
  await assert.rejects(createHyprRequest({ socketPath: path.join(os.tmpdir(), 'atmos-no-such-socket') })('x'), error => error.asked === false);
  const silent = await server(t, () => {});
  await assert.rejects(createHyprRequest({ socketPath: silent.socketPath, timeoutMs: 100 })('x'), error => /didn’t answer/.test(error.message) && error.asked === true);
  const huge = await server(t, socket => socket.end(Buffer.alloc(MAX_ANSWER + 10, 97)));
  await assert.rejects(createHyprRequest({ socketPath: huge.socketPath })('x'), /too long/);
});
