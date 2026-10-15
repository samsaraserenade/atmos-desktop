/**
 * Atmos Files' folder view: a list (name, modified, size, type), a grid
 * or a compact grid, of any number of items, drawn only where it's on
 * screen (a folder of 200,000 stays as quick as one of 20): one scroller,
 * a canvas as tall as all of it, and the items in view placed on it, made
 * again as it scrolls. Names go in with textContent; icons are icons.js's
 * fixed markup.
 *
 *   createView(host, handlers)  handlers: onItemClick(index, event),
 *     onItemOpen(index, event), onItemMiddle(index, event), onRange(first, last)
 *     (the items on screen),
 *     onContextMenu(index | -1, event), onBackground(event), onSort(key),
 *     onDragStart(index, event), onDragOver(index | -1, event),
 *     onDrop(index | -1, event), onDragLeave(event), onDragEnd(event)
 *     (drag and drop: -1 is the folder's background)
 *   setMode(list | grid | compact), setItems(items), setState({ selected,
 *   focus, cut }) (sets of keys), setSort(sort), setMessage(text | null),
 *   reveal(index), columns(), pageRows(), itemElement(index), scrollState(),
 *   setDropTarget(index | null) (the item a drag is over, marked),
 *   setFolders(on) (search results: a Folder column, where each one is)
 */
import { displayOf, itemKey, kindOf, typeLabel, formatSize, formatDate, isFolder, highlightParts } from './model.js';
import { kindIcon, UI } from './icons.js';

const METRICS = {
  list: { width: 0, height: 30, gap: 0, pad: 4 },
  grid: { width: 112, height: 128, gap: 6, pad: 12 },
  compact: { width: 236, height: 30, gap: 4, pad: 10 },
};
const OVERSCAN = 4; // rows drawn past each edge
const COLUMNS = [
  { key: 'name', label: 'Name' },
  { key: 'folder', label: 'Folder' }, // search results only (setFolders)
  { key: 'modified', label: 'Modified' },
  { key: 'size', label: 'Size' },
  { key: 'type', label: 'Type' },
];

