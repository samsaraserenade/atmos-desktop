'use strict';
// Core's web host (web-host.cjs) with Electron's pieces faked, as far as each
// test needs them: the Atmos page's commands, downloads, and the fetches
// and decoding behind Set as Wallpaper.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWebHost } = require('./web-host.cjs');
const policy = require('./web-policy.cjs');

/** A session as far as the host uses one; `resolveHost` and `resolveProxy` as a test wants them. */
function fakeSession(name, overrides = {}) {
  return Object.assign(new EventEmitter(), {
    name,
    setUserAgent() {},
    webRequest: { onBeforeRequest() {}, onHeadersReceived() {}, onBeforeSendHeaders() {} },
    setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, setDevicePermissionHandler() {}, setDisplayMediaRequestHandler() {},
    flushStorageData() {}, cookies: { flushStore: async () => {} },
    resolveProxy: async () => 'DIRECT',
    resolveHost: async () => ({ endpoints: [] }),
    protocol: { handle() {} },
  }, overrides);
}

/**
 * The host, made with fakes: the Atmos page (contents 1) holding one tab
 * (contents 2) at `pageUrl`. `call(channel, ...args)` is the Atmos page
 * calling one of the host's channels.
 */
function hostWith({ pageUrl = 'https://site.example/gallery', ses = {}, net = {}, openFile = null, setWallpaper = null, decoder = null, nativeImage = {}, shell = {}, more = {} } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-web-host-'));
  const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-web-host-downloads-'));
  const handlers = new Map();
  const sessions = new Map();
  const session = {
    fromPartition: name => {
      if (!sessions.has(name)) sessions.set(name, fakeSession(name, name === policy.PARTITION ? ses : {}));
      return sessions.get(name);
    },
  };
  const sent = [];
  const atmos = { id: 1, mainFrame: { url: 'atmos-app://local/index.html' }, isDestroyed: () => false, send: (...args) => sent.push(args) };
  const tab = Object.assign(new EventEmitter(), {
    id: 2, hostWebContents: atmos, getURL: () => pageUrl, getType: () => 'webview', isDestroyed: () => false, setWindowOpenHandler() {},
  });
  const contents = new Map([[1, atmos], [2, tab]]);
  const opened = [];
  const host = createWebHost({
    app: Object.assign(new EventEmitter(), { getPath: () => downloadsDir }),
    session, net, nativeImage, ipcMain: { on() {}, handle: (channel, fn) => handlers.set(channel, fn) },
    webContents: { fromId: id => contents.get(id) || null },
    BrowserWindow: { fromWebContents: () => null },
    WebContentsView: decoder || class { constructor() { throw new Error('no decoder in this test'); } },
    shell: { openExternal: async () => {}, openPath: async file => { opened.push(file); return ''; }, showItemInFolder() {}, ...shell },
    utilityProcess: {}, dialog: {},
    isAppUrl: () => true, userData, mayHostWeb: candidate => candidate === atmos,
    openFile, setWallpaper, testOptions: { downloadsDir }, ...more,
  });
  // The ad blocker off: it would fetch its lists.
  host.settings.setOptions({ blockAds: false });
  host.configureSessions();
  tab.session = session.fromPartition(policy.PARTITION);
  const event = { sender: atmos, senderFrame: atmos.mainFrame };
  // As ipcMain.handle: what the handler throws, the page gets as a rejection.
  const call = async (channel, ...args) => handlers.get(channel)(event, ...args);
  const cleanup = () => { for (const dir of [userData, downloadsDir]) fs.rmSync(dir, { recursive: true, force: true }); };
  return { host, call, sent, opened, tab, session, downloadsDir, cleanup };
}

/** A download Chromium finished, `bytes` saved under `name` (as a page would name it). */
async function finishedDownload(made, name, bytes) {
  const item = Object.assign(new EventEmitter(), {
    savePath: '', state: 'progressing',
    getURL: () => `https://site.example/files/${encodeURIComponent(name)}`,
    getURLChain() { return [this.getURL()]; },
    getFilename: () => name, getTotalBytes: () => bytes.length, getReceivedBytes: () => bytes.length,
    setSavePath(file) { this.savePath = file; }, getSavePath() { return this.savePath; },
    getState() { return this.state; }, isPaused: () => false, cancel() {}, canResume: () => false,
  });
  made.session.fromPartition(policy.PARTITION).emit('will-download', { preventDefault() {} }, item, null);
  fs.writeFileSync(item.savePath, bytes);
  item.state = 'completed';
  item.emit('done');
  const [record] = await made.call('web:downloads');
  return record;
}

// ── Open on a download (V32) ────────────────────────────────────────────────

test('Open on a download goes through Files\' opener: the file as a byte string, its stat followed', async t => {
  const asked = [];
  const made = hostWith({ openFile: async (real, stat) => { asked.push({ real, isFile: stat.isFile() }); return { ok: true, type: 'application/pdf' }; } });
  t.after(made.cleanup);
  const record = await finishedDownload(made, 'Fäcture.pdf', Buffer.from('%PDF-1.7\n'));
  assert.equal(record.openable, true);
  assert.equal(await made.call('web:download-do', record.id, 'open'), true);
  assert.deepEqual(asked, [{ real: Buffer.from(record.path, 'utf8').toString('latin1'), isFile: true }]);
  assert.deepEqual(made.opened, [], 'not shell.openPath (xdg-open goes by the bytes alone)');
});

test('a "document" whose content is a program or a script isn\'t opened, and says so as Files does', async t => {
  let answer = { ok: false, type: 'application/x-msdownload', why: 'program' };
  const made = hostWith({ openFile: async () => answer });
  t.after(made.cleanup);
  // An MZ program saved as a PDF: its name passes the first gate.
  const record = await finishedDownload(made, 'invoice.pdf', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(62)]));
  assert.equal(record.openable, true);
  await assert.rejects(made.call('web:download-do', record.id, 'open'),
    { message: '“invoice.pdf” is a program, whatever its name says. Atmos doesn’t run programs or scripts, so nothing was started.' });
  answer = { ok: false, type: 'application/x-shellscript', why: 'script' };
  await assert.rejects(made.call('web:download-do', record.id, 'open'), { message: /^“invoice\.pdf” is a script, whatever its name says/ });
  answer = { ok: false, type: 'application/pdf', code: 'ENOAPP' };
  await assert.rejects(made.call('web:download-do', record.id, 'open'), { message: 'No app opens “invoice.pdf”: nothing on this computer is set to open application/pdf' });
  assert.deepEqual(made.opened, [], 'never handed to xdg-open instead');
});

test('with Files\' own opener: gio says what the file is, and a program named .pdf is never handed to gio open', async t => {
  const { createOpener } = require('../files/host/files-open.cjs');
  const runs = [];
  const opener = createOpener({
    env: {},
    // gio info reads the bytes: an MZ program, whatever its name.
    execFile: (cmd, args, options, done) => { runs.push([cmd, ...args]); done(null, '  standard::content-type: application/x-msdownload\n'); },
    spawn: (cmd, args) => { runs.push([cmd, ...args]); throw new Error('nothing may start'); },
  });
  const made = hostWith({ openFile: opener.open });
  t.after(made.cleanup);
  const record = await finishedDownload(made, 'invoice.pdf', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(62)]));
  await assert.rejects(made.call('web:download-do', record.id, 'open'), { message: /^“invoice\.pdf” is a program/ });
  // gio from the system's own folders, as Files' opener finds it (system-bin.cjs).
  assert.deepEqual(runs.map(run => run.slice(0, 2)), [[require('../../js/core/system-bin.cjs').systemBin('gio'), 'info']]);
});

