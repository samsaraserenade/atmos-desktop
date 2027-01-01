/**
 * Settings' icon, in the text colour: the launcher's (launcher/launcher-icons.js), its window's title bar (settings-menu.js)
 * and the taskbar's and Alt+Tab's (surface-main.cjs, as a data URL: hence the xmlns). One copy, imported by each.
 *
 * A mark, as Files' and the Terminal's are: a solid cog of six wide teeth, all on one circle, its corners softened by a
 * round line of its own colour.
 */
export const SETTINGS_COG = '<path fill="currentColor" fill-rule="evenodd" stroke-width="1.5" d="M13.14 5.85L14.12 3.82A8.45 8.45 0 0 1 18.03 6.08L16.75 7.94A6.25 6.25 0 0 1 17.89 9.91L20.14 9.74A8.45 8.45 0 0 1 20.14 14.26L17.89 14.09A6.25 6.25 0 0 1 16.75 16.06L18.03 17.92A8.45 8.45 0 0 1 14.12 20.18L13.14 18.15A6.25 6.25 0 0 1 10.86 18.15L9.88 20.18A8.45 8.45 0 0 1 5.97 17.92L7.25 16.06A6.25 6.25 0 0 1 6.11 14.09L3.86 14.26A8.45 8.45 0 0 1 3.86 9.74L6.11 9.91A6.25 6.25 0 0 1 7.25 7.94L5.97 6.08A8.45 8.45 0 0 1 9.88 3.82L10.86 5.85A6.25 6.25 0 0 1 13.14 5.85ZM15.45 12A3.45 3.45 0 1 0 8.55 12A3.45 3.45 0 1 0 15.45 12Z"/>';
export const SETTINGS_ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" aria-hidden="true">${SETTINGS_COG}</svg>`;
