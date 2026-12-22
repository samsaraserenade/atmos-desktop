/**
 * Deletes everything a removed extension kept in this origin, when Core's
 * hidden storage page asks (storage-page.cjs). Served at
 * /__atmos/storage-clear.js only while that origin is being cleared.
 */
(() => {
  'use strict';
  const deleteDb = name => new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error(`${name} is open elsewhere`));
  });
  window.addEventListener('message', async event => {
    if (event.source !== window.parent || event.data?.atmosStorage !== 'clear') return;
    const reply = message => window.parent.postMessage({ atmosStorageCleared: true, ...message }, '*');
    try {
      const names = (await indexedDB.databases()).map(db => db.name).filter(Boolean);
      for (const name of names) await deleteDb(name);
      const keys = Object.keys(localStorage);
      localStorage.clear();
      reply({ deleted: [...names, ...keys] });
    } catch (error) {
      reply({ error: String(error?.message || error) });
    }
  });
})();
