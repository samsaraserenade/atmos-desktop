'use strict';
/**
 * The extensions running now, and their files served to their windows over
 * atmos-ext:// (moved out of main.js 25 Dec 2026, as it was). What each may
 * load is decided in atmos-ext-protocol.cjs.
 *
 *   createExtensionServing({ electron, coreDir, catalog, trust(), isActive, storageClearing() })
 *   → { activeEntries(), framedEntries(), registerProtocol() }   the last once Electron is ready
 */
const path = require('path');
const frames = require('../../js/core/extension-frames.cjs');
const { createFrameAccess, createAtmosExtHandler } = require('../../js/core/atmos-ext-protocol.cjs');

function createExtensionServing({ electron, coreDir, catalog: _catalog, trust: _trust, isActive: _isActive, storageClearing: _storageClearing }) {
  const { protocol } = electron;

  function _activeEntries() {
    return [..._catalog.list('plugins'), ..._catalog.list('services')].filter(_isActive);
  }

  function _framedEntries() {
    return _activeEntries().filter(entry => frames.resolveRuntime(entry) === 'frame');
  }

  // Which frame origins may use a library's modules:
  // atmos-ext-protocol.cjs (createFrameAccess).
  const _frameAccess = createFrameAccess({
    framedEntries: () => _framedEntries(),
    trustOf: entry => _trust().get(entry),
    findService: id => _catalog.find('services', id),
    isActive: entry => _isActive(entry),
  });

  function _registerAtmosExtProtocol() {
    const handler = createAtmosExtHandler({
      framedEntries: _framedEntries,
      trustOf: entry => _trust().get(entry),
      libraryService: _frameAccess.libraryService,
      libraryOriginsFor: _frameAccess.libraryOriginsFor,
      originMayUseLibrary: _frameAccess.originMayUseLibrary,
      storageClearing: () => _storageClearing(),
      sdkDir: path.join(coreDir, 'js', 'sdk'),
      storageClearScript: path.join(coreDir, 'js', 'core', 'storage-clear.js'),
    });
    protocol.handle('atmos-ext', request => handler.handle(request));
  }

  return { activeEntries: _activeEntries, framedEntries: _framedEntries, registerProtocol: _registerAtmosExtProtocol };
}

module.exports = { createExtensionServing };