test('the name is still the first gate: a program by name never reaches the opener', async t => {
  let asked = 0;
  const made = hostWith({ openFile: async () => { asked += 1; return { ok: true }; } });
  t.after(made.cleanup);
  const record = await finishedDownload(made, 'setup.exe', Buffer.from('MZ'));
  assert.equal(record.openable, false);
  await assert.rejects(made.call('web:download-do', record.id, 'open'), { message: /opens only documents, media and archives/ });
  assert.equal(asked, 0);
});

test('without Files\' opener (not Linux), Open is the system\'s, as before', async t => {
  const made = hostWith();
  t.after(made.cleanup);
  const record = await finishedDownload(made, 'notes.txt', Buffer.from('hello'));
  assert.equal(await made.call('web:download-do', record.id, 'open'), true);
  assert.deepEqual(made.opened, [record.path]);
});

// ── Site icons, artwork and wallpapers: fetched where they were checked (V35) ──

const until = async (find, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 10))) {
    const found = find();
    if (found) return found;
  }
  return null;
};
const PNG_BYTES = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');

/** The icon decoder's page: each icon drawn is `size`² white pixels; nativeImage's PNG is made up. */
function iconDecoder() {
  return class {
    constructor() {
      this.webContents = Object.assign(new EventEmitter(), {
        isDestroyed: () => false, close() {}, loadURL: async () => {},
        executeJavaScript: async script => {
          const size = Number(/, (\d+), (?:true|false)\)$/.exec(script)?.[1]);
          return Buffer.alloc(size * size * 4, 255).toString('base64');
        },
      });
    }
  };
}
const nativeImage = { createFromBitmap: () => ({ toPNG: () => Buffer.from('a png'), toJPEG: () => Buffer.from('a jpeg') }) };

/**
 * A resolver whose answers for a name change from one ask to the next
 * (`answers[name]`, the last kept), and a network behind it: Node's
 * http(s) as requestPinned uses them. A request connects where its own
 * lookup says, as net.connect does, or, with none, where the resolver says
 * then; `serve(address, options)` answers.
 */
function rebinding(answers, serve) {
  const asked = [];
  const connections = [];
  const resolveHost = async name => {
    asked.push(name);
    const list = answers[name] || [];
    const addresses = list.length > 1 ? list.shift() : list[0] || [];
    return { endpoints: addresses.map(address => ({ address, family: address.includes(':') ? 'ipv6' : 'ipv4' })) };
  };
  const request = options => {
    const req = Object.assign(new EventEmitter(), { destroy() { this.destroyed = true; } });
    req.end = () => {
      const lookup = options.lookup || ((host, _options, done) => resolveHost(host).then(({ endpoints }) => done(null, endpoints)));
      lookup(options.host, { all: true }, (error, found) => {
        if (error) { req.emit('error', error); return; }
        connections.push({ host: options.host, servername: options.servername, address: found[0].address, agent: options.agent, userAgent: options.headers['User-Agent'] });
        const { status = 200, headers = { 'content-type': 'image/png' }, body = PNG_BYTES } = serve(found[0].address, options);
        req.emit('response', Object.assign(Readable.from([body]), { statusCode: status, headers }));
      });
    };
    return req;
  };
  return { asked, connections, resolveHost, modules: { http: { request }, https: { request } } };
}

/** Electron's net.request as requestIcon uses it, answering every request with `serve(url)`. */
function electronNet(serve) {
  const requests = [];
  return {
    requests,
    request(options) {
      const req = Object.assign(new EventEmitter(), { setHeader() {}, abort() { this.emit('abort'); } });
      req.end = () => {
        requests.push(options.url);
        setImmediate(() => {
          const { status = 200, headers = { 'content-type': 'image/png' }, body = PNG_BYTES } = serve(options.url);
          const response = Object.assign(new EventEmitter(), { statusCode: status, headers });
          req.emit('response', response);
          response.emit('data', body);
          response.emit('end');
        });
      };
      return req;
    },
  };
}

const faviconOf = made => until(() => made.sent.find(([, , type]) => type === 'favicon'));

test('an icon on another host is fetched from the address checked, never from what the name says by then (DNS rebinding)', async t => {
  const network = rebinding({ 'cdn.example.net': [['203.0.113.7'], ['127.0.0.1']] }, () => ({}));
  const made = hostWith({ ses: { resolveHost: network.resolveHost }, decoder: iconDecoder(), nativeImage, more: network.modules });
  t.after(made.cleanup);
  made.host.applyPolicy(made.tab);
  made.tab.emit('page-favicon-updated', {}, ['https://cdn.example.net/favicon.png']);
  assert.ok(await faviconOf(made), 'the icon came');
  assert.deepEqual(network.asked, ['cdn.example.net'], 'resolved once, for the check');
  assert.deepEqual(network.connections.map(({ host, servername, address }) => ({ host, servername, address })),
    [{ host: 'cdn.example.net', servername: 'cdn.example.net', address: '203.0.113.7' }], 'connected to the public address, by its name (TLS and SNI)');
  assert.equal(network.connections[0].agent, false, 'a connection of its own');
  assert.equal(network.connections[0].userAgent, policy.chromeUserAgent());
});

test('each redirect is checked and fetched where it was checked; one to a name that is local now goes nowhere', async t => {
  const network = rebinding({
    'cdn.example.net': [['203.0.113.7']], 'img.example.org': [['198.51.100.20'], ['10.0.0.1']], 'evil.example.com': [['10.0.0.1']],
  }, (address, options) => {
    if (options.host === 'cdn.example.net' && options.path === '/a.png') return { status: 302, headers: { location: 'https://img.example.org/b.png' } };
    if (options.host === 'cdn.example.net') return { status: 301, headers: { location: '//evil.example.com/c.png' } };
    return {};
  });
  const made = hostWith({ ses: { resolveHost: network.resolveHost }, decoder: iconDecoder(), nativeImage, more: network.modules });
  t.after(made.cleanup);
  made.host.applyPolicy(made.tab);
  made.tab.emit('page-favicon-updated', {}, ['https://cdn.example.net/a.png']);
  assert.ok(await faviconOf(made));
  assert.deepEqual(network.connections.map(({ host, address }) => [host, address]), [['cdn.example.net', '203.0.113.7'], ['img.example.org', '198.51.100.20']]);
  made.sent.length = 0;
  made.tab.emit('page-favicon-updated', {}, ['https://cdn.example.net/redirects-home.png']);
  await until(() => network.asked.includes('evil.example.com'));
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(made.sent.some(([, , type]) => type === 'favicon'), false);
  assert.equal(network.connections.some(({ host }) => host === 'evil.example.com'), false, 'never connected');
});

