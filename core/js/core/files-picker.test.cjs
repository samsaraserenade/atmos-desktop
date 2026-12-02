'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { createPickerServer } = require('./files-picker.cjs');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

function place() {
  const dir = tempDir(path.join(os.tmpdir(), 'atmos-picker-'));
  return { dir, socketPath: path.join(dir, 'picker.sock') };
}
/** One request, its one line of answer (or null if it hangs up). */
function askOnce(socketPath, line, { hangUpAfter = null } = {}) {
  return new Promise(resolve => {
    const socket = net.createConnection(socketPath);
    let got = '';
    socket.setEncoding('utf8');
    socket.on('data', chunk => { got += chunk; });
    socket.on('end', () => resolve(got ? JSON.parse(got) : null));
    socket.on('error', () => resolve(null));
    socket.write(line);
    if (hangUpAfter !== null) setTimeout(() => { socket.destroy(); resolve('hung up'); }, hangUpAfter);
  });
}

test('a request gets its answer: chosen as file URIs, cancelled, refused; the socket only yours', async () => {
  const { socketPath } = place();
  const asked = [];
  const server = createPickerServer({
    net, fs, socketPath,
    ask: async request => { asked.push(request); return request.title === 'cancel' ? null : { paths: ['/home/me/a b.png'], filter: 0 }; },
  });
  await server.start();
  assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600);
  assert.deepEqual(await askOnce(socketPath, `${JSON.stringify({ kind: 'open', title: 'Pick', filters: [{ name: 'Images', globs: ['*.png'] }] })}\n`), { response: 0, uris: ['file:///home/me/a%20b.png'], filter: 0 });
  assert.deepEqual(await askOnce(socketPath, `${JSON.stringify({ kind: 'open', title: 'cancel' })}\n`), { response: 1 });
  assert.deepEqual(await askOnce(socketPath, 'not json\n'), { response: 2, error: 'EINVAL' });
  assert.deepEqual(await askOnce(socketPath, `${JSON.stringify({ kind: 'format-disk' })}\n`), { response: 2, error: 'EINVAL' });
  assert.equal(asked.length, 2, 'only the requests that were requests reached the picker');
  await server.stop();
  assert.equal(fs.existsSync(socketPath), false);
});

test('one picker at a time: the second waits for the first; hanging up cancels it', async () => {
  const { socketPath } = place();
  const order = [];
  let release;
  const server = createPickerServer({
    net, fs, socketPath,
    ask: (request, signal) => new Promise(resolve => {
      order.push(`start ${request.title}`);
      signal.addEventListener('abort', () => { order.push(`cancelled ${request.title}`); resolve(null); });
      if (request.title === 'first') release = () => { order.push('end first'); resolve({ paths: ['/a'] }); };
      else resolve({ paths: ['/b'] });
    }),
  });
  await server.start();
  const first = askOnce(socketPath, `${JSON.stringify({ kind: 'open', title: 'first' })}\n`);
  await new Promise(resolve => setTimeout(resolve, 50));
  const second = askOnce(socketPath, `${JSON.stringify({ kind: 'open', title: 'second' })}\n`);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(order, ['start first'], 'the second waits');
  release();
  assert.deepEqual((await first).uris, ['file:///a']);
  assert.deepEqual((await second).uris, ['file:///b']);
  assert.deepEqual(order, ['start first', 'end first', 'start second']);
  const third = await askOnce(socketPath, `${JSON.stringify({ kind: 'open', title: 'first' })}\n`, { hangUpAfter: 50 });
  assert.equal(third, 'hung up');
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(order.at(-1), 'cancelled first', 'hanging up cancels its picker');
  await server.stop();
});

test('the filter chosen is answered by its place in the asker\'s list, the filters Atmos left out still counted', async () => {
  const { socketPath } = place();
  const shown = [];
  const server = createPickerServer({
    net, fs, socketPath,
    ask: async request => { shown.push([request.filters.map(filter => filter.name), request.currentFilter]); return { paths: ['/a.txt'], filter: Number(request.title) }; },
  });
  await server.start();
  // Two that Atmos can't use (no name; nothing to match), then Images and Text: the app's current one is Text (4).
  const filters = [{ globs: ['*.x'] }, { name: 'Empty', globs: [] }, { name: 'Images', globs: ['*.png'] }, { name: 'Bad', globs: ['a/b'] }, { name: 'Text', globs: ['*.txt'] }];
  const line = chosen => `${JSON.stringify({ kind: 'open', title: String(chosen), filters, currentFilter: 4 })}\n`;
  assert.equal((await askOnce(socketPath, line(1))).filter, 4, 'Text, chosen as the second shown: the app\'s fifth');
  assert.equal((await askOnce(socketPath, line(0))).filter, 2, 'Images: its third');
  assert.equal((await askOnce(socketPath, line(2))).filter, null, 'none there: none said');
  assert.deepEqual(shown[0], [['Images', 'Text'], 1], 'shown: the two it can use, Text the current one');
  await server.stop();
});

