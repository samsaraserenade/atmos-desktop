'use strict';
/**
 * Atmos's picker socket (docs/ATMOS_FILES.md, "The file chooser"):
 * $XDG_RUNTIME_DIR/atmos/picker.sock, in Atmos's own runtime folder (0700),
 * the socket itself 0600. Whoever asks (the portal helper, linux/atmos-portal,
 * for any app that asks the desktop to pick or save files) writes one JSON
 * line, a request (files-pick.cjs cleanRequest), and gets one JSON line
 * back:
 *
 *   { response: 0, uris: ['file:///…'], filter: <index or null> }  chosen
 *   { response: 1 }                                                 cancelled
 *   { response: 2, error: 'EINVAL' }                                refused
 *
 * `filter` is the filter chosen, by its place in the request's own list:
 * the filters Atmos left out (nothing it can match) still counted.
 *
 * One picker at a time: a request waits for the one before; an app with a
 * request waiting already (by its app id) is refused another (EBUSY: the
 * portal helper gives it to GTK's dialog). Hanging up before the answer
 * cancels it (its window closes). `ask(request, signal, nonce)` shows Atmos
 * Files' picker and resolves { paths, filter } (paths as byte strings;
 * filter, an index in the request's filters as cleaned) or null. `nonce` is
 * the request's own: the window's answer must carry it (main.js), so what a
 * window chose while it showed another request never answers this one.
 */
const crypto = require('crypto');
const { cleanRequest, uriOf } = require('./files-pick.cjs');

const MAX_LINE = 64 * 1024;
const READ_MS = 5000;

function createPickerServer({ net, fs, socketPath, ask, globs2 = () => '', log = () => {}, nonce = () => crypto.randomBytes(16).toString('hex') }) {
  let server = null;
  let queue = Promise.resolve();
  // The apps (by the portal's app id) with a request waiting, queued or shown: one each. Another
  // from the same app meanwhile is turned down (its dialog is GTK's), so an app can't fill the
  // queue to have one land under your typing. A request with no app id can't be told from
  // another's, so it isn't held to this.
  const waiting = new Set();

  function answer(socket, reply) {
    if (socket.destroyed) return;
    socket.end(`${JSON.stringify(reply)}\n`);
  }

  function handle(socket) {
    let buffer = '';
    let done = false;
    let app = null; // the app id whose place this request holds, until it's answered or hung up
    const release = () => { if (app !== null) { waiting.delete(app); app = null; } };
    const aborter = new AbortController();
    const timer = setTimeout(() => { if (!done) { done = true; answer(socket, { response: 2, error: 'ETIMEDOUT' }); } }, READ_MS);
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('close', () => { clearTimeout(timer); aborter.abort(); release(); });
    socket.on('data', chunk => {
      if (done) return;
      buffer += chunk;
      if (buffer.length > MAX_LINE) { done = true; answer(socket, { response: 2, error: 'E2BIG' }); return; }
      const end = buffer.indexOf('\n');
      if (end === -1) return;
      done = true;
      clearTimeout(timer);
      let request;
      try { request = cleanRequest(JSON.parse(buffer.slice(0, end)), { globs2: globs2() }); }
      catch (error) { answer(socket, { response: 2, error: error.code || 'EINVAL' }); return; }
      log(`[files] a ${request.kind} picker asked${request.app ? ` (${request.app})` : ''}`);
      if (request.app) {
        if (waiting.has(request.app)) { answer(socket, { response: 2, error: 'EBUSY' }); return; }
        waiting.add(app = request.app);
      }
      // One at a time: this one once the one before has its answer.
      queue = queue.then(async () => {
        try {
          if (aborter.signal.aborted) return;
          let chosen = null;
          try { chosen = await ask(request, aborter.signal, nonce()); }
          catch (error) { answer(socket, { response: 2, error: error.code || 'EFAIL' }); return; }
          if (!chosen || !Array.isArray(chosen.paths) || !chosen.paths.length) { answer(socket, { response: 1 }); return; }
          // The filter chosen, counted in the asker's list, not Atmos's cleaned one.
          const filter = Number.isInteger(chosen.filter) ? request.filters[chosen.filter]?.from ?? null : null;
          answer(socket, { response: 0, uris: chosen.paths.map(uriOf), filter });
        } finally { release(); }
      });
    });
  }

  return {
    /** Listening, the socket made only for you; an old one of Atmos's (it ended) replaced, anything else left. */
    async start() {
      try {
        const stat = await fs.promises.lstat(socketPath);
        if (!stat.isSocket()) throw Object.assign(new Error('Something else is where the picker socket goes'), { code: 'EEXIST' });
        await fs.promises.unlink(socketPath);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
      server = net.createServer(handle);
      await new Promise((resolve, reject) => { server.once('error', reject); server.listen(socketPath, resolve); });
      await fs.promises.chmod(socketPath, 0o600);
      return socketPath;
    },
    async stop() {
      if (!server) return;
      server.close();
      server = null;
      await fs.promises.unlink(socketPath).catch(() => {});
    },
  };
}

module.exports = { createPickerServer, MAX_LINE };