test('an answer sent compressed is decompressed, as Chromium\'s would be, and its size counted after', async t => {
  const zlib = require('node:zlib');
  let body = zlib.gzipSync(PNG_BYTES);
  const network = rebinding({ 'cdn.example.net': [['203.0.113.7']] }, () => ({ headers: { 'content-type': 'image/png', 'content-encoding': 'gzip' }, body }));
  const made = hostWith({ ses: { resolveHost: network.resolveHost }, decoder: iconDecoder(), nativeImage, more: network.modules });
  t.after(made.cleanup);
  made.host.applyPolicy(made.tab);
  made.tab.emit('page-favicon-updated', {}, ['https://cdn.example.net/a.png']);
  assert.ok(await faviconOf(made));
  // A few hundred bytes that come out larger than an icon may be.
  body = zlib.gzipSync(Buffer.alloc(policy.ICON_MAX_BYTES + 1));
  made.sent.length = 0;
  made.tab.emit('page-favicon-updated', {}, ['https://cdn.example.net/b.png']);
  await until(() => network.connections.length === 2);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(made.sent.some(([, , type]) => type === 'favicon'), false);
});

test('nothing to pin, nothing changes: the page\'s own host and a proxied request still go through Chromium\'s network', async t => {
  let proxy = 'DIRECT';
  const network = rebinding({}, () => ({}));
  const chromium = electronNet(() => ({}));
  const made = hostWith({
    ses: { resolveHost: network.resolveHost, resolveProxy: async () => proxy },
    net: chromium, decoder: iconDecoder(), nativeImage, more: network.modules,
  });
  t.after(made.cleanup);
  made.host.applyPolicy(made.tab);
  made.tab.emit('page-favicon-updated', {}, ['https://site.example/favicon.ico']);
  assert.ok(await faviconOf(made));
  proxy = 'PROXY proxy.internal:3128';
  made.sent.length = 0;
  made.tab.emit('page-favicon-updated', {}, ['https://cdn.example.net/favicon.png']);
  assert.ok(await faviconOf(made));
  assert.deepEqual(chromium.requests, ['https://site.example/favicon.ico', 'https://cdn.example.net/favicon.png']);
  assert.deepEqual(network.asked, [], 'no lookup: the page\'s own, and the proxy\'s to resolve');
  assert.deepEqual(network.connections, []);
});

test('over real TLS: the certificate is checked against the name, sent as the SNI, at the address checked', async t => {
  const https = require('node:https');
  const { cert, key } = require('../../../scripts/tests/test-tls.cjs');
  const names = [];
  const server = https.createServer({ cert, key }, (_request, response) => { response.writeHead(200, { 'content-type': 'image/png' }); response.end(PNG_BYTES); });
  server.on('secureConnection', socket => names.push(socket.servername));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  // The public addresses the resolver gives stand for this computer's test server (a NAT, so to speak).
  const pinnedTo = [];
  const nat = {
    request: options => https.request({
      ...options, ca: [cert],
      lookup: (host, lookupOptions, done) => options.lookup(host, lookupOptions, (error, found) => {
        if (error) { done(error); return; }
        pinnedTo.push(Array.isArray(found) ? found[0].address : found);
        if (lookupOptions?.all) done(null, [{ address: '127.0.0.1', family: 4 }]); else done(null, '127.0.0.1', 4);
      }),
    }),
  };
  const network = rebinding({ 'api.test.example': [['203.0.113.7'], ['127.0.0.1']], 'cdn.example.net': [['203.0.113.8']] }, () => ({}));
  const made = hostWith({
    ses: { resolveHost: network.resolveHost }, decoder: iconDecoder(), nativeImage, setWallpaper: async () => null, more: { https: nat },
  });
  t.after(() => { server.close(); made.cleanup(); });
  made.host.applyPolicy(made.tab);
  made.tab.emit('page-favicon-updated', {}, [`https://api.test.example:${port}/favicon.png`]);
  assert.ok(await faviconOf(made));
  assert.deepEqual(pinnedTo, ['203.0.113.7']);
  assert.deepEqual(names, ['api.test.example']);
  // A name the server's certificate doesn't have: refused by TLS, as Chromium would.
  await assert.rejects(made.call('web:do', 2, 'wallpaper', `https://cdn.example.net:${port}/sky.png`), { message: /couldn’t be fetched: .*(altnames|does not match)/i });
  assert.deepEqual(pinnedTo, ['203.0.113.7', '203.0.113.8']);
});

// ── Set as Wallpaper: drawn again by Core, not the site's bytes (V33) ────────

const vm = require('node:vm');
const zlib = require('node:zlib');

/** The first bytes of a PNG `width` × `height` (its header: all the decoder below reads). */
function pngHead(width, height, padding = 0) {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8;
  ihdr[17] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, Buffer.alloc(padding)]);
}
const pixelAt = (x, y) => [x & 255, y & 255, (x * 7 + y * 3) & 255, (x + y) % 3 ? 255 : 128];

/**
 * The decoder's page, running the scripts Core sends it against a stand-in
 * for the browser's: createImageBitmap reads an image's size from its PNG
 * header (or `size(bytes)`), a canvas's pixel at (x, y) is pixelAt(x, y),
 * and what a script returns comes back structured-cloned, as from
 * executeJavaScript. `pages` records each page made, its preferences, the
 * bytes it was given and whether it was closed.
 */
