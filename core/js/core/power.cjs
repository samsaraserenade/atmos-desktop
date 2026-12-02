/**
 * The power commands (rev/lock, rev/sleep, rev/logout, rev/reboot,
 * rev/shutdown): what each does, in the Atmos session on Linux only
 * (linux/atmos-run sets ATMOS_SESSION=1). Elsewhere Atmos is an app among
 * others and the system has its own.
 *
 *   lock      linux/atmos-lock: hyprlock (swaylock under sway)
 *   sleep     atmos-lock suspend: locked first, so waking asks your password
 *   logout    Atmos quits with 0, which ends the session (atmos-run)
 *   reboot    systemctl reboot     ┐ logind lets the seat's active session
 *   shutdown  systemctl poweroff   ┘ do these without a password (polkit)
 *
 * By their full paths: Atmos's PATH is the session's, and a bare name is
 * looked for in it.
 *
 * Lock and sleep wait for atmos-lock's answer: it returns once the locker
 * has the screen (up to ~3.5 s), or fails, and a lock that didn't take is
 * said in the bar rather than reported done over an unlocked desktop.
 *
 * Shutdown has its animation first (js/shell/intro.js): `before` is waited for
 * and never stops it; `after` says whether the command was started, so the
 * desktop comes back if it wasn't. Not a restart: that should be quick.
 */
'use strict';

const POWER_ACTIONS = Object.freeze(['lock', 'sleep', 'logout', 'reboot', 'shutdown']);

const LOCK = '/usr/bin/atmos-lock';
const SYSTEMCTL = '/usr/bin/systemctl';
// How long atmos-lock gets to say the screen is locked (it gives up itself
// after ~3.5 s). Sleeping past it is taken as asleep: atmos-lock suspends
// only once locked.
const LOCK_WAIT_MS = 10_000;

/** Whether the power commands are Atmos's to offer: in the Atmos session on Linux. */
function powerAvailable({ platform = process.platform, env = process.env } = {}) {
  return platform === 'linux' && env.ATMOS_SESSION === '1';
}

/**
 * What `action` does: { quit: true } (log out), { file, args } to start
 * detached, or null for anything that isn't one (the page is trusted, but
 * what it sends is still checked).
 */
function powerCommand(action) {
  switch (action) {
    case 'lock': return { file: LOCK, args: [], wait: true };
    case 'sleep': return { file: LOCK, args: ['suspend'], wait: true };
    case 'logout': return { quit: true };
    case 'reboot': return { file: SYSTEMCTL, args: ['reboot'] };
    case 'shutdown': return { file: SYSTEMCTL, args: ['poweroff'] };
    default: return null;
  }
}

/**
 * Do `action`: { ok: true }, or { ok: false, error } to show in the bar.
 * `spawn` starts a program detached (throws if it can't); `run(file, args,
 * { timeoutMs })` runs one to its end: { code, stderr, timedOut } (lock and
 * sleep, which wait for atmos-lock); `exists` says whether a file is there;
 * `quit` quits Atmos; `before` and `after`, around a shutdown.
 */
async function runPower(action, { available, spawn, run, exists, quit, before = async () => {}, after = () => {} }) {
  if (!available) return { ok: false, error: 'Only in the Atmos session on Linux' };
  const command = powerCommand(action);
  if (!command) return { ok: false, error: `Not a power command: ${String(action).slice(0, 40)}` };
  if (command.quit) { quit(); return { ok: true }; }
  if (!exists(command.file)) {
    return { ok: false, error: command.file === LOCK ? 'atmos-lock isn’t installed (the atmos-desktop package)' : `${command.file} isn’t there` };
  }
  if (command.wait) {
    let result;
    try { result = await run(command.file, command.args, { timeoutMs: LOCK_WAIT_MS }); }
    catch (error) { return { ok: false, error: error.message }; }
    if (result?.timedOut) return action === 'sleep' ? { ok: true } : { ok: false, error: 'atmos-lock didn’t answer: the screen may not be locked' };
    if (result?.code === 0) return { ok: true };
    const said = String(result?.stderr || '').trim().split('\n').pop().replace(/^atmos-lock:\s*/, '').slice(0, 200);
    return { ok: false, error: `The screen couldn’t be locked${said ? `: ${said}` : ''}${action === 'sleep' ? ', so it didn’t sleep' : ''}` };
  }
  const goes = action === 'shutdown';
  if (goes) { try { await before(); } catch { /* an animation never stops it */ } }
  try {
    spawn(command.file, command.args);
    if (goes) after(true);
    return { ok: true };
  } catch (error) {
    if (goes) after(false);
    return { ok: false, error: error.message };
  }
}

module.exports = { POWER_ACTIONS, powerAvailable, powerCommand, runPower };
