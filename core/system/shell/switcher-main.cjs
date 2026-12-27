'use strict';
/**
 * Alt+Tab in the main process (moved out of main.js 25 Dec 2026, as it was):
 * its list, each window's picture, and what its keys and its page ask. What
 * it does at each step is switcher.cjs, the pictures window-previews.cjs, both
 * beside this; the page that draws it is core/js/shell/switcher.js.
 *
 *   createSwitcherMain({ page, roles, ROLE, shell, windows, withIcons, shellCache })
 *     page, roles, ROLE   the gate every channel is registered through
 *     shell(), windows()  main.js's own, as they are now
 *   → { start, command, cancel }   command(word): a key's, from the compositor (atmos-control)
 */
const { switcherEntries, shownEntries, createSwitcher } = require('./switcher.cjs');
const { createWindowPreviews, createLivePicture } = require('./window-previews.cjs');

function createSwitcherMain({ page: _page, roles: _roles, ROLE, shell: _shell, windows: _windows, withIcons: _withIcons, shellCache: _shellCache }) {
  // Alt+Tab (switcher.cjs): Hyprland's binds say each step (atmos-control);
  // the switcher's window says which entry was clicked. While either is open,
  // Esc, Enter and the arrows come from Hyprland's binds too, wherever the
  // keyboard is (hyprland.lua atmosSwitcher.keys).
  let _switcher = null;
  let _lateCommitAt = 0;
  let _switcherClosedAt = 0;
  // The windows' last pictures (window-previews.cjs), for Alt+Tab; and the one going on by itself, only ever one.
  const _windowPictures = new Map();
  const _livePicture = createLivePicture({ kept: _windowPictures });
  let _switcherOpenedAt = 0;
  const _ARROWS = { 'switcher-left': 'ArrowLeft', 'switcher-right': 'ArrowRight', 'switcher-up': 'ArrowUp', 'switcher-down': 'ArrowDown' };
  /**
   * Alt+Tab's page only (18 Nov): it alone takes 'switcher' messages (js/shell/switcher.js), and each
   * window's picture is a full-size JPEG (window-previews.cjs, hundreds of KB): sent to every shell window, it was
   * copied to the taskbar's, the command bar's, the flyout's, the snap preview's and the snipping tool's pages too,
   * which dropped it.
   */
  function _toSwitcher(payload) {
    const contents = _shell()?.switcherContents?.();
    if (contents && !contents.isDestroyed()) contents.send('shell:message', 'switcher', payload);
  }
  function _switcherCommand(command) {
    if (!_switcher) return;
    // Alt+Tab's windows opened to stay, or let go (once for a button's press and release, as below).
    if (command === 'switcher-open') {
      if (Date.now() - _switcherOpenedAt < 400) return;
      _switcherOpenedAt = Date.now();
      _switcher.open();
      return;
    }
    if (command === 'switcher-next' || command === 'switcher-previous') {
      if (command === 'switcher-next') _switcher.next(); else _switcher.previous();
      // Alt came up before the step was heard (each is said by a program of
      // its own, and the two can cross): the quick Alt+Tab chooses as it should.
      if (Date.now() - _lateCommitAt < 300) { _lateCommitAt = 0; _switcher.commit(); }
      return;
    }
    const open = !!_switcher.state();
    // Closed: a commit that crossed its step (above), unless it's the second word for one just chosen (Alt up seen twice).
    if (command === 'switcher-commit') { if (open) _switcher.commit(); else if (Date.now() - _switcherClosedAt > 500) _lateCommitAt = Date.now(); }
    else if (command === 'switcher-cancel') _switcher.cancel();
    else if (open && command === 'switcher-close') _closeEntry(_switcher.state().index);
    else if (open && (command === 'switcher-left' || command === 'switcher-up')) _switcher.move(-1);
    else if (open && (command === 'switcher-right' || command === 'switcher-down')) _switcher.move(1);
  }
  _page.handle('switcher:pick', [ROLE.shell], (_event, index) => (_switcher?.pick(Number(index)) ? true : null));
  // The switcher opened to stay, let go from their window (Esc, a click beside the tiles, the keyboard taken elsewhere).
  _page.handle('switcher:cancel', [ROLE.shell], () => { _switcher?.cancel(); return true; });
  // Tab there with it open to stay (nothing held): on, or back.
  _page.handle('switcher:step', [ROLE.shell], (_event, back) => (_switcher?.move(back === true ? -1 : 1) ? true : null));
  // A tile closed (a middle click, or Delete on the lit one): its window asked to close as its own close button would (an app may ask to
  // save first), or its panel in Atmos's window closed. The tile goes; the switcher stays open, and goes with the last.
  function _closeEntry(at) {
    const gone = _switcher?.remove(at);
    if (!gone) return null;
    if (gone.kind === 'window') _shell()?.closeApp(gone.address);
    else if (gone.kind === 'panel') for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', 'panel-close', { id: gone.id });
    return true;
  }
  _page.handle('switcher:close', [ROLE.shell], (_event, index) => _closeEntry(Number(index)));
  // Alt+` in Atmos's own window (window-keys.js), with the shell's windows: Alt+Tab's
  // switcher, held (on, or back with Shift), and Alt coming up there chooses.
  _page.handle('switcher:hold', [ROLE.desktop, ROLE.panel, ROLE.shell], (_event, back) => {
    if (!_switcher) return null;
    return (back === true ? _switcher.previous() : _switcher.next()) ? true : null;
  });
  _page.handle('switcher:release', [ROLE.desktop, ROLE.panel, ROLE.shell], () => (_switcher?.commit() ? true : null));

  /** Made with the shell's windows (shell-main.cjs): once, as Atmos starts. */
  function start() {
    // Alt+Tab: one list of windows (the window model and the
    // desktop's panels), drawn in one window; each chosen as the taskbar would.
    const entriesNow = () => switcherEntries({ windows: _withIcons(_windows().list()), panels: _shellCache.get('panels')?.list || [], selfPid: process.pid });
    // Each window's picture (window-previews.cjs), taken as it opens: the last ones at once, the new as they come.
    // One opening is one list (each Tab draws the same again): its pictures go with its number.
    const previews = createWindowPreviews({ kept: _windowPictures });
    // The one Alt coming up would choose, once you've rested on it: its picture goes on by itself.
    const restOn = entry => {
      _livePicture.rest(entry?.kind === 'window' && !entry.minimised ? entry.stableId : null, jpeg => {
        const now = openEntries ? openEntries.indexOf(entry) : -1;
        if (now >= 0) _toSwitcher({ type: 'preview', opening, index: now, jpeg });
      });
    };
    let opening = 0;
    let openEntries = null;
    const drawSwitcher = (mode, entries, index, stays = false) => {
      const fresh = entries !== openEntries;
      if (fresh) { openEntries = entries; opening += 1; }
      const shown = shownEntries(entries);
      const screen = _shell()?.state().screen;
      const max = screen ? { width: screen.width - 64, height: screen.height - 64 } : { width: 1600, height: 900 };
      _toSwitcher({ type: 'show', mode, entries: shown, index, max, opening, stays });
      restOn(entries[index]);
      if (!fresh) return;
      const mine = opening;
      // By the entry, not where it was: one closed meanwhile moves the rest along.
      const asked = [...entries];
      previews.open(asked.map(entry => (entry.kind === 'window' ? entry.stableId : null)), (at, jpeg) => {
        const now = entries.indexOf(asked[at]);
        if (now >= 0) _toSwitcher({ type: 'preview', opening: mine, index: now, jpeg });
      });
    };
    const clearSwitcher = () => { openEntries = null; previews.close(); _livePicture.stop(); _toSwitcher({ type: 'hide' }); };
    const chooseEntry = entry => {
      if (entry.kind === 'window') { _shell()?.bringForward(entry.address); return; }
      _shell()?.raiseDesktop();
      if (entry.kind === 'panel') for (const contents of _roles.contentsOf([ROLE.desktop])) contents.send('shell:message', 'panel-activate', { id: entry.id });
    };
    _switcher = createSwitcher({
      list: entriesNow,
      show: ({ entries, index, stays }) => { drawSwitcher('hold', entries, index, stays); _shell()?.showSwitcher({ focus: stays }); },
      hide: ({ giveBack }) => { _switcherClosedAt = Date.now(); clearSwitcher(); _shell()?.hideSwitcher({ giveBack }); },
      choose: chooseEntry,
      drop: ({ at, entries, index }) => { _toSwitcher({ type: 'remove', index: at, lit: index }); restOn(entries[index]); },
    });
  }

  return { start, command: _switcherCommand, cancel: () => { _switcher?.cancel(); } };
}

module.exports = { createSwitcherMain };