function pageDecoder({ size = null, broken = false, pixels = null, animation = null } = {}) {
  const pages = [];
  class View {
    constructor({ webPreferences }) {
      const page = { webPreferences, url: null, given: null, drawn: null, closed: false };
      pages.push(page);
      const canvas = {
        width: 0, height: 0,
        getContext: () => ({
          canvas,
          drawImage(source, x, y, width, height) { page.drawn = [x, y, width, height]; },
          getImageData(x, y, width, rows) {
            const data = new Uint8ClampedArray(width * rows * 4);
            for (let row = 0; row < rows; row += 1) for (let column = 0; column < width; column += 1) data.set(pixelAt(x + column, y + row), (row * width + column) * 4);
            return { data: pixels ? pixels(data) : data };
          },
        }),
      };
      const world = vm.createContext({
        atob, Blob, URL: { createObjectURL: () => 'blob:decoder/1', revokeObjectURL() {} },
        document: { createElement: () => canvas },
        createImageBitmap: async blob => {
          const bytes = Buffer.from(await blob.arrayBuffer());
          page.given = bytes;
          if (broken) throw new Error('The source image could not be decoded.');
          const [width, height] = size ? size(bytes) : [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
          return { width, height, close() {} };
        },
        Image: class { decode() { return Promise.reject(new Error('EncodingError: The source image cannot be decoded.')); } },
        ...(animation ? webCodecs(page, animation) : {}),
      });
      world.window = world;
      this.webContents = Object.assign(new EventEmitter(), {
        isDestroyed: () => page.closed, close: () => { page.closed = true; }, loadURL: async url => { page.url = url; },
        executeJavaScript: async script => structuredClone(await vm.runInContext(script, world)),
      });
    }
  }
  return { View, pages };
}

/** A PNG's header and pixels, read back as any decoder would, its chunks' checks included. */
function readPng(png) {
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunks = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    assert.equal(png.readUInt32BE(at + 8 + length), zlib.crc32(png.subarray(at + 4, at + 8 + length)), `${type}'s CRC`);
    chunks.push({ type, data: png.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  assert.deepEqual(chunks.map(chunk => chunk.type), ['IHDR', 'IDAT', 'IEND']);
  const header = chunks[0].data;
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  assert.deepEqual([...header.subarray(8)], [8, 6, 0, 0, 0], '8-bit RGBA, not interlaced');
  return { width, height, lines: zlib.inflateSync(chunks[1].data) };
}

test('a still image is decoded in a sandboxed page of its own, at its own size, and the desktop gets Core\'s PNG of those pixels', async t => {
  const decoder = pageDecoder();
  let wallpaper = null;
  const made = hostWith({ decoder: decoder.View, setWallpaper: async image => { wallpaper = image; return null; } });
  t.after(made.cleanup);
  // Wide enough that its pixels come back in two bands.
  const site = pngHead(2100, 2100, 100);
  assert.equal(await made.call('web:do', 2, 'wallpaper', `data:image/png;base64,${site.toString('base64')}`), true);
  assert.equal(wallpaper.name, 'web-wallpaper');
  assert.equal(wallpaper.type, 'image/png');
  assert.notDeepEqual(wallpaper.bytes, site, 'never the site\'s bytes');
  const { width, height, lines } = readPng(wallpaper.bytes);
  assert.deepEqual([width, height], [2100, 2100]);
  const stride = width * 4 + 1;
  assert.equal(lines.length, stride * height);
  for (const [x, y] of [[0, 0], [2099, 0], [5, 1996], [17, 1997], [2099, 2099]]) {
    assert.equal(lines[y * stride], 0, 'each row unfiltered');
    assert.deepEqual([...lines.subarray(y * stride + 1 + x * 4, y * stride + 5 + x * 4)], pixelAt(x, y), `the pixel at ${x}, ${y}`);
  }
  const [page] = decoder.pages;
  assert.deepEqual(page.given, site, 'the decoder had the site\'s bytes, whole');
  assert.deepEqual(page.drawn, [0, 0, 2100, 2100], 'drawn at its own size');
  assert.equal(page.closed, true, 'and closed after');
  assert.equal(page.webPreferences.partition, policy.ICON_PARTITION);
  assert.equal(page.webPreferences.sandbox, true);
  assert.equal(page.webPreferences.contextIsolation, true);
  assert.equal(page.webPreferences.nodeIntegration, false);
});

test('a large image reaches the decoder in slices, put together again; its name is the address\'s', async t => {
  const decoder = pageDecoder();
  let wallpaper = null;
  const site = pngHead(64, 48, 9 * 1024 * 1024);
  const network = rebinding({ 'images.example.org': [['203.0.113.7']] }, () => ({ body: site }));
  const made = hostWith({
    ses: { resolveHost: network.resolveHost }, decoder: decoder.View, more: network.modules,
    setWallpaper: async image => { wallpaper = image; return null; },
  });
  t.after(made.cleanup);
  assert.equal(await made.call('web:do', 2, 'wallpaper', 'https://images.example.org/sky%20at%20dusk.png'), true);
  assert.equal(Buffer.compare(decoder.pages[0].given, site), 0);
  assert.equal(wallpaper.name, 'sky at dusk.png');
  assert.equal(wallpaper.type, 'image/png');
  assert.deepEqual([readPng(wallpaper.bytes).width, readPng(wallpaper.bytes).height], [64, 48]);
});

test('more pixels than a wallpaper takes (20,000 a side, 100 million in all): refused, by its header before any decoding', async t => {
  const decoder = pageDecoder();
  let wallpaper = null;
  const made = hostWith({ decoder: decoder.View, setWallpaper: async image => { wallpaper = image; return null; } });
  t.after(made.cleanup);
  const set = bytes => made.call('web:do', 2, 'wallpaper', `data:image/png;base64,${bytes.toString('base64')}`);
  await assert.rejects(set(pngHead(25000, 100)), { message: 'That image is 25000 × 100 pixels: the wallpaper takes at most 20,000 a side and 100 million in all' });
  await assert.rejects(set(pngHead(12000, 9000)), { message: /^That image is 12000 × 9000 pixels/ });
  assert.equal(decoder.pages.length, 0, 'nothing decoded them');
  // One whose header doesn't say (AVIF): the decoder's own count, and nothing drawn.
  const tall = pageDecoder({ size: () => [100, 20001] });
  const made2 = hostWith({ decoder: tall.View, setWallpaper: async image => { wallpaper = image; return null; } });
  t.after(made2.cleanup);
  const avif = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypavif'), Buffer.alloc(4), Buffer.from('mif1'), Buffer.alloc(32)]);
  await assert.rejects(made2.call('web:do', 2, 'wallpaper', `data:image/avif;base64,${avif.toString('base64')}`), { message: /^That image is 100 × 20001 pixels/ });
  assert.equal(tall.pages[0].drawn, null);
  assert.equal(tall.pages[0].closed, true);
  assert.equal(wallpaper, null);
});

test('an image the decoder can\'t read, or pixels that come back wrong: refused, the decoder closed, the wallpaper unchanged', async t => {
  let wallpaper = null;
  const setWallpaper = async image => { wallpaper = image; return null; };
  const broken = pageDecoder({ broken: true });
  const made = hostWith({ decoder: broken.View, setWallpaper });
  t.after(made.cleanup);
  const url = `data:image/png;base64,${pngHead(10, 10).toString('base64')}`;
  await assert.rejects(made.call('web:do', 2, 'wallpaper', url),
    { message: 'That image couldn’t be read (createImageBitmap: The source image could not be decoded.; img: EncodingError: The source image cannot be decoded.)' });
  assert.equal(broken.pages[0].closed, true);
  // A decoder taken over, sending something other than the pixels asked for.
  const lying = pageDecoder({ pixels: data => data.subarray(4) });
  const made2 = hostWith({ decoder: lying.View, setWallpaper });
  t.after(made2.cleanup);
  await assert.rejects(made2.call('web:do', 2, 'wallpaper', url), { message: 'That image couldn’t be read (its pixels came back wrong)' });
  assert.equal(lying.pages[0].closed, true);
  assert.equal(wallpaper, null);
});

// ── Set as Wallpaper: an animation made a video by Core (V33) ───────────────

const { isWebm } = require('../../js/core/webm.cjs');

/**
 * WebCodecs as the decoder page's scripts use it, standing in for
 * Chromium's: an ImageDecoder of `durations.length` frames (or
 * `frameCount`), each `width` × `height`, with its duration in
 * microseconds (frame `broken` won't decode); an OffscreenCanvas recording
 * what's filled and drawn; a VideoEncoder whose frames' bytes say which
 * frame they are and when (`chunk(frame, keyFrame)`: a time and type of
 * its own instead, as a decoder taken over might send; `encoderFails`: an
 * error instead). The page records each of them.
 */
function webCodecs(page, { width, height, durations, frameCount = durations.length, broken = null, chunk = null, encoderFails = false }) {
  Object.assign(page, { type: null, canvas: null, fills: [], drawn: [], config: null, encoded: [], decoderClosed: false });
  class ImageDecoder {
    constructor({ data, type }) {
      page.given = Buffer.from(data);
      page.type = type;
      this.tracks = { ready: Promise.resolve(), selectedTrack: { frameCount, animated: frameCount > 1 } };
      this.completed = Promise.resolve();
    }
    async decode({ frameIndex }) {
      if (frameIndex === broken) throw new Error('EncodingError: Failed to decode frame.');
      return { image: { frameIndex, displayWidth: width, displayHeight: height, duration: durations[frameIndex] ?? 100_000, close() {} } };
    }
    close() { page.decoderClosed = true; }
  }
  class OffscreenCanvas {
    constructor(w, h) { page.canvas = [w, h]; }
    getContext() {
      return {
        fillStyle: null,
        fillRect(...area) { page.fills.push([this.fillStyle, ...area]); },
        drawImage(image, ...area) { page.drawn.push([image.frameIndex, ...area]); },
      };
    }
  }
  class VideoFrame {
    constructor(_canvas, { timestamp, duration }) { Object.assign(this, { timestamp, duration }); }
    close() {}
  }
  class VideoEncoder {
    constructor({ output, error }) { Object.assign(this, { output, error, state: 'unconfigured', encodeQueueSize: 0 }); }
    configure(config) { page.config = config; this.state = 'configured'; }
    encode(frame, { keyFrame }) {
      page.encoded.push({ time: frame.timestamp, duration: frame.duration, keyFrame });
      if (encoderFails) { this.error(new Error('EncodingError: Encoding error.')); return; }
      const bytes = Buffer.from(`frame ${page.encoded.length - 1} at ${frame.timestamp}`);
      const { timestamp, type } = chunk ? chunk(frame, keyFrame) : { timestamp: frame.timestamp, type: keyFrame ? 'key' : 'delta' };
      this.output({ timestamp, type, byteLength: bytes.length, copyTo: destination => destination.set(bytes) });
    }
    async flush() {}
    close() { this.state = 'closed'; }
    addEventListener() {}
  }
  return { ImageDecoder, OffscreenCanvas, VideoFrame, VideoEncoder };
}

/** A GIF of `count` 1×1 frames, as policy.animatedImage reads one. */
const gifOf = count => Buffer.concat([
  Buffer.from('GIF89a'), Buffer.from([1, 0, 1, 0, 0x80, 0, 0]), Buffer.alloc(6),
  ...Array.from({ length: count }, () => Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 0x01, 0])),
  Buffer.from([0x3b]),
]);
const gifUrl = bytes => `data:image/gif;base64,${bytes.toString('base64')}`;
/** A WebM's Duration (Info's, milliseconds): its ID, its 8-byte size, then the double. */
const webmDuration = bytes => bytes.readDoubleBE(bytes.indexOf(Buffer.from([0x44, 0x89, 0x88])) + 3);

test('an animation is made a video in a sandboxed page of its own, and the desktop gets Core\'s WebM of it, never the site\'s bytes', async t => {
  const decoder = pageDecoder({ animation: { width: 640, height: 360, durations: [100_000, 40_000, 0, 70_000] } });
  let wallpaper = null;
  const site = gifOf(4);
  const network = rebinding({ 'images.example.org': [['203.0.113.7']] }, () => ({ headers: { 'content-type': 'image/gif' }, body: site }));
  const made = hostWith({
    ses: { resolveHost: network.resolveHost }, decoder: decoder.View,
    more: { ...network.modules, wallpaperBackground: () => '#0a141e' },
    setWallpaper: async image => { wallpaper = image; return null; },
  });
  t.after(made.cleanup);
  assert.equal(await made.call('web:do', 2, 'wallpaper', 'https://images.example.org/dancing%20cat.gif'), true);
  assert.deepEqual({ name: wallpaper.name, type: wallpaper.type, video: wallpaper.video }, { name: 'dancing cat.webm', type: 'video/webm', video: true });
  assert.equal(isWebm(wallpaper.bytes), true);
  assert.equal(wallpaper.bytes.includes(site), false, 'never the site\'s bytes');
  // Each frame encoded in its turn, the 0 ms one shown for 100 ms, as Chromium plays it.
  const [page] = decoder.pages;
  assert.deepEqual(page.encoded, [
    { time: 0, duration: 100_000, keyFrame: true }, { time: 100_000, duration: 40_000, keyFrame: false },
    { time: 140_000, duration: 100_000, keyFrame: false }, { time: 240_000, duration: 70_000, keyFrame: false },
  ]);
  let at = 0;
  for (const [index, time] of [0, 100_000, 140_000, 240_000].entries()) {
    const found = wallpaper.bytes.indexOf(`frame ${index} at ${time}`, at);
    assert.ok(found > at, `frame ${index} in the file, in order`);
    at = found;
  }
  assert.equal(webmDuration(wallpaper.bytes), 310, 'it lasts as its frames do, the last one\'s 70 ms too');
  // Drawn whole, at its size, on the desktop's colour (no transparency in the video).
  assert.deepEqual(page.canvas, [640, 360]);
  assert.deepEqual(page.fills, Array(4).fill(['#0a141e', 0, 0, 640, 360]));
  assert.deepEqual(page.drawn, [0, 1, 2, 3].map(index => [index, 0, 0, 640, 360]));
  assert.deepEqual({ ...page.config }, { codec: 'vp09.00.51.08', width: 640, height: 360, bitrate: 2_000_000, bitrateMode: 'variable', latencyMode: 'quality', alpha: 'discard' });
  assert.equal(page.url, policy.DECODER_URL, 'a secure page of Core\'s, for WebCodecs');
  assert.equal(Buffer.compare(page.given, site), 0);
  assert.equal(page.type, 'image/gif');
  assert.equal(page.webPreferences.partition, policy.ICON_PARTITION);
  assert.equal(page.webPreferences.sandbox, true);
  assert.equal(page.webPreferences.nodeIntegration, false);
  assert.equal(page.decoderClosed, true);
  assert.equal(page.closed, true, 'and closed after');
  assert.equal(decoder.pages.length, 1);
});

// ── Without Chromium's sandbox: no page loads (V2, Q1) ──────────────────────

const REFUSAL = { title: 'Atmos can’t safely open web pages here: Chromium’s sandbox isn’t running', detail: 'Atmos was started with --no-sandbox…' };

/** The host as above, made without the sandbox (or with it: `refuseWeb` null), its tab blank and its handlers caught. */
function refusingHost({ refuseWeb = REFUSAL, decoder = null, setWallpaper = null, more = {} } = {}) {
  const requests = [];
  const made = hostWith({
    pageUrl: 'about:blank', decoder, setWallpaper,
    ses: { webRequest: { onBeforeRequest: (filter, listener) => requests.push(listener), onHeadersReceived() {}, onBeforeSendHeaders() {} } },
    more: { refuseWeb, ...more },
  });
  const loaded = [];
  let openHandler = null;
  Object.assign(made.tab, {
    loadURL: async url => { loaded.push(url); }, getTitle: () => '', isLoading: () => false, isCurrentlyAudible: () => false, isAudioMuted: () => false,
    getZoomFactor: () => 1, setZoomFactor() {}, navigationHistory: { canGoBack: () => false, canGoForward: () => false, clear() {} },
    setWindowOpenHandler: fn => { openHandler = fn; },
  });
  made.host.applyPolicy(made.tab);
  made.tab.hostWebContents.once = () => {}; // the Atmos page, as web:link-listener watches it
  return { ...made, requests, loaded, open: details => openHandler({ disposition: 'foreground-tab', features: '', ...details }) };
}

test('without the sandbox an address is refused with why, and nothing is loaded; about:blank and other programs\' links as before', async t => {
  const made = refusingHost();
  t.after(made.cleanup);
  for (const url of ['https://example.com/', 'http://localhost:8080/', 'data:text/html,x']) {
    await assert.rejects(made.call('web:do', 2, 'navigate', url), { message: url.startsWith('data:') ? /aren't opened in Atmos Browser/ : REFUSAL.title }, url);
  }
  assert.deepEqual(made.loaded, []);
  assert.equal(await made.call('web:do', 2, 'navigate', 'about:blank'), 'loading');
  assert.deepEqual(made.loaded, ['about:blank']);
  // With it, as ever.
  const normal = refusingHost({ refuseWeb: null });
  t.after(normal.cleanup);
  assert.equal(await normal.call('web:do', 2, 'navigate', 'https://example.com/'), 'loading');
  assert.deepEqual(normal.loaded, ['https://example.com/']);
});

test('without the sandbox a page\'s own navigations, redirects, frames and pop-ups are refused, and the tab is told why', t => {
  const made = refusingHost();
  t.after(made.cleanup);
  const event = url => ({ url, isMainFrame: true, prevented: false, preventDefault() { this.prevented = true; } });
  const top = event('https://example.com/');
  made.tab.emit('will-navigate', top);
  const redirect = event('https://example.com/next');
  made.tab.emit('will-redirect', redirect);
  const frame = { ...event('https://ads.example/frame'), isMainFrame: false };
  made.tab.emit('will-frame-navigate', frame);
  assert.deepEqual([top.prevented, redirect.prevented, frame.prevented], [true, true, true]);
  assert.deepEqual(made.open({ url: 'https://example.com/popup', disposition: 'new-window', features: 'width=500,height=600' }), { action: 'deny' });
  const refused = made.sent.filter(([, , type]) => type === 'refused').map(([, , , payload]) => payload);
  assert.deepEqual(refused, [
    { url: 'https://example.com/', reason: REFUSAL.title },
    { url: 'https://example.com/popup', reason: REFUSAL.title },
  ]);
  // A blank page going blank again is no page.
  const blank = event('about:blank');
  made.tab.emit('will-navigate', blank);
  assert.equal(blank.prevented, false);
});

test('without the sandbox the browser\'s sessions cancel every request, whatever gets past the policy', t => {
  const made = refusingHost();
  t.after(made.cleanup);
  assert.equal(made.requests.length, 1, 'the ordinary session\'s (the private one is a session of its own)');
  for (const details of [
    { url: 'https://example.com/', resourceType: 'mainFrame', method: 'GET', webContentsId: 2 },
    { url: 'https://cdn.example/app.js', resourceType: 'script', method: 'GET', webContentsId: 2 },
    { url: 'wss://example.com/socket', resourceType: 'webSocket', method: 'GET', webContentsId: 2 },
  ]) {
    let answer = null;
    made.requests[0](details, verdict => { answer = verdict; });
    assert.deepEqual(answer, { cancel: true }, details.url);
  }
});

test('without the sandbox the web layer is told what to show instead, and with it isn\'t', async t => {
  const made = refusingHost();
  t.after(made.cleanup);
  const attached = await made.call('web:do', 2, 'attached');
  assert.deepEqual(attached.refused, { title: REFUSAL.title, detail: REFUSAL.detail });
  assert.equal(attached.url, 'about:blank');
  const normal = refusingHost({ refuseWeb: null });
  t.after(normal.cleanup);
  assert.equal('refused' in await normal.call('web:do', 2, 'attached'), false);
});

test('without the sandbox links from the rest of Atmos never go to a tab: the system\'s browser has them (routeShell)', async t => {
  for (const refuseWeb of [REFUSAL, null]) {
    const made = refusingHost({ refuseWeb, more: { isWebExtension: () => true } });
    t.after(made.cleanup);
    // Atmos Browser listening for links, and "Open links in Atmos Browser" on.
    made.host.settings.setOptions({ openLinks: true });
    assert.equal(await made.call('web:link-listener', 'plugin:browser'), true);
    assert.equal(made.host.openLink('https://example.com/'), refuseWeb === null, refuseWeb ? 'refused' : 'with the sandbox');
    assert.equal(made.sent.filter(([, , type]) => type === 'open-link').length, refuseWeb ? 0 : 1);
  }
});

test('without the sandbox nothing a site sent is decoded: Set as Wallpaper refused before any decoder page', async t => {
  const decoder = pageDecoder();
  let wallpaper = null;
  const made = refusingHost({ decoder: decoder.View, setWallpaper: async image => { wallpaper = image; return null; } });
  t.after(made.cleanup);
  const url = `data:image/png;base64,${pngHead(10, 10).toString('base64')}`;
  await assert.rejects(made.call('web:do', 2, 'wallpaper', url), { message: REFUSAL.title });
  assert.equal(decoder.pages.length, 0);
  assert.equal(wallpaper, null);
});

test('an animation larger than 4K is scaled down to fit it, its shape kept; a page\'s data: address is "web-wallpaper"', async t => {
  const decoder = pageDecoder({ animation: { width: 7680, height: 4000, durations: [50_000, 50_000] } });
  let wallpaper = null;
  const made = hostWith({ decoder: decoder.View, setWallpaper: async image => { wallpaper = image; return null; } });
  t.after(made.cleanup);
  await made.call('web:do', 2, 'wallpaper', gifUrl(gifOf(2)));
  const [page] = decoder.pages;
  assert.deepEqual(page.canvas, [3840, 2000]);
  assert.deepEqual([page.config.width, page.config.height, page.config.bitrate], [3840, 2000, 24_000_000]);
  assert.deepEqual(page.fills[0], ['#000000', 0, 0, 3840, 2000], 'black, with no colour from the desktop');
  assert.deepEqual(page.drawn[0], [0, 0, 0, 3840, 2000]);
  assert.equal(wallpaper.name, 'web-wallpaper.webm');
});

test('an animation over a cap is refused: too many frames or pixels before it\'s encoded, longer than a minute as soon as it is', async t => {
  let wallpaper = null;
  const setWallpaper = async image => { wallpaper = image; return null; };
  const set = async animation => {
    const decoder = pageDecoder({ animation });
    const made = hostWith({ decoder: decoder.View, setWallpaper });
    t.after(made.cleanup);
    const error = await made.call('web:do', 2, 'wallpaper', gifUrl(gifOf(2))).then(() => null, caught => caught.message);
    return { error, page: decoder.pages[0] };
  };
  const many = await set({ width: 64, height: 64, durations: [], frameCount: 3601 });
  assert.equal(many.error, 'That animation has 3,601 frames: the wallpaper takes at most 3,600');
  assert.deepEqual([many.page.config, many.page.closed], [null, true]);
  const wide = await set({ width: 25000, height: 100, durations: [50_000, 50_000] });
  assert.equal(wide.error, 'That image is 25000 × 100 pixels: the wallpaper takes at most 20,000 a side and 100 million in all');
  assert.equal(wide.page.config, null);
  const long = await set({ width: 64, height: 64, durations: Array(90).fill(1_000_000) });
  assert.equal(long.error, 'That animation lasts more than a minute: the wallpaper takes at most 60 seconds');
  assert.equal(long.page.encoded.length, 60, 'stopped at the frame past a minute');
  assert.deepEqual([long.page.decoderClosed, long.page.closed], [true, true]);
  assert.equal(wallpaper, null);
});

test('an "animation" of one frame is a still: drawn again as one, a PNG', async t => {
  const decoder = pageDecoder({ size: () => [1, 1], animation: { width: 1, height: 1, durations: [100_000] } });
  let wallpaper = null;
  const made = hostWith({ decoder: decoder.View, setWallpaper: async image => { wallpaper = image; return null; } });
  t.after(made.cleanup);
  await made.call('web:do', 2, 'wallpaper', gifUrl(gifOf(2)));
  assert.equal(wallpaper.type, 'image/png');
  assert.equal(wallpaper.video, undefined);
  assert.deepEqual(decoder.pages.map(page => [page.url, page.closed]), [[policy.DECODER_URL, true], ['about:blank', true]]);
  assert.equal(decoder.pages[0].config, null);
});

test('a frame that won\'t decode after the first ends the video there, as a browser stops on it', async t => {
  const decoder = pageDecoder({ animation: { width: 8, height: 8, durations: [30_000, 30_000, 30_000, 30_000], broken: 2 } });
  let wallpaper = null;
  const made = hostWith({ decoder: decoder.View, setWallpaper: async image => { wallpaper = image; return null; } });
  t.after(made.cleanup);
  await made.call('web:do', 2, 'wallpaper', gifUrl(gifOf(2)));
  assert.equal(decoder.pages[0].encoded.length, 2);
  assert.equal(webmDuration(wallpaper.bytes), 60);
});

test('frames that come back wrong, or an encoder that fails: refused, the decoder closed, the wallpaper unchanged', async t => {
  let wallpaper = null;
  const setWallpaper = async image => { wallpaper = image; return null; };
  const set = async animation => {
    const decoder = pageDecoder({ animation: { width: 8, height: 8, durations: [40_000, 40_000, 40_000], ...animation } });
    const made = hostWith({ decoder: decoder.View, setWallpaper });
    t.after(made.cleanup);
    const error = await made.call('web:do', 2, 'wallpaper', gifUrl(gifOf(2))).then(() => null, caught => caught.message);
    assert.equal(decoder.pages[0].closed, true);
    return error;
  };
  assert.equal(await set({ chunk: frame => ({ timestamp: frame.timestamp, type: 'delta' }) }), 'That animation couldn’t be made a video (its first frame isn’t a key frame)');
  assert.equal(await set({ chunk: () => ({ timestamp: 0, type: 'key' }) }), 'That animation couldn’t be made a video (its frames came back out of order)');
  assert.equal(await set({ chunk: frame => ({ timestamp: frame.timestamp + 200_000, type: 'key' }) }), 'That animation couldn’t be made a video (its frames came back out of order)');
  assert.equal(await set({ encoderFails: true }), 'That animation couldn’t be made a video (EncodingError: Encoding error.)');
  assert.equal(await set({ broken: 0 }), 'That image couldn’t be read (EncodingError: Failed to decode frame.)');
  assert.equal(wallpaper, null);
});

// ── Pop-up windows: Core's options only; names kept to their own tab ───────

/** A window, a view and a page, as framePopup uses them. */
function popupFakes() {
  const windows = [];
  class FakeWindow extends EventEmitter {
    static fromWebContents() { return null; }
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), { isDestroyed: () => false, loadURL: async () => {} });
      this.contentView = { addChildView() {} };
      windows.push(this);
    }
    isDestroyed() { return !!this.destroyed; }
    destroy() { this.destroyed = true; }
    getContentSize() { return [this.options.width, this.options.height]; }
    setTitle(text) { (this.titles ||= []).push(text); }
  }
  class FakeView { setBackgroundColor() {} setBounds() {} }
  const page = () => Object.assign(new EventEmitter(), {
    destroyed: false, isDestroyed() { return this.destroyed; }, getURL: () => 'https://accounts.example/', getTitle: () => '',
  });
  return { FakeWindow, FakeView, windows, page };
}

