/**
 * The command bar's list, as markup, from what it shows as data
 * (command-bar.js listState): drawn by the bar in Atmos's page, or, with the
 * shell's windows, by the bar's own window (launcher/bar.js), which is sent
 * the data. Every text is escaped here. A row's icon is an app's data: URL of
 * a PNG or SVG image, a panel's icon checked as the taskbar checks it, or the
 * name of one of Atmos's own.
 */
import { escapeHtml } from '../shared/escape-html.js';
import { launcherIcon } from './launcher-icons.js';
import { ICON_DATA, safeIcon } from '../shared/icons.js';

function iconMarkup(row) {
  if (typeof row.icon === 'string' && ICON_DATA.test(row.icon)) return `<img class="command-bar-item-icon" src="${row.icon}" alt="" draggable="false">`;
  const inner = safeIcon(row.mark) || launcherIcon(row.glyph);
  return inner ? `<span class="command-bar-item-icon" aria-hidden="true">${inner}</span>` : '';
}

// The rail (shell.css .bar-window[data-rail]): as many as fit in the launcher's window. The chosen one is always among them.
export const RAIL_ROWS = 7;

/** The list: a status line, the rows (notes, apps and commands). `rail`: those near the chosen one alone. */
export function listMarkup({ rows = [], activeIndex = -1, status = null, rail = false } = {}) {
  if (!rows.length && !status) return ''; // nothing to show: no list at all (:empty)
  const from = rail ? Math.max(0, activeIndex - RAIL_ROWS + 1) : 0;
  const to = rail ? from + RAIL_ROWS : rows.length;
  return `
    ${status ? `<div class="command-bar-status" role="status">${escapeHtml(status.text)}</div>` : ''}
    <div class="command-bar-rows">
      ${rows.map((row, index) => (index < from || index >= to ? '' : row.note !== undefined && row.note !== null
          ? `<div class="command-bar-note">${escapeHtml(row.note)}</div>`
          : `<button type="button" class="command-bar-item${row.app ? ' is-app' : ''}${index === activeIndex ? ' active' : ''}${row.danger ? ' danger' : ''}" data-index="${index}" role="option" aria-selected="${index === activeIndex}" tabindex="-1">
              ${iconMarkup(row)}
              <span class="command-bar-item-text">
                <span class="command-bar-item-title">${escapeHtml(row.title)}${row.more ? '<svg class="command-bar-item-more" viewBox="0 0 24 24" aria-label="Tab for more"><path d="M9.4 6.2L15.2 12L9.4 17.8"/></svg>' : ''}</span>
                ${row.sub ? `<span class="command-bar-item-sub">${escapeHtml(row.sub)}</span>` : ''}
              </span>
            </button>`)).join('')}
    </div>`;
}
