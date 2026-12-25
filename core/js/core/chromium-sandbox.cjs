'use strict';
/**
 * Whether Chromium's sandbox is running, and what Atmos says when it isn't.
 * Pure, for main.js.
 *
 * Without the sandbox every renderer runs as you, so a bug in a web page's
 * renderer is code execution as you. The AppImage's launcher
 * (electron-builder's AppRun) starts Atmos with --no-sandbox whenever
 * `unshare -Ur true` fails (unprivileged user namespaces off: linux-hardened,
 * Ubuntu's AppArmor), and says nothing. Atmos still starts then (on Linux
 * it's the whole desktop: not starting would leave a black screen at login),
 * but opens no web pages (web-host.cjs `refuseWeb`), and says why: at the
 * top of Settings, under the version, once in the log, and where a page
 * would show (web-layer.js). Extensions with full access keep working; sandboxed
 * extensions don't load (communityRefusal): their frames are someone else's
 * code with the network and wasm, as a web page's, so a renderer bug in one
 * would be code execution as you too.
 *
 * What turns it off for every renderer, read from the command line Chromium
 * itself runs with (app.commandLine), not process.argv:
 *   --no-sandbox              the switch itself, wherever it came from
 *   ELECTRON_DISABLE_SANDBOX  Electron adds --no-sandbox for it, with any
 *                             value, even empty or 0 (checked with Electron
 *                             44); process.argv never shows it
 *   --single-process          renderers run inside the main process
 * Not these: --disable-gpu-sandbox is the GPU process's alone;
 * --disable-seccomp-filter-sandbox weakens it but leaves renderers in their
 * namespaces; --disable-namespace-sandbox and --disable-setuid-sandbox
 * leave the other kind, or Chromium refuses to start, as it does with no
 * usable sandbox at all, or as root, without --no-sandbox. So a normal
 * start never reads as off.
 *
 * ATMOS_ALLOW_NO_SANDBOX=1 lets web pages load all the same, for Atmos's
 * own tests only: the end-to-end checks run Atmos from source with
 * --no-sandbox (scripts/e2e/isolate.cjs sets it). A packaged Atmos ignores
 * it, so nothing can switch the refusal off on your computer.
 */

const OFF_SWITCHES = Object.freeze(['no-sandbox', 'single-process']);
const TEST_OVERRIDE = 'ATMOS_ALLOW_NO_SANDBOX';

/**
 * { off, why, refuseWeb }: whether the sandbox is off, what turned it off
 * ('--no-sandbox', 'ELECTRON_DISABLE_SANDBOX', '--single-process'), and
 * whether web pages are refused for it. `hasSwitch(name)`:
 * app.commandLine.hasSwitch.
 */
function sandboxState({ hasSwitch, argv = [], env = {}, isPackaged = true }) {
  const off = OFF_SWITCHES.find(name => hasSwitch(name) === true) || null;
  if (!off) return { off: false, why: null, refuseWeb: false };
  // Named as it was given: Electron's variable only when no switch was passed.
  const passed = argv.some(arg => /^--?no-sandbox(=|$)/.test(String(arg)));
  const why = off === 'no-sandbox' && !passed && env.ELECTRON_DISABLE_SANDBOX !== undefined ? 'ELECTRON_DISABLE_SANDBOX' : `--${off}`;
  return { off: true, why, refuseWeb: !(isPackaged === false && env[TEST_OVERRIDE] === '1') };
}

/**
 * What Atmos says without the sandbox, from `state` (sandboxState):
 *   title   where a page would show, and the reason a refused address gets
 *   detail  why, and the fix (on Linux: unprivileged user namespaces, which
 *           atmos-setup checks; linux/programs/atmos-setup step 4)
 *   log     the one line in the log
 * null while pages aren't refused.
 */
function webRefusal(state, platform = process.platform) {
  if (!state?.off || !state.refuseWeb) return null;
  const title = 'Atmos can’t safely open web pages here: Chromium’s sandbox isn’t running';
  const started = state.why === 'ELECTRON_DISABLE_SANDBOX' ? 'with ELECTRON_DISABLE_SANDBOX set' : `with ${state.why}`;
  const fix = platform === 'linux'
    ? 'On Linux the sandbox needs unprivileged user namespaces, and without them the AppImage starts Atmos with --no-sandbox. Run atmos-setup in a terminal: it checks them and says how to turn them on. Then log out and back in.'
    : `Start Atmos without ${state.why === 'ELECTRON_DISABLE_SANDBOX' ? 'ELECTRON_DISABLE_SANDBOX' : state.why}.`;
  const detail = `Atmos was started ${started}, so a bug in a web page could run programs as you. Until the sandbox runs, Atmos Browser opens no pages, links go to your system’s browser, and sandboxed extensions don’t load. ${fix}`;
  const log = `[main] Chromium's sandbox is off (${state.why}): Atmos Browser opens no web pages, links go to the system's browser, and sandboxed extensions don't load. ${platform === 'linux' ? 'It needs unprivileged user namespaces: run atmos-setup to check them.' : fix}`;
  return { title, detail, log };
}

/**
 * Why a sandboxed extension doesn't load this session, or null: while web
 * pages are refused for the sandbox (the same test override lets both run),
 * nor do sandboxed extensions' frames. Atmos's own extensions still load.
 */
function communityRefusal(state) {
  return state?.off && state.refuseWeb ? 'Chromium’s sandbox isn’t running, so sandboxed extensions don’t load' : null;
}

module.exports = { OFF_SWITCHES, TEST_OVERRIDE, sandboxState, webRefusal, communityRefusal };