test("a pop-up's window is made by Core from its own options, never from the page's features", t => {
  const { FakeWindow, FakeView, windows, page } = popupFakes();
  const made = refusingHost({ refuseWeb: null, decoder: FakeView, more: { BrowserWindow: FakeWindow } });
  t.after(made.cleanup);
  made.tab.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left' });
  const answer = made.open({ url: 'https://accounts.example/login', disposition: 'new-window', features: 'width=500,height=600,frame=no,alwaysOnTop=yes,show=no' });
  assert.equal(answer.action, 'allow');
  assert.equal(typeof answer.createWindow, 'function', 'on every system: Electron never makes it from what the page asked');
  // What Electron gives createWindow: the parsed features, Core's options over them.
  const contents = page();
  assert.equal(answer.createWindow({ show: false, frame: true, alwaysOnTop: true, fullscreen: true, kiosk: true, ...answer.overrideBrowserWindowOptions, webContents: contents }), contents);
  const opened = windows[0].options;
  assert.equal(opened.show, true);
  for (const key of ['alwaysOnTop', 'fullscreen', 'kiosk']) assert.equal(opened[key], undefined, key);
  assert.equal(opened.frame, process.platform === 'linux' ? false : undefined, "Atmos's bar on Linux, the system's frame elsewhere");
});

