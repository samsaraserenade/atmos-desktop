'use strict';
/**
 * Files extensions save (atmos.files.save, SDK 1.10), once you've chosen
 * where in Atmos's save dialog (main.js extensions:save-file): each is a
 * token for the extension that asked, to write once, within TARGET_MS (a
 * song renders after its file is chosen).
 *
 * Its bytes come in two steps (extensions:write-file), so none cross into
 * the Atmos page or the main process for a token nobody was given, nor more
 * than MAX_BYTES: first their size, checked with the token (this
 * extension's, still fresh) before the page reads the frame's Blob; then
 * the bytes, that many. One write in flight for each extension: the next is
 * answered once that one is written, or WRITE_MS after it was let through
 * if its bytes never came (its frame went).
 */
const crypto = require('crypto');

const TARGET_MS = 10 * 60 * 1000;
const MAX_BYTES = 1024 * 1024 * 1024;
const WRITE_MS = 60 * 1000;
const STALE = 'that file was chosen too long ago, or written already: save it again';

function createSaveTargets({ now = () => Date.now(), maxBytes = MAX_BYTES, targetMs = TARGET_MS, writeMs = WRITE_MS } = {}) {
  const targets = new Map(); // token -> { ref, path, expires, size, release }
  const writing = new Map(); // ref -> its write in flight (a promise, settled as it's done)
  const fresh = (ref, token) => {
    const target = typeof token === 'string' ? targets.get(token) : null;
    return target && target.ref === ref && target.expires >= now() ? target : null;
  };

  return {
    /** A file chosen for `ref` ("kind:id") at `filePath`: its token. */
    add(ref, filePath) {
      const token = crypto.randomBytes(16).toString('hex');
      targets.set(token, { ref, path: filePath, expires: now() + targetMs, size: null, release: null });
      return token;
    },
    /**
     * Before its bytes are read: may `ref` write `size` bytes to the file
     * `token` names? { ready: true } once no other write of its is in
     * flight, or { refused }.
     */
    async ready(ref, token, size) {
      if (!Number.isSafeInteger(size) || size < 0) throw new TypeError('write(data): a size is a whole number of bytes');
      let target = fresh(ref, token);
      if (!target || target.release) return { refused: STALE };
      if (size > maxBytes) {
        targets.delete(token);
        return { refused: 'a file is 1 GB at most' };
      }
      while (writing.has(ref)) await writing.get(ref);
      // Chosen too long ago while it waited, or let through already.
      target = fresh(ref, token);
      if (!target || target.release) return { refused: STALE };
      let settle;
      const done = new Promise(resolve => { settle = resolve; });
      const timer = setTimeout(() => target.release(), writeMs);
      timer.unref?.();
      writing.set(ref, done);
      target.size = size;
      target.release = () => {
        clearTimeout(timer);
        if (writing.get(ref) === done) writing.delete(ref);
        settle();
      };
      return { ready: true };
    },
    /**
     * Its bytes, once: { path, release } to write them to (call release()
     * when they're written, or not), or { refused }. Only as many as
     * ready() let through for that token.
     */
    take(ref, token, bytes) {
      const target = typeof token === 'string' ? targets.get(token) : null;
      if (!target || target.ref !== ref) return { refused: STALE };
      targets.delete(token);
      if (!(bytes instanceof Uint8Array)) {
        target.release?.();
        throw new TypeError('write(data): data must be bytes');
      }
      if (!target.release || bytes.byteLength !== target.size) {
        target.release?.();
        return { refused: 'its size wasn’t asked about first: save it again' };
      }
      return { path: target.path, release: target.release };
    },
  };
}

module.exports = { createSaveTargets, TARGET_MS, MAX_BYTES, WRITE_MS };
