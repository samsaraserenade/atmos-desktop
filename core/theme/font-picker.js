/**
 * Appearance → Font on Linux (appearance.js): a button showing the font,
 * opening a searchable list of every installed family in groups, each name
 * set in its own face (Other scripts and Symbols in the UI's: their own
 * faces have no Latin letters to show). Arrows move, Enter picks, Esc
 * closes. It's a popover, so the Settings drawer's scrolling can't clip it.
 */

import { escapeHtml } from '../shared/escape-html.js';
import { filterFonts, groupFonts } from './font-list.js';

const PREVIEW_GROUPS = new Set(['default', 'sans', 'serif', 'mono', 'imported']);
let _pickers = 0;

/**
 * host: an element to fill. entries(): [{ id, label, stack, group }];
 * current(): the chosen id; choose(id). Returns { render }.
 */
export function mountFontPicker(host, context, { entries, current, choose }) {
  const view = host.ownerDocument.defaultView; // Settings' own window, not the desktop's
  const listId = `app-font-list-${++_pickers}`;
  host.classList.add('sa-font-picker');
  host.innerHTML = `
    <button type="button" class="sa-select sa-font-button" id="app-font-button" aria-haspopup="listbox" aria-expanded="false" aria-label="App font"></button>
    <div class="sa-font-pop" popover="auto">
      <input type="search" class="sa-font-search" placeholder="Search fonts" aria-label="Search fonts" role="combobox" aria-controls="${listId}" aria-expanded="true" autocomplete="off" spellcheck="false">
      <div class="sa-font-list" id="${listId}" role="listbox" aria-label="Fonts"></div>
    </div>`;
  const button = host.querySelector('.sa-font-button');
  const pop = host.querySelector('.sa-font-pop');
  const search = host.querySelector('.sa-font-search');
  const list = host.querySelector('.sa-font-list');
  let shown = [];
  let active = -1;

  const optionId = index => `${listId}-${index}`;
  const setActive = (index, scroll = true) => {
    list.querySelector('[data-active]')?.removeAttribute('data-active');
    active = shown.length ? Math.max(0, Math.min(index, shown.length - 1)) : -1;
    const option = active >= 0 ? list.querySelector(`#${optionId(active)}`) : null;
    if (option) {
      option.dataset.active = '';
      if (scroll) option.scrollIntoView({ block: 'nearest' });
      search.setAttribute('aria-activedescendant', option.id);
    } else search.removeAttribute('aria-activedescendant');
  };

  const renderList = () => {
    shown = filterFonts(entries(), search.value);
    const chosen = current();
    let index = 0;
    list.innerHTML = shown.length ? groupFonts(shown).map(group => `
      <div role="group" aria-label="${escapeHtml(group.label)}">
        <div class="sa-font-group" aria-hidden="true">${escapeHtml(group.label)}</div>
        ${group.entries.map(entry => `<div role="option" class="sa-font-option" id="${optionId(index++)}" data-id="${escapeHtml(entry.id)}"
          aria-selected="${entry.id === chosen}"${PREVIEW_GROUPS.has(entry.group) ? ` style="font-family:${escapeHtml(entry.stack)}"` : ''}>${escapeHtml(entry.label)}</div>`).join('')}
      </div>`).join('') : '<div class="sa-font-empty">No fonts match</div>';
    // `shown` follows the groups' order, which is the order drawn.
    shown = groupFonts(shown).flatMap(group => group.entries);
    const at = shown.findIndex(entry => entry.id === chosen);
    setActive(search.value.trim() ? 0 : Math.max(0, at));
  };

  const render = () => {
    const all = entries();
    const entry = all.find(font => font.id === current()) || all[0];
    button.textContent = entry?.label || 'System Default';
    button.style.fontFamily = entry && PREVIEW_GROUPS.has(entry.group) ? entry.stack : '';
    button.title = entry?.label || '';
    if (pop.matches(':popover-open')) renderList();
  };

  const place = () => {
    const box = button.getBoundingClientRect();
    const width = Math.max(box.width, 260);
    const left = Math.min(Math.max(8, box.right - width), view.innerWidth - width - 8);
    const below = view.innerHeight - box.bottom - 12;
    pop.style.width = `${width}px`;
    pop.style.left = `${left}px`;
    if (below >= 220 || below >= box.top) { pop.style.top = `${box.bottom + 4}px`; pop.style.bottom = ''; pop.style.maxHeight = `${Math.min(380, below)}px`; }
    else { pop.style.top = ''; pop.style.bottom = `${view.innerHeight - box.top + 4}px`; pop.style.maxHeight = `${Math.min(380, box.top - 12)}px`; }
  };

  const pick = id => {
    if (!id) return;
    choose(id);
    pop.hidePopover();
    button.focus();
  };

  context.listen(button, 'click', () => {
    if (pop.matches(':popover-open')) { pop.hidePopover(); return; }
    search.value = '';
    place();
    pop.showPopover();
    renderList();
    search.focus();
  });
  context.listen(pop, 'toggle', event => button.setAttribute('aria-expanded', String(event.newState === 'open')));
  context.listen(search, 'input', renderList);
  context.listen(search, 'keydown', event => {
    if (event.key === 'ArrowDown') setActive(active + 1);
    else if (event.key === 'ArrowUp') setActive(active - 1);
    else if (event.key === 'PageDown') setActive(active + 10);
    else if (event.key === 'PageUp') setActive(active - 10);
    else if (event.key === 'Home' && event.ctrlKey) setActive(0);
    else if (event.key === 'End' && event.ctrlKey) setActive(shown.length - 1);
    else if (event.key === 'Enter') pick(shown[active]?.id);
    else if (event.key === 'Escape') { pop.hidePopover(); button.focus(); }
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  context.listen(list, 'mousemove', event => {
    const option = event.target.closest('.sa-font-option');
    if (option) setActive(Number(option.id.slice(listId.length + 1)), false);
  });
  context.listen(list, 'click', event => pick(event.target.closest('.sa-font-option')?.dataset.id));
  const closeOnResize = () => { if (pop.matches(':popover-open')) pop.hidePopover(); };
  view.addEventListener('resize', closeOnResize);
  context.onCleanup(() => { view.removeEventListener('resize', closeOnResize); closeOnResize(); });

  render();
  return { render };
}
