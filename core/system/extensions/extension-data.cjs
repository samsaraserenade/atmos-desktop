'use strict';
/**
 * What each extension saves (atmos.state, a file each: extension-state.cjs)
 * and what a removed one leaves, deleted (moved out of main.js 25 Dec 2026,
 * as it was).
 *
 *   createExtensionData({ electron, page, ROLE, mustActFor, catalog, manager, web(), appOrigin })
 *   → { cleanUpRemoved(), clearRemovedStorage(), takeCleanup(), storageClearing() }
 */
const path = require('path');
const frames = require('../../js/core/extension-frames.cjs');
const { createExtensionStateStore } = require('../../js/core/extension-state.cjs');
const { createStoragePage } = require('../../js/core/storage-page.cjs');

function createExtensionData({ electron, page: _page, ROLE, mustActFor: _mustActFor, catalog: _catalog, manager: _manager, web: _web, appOrigin: _APP_ORIGIN }) {
  const { app, session, WebContentsView } = electron;

  // ── Each extension's atmos.state, in a file of its own (extension-state.cjs) ─
  const _stateStore = createExtensionStateStore({ dir: path.join(app.getPath('userData'), 'extension-state') });

  /** kind:id of a listed extension, or an error. */
  function _checkedExtension(kind, id) {
    if (!['plugin', 'service'].includes(kind) || typeof id !== 'string' || !_catalog.find(`${kind}s`, id)) {
      throw new Error(`not an extension: ${kind}:${id}`);
    }
    return { kind, id };
  }

  // ── Extensions' saved data, and what a removed one leaves ────────────────────
  _page.handle('extension-state:load-all', [ROLE.desktop], () => _stateStore.loadAll());
  _page.handle('extension-state:save', [ROLE.desktop], (event, kind, id, data) => {
    _checkedExtension(kind, id);
    _mustActFor(event, `${kind}:${id}`);
    _stateStore.save(kind, id, data);
    return true;
  });
  // The same, synchronously: the page's last writes as it unloads (quitting,
  // restarting), when an asynchronous reply would never arrive.
  _page.on('extension-state:save-sync', [ROLE.desktop], (event, kind, id, data) => {
    try {
      _checkedExtension(kind, id);
      _mustActFor(event, `${kind}:${id}`);
      _stateStore.save(kind, id, data);
      event.returnValue = true;
    } catch (error) {
      console.warn(`[extensions] could not save ${kind}:${id}'s state:`, error.message);
      event.returnValue = false;
    }
  }, { refused: false });

  // Extensions removed with their data: the page forgets their state
  // namespaces (it asks once, at boot), and origins of their own lose their
  // storage (_clearRemovedStorage, once the schemes are registered). The
  // manager lists them until every delete has worked, so a failed one is
  // tried again at the next start.
  const _dataCleanup = []; // { kind, id, failed, browsing }
  function _cleanUpRemovedData() {
    for (const { kind, id } of _manager.dataCleanup()) {
      const job = { kind, id, failed: false };
      _dataCleanup.push(job);
      try { _stateStore.remove(kind, id); } catch (error) { job.failed = true; console.warn(`[extensions] could not delete ${kind}:${id}'s state:`, error.message); }
      // Atmos Browser's: its session (cookies, storage, cache) and site settings.
      job.browsing = _web().forgetExtensionData(`${kind}:${id}`)
        .catch(error => { job.failed = true; console.warn(`[extensions] could not delete ${kind}:${id}'s browsing data:`, error.message); });
    }
  }

  /**
   * The IndexedDB databases and localStorage of extensions removed with their
   * data, in origins of their own. Chromium keys a frame's storage by the page
   * it's in as well as its own origin, so clearStorageData({ origin }) doesn't
   * reach what frames in the Atmos window stored: it's deleted from frames in
   * Core's hidden storage page instead (storage-page.cjs).
   * Before the window, so no frame of the same id holds it open.
   */
  const _storagePage = createStoragePage({ WebContentsView, scheme: frames.SCHEME, appOrigin: _APP_ORIGIN });
  async function _clearRemovedStorage() {
    for (const job of _dataCleanup) {
      const { kind, id } = job;
      for (const host of [`${kind}-${id}`, `first-party-${kind}-${id}`]) {
        const origin = `${frames.SCHEME}://${host}`;
        try {
          await session.defaultSession.clearStorageData({ origin });
          const deleted = await _storagePage.clear(host);
          if (deleted?.length) console.log(`[extensions] deleted ${kind}:${id}'s storage in ${origin}:`, deleted.join(', '));
        } catch (error) {
          job.failed = true;
          console.warn(`[extensions] could not delete ${kind}:${id}'s storage in ${origin}:`, error.message);
        }
      }
      await job.browsing;
      // Installed again: what it keeps from now on is new (even one waiting
      // for approval can be approved and run this session), which a later
      // retry would delete, so this was the last try.
      const entry = _catalog.find(`${kind}s`, id);
      try {
        if (!job.failed || entry) _manager.finishDataCleanup(kind, id);
        else if (_manager.dataCleanupFailed(kind, id)) console.warn(`[extensions] gave up deleting ${kind}:${id}'s data after three tries`);
        else console.warn(`[extensions] ${kind}:${id}'s data will be deleted again at the next start`);
      } catch (error) {
        console.warn(`[extensions] could not record ${kind}:${id}'s data deletion:`, error.message);
      }
    }
  }

  return {
    cleanUpRemoved: _cleanUpRemovedData, clearRemovedStorage: _clearRemovedStorage,
    /** What was removed with its data, once: the page forgets their state namespaces. */
    takeCleanup: () => _dataCleanup.splice(0).map(({ kind, id }) => ({ kind, id })),
    storageClearing: () => _storagePage.clearing(),
  };
}

module.exports = { createExtensionData };
