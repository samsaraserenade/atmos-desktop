'use strict';
/**
 * Notifications in the main process (moved out of main.js 29 Dec 2026, as it
 * was): one shown on the taskbar, or taken away, and other apps' (heard by
 * app-notifications.cjs, beside this). Which is shown, and for how long, is
 * the queue's (core/system/extensions/extension-asks.cjs).
 *
 *   createNotificationsMain({ electron, roles, ROLE, coreDir, ... })
 *     extensionPreferences(), panelWindows(), shell(), windows()   main.js's own, as they are now
 *     taskbarSlots(), appCatalog()   taskbar-main.cjs's slots and apps-main.cjs's list
 *     panels, panelWindowSpecs       panel-windows-main.cjs's
 *   → { present, dismiss, appNotifications }
 */
const path = require('path');
const { createAppNotifications } = require('./app-notifications.cjs');

function createNotificationsMain({
  electron, roles: _roles, ROLE, coreDir, catalog: _catalog, extensionAsks: _extensionAsks, extensionPreferences: _extensionPreferences,
  taskbarSlots: _taskbarSlots, panels: _panels, panelWindowSpecs: _panelWindowSpecs, panelWindows: _panelWindows,
  appCatalog: _appCatalog, shell: _shell, windows: _windows,
}) {
  const { app } = electron;

  // Notifications (extensions' atmos.notifications, and other apps') are on the taskbar (taskbar-slots.cjs NOTICE): a small
  // picture, its title and whose it is; what it says once you click it. One whose time is up rests there, faint.
  function _presentNotification({ title, from, picture, kind, extensionId, silent, resting, body, read, icon = null }) {
    const entry = kind && _catalog.find(kind === 'plugin' ? 'plugins' : 'services', extensionId);
    _taskbarSlots().notify({
      text: title, sub: read ? body : from, read: read === true, title: [title, from].filter(Boolean).join(' \u00b7 '), dim: resting === true,
      image: picture, icon: entry ? _panels.panelIconOf(entry, _panels.panelOf(entry)) : icon,
    });
    if (silent || resting || read || _extensionPreferences()?.notificationSound() !== true) return;
    for (const contents of _roles.contentsOf([ROLE.shell, ROLE.desktop])) contents.send('shell:message', 'notification-sound', null); // the page with the taskbar plays it
  }
  function _dismissNotification() { _taskbarSlots().notify(null); }
  /** Other apps' notifications (Discord's, a website's): in the same place. */
  const _appNotifications = createAppNotifications({
    helper: app.isPackaged ? '/usr/lib/atmos/atmos-notifications' : path.join(coreDir, '../linux/programs/atmos-notifications'),
    queue: () => _extensionAsks.notifications, appCatalog: () => _appCatalog(),
    windows: () => (_windows()?.list() || []).filter(item => item.kind === 'native'),
    bringForward: address => _shell()?.bringForward(address),
    browser: () => { for (const [panel, spec] of _panelWindowSpecs()) if (spec.web) return { panel, name: spec.label, icon: spec.icon }; return null; },
    openPanel: id => void _panelWindows()?.open(id),
  });
  app.on('will-quit', () => _appNotifications.stop());

  return { present: _presentNotification, dismiss: _dismissNotification, appNotifications: _appNotifications };
}

module.exports = { createNotificationsMain };
