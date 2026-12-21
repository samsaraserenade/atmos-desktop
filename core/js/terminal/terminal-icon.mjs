/**
 * The Terminal's icon, in the text colour: its panel, its window's tabs
 * (terminal-panel.js), and the main process's panel list for the taskbar and
 * window switcher (main.js, as a data URL: hence the xmlns). One copy,
 * imported by each (main.js requires it), as Files' (files-icon.mjs).
 *
 * A mark, as Atmos's own is (11 Nov: "marks is the best out of these, the
 * terminal especially"): solid pieces with room between them, not an
 * outline: a heavy prompt and its cursor.
 */
export const TERMINAL_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5.5 6.5 11 12l-5.5 5.5" fill="none" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/><rect x="13.2" y="15.3" width="7.8" height="4.4" rx="2.2"/></svg>';
