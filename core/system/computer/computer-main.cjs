'use strict';
/**
 * This computer, in the main process: Settings → System's Default apps
 * (default-apps.cjs) and Updates (system-updates.cjs).
 *
 *   createComputerMain({ electron, page, ROLE, runProgram, answer, appCatalog, runInTerminal })
 *     page, ROLE   the gate every channel is registered through
 *     answer       devices-main.cjs's: a call's result as { ok, ... } or { ok: false, error }
 */
const fs = require('fs');
const path = require('path');
const { handlerRuns } = require('../files/host/files-open.cjs');
const { createDefaultApps } = require('./default-apps.cjs');
const { createSystemUpdates, ensureDbWith } = require('./system-updates.cjs');

function createComputerMain({
  electron, page: _page, ROLE, runProgram: _runProgram, answer: _answer,
  appCatalog: _appCatalog, runInTerminal: _runInTerminal,
}) {

  // The default apps (default-apps.cjs, 19 Dec).
  let _defaultAppsMade = null;
  function _defaultApps() {
    _defaultAppsMade ??= createDefaultApps({
      // It may hang: stopped after 10 s.
      run: (file, args) => _runProgram('/usr/bin/timeout', ['10', file, ...args]),
      exists: file => fs.existsSync(file),
      entryFor: id => _appCatalog().entryFor(id),
      listed: id => _appCatalog().list().some(item => item.id === id),
      runsIt: id => { try { const exec = _appCatalog().execFor(id); return typeof exec === 'string' && handlerRuns(exec); } catch { return true; } },
    });
    return _defaultAppsMade;
  }
  // Arch's updates (system-updates.cjs, 20 Dec): checked in a package database of Atmos's own; Update runs
  // `sudo pacman -Syu` in a new Terminal tab, never when pacman's dry run said it would break Atmos.
  let _systemUpdatesMade = null;
  function _systemUpdates() {
    _systemUpdatesMade ??= createSystemUpdates({
      run: _runProgram,
      exists: file => fs.existsSync(file),
      ensureDb: ensureDbWith(fs),
      dbDir: path.join(process.env.XDG_CACHE_HOME || path.join(require('os').homedir(), '.cache'), 'atmos', 'pacman'),
    });
    return _systemUpdatesMade;
  }
  const _updatesAnswer = call => _answer(() => call(_systemUpdates()));
  _page.handle('system:updates:get', [ROLE.desktop], () => _updatesAnswer(updates => updates.get()));
  _page.handle('system:updates:check', [ROLE.desktop], () => _updatesAnswer(updates => updates.check()));
  _page.handle('system:updates:run', [ROLE.desktop], () => _updatesAnswer(async updates => {
    if (!updates.mayUpdate()) return { error: 'Check again first: there’s nothing to update, or pacman would refuse it' };
    if (!_runInTerminal(updates.command)) return { error: 'The Terminal couldn’t open' };
    updates.started();
    return updates.get();
  }));
  _page.handle('system:defaults:get', [ROLE.desktop], () => _answer(() => _defaultApps().get()));
  _page.handle('system:defaults:set', [ROLE.desktop], (_event, ask) => _answer(() => _defaultApps().set(typeof ask?.group === 'string' ? ask.group : '', typeof ask?.app === 'string' ? ask.app : '')));
}

module.exports = { createComputerMain };
