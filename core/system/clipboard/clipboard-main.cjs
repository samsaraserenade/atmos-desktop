'use strict';
/**
 * Clipboard history (Super+V) in the main process (moved out of main.js 29 Dec
 * 2026, as it was): its flyout opened and closed, one chosen pasted, and what
 * its page and Settings ask. What it keeps, and for how long, is
 * core/js/core/clipboard-history.cjs; the page that draws it is
 * core/js/shell/flyout.js.
 *
 *   createClipboardMain({ electron, page, ROLE, shell, windows, toShell, hyprEval })
 *     page, ROLE          the gate every channel is registered through
 *     shell(), windows()  main.js's own, as they are now
 *   → { history, current, hidden, toggle }
 *     history(), current()   the history (made the first time it's asked for), and the one made, or null
 *     hidden()            its flyout is gone, or another is in its place
 *     toggle()            Super+V
 */
const path = require('path');
const { lua: hyprLua } = require('../../js/core/hypr.cjs');
const { SHELL_TITLES } = require('../shell/shell-windows.cjs');
const { createClipboardHistory, createPictureDecoder, pasteKeys, FORGET_CHOICES } = require('../../js/core/clipboard-history.cjs');

function createClipboardMain({ electron, page: _page, ROLE, shell: _shell, windows: _windows, toShell: _toShell, hyprEval: _hyprEval }) {
  const { app, session, WebContentsView, nativeImage, safeStorage, clipboard } = electron;

  // Clipboard history (Super+V, as Windows'; clipboard-history.cjs): the last
  // 25 copies, text and pictures, in this process's memory only, for a day;
  // pinned ones in clipboard.json, yours alone, sealed with safeStorage (with
  // no keyring, until Atmos quits); a password manager's secrets never. Drawn
  // in the flyout's window above the taskbar's right end, with the keyboard
  // (js/shell/flyout.js, kind 'clipboard'), sent again as it changes. One
  // chosen goes on the clipboard, the keyboard back to the window that had
  // it, and Hyprland pastes it there (Ctrl+V; Ctrl+Shift+V in a terminal).
  let _clipboard = null;
  let _clipboardPictures = null;
  let _clipboardShown = false;
  const _PASTE_DELAY_MS = 120; // the keyboard back in that window before the keys reach it
  function _clipboardHistory() {
    _clipboard ??= createClipboardHistory({
      spawn: require('child_process').spawn,
      file: path.join(app.getPath('userData'), 'clipboard.json'),
      storage: safeStorage,
      // A picture's thumbnail (480 wide at most), decoded out of this process: a sandboxed page of its own.
      thumbnail: (bytes, type) => (_clipboardPictures ??= createPictureDecoder({ session, WebContentsView, nativeImage })).thumbnail(bytes, type),
      onChange: () => { if (_clipboardShown) _toShell('flyout', { type: 'clipboard', data: _clipboard.view() }); },
      warn: message => console.warn(message),
    });
    return _clipboard;
  }
  function _closeClipboard(focus) {
    _clipboardShown = false;
    _toShell('flyout', { type: 'hide' });
    _shell()?.hideFlyout(focus);
  }
  function _toggleClipboard() {
    if (!_shell()) return;
    const { flyout, screen } = _shell().state();
    if (_clipboardShown && flyout.shown) { _closeClipboard('back'); return; }
    if (!screen) return;
    _clipboardShown = true;
    _toShell('flyout', { type: 'show', kind: 'clipboard', data: _clipboardHistory().view() });
    _shell().showFlyout({ anchor: screen.width - 8, align: 'right' });
  }
  /** Where a chosen item is pasted: the window that had the keyboard before the flyout, unless it's one of the shell's own. */
  function _pasteTarget(address) {
    const window = address && _windows()?.list().find(item => item.address === address);
    if (!window) return null;
    if (window.kind === 'atmos' && Object.values(SHELL_TITLES).includes(window.title)) return null;
    const keys = pasteKeys(window);
    return keys ? { address: window.address, keys } : null;
  }
  _page.handle('clipboard:paste', [ROLE.shell], async (_event, id) => {
    if (!_clipboardShown || !_shell() || !_clipboard) return false;
    const target = _pasteTarget(_shell().keyboardAfter('flyout'));
    if (!await _clipboard.write(typeof id === 'string' ? id : '')) return false;
    _closeClipboard('back');
    if (target) setTimeout(() => { void _hyprEval(hyprLua.paste(target.address, target.keys)).catch(() => {}); }, _PASTE_DELAY_MS);
    return true;
  });
  // Text an extension copies just after you ran one of its commands (the command bar's Enter, a media
  // key): the page that hosts its frame asks, having checked the command was just run (extension-bridge.js
  // commandCopyAllowed). Atmos's own pages only (a frame never reaches ipc); text only, at most 1 MB.
  _page.handle('clipboard:command-copy', [ROLE.desktop, ROLE.background, ROLE.panel], (_event, text) => {
    if (typeof text !== 'string' || text.length > 1024 * 1024) return false;
    clipboard.writeText(text);
    return true;
  });
  _page.handle('clipboard:pin', [ROLE.shell], (_event, id, on) => _clipboard?.pin(typeof id === 'string' ? id : '', on === true) ?? false);
  _page.handle('clipboard:remove', [ROLE.shell], (_event, id) => _clipboard?.remove(typeof id === 'string' ? id : '') ?? false);
  _page.handle('clipboard:clear', [ROLE.shell, ROLE.desktop], () => _clipboard?.clear() ?? false);
  // On or off: the flyout's Turn on, Settings → Desktop's switch (off forgets the history, keeps the pinned).
  _page.handle('clipboard:set-on', [ROLE.shell, ROLE.desktop], (_event, on) => ({ ok: true, on: _clipboardHistory().setOn(on === true) }));
  _page.handle('clipboard:state', [ROLE.desktop], () => ({ available: !!_shell(), on: _clipboardHistory().isOn(), count: _clipboard?.count() ?? 0,
    forget: _clipboardHistory().forget(), forgetChoices: Object.keys(FORGET_CHOICES) }));
  // How long it keeps each (Settings → Desktop → Clipboard): clipboard-history.cjs takes only its own choices.
  _page.handle('clipboard:set-forget', [ROLE.desktop], (_event, forget) => ({ ok: true, forget: _clipboardHistory().setForget(forget) }));

  return { history: _clipboardHistory, current: () => _clipboard, hidden: () => { _clipboardShown = false; }, toggle: _toggleClipboard };
}

module.exports = { createClipboardMain };
