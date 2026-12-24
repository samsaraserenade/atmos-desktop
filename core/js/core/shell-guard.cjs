'use strict';
/**
 * The shell's windows may fail without taking Atmos with them for good. A
 * failure Atmos sees (a shell window's page crashing, or not loading) is
 * noted and Atmos starts again; a failure that ends Atmos itself before it
 * can see (Chromium stopping in a shell window's first frames, as 8 October's
 * did on Hyprland) is found as it starts again: the mark left as the shell's
 * windows started (kept while they're on, cleared only as Atmos quits as it
 * should) is still there, under a minute old, twice in a row (once, or later
 * on, is any crash: they aren't blamed). Either way, for the rest of this login Atmos runs
 * with the taskbar in its own window.
 *
 * The marks live in the session's runtime folder ($XDG_RUNTIME_DIR/atmos),
 * each naming the login it's from (Hyprland's instance), so the next login
 * tries the shell's windows again; Settings turning them on does too (clear).
 *
 *   failed()    the shell's windows failed this login: don't start them
 *   starting()  about to start them: false (and failed() from now on) if
 *               the last two runs each ended without stopped() (a crash)
 *               within a minute of starting them
 *   fail(why)   one failed: noted, for failed()
 *   stopped()   Atmos quitting as it should: the mark goes
 *   clear()     try them again (Settings): what this login noted goes
 */
const path = require('path');

const STARTING = 'shell-windows-starting';
const FAILED = 'shell-windows-failed';
const SOON_MS = 60 * 1000;

function createShellGuard({ dir, session = '', fs = require('fs'), now = () => Date.now(), warn = console.warn }) {
  // Each mark says which login it's from (Hyprland's instance: a new one each
  // login), first line; one from another login means nothing here, and goes.
  // (The runtime folder isn't emptied at logout while another session of
  // yours is open, so the folder alone doesn't say.)
  const owner = String(session || '').replace(/[\r\n]/g, '').slice(0, 200);
  const file = name => (dir ? path.join(dir, name) : null);
  const raw = name => { try { return dir ? String(fs.readFileSync(file(name), 'utf8')).slice(0, 1000) : null; } catch { return null; } };
  const remove = name => { try { if (dir) fs.rmSync(file(name), { force: true }); } catch { /* gone */ } };
  /** The mark's lines after its login's, or null when there's none for this login. */
  const mark = name => {
    const text = raw(name);
    if (text === null) return null;
    const [from, ...rest] = text.split('\n');
    if (from !== owner) { remove(name); return null; }
    return rest;
  };
  const write = (name, lines) => {
    if (!dir) return;
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(file(name), `${[owner, ...lines].join('\n')}\n`, { mode: 0o600 });
    } catch (error) { warn(`[shell] could not note ${name}: ${error.message}`); }
  };

  return {
    failed: () => mark(FAILED) !== null,
    /** Why they failed this login, as noted (a short line), or ''. */
    reason: () => (mark(FAILED) || [''])[0],
    starting() {
      // The mark: when they were started, and how many starts just before had ended soon.
      const [, at, before] = (mark(STARTING)?.[0] || '').split(' ').map(Number);
      const soon = now() - at < SOON_MS ? (before || 0) + 1 : 0;
      if (soon >= 2) {
        remove(STARTING);
        write(FAILED, ['Atmos stopped while the taskbar was a window of its own', String(now())]);
        return false;
      }
      write(STARTING, [`${process.pid} ${now()} ${soon}`]);
      return true;
    },
    fail(why) {
      remove(STARTING);
      write(FAILED, [String(why || 'a shell window failed').replace(/[\r\n]+/g, ' ').slice(0, 200), String(now())]);
    },
    stopped() { remove(STARTING); },
    /** Try them again (Settings turning them on): what this login noted goes. */
    clear() { remove(STARTING); remove(FAILED); },
  };
}

module.exports = { createShellGuard, STARTING, FAILED };
