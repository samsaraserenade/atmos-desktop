/**
 * Which kind of page this is, and the tray's order: on their own, so a
 * window that only needs to know (the shell's taskbar, the tray) doesn't
 * load the taskbar's targets and the appearance behind them (taskbar.js).
 */

/** The desktop's page (js/boot/session.js marks it): never a panel's window, nor the hidden one extensions run in. */
export const onDesktop = document.documentElement.dataset.desktop !== undefined;
/** The shell's own windows have the taskbar (shell-host.cjs): this page doesn't draw one. */
export const inShell = document.documentElement.dataset.shell !== undefined;

/** The tray's own items, in order, before the slots (extensions': taskbar-slots.cjs); each a span they fill. */
// No Settings or Extensions button: they're in the launcher, and what they'd
// say (a newer Atmos, an approval, a failure) is a dot on the Atmos button
// (atmos-status.js).
export const TRAY_ORDER = Object.freeze(['record']);