export function createView(host, handlers) {
  const root = document.createElement('div');
  root.className = 'files-view';
  root.dataset.mode = 'list';
  const header = document.createElement('div');
  header.className = 'files-columns';
  header.setAttribute('role', 'row');
  const scroller = document.createElement('div');
  scroller.className = 'files-scroller';
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'grid');
  scroller.setAttribute('aria-label', 'Folder contents');
  const canvas = document.createElement('div');
  canvas.className = 'files-canvas';
  const message = document.createElement('div');
  message.className = 'files-message';
  message.hidden = true;
  scroller.append(canvas);
  root.append(header, scroller, message);
  host.append(root);

  let mode = 'list';
  let items = [];
  let state = { selected: new Set(), focus: null, cut: new Set() };
  let sort = { key: 'name', descending: false };
  const drawn = new Map(); // index -> element
  let frame = 0;
  let thumbs = new Map(); // key -> thumbnail URL
  let dropTarget = null;  // the index a drag is over
  let range = '';
  let now = Date.now();

  for (const column of COLUMNS) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = `files-column files-col-${column.key}`;
    cell.dataset.sort = column.key;
    cell.innerHTML = `<span></span><i aria-hidden="true"></i>`;
    cell.querySelector('span').textContent = column.label;
    cell.addEventListener('click', () => handlers.onSort?.(column.key));
    header.append(cell);
  }
  const drawHeader = () => {
    for (const cell of header.children) {
      const active = cell.dataset.sort === sort.key;
      cell.classList.toggle('active', active);
      cell.querySelector('i').innerHTML = active ? (sort.descending ? UI.sortDown : UI.sortUp) : '';
      cell.setAttribute('aria-sort', active ? (sort.descending ? 'descending' : 'ascending') : 'none');
    }
  };

  const metrics = () => METRICS[mode];
  function columns() {
    if (mode === 'list') return 1;
    const { width, gap, pad } = metrics();
    return Math.max(1, Math.floor((scroller.clientWidth - 2 * pad + gap) / (width + gap)));
  }
  const rowHeight = () => metrics().height + metrics().gap;
  const pageRows = () => Math.max(1, Math.floor(scroller.clientHeight / rowHeight()) - 1);

  function place(element, index, cols) {
    const { width, height, gap, pad } = metrics();
    const row = Math.floor(index / cols), col = index % cols;
    // A list's rows run the width, 6 points in from each side.
    element.style.transform = `translate(${mode === 'list' ? 6 : pad + col * (width + gap)}px, ${pad + row * (height + gap)}px)`;
    element.style.width = mode === 'list' ? 'calc(100% - 12px)' : `${width}px`;
    element.style.height = `${height}px`;
  }

  function fill(element, item, index) {
    const key = itemKey(item);
    element.dataset.index = String(index);
    element.classList.toggle('selected', state.selected.has(key));
    element.classList.toggle('focused', state.focus === key);
    element.classList.toggle('cut', state.cut.has(key));
    element.classList.toggle('hidden-file', !!item.hidden);
    element.classList.toggle('files-drop-target', index === dropTarget);
    element.draggable = true;
    element.setAttribute('aria-selected', String(state.selected.has(key)));
    const thumb = thumbs.get(key) || null;
    if (element._item === item && element._mode === mode && element._thumb === thumb) return;
    element._thumb = thumb;
    element._item = item;
    element._mode = mode;
    const kind = kindOf(item);
    element.dataset.kind = kind;
    // A thumbnail (made in the sandbox, served by token) where there is one, else the kind's icon.
    const icon = `<span class="files-icon${thumb ? ' files-has-thumb' : ''}">${thumb ? '<img class="files-thumb" alt="" draggable="false">' : kindIcon(kind)}</span>`;
    if (mode === 'list') {
      element.innerHTML = `<span class="files-cell files-col-name">${icon}<span class="files-name"></span></span><span class="files-cell files-col-folder"></span><span class="files-cell files-col-modified"></span><span class="files-cell files-col-size"></span><span class="files-cell files-col-type"></span>`;
      // Where a search result is, from where the search began ("·": there itself).
      if (item.rel !== undefined) element.querySelector('.files-col-folder').textContent = displayOf(item.rel) || '·';
      element.querySelector('.files-col-modified').textContent = formatDate(item.mtime, now);
      element.querySelector('.files-col-size').textContent = isFolder(item) ? '' : formatSize(item.size);
      element.querySelector('.files-col-type').textContent = item.typeLabel || typeLabel(item);
    } else {
      element.innerHTML = `${icon}<span class="files-name"></span>`;
    }
    const name = element.querySelector('.files-name');
    // A fast search's result: where its words are, marked (text nodes and <mark>s: never markup from a name).
    if (item.ranges?.length) {
      const shown = displayOf(item.name);
      name.replaceChildren(...highlightParts(shown, item.ranges, typeof item.name === 'string' ? item.name : item.name?.text ?? '').map(part => {
        if (!part.match) return document.createTextNode(part.text);
        const mark = document.createElement('mark');
        mark.className = 'files-match';
        mark.textContent = part.text;
        return mark;
      }));
    } else {
      name.textContent = displayOf(item.name);
    }
    const image = element.querySelector('.files-thumb');
    if (image) {
      image.src = thumb;
      // A thumbnail that can't be shown (its token gone): the icon again.
      image.addEventListener('error', () => { image.parentElement?.classList.remove('files-has-thumb'); image.replaceWith(document.createRange().createContextualFragment(kindIcon(kind))); }, { once: true });
    }
    element.title = item.title || displayOf(item.name);
  }

  // The canvas as tall as all the items now. Set at once whenever they or the layout change, not only in the
  // next frame: a scroll set before then (reveal, a folder's place given back) would be held to the old height.
  function fitCanvas() {
    const { pad } = metrics();
    canvas.style.height = `${Math.ceil(items.length / columns()) * rowHeight() + 2 * pad}px`;
  }

  function draw() {
    frame = 0;
    now = Date.now();
    const cols = columns();
    const total = items.length;
    const rows = Math.ceil(total / cols);
    const { pad } = metrics();
    fitCanvas();
    const first = Math.max(0, Math.floor((scroller.scrollTop - pad) / rowHeight()) - OVERSCAN);
    const last = Math.min(rows - 1, Math.ceil((scroller.scrollTop + scroller.clientHeight - pad) / rowHeight()) + OVERSCAN);
    const from = first * cols, to = Math.min(total - 1, (last + 1) * cols - 1);
    for (const [index, element] of drawn) {
      if (index < from || index > to) { element.remove(); drawn.delete(index); }
    }
    for (let index = from; index <= to; index++) {
      let element = drawn.get(index);
      if (!element) {
        element = document.createElement('div');
        element.className = 'files-item';
        element.setAttribute('role', 'gridcell');
        drawn.set(index, element);
        canvas.append(element);
      }
      fill(element, items[index], index);
      place(element, index, cols);
    }
    // Which items are on screen (without the rows drawn past each edge): the thumbnails to make.
    const firstShown = Math.max(0, Math.floor((scroller.scrollTop - pad) / rowHeight())) * cols;
    const lastShown = Math.min(total - 1, (Math.ceil((scroller.scrollTop + scroller.clientHeight - pad) / rowHeight()) + 1) * cols - 1);
    const shown = `${firstShown}:${lastShown}:${total}`;
    if (shown !== range) { range = shown; handlers.onRange?.(firstShown, lastShown); }
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };

  scroller.addEventListener('scroll', schedule, { passive: true });
  new ResizeObserver(schedule).observe(scroller);

  const indexOf = event => {
    const element = event.target.closest?.('.files-item');
    return element && canvas.contains(element) ? Number(element.dataset.index) : -1;
  };
  scroller.addEventListener('click', event => {
    const index = indexOf(event);
    if (index >= 0) handlers.onItemClick?.(index, event);
    else handlers.onBackground?.(event);
  });
  scroller.addEventListener('dblclick', event => {
    const index = indexOf(event);
    if (index >= 0) handlers.onItemOpen?.(index, event);
  });
  scroller.addEventListener('auxclick', event => {
    if (event.button !== 1) return;
    const index = indexOf(event);
    if (index >= 0) { event.preventDefault(); handlers.onItemMiddle?.(index, event); }
  });
  // A middle click on an item is its own (a new tab); anywhere else it scrolls (autoscroll).
  scroller.addEventListener('mousedown', event => { if (event.button === 1 && indexOf(event) >= 0) event.preventDefault(); });
  scroller.addEventListener('contextmenu', event => {
    event.preventDefault();
    handlers.onContextMenu?.(indexOf(event), event);
  });
  // Drag and drop: what's dragged, and what it's over (an item, or -1 for the folder itself).
  scroller.addEventListener('dragstart', event => {
    const index = indexOf(event);
    if (index < 0) { event.preventDefault(); return; }
    handlers.onDragStart?.(index, event);
  });
  scroller.addEventListener('dragover', event => handlers.onDragOver?.(indexOf(event), event));
  scroller.addEventListener('drop', event => handlers.onDrop?.(indexOf(event), event));
  scroller.addEventListener('dragleave', event => { if (!scroller.contains(event.relatedTarget)) handlers.onDragLeave?.(event); });
  scroller.addEventListener('dragend', event => handlers.onDragEnd?.(event));

  return {
    element: root,
    scroller,
    setMode(next) {
      if (!METRICS[next] || next === mode) return;
      mode = next;
      root.dataset.mode = mode;
      for (const element of drawn.values()) element.remove();
      drawn.clear();
      fitCanvas();
      schedule();
    },
    setItems(next, { keepScroll = true } = {}) {
      items = next;
      for (const element of drawn.values()) element._item = null;
      fitCanvas();
      if (!keepScroll) scroller.scrollTop = 0;
      schedule();
    },
    setState(next) { state = { ...state, ...next }; schedule(); },
    /** The item a drag is over (a folder it would go into), or null. */
    setDropTarget(index) {
      if (dropTarget === index) return;
      dropTarget = index;
      for (const [at, element] of drawn) element.classList.toggle('files-drop-target', at === index);
    },
    /** Search results: the Folder column shown (each one's folder, from where the search began). */
    setFolders(on) { if ((root.dataset.folders === '1') !== !!on) { if (on) root.dataset.folders = '1'; else delete root.dataset.folders; for (const element of drawn.values()) element._item = null; schedule(); } },
    /** Thumbnails by item key (model.js itemKey): drawn in place of the icons. */
    setThumbs(next) { thumbs = next; schedule(); },
    /** The range on screen said again (a new folder's thumbnails). */
    resendRange() { range = ''; schedule(); },
    setSort(next) { sort = next; drawHeader(); },
    setMessage(text) {
      message.hidden = !text;
      message.textContent = text || '';
    },
    /** Scrolls just enough for item `index` to be in view. */
    reveal(index) {
      if (index < 0 || index >= items.length) return;
      fitCanvas(); // (Show in folder: a long folder after a short list, revealed before any frame was drawn)
      const cols = columns();
      const { pad, height } = metrics();
      const top = pad + Math.floor(index / cols) * rowHeight();
      if (top < scroller.scrollTop) scroller.scrollTop = top - pad;
      else if (top + height > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + height - scroller.clientHeight + pad;
      schedule();
    },
    columns,
    pageRows,
    /** The element showing item `index`, once drawn (the rename box goes over its name). */
    itemElement(index) { draw(); return drawn.get(index) || null; },
    scrollState: () => scroller.scrollTop,
    restoreScroll(top) { fitCanvas(); scroller.scrollTop = top; schedule(); },
    focus() { scroller.focus({ preventScroll: true }); },
    get mode() { return mode; },
  };
}
