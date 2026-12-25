'use strict';
/**
 * The `atmos` command (linux/programs/atmos, through the control pipe), moved out of
 * main.js 25 Dec 2026: a line run by the desktop's launcher, and its answer;
 * or "status", answered here (status.cjs).
 *
 *   createCommandMain({ page, roles, ROLE, theme, volume, windows })
 *     page, roles, ROLE   the gate every channel is registered through
 *     theme(), volume(), windows()   how each is now, for "status"
 *   → { run }             run(text): a line, as the command runs it: { ok, text } (text: a line, or a list of them)
 */
const { statusLines } = require('./status.cjs');

function createCommandMain({ page: _page, roles: _roles, ROLE, theme, volume, windows }) {
  // A line run by the desktop page's command bar (command-bar.js runTyped): { ok, text }.
  let _cliCount = 0;
  function _runTyped(text) {
    const desktop = _roles.contentsOf([ROLE.desktop])[0];
    if (!desktop) return Promise.resolve({ ok: false, text: 'Atmos’s desktop isn’t there to do it' });
    const id = `x${Date.now().toString(36)}${(++_cliCount).toString(36)}`;
    return new Promise(resolve => {
      const timer = setTimeout(() => { _cliReplies.delete(id); resolve({ ok: false, text: 'Atmos didn’t say whether it worked' }); }, 10_000);
      _cliReplies.set(id, (ok, said) => { clearTimeout(timer); resolve({ ok, text: said }); });
      desktop.send('atmos:cli', id, String(text));
    });
  }
  // The command bar's answer to a line from the `atmos` command (command-bar.js runTyped): to the file it waits on.
  const _cliReplies = new Map();
  _page.handle('cli:reply', [ROLE.desktop], (_event, id, ok, text) => {
    const reply = _cliReplies.get(String(id));
    _cliReplies.delete(String(id));
    reply?.(ok === true, String(text ?? '').slice(0, 2000));
    return true;
  });

  const _status = async () => ({ ok: true, text: statusLines({ theme: theme(), volume: await volume().catch(() => null), windows: windows() }) });

  return { run: text => (text.trim().toLowerCase() === 'status' ? _status() : _runTyped(text)) };
}

module.exports = { createCommandMain };
