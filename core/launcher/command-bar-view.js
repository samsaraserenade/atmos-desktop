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

/** A command's options (its chips, choices and fields), each with the value chosen so far. */
function optionsMarkup(options = [], userOptions = {}) {
  if (!Array.isArray(options) || !options.length) return '';
  const valueOf = option => (Object.hasOwn(userOptions || {}, option.id) ? userOptions[option.id] : option.value);
  const chip = (attrs, label, on) => `<button type="button" class="command-bar-chip${on ? ' on' : ''}" ${attrs}>${escapeHtml(label)}</button>`;
  return `<div class="command-bar-chips">${options.map(option => {
    const value = valueOf(option);
    const id = escapeHtml(option.id);
    if (option.type === 'toggle') return chip(`data-option="${id}" data-toggle`, option.label || option.id, value === true);
    if (option.type === 'select' && option.style === 'chips') {
      return `<span class="command-bar-chip-group" role="radiogroup"${option.label ? ` aria-label="${escapeHtml(option.label)}"` : ''}>${(option.options || [])
        .map(choice => chip(`data-option="${id}" data-value="${escapeHtml(choice.value)}" role="radio" aria-checked="${choice.value === value}"`, choice.label, choice.value === value)).join('')}</span>`;
    }
    if (option.type === 'select') {
      return `<label class="command-bar-chip command-bar-chip-select${value ? ' on' : ''}">${option.label ? `<span>${escapeHtml(option.label)}</span>` : ''}
        <select data-option="${id}"${option.label ? ` aria-label="${escapeHtml(option.label)}"` : ''}>${(option.options || [])
          .map(choice => `<option value="${escapeHtml(choice.value)}"${choice.value === value ? ' selected' : ''}>${escapeHtml(choice.label)}</option>`).join('')}</select></label>`;
    }
    const text = String(value ?? '');
    return `<label class="command-bar-chip command-bar-chip-text on">${option.prefix ? `<span>${escapeHtml(option.prefix)}</span>` : ''}<input data-option="${id}" value="${escapeHtml(text)}" size="${Math.max(6, text.length)}" spellcheck="false"${option.placeholder ? ` placeholder="${escapeHtml(option.placeholder)}"` : ''} aria-label="${escapeHtml(option.label || option.id)}">${option.suffix ? `<span>${escapeHtml(option.suffix)}</span>` : ''}</label>`;
  }).join('')}</div>`;
}

// The rail (shell.css .bar-window[data-rail]): as many as fit in the launcher's window. The chosen one is always among them.
export const RAIL_ROWS = 7;

/** The list: options, a status line, the rows (headings, notes, apps and commands). `rail`: those near the chosen one alone. */
export function listMarkup({ rows = [], activeIndex = -1, status = null, busy = false, options = [], userOptions = {}, rail = false } = {}) {
  if (!rows.length && !status && !options.length) return ''; // nothing to show: no list at all (:empty)
  const from = rail ? Math.max(0, activeIndex - RAIL_ROWS + 1) : 0;
  const to = rail ? from + RAIL_ROWS : rows.length;
  return `
    ${optionsMarkup(options, userOptions)}
    ${status ? `<div class="command-bar-status${status.error ? ' is-error' : ''}" role="status">${escapeHtml(status.text)}</div>` : ''}
    <div class="command-bar-rows">
      ${rows.map((row, index) => (index < from || index >= to ? '' : row.heading !== undefined && row.heading !== null
        ? `<div class="command-bar-heading">${escapeHtml(row.heading)}</div>`
        : row.note !== undefined && row.note !== null
          ? `<div class="command-bar-note">${escapeHtml(row.note)}</div>`
          : `<button type="button" class="command-bar-item${row.app ? ' is-app' : ''}${index === activeIndex ? ' active' : ''}${row.danger ? ' danger' : ''}${row.stale ? ' is-stale' : ''}" data-index="${index}" role="option" aria-selected="${index === activeIndex}" tabindex="-1">
              ${iconMarkup(row)}
              <span class="command-bar-item-text">
                <span class="command-bar-item-title">${escapeHtml(row.title)}${row.hint ? ` <span class="command-bar-item-hint">${escapeHtml(row.hint)}</span>` : ''}${row.more ? '<svg class="command-bar-item-more" viewBox="0 0 24 24" aria-label="Tab for more"><path d="M9.4 6.2L15.2 12L9.4 17.8"/></svg>' : ''}</span>
                ${row.sub ? `<span class="command-bar-item-sub">${escapeHtml(row.sub)}</span>` : ''}
              </span>
              ${row.source ? `<span class="command-bar-item-source">${escapeHtml(row.source)}</span>` : ''}
              ${busy && index === activeIndex ? '<span class="command-bar-item-action">…</span>' : ''}
            </button>`)).join('')}
    </div>`;
}
