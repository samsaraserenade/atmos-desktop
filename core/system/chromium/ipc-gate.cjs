'use strict';
/**
 * Who may call the main process. Every channel main.js registers answers
 * the Atmos page itself (atmos-app://local/, the window's own page) and
 * nothing else: not extensions' frames, which reach the main process only
 * through the page's bridge, and not web pages.
 *
 * Electron takes IPC from any renderer in the window, and a renderer
 * exploit needs no preload to send it. Since Atmos Browser those renderers
 * hold the open web too: each tab is a <webview> guest of the Atmos window
 * (BrowserWindow.fromWebContents of a tab is that window), and its pop-ups
 * are windows of their own. A handler that acts on "the sender's window"
 * without asking who the sender is would screenshot or drive Atmos for any
 * page whose renderer was taken over. A page's own scripts can't send IPC
 * at all; this is for the renderer that has been.
 *
 * Every channel names the window roles that may call it (window-roles.cjs):
 * since the Linux session's shell, Atmos has more than one window, and
 * each gets only what its role needs. ipc-gate.test.cjs checks that
 * main.js registers nothing except through here, each with its roles. Core's web host has its own gate for its channels (web-host.cjs:
 * `handle` for the Atmos page's, `pageFrom` for a page's own channel).
 */
const APP_PREFIX = 'atmos-app://local/';

/**
 * Whether an IPC message comes from the Atmos page: a sender outside the
 * browser's sessions (`isWebSession`) whose frame is at atmos-app://local/.
 * A message whose frame is already gone is refused: the window's address
 * says nothing of which of its frames sent it (an extension's frame is in
 * the same window, and could send and then remove itself). Atmos's pages
 * send nothing that comes without its frame: their saves as they go are
 * synchronous, and in Electron 44 every message sent from beforeunload,
 * pagehide or unload, through a reload, a navigation or a close, still
 * had its frame.
 */
function fromAtmosPage(event, { isWebSession = () => false } = {}) {
  const sender = event?.sender;
  const frame = event?.senderFrame;
  if (!sender || !frame) return false;
  try {
    if (isWebSession(sender.session)) return false;
    return String(frame.url).startsWith(APP_PREFIX);
  } catch {
    return false;
  }
}

/**
 * ipcMain's handle() and on(), each channel answering only windows whose
 * role (window-roles.cjs) is one it names:
 *
 *   const page = gated(ipcMain, roles);
 *   page.handle('terminal:open', [ROLE.desktop], (event, ...args) => …);
 *
 * Naming no role is an error when the channel is registered, so a new
 * channel can't be open to every window by omission. Refused, an invoke
 * rejects with "Not allowed" and a message is dropped; a synchronous one
 * gets `refused` back when the channel gives one (an unanswered sendSync
 * would hold its renderer).
 */
function gated(ipcMain, windowRoles) {
  const { ROLES } = require('../windows/window-roles.cjs');
  const checked = (channel, roles) => {
    if (!Array.isArray(roles) || !roles.length) throw new TypeError(`ipc-gate: '${channel}' names no window role`);
    for (const role of roles) if (!ROLES.has(role)) throw new TypeError(`ipc-gate: '${channel}' names an unknown role '${role}'`);
    return Object.freeze([...roles]);
  };
  return {
    handle(channel, roles, fn) {
      const allowed = checked(channel, roles);
      ipcMain.handle(channel, (event, ...args) => {
        if (!windowRoles.allows(event, allowed)) throw new Error('Not allowed');
        return fn(event, ...args);
      });
    },
    on(channel, roles, fn, options = {}) {
      const allowed = checked(channel, roles);
      ipcMain.on(channel, (event, ...args) => {
        if (!windowRoles.allows(event, allowed)) {
          if ('refused' in options) event.returnValue = options.refused;
          return;
        }
        fn(event, ...args);
      });
    },
  };
}

module.exports = { APP_PREFIX, fromAtmosPage, gated };