test("a pop-up's name is its own tab's: another tab's window.open with it becomes a tab of its own session", t => {
  const { FakeWindow, FakeView, page } = popupFakes();
  const made = refusingHost({ refuseWeb: null, decoder: FakeView, more: { BrowserWindow: FakeWindow } });
  t.after(made.cleanup);
  const click = tab => tab.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left' });
  click(made.tab);
  const first = made.open({ url: 'https://accounts.example/login', disposition: 'new-window', frameName: 'signin', features: 'width=500,height=600' });
  const popup = page();
  first.createWindow({ ...first.overrideBrowserWindowOptions, webContents: popup });
  // Another tab (a private one, say) opening a window by that name.
  let otherHandler = null;
  const other = Object.assign(new EventEmitter(), {
    id: 3, getURL: () => 'https://other.example/', getType: () => 'webview', isDestroyed: () => false, session: made.tab.session,
    setWindowOpenHandler: fn => { otherHandler = fn; },
  });
  made.host.applyPolicy(other);
  click(other);
  assert.deepEqual(otherHandler({ url: 'https://evil.example/', disposition: 'new-window', frameName: 'signin', features: 'width=500,height=600' }), { action: 'deny' });
  // Its own tab may use it again (the window Electron already has); once it's gone, so may anyone.
  click(made.tab);
  assert.equal(made.open({ url: 'https://accounts.example/again', disposition: 'new-window', frameName: 'signin', features: 'width=500' }).action, 'allow');
  popup.destroyed = true;
  popup.emit('destroyed');
  click(other);
  assert.equal(otherHandler({ url: 'https://other.example/login', disposition: 'new-window', frameName: 'signin', features: 'width=500' }).action, 'allow');
});

