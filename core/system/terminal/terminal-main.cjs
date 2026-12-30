'use strict';
/**
 * The Terminal in the main process (moved out of main.js 29 Dec 2026, as it
 * was): its shells, whose each one is, a new tab asked for from elsewhere in
 * Atmos, and who may open one. The shells themselves are terminal-host.cjs;
 * the page that draws them is terminal-panel.js.
 *
 *   createTerminalMain({ electron, page, roles, ROLE, desktopWindow, openFiles, panels, panelWindows, shellMode, ... })
 *     page, roles, ROLE   the gate every channel is registered through
 *     desktopWindow()     Atmos's desktop window, or null
 *     openFiles(folder)   that folder in Files
 *     panels(), panelWindows(), shellMode(), shellCache()   main.js's own, as they are now
 *     toShell(topic, payload)   told to the shell's windows
 *     leaving, say(text)        what would be lost, asked before a shell goes (leaving.cjs), and a line said over the taskbar
 *   → { runInTerminal, newTab, focused, losses, holdClose }
 *     focused   the ids of the pages whose terminal has the keyboard (a Set, the one kept here)
 */
const fs = require('fs');
const { terminalEnv, loginShell, localPathOf, createTerminalHost } = require('./terminal-host.cjs');

function createTerminalMain({
  electron, page: _page, roles: _roles, ROLE, desktopWindow: _desktopWindow, openFiles: _openFiles,
  panels: _panels, panelWindows: _panelWindows, shellMode: _shellMode, shellCache: _shellCache, toShell: _toShell, leaving, say,
}) {
  const { app, clipboard, shell } = electron;

  // The terminal panel's shells (terminal-host.cjs; the panel is
  // terminal-panel.js), on Linux: Atmos's own page only, through the gate, so
  // no extension, frame or web page can start one. node-pty is loaded the
  // first time a terminal opens. Each page's shells end when it reloads or
  // its window goes.
  let _terminalHost = null;
  // What the Terminal's next new tab starts with: a line to run (main's own, never one a page names), or the folder it's in.
  let _terminalNext = null;
  /** `line` run in a new Terminal tab (Settings → Updates, Files' clean-up); false: the Terminal didn't open. */
  const _runInTerminal = line => _newTerminalTab({ line });
  /** A new Terminal tab: `line` run in it, or started in `folder` (Files, / typed as the path). */
  function _newTerminalTab({ line = null, folder = null }) {
    _terminalNext = { line, folder, at: Date.now() };
    let opened = false;
    if (_panelWindows()) opened = _panelWindows().open(_panels().panelFor('terminal'), { newTab: true });
    else {
      // Atmos in its one window (shell-guard.cjs, an update half installed): the Terminal is a panel in it.
      const win = _desktopWindow();
      if (win && !win.isDestroyed()) { win.webContents.send('terminal:new-tab'); opened = true; }
    }
    if (!opened) _terminalNext = null;
    return opened;
  }
  const _terminalOwners = new Map(); // webContents id -> owner
  const _terminalFocused = new Set(); // webContents ids whose terminal has the keyboard (Ctrl+R is the shell's)

  function _terminal() {
    if (!_terminalHost) {
      const pty = require('node-pty');
      _terminalHost = createTerminalHost({
        spawn: pty.spawn,
        shell: loginShell(process.env, file => { try { return fs.statSync(file).isFile(); } catch { return false; } }),
        cwd: app.getPath('home'),
        env: terminalEnv(process.env, { version: app.getVersion() }),
      });
    }
    return _terminalHost;
  }

  function _terminalOwner(webContents) {
    let owner = _terminalOwners.get(webContents.id);
    if (owner) return owner;
    owner = { key: webContents.id, send: (...args) => { if (!webContents.isDestroyed()) webContents.send(...args); } };
    _terminalOwners.set(webContents.id, owner);
    const end = () => {
      _terminalHost?.closeOwner(owner);
      _tellTaskbarAsks(false);
      _terminalFocused.delete(owner.key);
    };
    webContents.once('destroyed', () => { end(); _terminalOwners.delete(owner.key); });
    // A reload (rev/reload, Ctrl+R elsewhere): the new page starts with none.
    webContents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) end(); });
    return owner;
  }

  const _ownedTerminal = (event, id) => _terminalHost && _terminalOwners.get(event.sender.id) && Number.isInteger(id);
  // Who may start a shell: the Terminal's own window (step 5), or, without
  // panel windows, Atmos's one window. The rest of the channels act only on
  // the shells that window started.
  function _mayOpenTerminal(event) {
    const record = _roles.of(event);
    if (record?.role === ROLE.panel) return record.panel === 'terminal';
    return record?.role === ROLE.desktop && !_panelWindows();
  }
  _page.handle('terminal:open', [ROLE.desktop, ROLE.panel], async (event, size) => {
    if (!_mayOpenTerminal(event)) throw new Error('the Terminal is a window of its own');
    // What main asked for in the next new tab (_newTerminalTab), only that one, only for a few seconds.
    const next = _terminalNext && Date.now() - _terminalNext.at < 15000 ? _terminalNext : null;
    _terminalNext = null;
    const typed = next?.line ?? null;
    const owner = _terminalOwner(event.sender);
    // In the folder of the tab it's opened from; Atmos's own line in your home, as ever.
    const folder = next ? next.folder : Number.isInteger(size?.from) ? await _terminal().folderOf(owner, size.from) : null;
    if (event.sender.isDestroyed()) return null;
    return _terminal().open(owner, { cols: Number(size?.cols), rows: Number(size?.rows), typed, folder });
  });
  _page.on('terminal:write', [ROLE.desktop, ROLE.panel], (event, id, data) => { if (_ownedTerminal(event, id)) _terminalHost.write(_terminalOwners.get(event.sender.id), id, data); });
  // How much of a shell's output the page has drawn: the pty waits past what it hasn't (terminal-host.cjs flow control).
  _page.on('terminal:ack', [ROLE.desktop, ROLE.panel], (event, id, count) => { if (_ownedTerminal(event, id)) _terminalHost.ack(_terminalOwners.get(event.sender.id), id, count); });
  _page.on('terminal:resize', [ROLE.desktop, ROLE.panel], (event, id, cols, rows) => { if (_ownedTerminal(event, id)) _terminalHost.resize(_terminalOwners.get(event.sender.id), id, cols, rows); });
  // pacman in it: its shell doesn't go the first time (its tab closed, its window closed).
  const INSTALLING = ['The Terminal is still installing something'];
  const _heldBy = (owner, id) => {
    if (!owner || !_terminalHost?.installing(owner, id)) return false;
    const held = leaving.hold(`terminal ${owner.key} ${id ?? ''}`, 'Close it again to stop that', INSTALLING);
    return !!held && say(held);
  };
  _page.on('terminal:close', [ROLE.desktop, ROLE.panel], (event, id) => { if (_ownedTerminal(event, id) && !_heldBy(_terminalOwners.get(event.sender.id), id)) _terminalHost.close(_terminalOwners.get(event.sender.id), id); });
  // Copy and paste (Ctrl+Shift+C, Ctrl+Shift+V) through Electron's
  // clipboard: the page itself may not read it. Paste is the page's only once
  // it has a terminal, and goes to xterm, which pastes it as a paste (a shell
  // doesn't run each line as it comes).
  _page.on('terminal:copy', [ROLE.desktop, ROLE.panel], (event, text) => {
    if (_terminalOwners.has(event.sender.id) && typeof text === 'string' && text.length <= 1024 * 1024) clipboard.writeText(text);
  });
  _page.handle('terminal:paste', [ROLE.desktop, ROLE.panel], event => (_terminalOwners.has(event.sender.id) ? clipboard.readText() : ''));
  _page.on('terminal:focus', [ROLE.desktop, ROLE.panel], (event, focused) => {
    if (focused === true) _terminalFocused.add(event.sender.id); else _terminalFocused.delete(event.sender.id);
  });
  // A program in it rang or notified while you weren't looking (terminal-panel.js): a dot on its taskbar entry.
  _page.on('terminal:asks', [ROLE.desktop, ROLE.panel], (event, asks) => { if (_terminalOwners.has(event.sender.id)) _tellTaskbarAsks(asks === true); });
  function _tellTaskbarAsks(asks) {
    if (!_shellMode() || (_shellCache().get('asks')?.keys.length > 0) === asks) return;
    const payload = { keys: asks ? ['panel:terminal'] : [] };
    _shellCache().set('asks', payload);
    _toShell('asks', payload);
  }
  // A path pressed in a terminal. Its text is whatever a program printed, so it's shown,
  // never opened: a folder in Files, a file chosen in its folder (whichever way
  // shell.showItemInFolder goes: Files, or the system's with Files off). You open it from there.
  _page.handle('terminal:locate', [ROLE.desktop, ROLE.panel], (event, id, printed) => (_ownedTerminal(event, id) ? _terminalHost.locate(_terminalOwners.get(event.sender.id), id, printed) : []));
  _page.on('terminal:show', [ROLE.desktop, ROLE.panel], async (event, where) => {
    const full = _terminalOwners.has(event.sender.id) ? localPathOf(where, require('os').hostname()) : null;
    if (!full) return;
    const stats = await fs.promises.stat(full).catch(() => null);
    if (!stats) return;
    if (stats.isDirectory()) _openFiles(full);
    else shell.showItemInFolder(full);
  });

  return {
    runInTerminal: _runInTerminal, newTab: _newTerminalTab, focused: _terminalFocused,
    losses: () => (_terminalHost?.installing() ? INSTALLING : []),
    holdClose: contents => _heldBy(_terminalOwners.get(contents.id), null),
  };
}

module.exports = { createTerminalMain };
