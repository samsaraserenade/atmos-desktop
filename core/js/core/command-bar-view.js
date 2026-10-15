/**
 * The command bar's list, as markup, from what it shows as data
 * (command-bar.js listState): drawn by the bar in Atmos's page, or, with the
 * shell's windows, by the bar's own window (js/shell/bar.js), which is sent
 * the data. Every text is escaped here; an icon is drawn only as a data: URL
 * of a PNG or SVG image. A row or heading that is a community extension's
 * (`community`, from Core's record of it: command-list.js) has Core's mark
 * beside its name (community-mark.js, Q22), where the name gives way first.
 */
import { escapeHtml } from './escape-html.js';
import { communityMarkHtml } from './community-mark.js';

const ICON = /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/]+=*$/;

/** A command's options (its chips, choices and fields), each with the value chosen so far. */
export function optionsMarkup(options = [], userOptions = {}) {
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

/** The list: options, a status line, the rows (headings, notes, commands), the keys line. */
export function listMarkup({ rows = [], activeIndex = -1, status = null, busy = false, options = [], userOptions = {}, foot = '' } = {}) {
  return `
    ${optionsMarkup(options, userOptions)}
    ${status ? `<div class="command-bar-status${status.error ? ' is-error' : ''}" role="status">${escapeHtml(status.text)}</div>` : ''}
    <div class="command-bar-rows">
      ${rows.map((row, index) => (row.heading !== undefined && row.heading !== null
        ? `<div class="command-bar-heading">${row.community === true ? `<span class="command-bar-heading-name">${escapeHtml(row.heading)}</span>${communityMarkHtml()}` : escapeHtml(row.heading)}</div>`
        : row.note !== undefined && row.note !== null
          ? `<div class="command-bar-note">${escapeHtml(row.note)}</div>`
          : `<button type="button" class="command-bar-item${index === activeIndex ? ' active' : ''}${row.danger ? ' danger' : ''}${row.stale ? ' is-stale' : ''}" data-index="${index}" role="option" aria-selected="${index === activeIndex}" tabindex="-1">
              ${typeof row.icon === 'string' && ICON.test(row.icon) ? `<img class="command-bar-item-icon" src="${row.icon}" alt="" draggable="false">` : ''}
              <span class="command-bar-item-text">
                <span class="command-bar-item-title">${escapeHtml(row.title)}${row.hint ? ` <span class="command-bar-item-hint">${escapeHtml(row.hint)}</span>` : ''}</span>
                ${row.sub ? `<span class="command-bar-item-sub">${escapeHtml(row.sub)}</span>` : ''}
              </span>
              ${row.source ? `<span class="command-bar-item-source">${escapeHtml(row.source)}</span>` : ''}
              ${row.community === true ? communityMarkHtml() : ''}
              ${row.action ? `<span class="command-bar-item-action">${busy && index === activeIndex ? '…' : escapeHtml(row.action)}</span>` : ''}
            </button>`)).join('')}
    </div>
    <div class="command-bar-foot">${escapeHtml(foot)}</div>`;
}