// ── Private browsing: a session of its own each time ────────────────────────

test('each private browsing gets a session of its own: a private tab after the last one closed shares nothing with it', async t => {
  const made = hostWith();
  t.after(made.cleanup);
  const attach = partition => {
    const webPreferences = {};
    const params = { partition, src: 'about:blank' };
    const atmos = made.tab.hostWebContents;
    atmos.getURL = () => 'atmos-app://local/index.html';
    made.host.attachWebview(atmos, { preventDefault() { throw new Error('refused'); } }, webPreferences, params);
    return { webPreferences, params };
  };
  const first = attach(policy.PRIVATE_PARTITION);
  assert.equal(first.webPreferences.partition, policy.privatePartition(1));
  assert.equal(first.params.partition, policy.privatePartition(1));
  assert.equal(attach(policy.PARTITION).webPreferences.partition, policy.PARTITION, 'ordinary tabs as ever');
  // A private tab in it, closed: the last one.
  const firstSession = made.session.fromPartition(policy.privatePartition(1));
  const cleared = [];
  for (const method of ['clearStorageData', 'clearCache', 'clearAuthCache', 'clearHostResolverCache', 'closeAllConnections']) firstSession[method] = async () => { cleared.push(method); };
  made.tab.session = firstSession;
  Object.assign(made.tab, { close() { this.emit('destroyed'); } });
  assert.equal(made.host.isWebSession(firstSession), true);
  made.host.applyPolicy(made.tab);
  await made.call('web:do', 2, 'close');
  // The next private tab: the next session, at once (it doesn't wait for the clearing, R27).
  assert.equal(attach(policy.PRIVATE_PARTITION).webPreferences.partition, policy.privatePartition(2));
  const secondSession = made.session.fromPartition(policy.privatePartition(2));
  assert.notEqual(secondSession, firstSession);
  assert.equal(made.host.isWebSession(secondSession), true);
  assert.equal(made.host.isWebSession(firstSession), true, 'the last one\'s pages may still be closing');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(cleared, ['clearStorageData', 'clearCache', 'clearAuthCache', 'clearHostResolverCache', 'closeAllConnections'], 'the old session is still cleared, for its memory');
});

