'use strict';
/**
 * Deleting what a removed extension kept in its origin (main.js
 * _clearRemovedStorage). Chromium keys a frame's storage by the page it's in
 * as well as its own origin, so it's deleted from a frame in that origin, in
 * a hidden page of Atmos's own origin: only frames inside an atmos-app page
 * see the storage extensions' frames use in the Atmos window.
 */
const TIMEOUT_MS = 60_000;
const FRAME_TIMEOUT_MS = 20_000;

/** Run in the hidden page: opens `origin`'s frame (storage-clear.js), asks it to delete everything there, resolves the names deleted. */
function clearScript(origin) {
  return `(async origin => {
    const frame = document.createElement('iframe');
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('a storage frame did not load')), ${FRAME_TIMEOUT_MS});
      frame.onload = () => { clearTimeout(timer); resolve(); };
      frame.src = origin + '/__atmos/storage-clear.html';
      document.body.append(frame);
    });
    return new Promise((resolve, reject) => {
      window.addEventListener('message', event => {
        if (event.source !== frame.contentWindow || !event.data?.atmosStorageCleared) return;
        if (event.data.error) reject(new Error(event.data.error)); else resolve(event.data.deleted);
      });
      frame.contentWindow.postMessage({ atmosStorage: 'clear' }, origin);
    });
  })(${JSON.stringify(origin)})`;
}

/**
 * @param {object} options
 * @param {typeof import('electron').WebContentsView} options.WebContentsView
 * @param {string} options.scheme     extensions' scheme (atmos-ext)
 * @param {string} options.appOrigin  Atmos's own pages' origin (atmos-app://local)
 */
function createStoragePage({ WebContentsView, scheme, appOrigin }) {
  let clearing = null;
  return {
    /** The host whose storage is being deleted (only then is it served storage-clear.html), else null. */
    clearing: () => clearing,
    /** Every IndexedDB database and localStorage key of `host` deleted; resolves their names. */
    async clear(host) {
      const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      clearing = host;
      let timer;
      try {
        await view.webContents.loadURL(`${appOrigin}/__atmos/storage.html`);
        const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`it took longer than ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS); });
        return await Promise.race([view.webContents.executeJavaScript(clearScript(`${scheme}://${host}`)), timeout]);
      } finally {
        clearTimeout(timer);
        clearing = null;
        view.webContents.close();
      }
    },
  };
}

module.exports = { createStoragePage, clearScript };
