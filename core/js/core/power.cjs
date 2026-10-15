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
 */
'use strict';

const POWER_ACTIONS = Object.freeze(['lock', 'sleep', 'logout', 'reboot', 'shutdown']);

const LOCK = '/usr/bin/atmos-lock';
const SYSTEMCTL = '/usr/bin/systemctl';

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
    case 'lock': return { file: LOCK, args: [] };
    case 'sleep': return { file: LOCK, args: ['suspend'] };
    case 'logout': return { quit: true };
    case 'reboot': return { file: SYSTEMCTL, args: ['reboot'] };
    case 'shutdown': return { file: SYSTEMCTL, args: ['poweroff'] };
    default: return null;
  }
}

/**
 * Do `action`: { ok: true }, or { ok: false, error } to show in the bar.
 * `spawn` starts a program detached (throws if it can't); `exists` says
 * whether a file is there; `quit` quits Atmos.
 */
function runPower(action, { available, spawn, exists, quit }) {
  if (!available) return { ok: false, error: 'Only in the Atmos session on Linux' };
  const command = powerCommand(action);
  if (!command) return { ok: false, error: `Not a power command: ${String(action).slice(0, 40)}` };
  if (command.quit) { quit(); return { ok: true }; }
  if (!exists(command.file)) {
    return { ok: false, error: command.file === LOCK ? 'atmos-lock isn’t installed (the atmos-desktop package)' : `${command.file} isn’t there` };
  }
  try {
    spawn(command.file, command.args);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

module.exports = { POWER_ACTIONS, powerAvailable, powerCommand, runPower };
