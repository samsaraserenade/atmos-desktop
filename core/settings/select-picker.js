/**
 * Settings' drop-downs drawn as Appearance → Font is (font-picker.js): a
 * button showing the choice, opening its options in a popover list, with a
 * search field when there are many. The <select> stays, hidden, as what the
 * page's code reads and sets (.value, its options, 'change'), so nothing
 * that draws or follows one changes.
 */

import { escapeHtml } from '../shared/escape-html.js';

// From this many options, a search field above the list (Cursor's themes; never Theme's three).
const SEARCH_FROM = 9;
let _pickers = 0;

/** Draw every <select> under `root` (now, and each one added later) as a picker. */
export function upgradeSelects(root) {
  if (!root) return;
  const upgradeAll = () => { for (const select of root.querySelectorAll('select:not([data-picker]):not([multiple])')) upgradeSelect(select); };
  upgradeAll();
  new MutationObserver(upgradeAll).observe(root, { childList: true, subtree: true });
}

/** One <select>, drawn as a picker beside it (it, hidden, keeps the value and says 'change'). */
function upgradeSelect(select) {
  if (!select || select.dataset.picker !== undefined || select.multiple) return;
  select.dataset.picker = '';
  const doc = select.ownerDocument;
  const view = doc.defaultView || window;
  const listId = `sa-pick-${++_pickers}`;
  const host = doc.createElement('span');
  host.className = 'sa-pick';
  host.innerHTML = `
    <button type="button" class="sa-select sa-font-button sa-pick-button" aria-haspopup="listbox" aria-expanded="false"></button>
    <div class="sa-font-pop" popover="auto">
      <input type="search" class="sa-font-search" placeholder="Search" aria-label="Search" role="combobox" aria-controls="${listId}" aria-expanded="true" autocomplete="off" spellcheck="false">
      <div class="sa-font-list" id="${listId}" role="listbox" tabindex="-1"></div>
    </div>`;
  select.after(host);
  const button = host.querySelector('.sa-pick-button');
  const pop = host.querySelector('.sa-font-pop');
  const search = host.querySelector('.sa-font-search');
  const list = host.querySelector('.sa-font-list');
  // Its <select>'s classes, for styling (the Panels page's full-width one: css/settings-pages.css), and its name for a screen reader.
  host.dataset.for = select.className;
  const name = select.getAttribute('aria-label') || select.closest('label')?.textContent?.trim() || '';
  if (name) { button.setAttribute('aria-label', name); list.setAttribute('aria-label', name); }

  let shown = [];
  let active = -1;
  const options = () => [...select.options].filter(option => !option.hidden).map(option => ({
    value: option.value, label: option.textContent.trim(), disabled: option.disabled,
    group: option.parentElement?.tagName === 'OPTGROUP' ? option.parentElement.label : '',
  }));
  const optionId = index => `${listId}-${index}`;
  const keysTarget = () => (search.hidden ? list : search);

  const setActive = (index, scroll = true) => {
    list.querySelector('[data-active]')?.removeAttribute('data-active');
    active = shown.length ? Math.max(0, Math.min(index, shown.length - 1)) : -1;
    const option = active >= 0 ? list.querySelector(`#${optionId(active)}`) : null;
    if (option) {
      option.dataset.active = '';
      if (scroll) option.scrollIntoView({ block: 'nearest' });
      keysTarget().setAttribute('aria-activedescendant', option.id);
    } else keysTarget().removeAttribute('aria-activedescendant');
  };

  const renderList = () => {
    const all = options();
    search.hidden = all.length < SEARCH_FROM;
    const query = search.hidden ? '' : search.value.trim().toLowerCase();
    shown = all.filter(option => !option.disabled && (!query || option.label.toLowerCase().includes(query)));
    const groups = [];
    for (const option of shown) {
      if (!groups.length || groups.at(-1).label !== option.group) groups.push({ label: option.group, options: [] });
      groups.at(-1).options.push(option);
    }
    let index = 0;
    list.innerHTML = shown.length ? groups.map(group => `
      <div role="group"${group.label ? ` aria-label="${escapeHtml(group.label)}"` : ''}>
        ${group.label ? `<div class="sa-font-group" aria-hidden="true">${escapeHtml(group.label)}</div>` : ''}
        ${group.options.map(option => `<div role="option" class="sa-font-option" id="${optionId(index++)}" data-value="${escapeHtml(option.value)}"
          aria-selected="${option.value === select.value}">${escapeHtml(option.label)}</div>`).join('')}
      </div>`).join('') : '<div class="sa-font-empty">Nothing matches</div>';
    const at = shown.findIndex(option => option.value === select.value);
    setActive(query ? 0 : Math.max(0, at));
  };

  const render = () => {
    const chosen = select.selectedOptions?.[0];
    button.textContent = chosen?.textContent.trim() || '';
    button.title = button.textContent;
    button.disabled = select.disabled;
    if (pop.matches(':popover-open')) renderList();
  };

  const place = () => {
    const box = button.getBoundingClientRect();
    const width = Math.max(box.width, 200);
    const left = Math.min(Math.max(8, box.right - width), view.innerWidth - width - 8);
    const below = view.innerHeight - box.bottom - 12;
    pop.style.width = `${width}px`;
    pop.style.left = `${left}px`;
    if (below >= 220 || below >= box.top) { pop.style.top = `${box.bottom + 4}px`; pop.style.bottom = ''; pop.style.maxHeight = `${Math.min(380, below)}px`; }
    else { pop.style.top = ''; pop.style.bottom = `${view.innerHeight - box.top + 4}px`; pop.style.maxHeight = `${Math.min(380, box.top - 12)}px`; }
  };

  const close = () => { if (pop.matches(':popover-open')) pop.hidePopover(); };
  const pick = value => {
    if (value === undefined) return;
    close();
    button.focus();
    if (select.value === value) return;
    select.value = value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const open = () => {
    if (select.disabled) return;
    search.value = '';
    place();
    pop.showPopover();
    renderList();
    keysTarget().focus();
  };

  button.addEventListener('click', () => { if (pop.matches(':popover-open')) close(); else open(); });
  button.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || event.altKey || event.ctrlKey) return;
    event.preventDefault();
    open();
  });
  const onResize = () => close();
  pop.addEventListener('toggle', event => {
    const opened = event.newState === 'open';
    button.setAttribute('aria-expanded', String(opened));
    if (opened) view.addEventListener('resize', onResize); else view.removeEventListener('resize', onResize);
  });
  search.addEventListener('input', renderList);
  const onKeys = event => {
    if (event.key === 'ArrowDown') setActive(active + 1);
    else if (event.key === 'ArrowUp') setActive(active - 1);
    else if (event.key === 'PageDown') setActive(active + 10);
    else if (event.key === 'PageUp') setActive(active - 10);
    else if (event.key === 'Home' && (event.ctrlKey || search.hidden)) setActive(0);
    else if (event.key === 'End' && (event.ctrlKey || search.hidden)) setActive(shown.length - 1);
    else if (event.key === 'Enter' || (event.key === ' ' && search.hidden)) pick(shown[active]?.value);
    else if (event.key === 'Escape') { close(); button.focus(); }
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  search.addEventListener('keydown', onKeys);
  list.addEventListener('keydown', onKeys);
  list.addEventListener('mousemove', event => {
    const option = event.target.closest('.sa-font-option');
    if (option) setActive(Number(option.id.slice(listId.length + 1)), false);
  });
  list.addEventListener('click', event => pick(event.target.closest('.sa-font-option')?.dataset.value));

  // Followed as the page's code changes it: its value (set, not said), its options, disabled.
  const proto = Object.getPrototypeOf(select);
  for (const property of ['value', 'selectedIndex']) {
    const own = Object.getOwnPropertyDescriptor(view.HTMLSelectElement?.prototype || proto, property)
      || Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, property);
    if (!own?.get || !own?.set) continue;
    Object.defineProperty(select, property, {
      configurable: true,
      get() { return own.get.call(this); },
      set(next) { own.set.call(this, next); render(); },
    });
  }
  new MutationObserver(render).observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'selected'] });
  select.addEventListener('change', render);
  select.hidden = true;
  render();
}