// ── Site icons: one fetch per tab, a few at once ────────────────────────────

test("a page changing its icon in a loop: one fetch for the tab (the one before stopped), a few at once in all, a failed one not asked again", async t => {
  const requests = [];
  const net = {
    request: ({ url }) => {
      const request = Object.assign(new EventEmitter(), {
        url, aborted: false, setHeader() {}, end() {}, abort() { this.aborted = true; },
        fail() { this.emit('response', Object.assign(new EventEmitter(), { statusCode: 404, headers: {} })); },
      });
      requests.push(request);
      return request;
    },
  };
  const made = hostWith({ pageUrl: 'https://site.example/', net });
  t.after(made.cleanup);
  made.host.applyPolicy(made.tab);
  const tick = () => new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 50; i++) made.tab.emit('page-favicon-updated', {}, [`https://site.example/icon.png?n=${i}`]);
  await tick();
  assert.equal(requests.filter(request => !request.aborted).length, 1, 'only the newest is being fetched for the tab');
  // Five other tabs' icons at once: at most ICON_FETCHES (4) in flight.
  const tabs = [];
  for (let id = 10; id < 15; id++) {
    const other = Object.assign(new EventEmitter(), {
      id, hostWebContents: made.tab.hostWebContents, getURL: () => 'https://site.example/', getType: () => 'webview', isDestroyed: () => false,
      session: made.tab.session, setWindowOpenHandler() {},
    });
    made.host.applyPolicy(other);
    tabs.push(other);
  }
  const before = requests.length;
  for (const other of tabs) other.emit('page-favicon-updated', {}, [`https://site.example/tab-${other.id}.png`]);
  await tick();
  assert.equal(requests.filter(request => !request.aborted).length, 4, 'four in all (the first tab\'s among them): the others wait their turn');
  assert.equal(requests.length, before + 3);
  // One fails: the waiting one goes, and the failed icon isn't fetched again.
  const failed = requests.slice(before).find(request => !request.aborted);
  failed.fail();
  await tick(); await tick();
  assert.equal(requests.length, before + 4, 'a waiting one started');
  const asked = requests.length;
  const owner = tabs.find(other => failed.url.endsWith(`tab-${other.id}.png`));
  owner.emit('page-favicon-updated', {}, [failed.url]);
  await tick();
  assert.equal(requests.length, asked, 'not asked for again');
});

// ── Titles a page changes as fast as it likes ───────────────────────────────

test("a page's title ticker reaches the browser a few times a second, not each time; a pop-up's bar likewise, a new site at once", async t => {
  const { FakeWindow, FakeView, windows, page } = popupFakes();
  const made = refusingHost({ refuseWeb: null, decoder: FakeView, more: { BrowserWindow: FakeWindow } });
  t.after(made.cleanup);
  const states = () => made.sent.filter(([, , type]) => type === 'state').length;
  const before = states();
  for (let i = 0; i < 100; i++) made.tab.emit('page-title-updated', {}, `tick ${i}`);
  assert.equal(states() - before, 1, 'the first at once, the rest after');
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(states() - before, 2, 'one more, with the last title');
  // A pop-up.
  made.tab.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left' });
  const answer = made.open({ url: 'https://accounts.example/login', disposition: 'new-window', features: 'width=500,height=600' });
  const popup = page();
  let url = 'https://accounts.example/';
  let title = 'Sign in';
  Object.assign(popup, { getTitle: () => title, getURL: () => url });
  answer.createWindow({ ...answer.overrideBrowserWindowOptions, webContents: popup });
  const win = windows.at(-1);
  const shownBefore = win.titles.length;
  for (let i = 0; i < 50; i++) { title = `tick ${i}`; popup.emit('page-title-updated', { preventDefault() {} }); }
  assert.equal(win.titles.length - shownBefore, 1, 'its first new title at once, not fifty');
  url = 'https://evil.example/';
  popup.emit('did-navigate');
  assert.equal(win.titles.at(-1), `${policy.siteOf(url)} — tick 49`, 'a new site shows at once');
});

// ── "Leave site?" without holding Atmos ─────────────────────────────────────

test('"Leave site?" for the address bar, Back or a reload is asked without waiting; Leave sends the page there again, once', async t => {
  const asked = [];
  let answer = 0;
  const dialog = {
    showMessageBox: async (...args) => { asked.push(['async', args.at(-1).message]); return { response: answer }; },
    showMessageBoxSync: (...args) => { asked.push(['sync', args.at(-1).message]); return 1; },
  };
  const made = refusingHost({ refuseWeb: null, more: { dialog } });
  t.after(made.cleanup);
  let backs = 0;
  made.tab.navigationHistory = { canGoBack: () => true, canGoForward: () => false, clear() {}, goBack: () => { backs += 1; } };
  const objection = () => { const event = { left: false, preventDefault() { this.left = true; } }; made.tab.emit('will-prevent-unload', event); return event; };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  // The address bar: the page objects.
  assert.equal(await made.call('web:do', 2, 'navigate', 'https://next.example/'), 'loading');
  const first = objection();
  assert.equal(first.left, false, 'it stays for now: nothing waits for the answer');
  await settle();
  assert.deepEqual(asked, [['async', 'Leave site?']]);
  assert.deepEqual(made.loaded, ['https://next.example/', 'https://next.example/'], 'Leave: sent there again');
  assert.equal(objection().left, true, '…its objection let go that once');
  assert.equal(objection().left, false, 'and only once');
  await settle();
  await new Promise(resolve => setTimeout(resolve, 5));
  // Back, answered Cancel: it stays, and nothing is done again.
  answer = 1;
  asked.length = 0;
  await made.call('web:do', 2, 'back');
  assert.equal(backs, 1);
  objection();
  await settle();
  assert.equal(backs, 1);
  // The page's own navigation (where it goes isn't known yet): asked as before, quiet after a Cancel.
  answer = 0;
  asked.length = 0;
  await new Promise(resolve => setTimeout(resolve, 5));
  made.tab.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'left' });
  objection();
  assert.deepEqual(asked, [['sync', 'Leave site?']]);
});
