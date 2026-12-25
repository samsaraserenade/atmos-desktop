'use strict';
/**
 * A developer folder running in a plugin's place (moved out of main.js 25 Dec
 * 2026, as it was): who may have one, choosing it and clearing it. Loading it
 * is the catalog's (extension-catalog.cjs).
 *
 *   createExtensionStandIns({ electron, page, ROLE, catalog, trust(), extensionPreferences(), ... })
 *   → { standInBase(entry) }
 */
const fs = require('fs');
const path = require('path');
const { standInProblem, readManifest } = require('../../js/core/extension-catalog.cjs');

function createExtensionStandIns({
  electron, page: _page, ROLE, catalog: _catalog, trust: _trust, extensionPreferences: _extensionPreferences,
  settingsParent: _settingsParent, choose: _choose, broadcastManager: _broadcastManager,
}) {
  const { dialog } = electron;

  // ── Developer stand-ins (21 October 2026) ────────────────────────────────────
  // A developer folder may run in a plugin's place, as it, with its
  // storage and saved state, once the user lets it: Settings → Extensions, on
  // that plugin's row. The folder is chosen and the risk confirmed here, in
  // the system's own dialogs, so the page asks only for the plugin's id and
  // a click in each dialog is what sets it; extension frames can't reach this
  // channel at all (ipc-gate.cjs), and no flag sets it. It applies at the
  // next start (the catalog decides then whether the folder may load).
  // Clearing it is one click, no question.
  /**
   * The copy a developer folder may stand in for: one in Atmos's own files, or one installed here and approved
   * (the folder runs on that approval); null for anything else.
   */
  function _standInBase(entry) {
    if (!entry || entry.kind !== 'plugin' || entry.source === 'developer') return null;
    if (entry.source === 'bundled') return entry;
    return entry.source === 'installed' && _trust()?.get(entry)?.status === 'approved' ? entry : null;
  }

  _page.handle('extensions:choose-stand-in', [ROLE.desktop], async (event, id) => {
    const entry = typeof id === 'string' ? _catalog.find('plugins', id) : null;
    const base = entry?.standIn?.base || _standInBase(entry);
    if (!base) throw new Error('Only a plugin approved here can have a developer folder stand in for it');
    const copy = 'installed copy';
    const name = base.manifest?.displayName || base.id;
    // Asked over Settings' own window (_settingsParent), as Add from file is.
    const win = _settingsParent(event);
    const pick = {
      title: `Developer folder for ${name}`,
      buttonLabel: 'Choose',
      properties: ['openDirectory', 'dontAddToRecent'],
    };
    const picked = await _choose(event, pick);
    if (picked.canceled || !picked.filePaths?.[0]) return null;
    const folder = path.resolve(picked.filePaths[0]);
    const problem = standInProblem({ id: base.id, folder, manifest: readManifest(folder), base });
    if (problem) throw new Error(`${folder} can't stand in for ${name}: ${problem}`);
    const hasMain = fs.existsSync(path.join(folder, 'main.cjs'));
    const question = {
      type: 'warning', buttons: ['Cancel', 'Let it stand in'], defaultId: 0, cancelId: 0, noLink: true,
      title: 'Let a developer folder stand in?',
      message: `Let ${folder} stand in for ${name}?`,
      detail: `Its code will run as ${name}, instead of the ${copy}, with ${name}'s permissions and its saved data (settings, connections and everything it keeps). `
        + `It is unsigned: Atmos doesn\u2019t check it, and it reloads whenever its files change.${base.source === 'installed' ? ' It runs only while the installed copy is approved.' : ''}`
        + (hasMain ? ` It has main-process code (main.cjs), which runs inside Atmos with full access to your files and computer.` : '')
        + `\n\nAnything that can write to this folder can change what ${name} does. Allow it only for a folder you are developing yourself.`
        + `\n\nIt takes effect when Atmos restarts. To stop, use Settings \u2192 Extensions; the ${copy} runs again after a restart.`,
    };
    const { response } = win ? await dialog.showMessageBox(win, question) : await dialog.showMessageBox(question);
    if (response !== 1) return null;
    _extensionPreferences().setStandIn(base.id, folder);
    console.log(`[extensions] ${folder} will stand in for plugin '${base.id}' from the next start`);
    _broadcastManager();
    return { folder, restartRequired: true };
  });

  _page.handle('extensions:clear-stand-in', [ROLE.desktop], async (_event, id) => {
    if (typeof id !== 'string') throw new Error('Invalid developer stand-in');
    const cleared = _extensionPreferences().clearStandIn(id);
    if (cleared) console.log(`[extensions] plugin '${id}': its developer stand-in is off from the next start`);
    _broadcastManager();
    return { cleared, restartRequired: !!_catalog.find('plugins', id)?.standIn };
  });
  return { standInBase: _standInBase };
}

module.exports = { createExtensionStandIns };