test('each request is asked with a nonce of its own (the window\'s answer must carry it)', async () => {
  const { socketPath } = place();
  const nonces = [];
  const server = createPickerServer({ net, fs, socketPath, ask: async (request, signal, nonce) => { nonces.push(nonce); return null; } });
  await server.start();
  for (let n = 0; n < 3; n++) assert.deepEqual(await askOnce(socketPath, `${JSON.stringify({ kind: 'open' })}\n`), { response: 1 });
  assert.equal(nonces.length, 3);
  assert.ok(nonces.every(nonce => typeof nonce === 'string' && /^[0-9a-f]{32}$/.test(nonce)), 'unguessable: 128 bits');
  assert.equal(new Set(nonces).size, 3, 'never the same twice');
  await server.stop();
});

test('one waiting request an app: another from it meanwhile refused (to GTK\'s dialog); other apps queue; its place back once answered or hung up', async () => {
  const { socketPath } = place();
  const open = new Map(); // title -> resolve
  const server = createPickerServer({
    net, fs, socketPath,
    ask: (request, signal) => new Promise(resolve => {
      open.set(request.title, resolve);
      signal.addEventListener('abort', () => resolve(null));
    }),
  });
  await server.start();
  const line = (app, title) => `${JSON.stringify({ kind: 'open', app, title })}\n`;
  const settled = async (promise, ms = 100) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve('waiting'), ms))]);
  const first = askOnce(socketPath, line('org.example.A', 'a1'));
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(await askOnce(socketPath, line('org.example.A', 'a2')), { response: 2, error: 'EBUSY' }, 'shown: a second from the same app');
  const other = askOnce(socketPath, line('org.example.B', 'b1'));
  assert.equal(await settled(other), 'waiting', 'another app\'s queues behind it');
  assert.deepEqual(await askOnce(socketPath, line('org.example.B', 'b2')), { response: 2, error: 'EBUSY' }, 'queued: a second from that app too');
  // No app id: can't be told apart, so not held to one.
  const unnamed = [askOnce(socketPath, line('', 'n1')), askOnce(socketPath, line('', 'n2'))];
  assert.equal(await settled(Promise.race(unnamed)), 'waiting');
  open.get('a1')({ paths: ['/a'] });
  assert.deepEqual((await first).uris, ['file:///a']);
  await new Promise(resolve => setTimeout(resolve, 50));
  // Answered: A may ask again (it queues behind B's).
  const again = askOnce(socketPath, line('org.example.A', 'a3'));
  assert.equal(await settled(again), 'waiting', 'answered: its place back');
  open.get('b1')({ paths: ['/b'] });
  assert.deepEqual((await other).uris, ['file:///b']);
  for (const title of ['n1', 'n2']) { await new Promise(resolve => setTimeout(resolve, 50)); open.get(title)(null); }
  assert.deepEqual(await Promise.all(unnamed), [{ response: 1 }, { response: 1 }]);
  await new Promise(resolve => setTimeout(resolve, 50));
  open.get('a3')(null);
  assert.deepEqual(await again, { response: 1 });
  // Hung up before its turn, or while shown: its place back too.
  const hung = await askOnce(socketPath, line('org.example.C', 'c1'), { hangUpAfter: 50 });
  assert.equal(hung, 'hung up');
  await new Promise(resolve => setTimeout(resolve, 50));
  const back = askOnce(socketPath, line('org.example.C', 'c2'));
  assert.equal(await settled(back), 'waiting', 'hung up: its place back');
  open.get('c2')(null);
  assert.deepEqual(await back, { response: 1 });
  await server.stop();
});

test('something that isn\'t Atmos\'s socket where it goes is left alone', async () => {
  const { socketPath } = place();
  fs.writeFileSync(socketPath, 'mine');
  const server = createPickerServer({ net, fs, socketPath, ask: async () => null });
  await assert.rejects(server.start(), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(socketPath, 'utf8'), 'mine');
});
