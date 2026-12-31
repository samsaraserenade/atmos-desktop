'use strict';
/**
 * This computer, in the main process (moved out of main.js 25 Dec 2026, as
 * it was): Settings → System's About, Storage, Default apps
 * (system-about.cjs) and Updates (system-updates.cjs).
 *
 *   createComputerMain({ electron, page, ROLE, runProgram, answer, appCatalog, openInFiles, runInTerminal })
 *     page, ROLE   the gate every channel is registered through
 *     answer       devices-main.cjs's: a call's result as { ok, ... } or { ok: false, error }
 */
const fs = require('fs');
const path = require('path');
const { handlerRuns } = require('../files/host/files-open.cjs');
const { createSystemAbout } = require('./system-about.cjs');
const { createSystemUpdates, ensureDbWith } = require('./system-updates.cjs');

function createComputerMain({
  electron, page: _page, ROLE, runProgram: _runProgram, answer: _answer,
  appCatalog: _appCatalog, openInFiles: _openInFiles, runInTerminal: _runInTerminal,
}) {
  const { app } = electron;

  // About this PC, its drives, and the default apps (system-about.cjs, 19 Dec).
  let _systemAboutMade = null;
  function _systemAbout() {
    _systemAboutMade ??= createSystemAbout({
      // Any of them may hang (findmnt, on a network drive that's gone): stopped after 10 s.
      run: (file, args) => _runProgram('/usr/bin/timeout', ['10', file, ...args]),
      exists: file => fs.existsSync(file),
      readFile: file => { try { return fs.readFileSync(file, 'utf8').slice(0, 65536); } catch { return null; } },
      os: require('os'),
      version: app.getVersion(),
      entryFor: id => _appCatalog().entryFor(id),
      listed: id => _appCatalog().list().some(item => item.id === id),
      runsIt: id => { try { const exec = _appCatalog().execFor(id); return typeof exec === 'string' && handlerRuns(exec); } catch { return true; } },
    });
    return _systemAboutMade;
  }
  const _aboutAnswer = call => _answer(() => call(_systemAbout()));
  _page.handle('system:about:get', [ROLE.desktop], () => _aboutAnswer(about => about.about()));
  _page.handle('system:storage:get', [ROLE.desktop], () => _aboutAnswer(about => about.storage()));
  // Shown in Files: only a drive the list has now (never a path the page names freely).
  _page.handle('system:storage:open', [ROLE.desktop], (_event, target) => _aboutAnswer(async about => {
    const { drives = [] } = await about.storage();
    if (typeof target !== 'string' || !drives.some(drive => drive.target === target)) return { error: 'That drive isn’t here any more' };
    await _openInFiles(target);
    return { done: true };
  }));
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
  _page.handle('system:defaults:get', [ROLE.desktop], () => _aboutAnswer(about => about.defaults.get()));
  _page.handle('system:defaults:set', [ROLE.desktop], (_event, ask) => _aboutAnswer(about => about.defaults.set(typeof ask?.group === 'string' ? ask.group : '', typeof ask?.app === 'string' ? ask.app : '')));
}

module.exports = { createComputerMain };
