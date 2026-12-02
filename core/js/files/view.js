/**
 * Atmos Files' folder view, of any number of items, drawn only where it's
 * on screen (a folder of 200,000 stays as quick as one of 20): one scroller,
 * a canvas as tall as all of it, and the items in view placed on it, made
 * again as it scrolls. Names go in with textContent; icons are icons.js's
 * fixed markup.
 *
 * Two modes (30 Nov: the view modes that changed the whole screen gone):
 *   sections  the folder in the shape of what's in it: its folders as a strip
 *             of chips, albums as covers, pictures and videos as justified
 *             rows (each at its own shape, never stretched), songs and the
 *             rest as list rows; a label over each when there are two or
 *             more kinds; a folder that is an album headed by its cover. How
 *             large is one zoom (setZoom 0–4): at 0 everything is a row.
 *   list      Details: one flat list with sortable columns (name, modified,
 *             size, type; a search's folder).
 *
 *   createView(host, handlers)  handlers: onItemClick(index, event),
 *     onItemOpen(index, event), onItemMiddle(index, event), onRange(first, last)
 *     (the items on screen),
 *     onContextMenu(index | -1, event), onBackground(event), onSort(key),
 *     onDragStart(index, event), onDragOver(index | -1, event),
 *     onDrop(index | -1, event), onDragLeave(event), onDragEnd(event)
 *     (drag and drop: -1 is the folder's background), onHeroPlay() (an
 *     album's Play, at its head)
 *   setMode(list | sections), setItems(items), setSections([{ kind, start,
 *   end, label, album }]) (kinds: folders | albums | media | songs | files;
 *   album: { name, sub, key } heads it with a cover, the thumbnail by key),
 *   setZoom(0–4), setState({ selected, focus, cut }) (sets of keys),
 *   setSort(sort), setMessage(text | null), reveal(index), columns(),
 *   pageRows(), itemElement(index), scrollState(),
 *   setDropTarget(index | null) (the item a drag is over, marked),
 *   setFolders(on) (search results: a Folder column, where each one is),
 *   setRatios(map) (each picture's width ÷ height, by key),
 *   neighbour(index, key) (sections: the item the arrow keys and Page Up /
 *   Down go to, by where things are on screen; null in the list)
 *
 * Pictures' rows: as wide as the view, their height fitting the pictures in
 * them (the zoom's, at most 55% of the view's height), 1 px between, the
 * last row left as it is. A picture whose shape isn't known yet (its
 * thumbnail not made) counts as 3:2 (a video 16:9); when it comes, the rows
 * are laid out again and the item at the top stays where it was.
 */
import { displayOf, itemKey, kindOf, typeLabel, formatSize, formatDate, isFolder, highlightParts } from './model.js';
import { kindIcon, UI } from './icons.js';

const ROW = 30;          // a list row's height
const HEAD = 30;         // a section's label
const HERO = 128;        // an album's head: its cover and name
const PAD = 12;          // the sections' inset from the sides
const SECTION_GAP = 14;  // between one section and the next
const MEDIA_GAP = 1;     // between pictures
const CHIP = { width: 212, height: 34, gap: 6 };
// By zoom (0–4): pictures' row height and albums' cover side; 0 is rows everywhere.
const MEDIA = [0, 120, 176, 250, 360];
const COVER = [0, 118, 150, 184, 228];
const COVER_GAP = 18, COVER_TEXT = 44;
export const ZOOMS = MEDIA.length;

const NOTE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V6l10-2v12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="16.5" cy="16" r="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>';
const OVERSCAN = 4; // list rows drawn past each edge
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
  let sections = [];
  let zoom = 2;
  let state = { selected: new Set(), focus: null, cut: new Set() };
  let sort = { key: 'name', descending: false };
  const drawn = new Map(); // index -> element
  let frame = 0;
  let thumbs = new Map(); // key -> thumbnail URL
  let dropTarget = null;  // the index a drag is over
  let range = '';
  let now = Date.now();
  let ratios = new Map(); // key -> width ÷ height (pictures' rows)
  let layout = null;      // the sections' places, made by buildLayout()
  let layoutStale = true;
  let heads = [];         // the section labels drawn
  let headsFor = null;    // what they were drawn for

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

  // ── Sections: where everything goes ───────────────────────────────────────
  const mediaRow = () => Math.round(Math.min(MEDIA[zoom], Math.max(120, scroller.clientHeight * 0.55)));
  /** How a section's items are drawn at this zoom: row | chip | cover | media. */
  const shapeOf = kind => (zoom === 0 || kind === 'songs' || kind === 'files' ? 'row' : kind === 'folders' ? 'chip' : kind === 'albums' ? 'cover' : 'media');
  function ratioAt(index) {
    const ratio = ratios.get(itemKey(items[index]));
    return ratio > 0 ? Math.min(8, Math.max(0.15, ratio)) : kindOf(items[index]) === 'video' ? 16 / 9 : 3 / 2;
  }
  /** The row whose top is at or above `y` (binary search), or 0. */
  function rowAt(of, y) {
    let low = 0, high = of.rows.length - 1;
    while (low < high) { const mid = (low + high + 1) >> 1; if (of.rows[mid].y <= y) low = mid; else high = mid - 1; }
    return Math.max(0, low);
  }
  /**
   * Every item's place (made again when the items, the sections, their shapes, the zoom or the width
   * changed): x, y, width and height each, the rows they're in (top to bottom, for drawing only what's on
   * screen), and the sections' labels.
   */
  function buildLayout() {
    const width = Math.max(1, scroller.clientWidth), target = mediaRow();
    if (layout && !layoutStale && layout.width === width && layout.target === target && layout.count === items.length) return layout;
    // The item at the top stays where it is.
    let anchor = null;
    if (layout?.rows.length && scroller.scrollTop > 0) {
      const row = layout.rows[rowAt(layout, scroller.scrollTop)];
      anchor = { index: row.first, offset: scroller.scrollTop - row.y };
    }
    const count = items.length;
    const xs = new Int32Array(count), ys = new Int32Array(count), ws = new Int32Array(count), hs = new Int32Array(count);
    const shapes = new Array(count);
    const rows = [], labels = [];
    // Held to the items there are (the items and their sections are set one after the other), and any
    // the sections don't cover as rows at the end.
    const shown = sections.map(section => ({ ...section, start: Math.min(section.start, count), end: Math.min(section.end, count) })).filter(section => section.end > section.start);
    const covered = shown.reduce((most, section) => Math.max(most, section.end), 0);
    if (covered < count) shown.push({ kind: 'files', start: covered, end: count, label: 'Files' });
    const labelled = shown.length > 1;
    let y = 6;
    for (const section of shown) {
      if (section.album) { labels.push({ y, h: HERO, section }); y += HERO + 8; }
      else if (labelled) { labels.push({ y, h: HEAD, section }); y += HEAD; }
      const shape = shapeOf(section.kind);
      const { start, end } = section;
      for (let i = start; i < end; i++) shapes[i] = shape;
      if (shape === 'row') {
        for (let i = start; i < end; i++) {
          xs[i] = 6; ws[i] = width - 12; ys[i] = y; hs[i] = ROW;
          rows.push({ y, h: ROW, first: i, last: i });
          y += ROW;
        }
      } else if (shape === 'chip' || shape === 'cover') {
        const side = COVER[zoom];
        const cell = shape === 'chip' ? CHIP : { width: side, height: side + COVER_TEXT, gap: COVER_GAP };
        const columns = Math.max(1, Math.floor((width - 2 * PAD + cell.gap) / (cell.width + cell.gap)));
        for (let i = start; i < end; i += columns) {
          const last = Math.min(end, i + columns) - 1;
          for (let j = i; j <= last; j++) { xs[j] = PAD + (j - i) * (cell.width + cell.gap); ws[j] = cell.width; ys[j] = y; hs[j] = cell.height; }
          rows.push({ y, h: cell.height, first: i, last });
          y += cell.height + (last < end - 1 ? (shape === 'chip' ? cell.gap : 14) : 0);
        }
      } else {
        // Justified rows: whole pixels, 1 px apart, a full row ending at the section's right edge.
        const inner = Math.max(1, width - 2 * PAD);
        let first = start, sum = 0;
        for (let i = start; i < end; i++) {
          sum += ratioAt(i);
          const fitted = (inner - MEDIA_GAP * (i - first)) / sum;
          const lastOne = i === end - 1;
          if (fitted > target && !lastOne) continue;
          const full = fitted <= target;
          const exact = full ? fitted : target;
          const height = Math.max(1, Math.round(exact));
          let x = 0;
          for (let j = first; j <= i; j++) {
            const right = full && j === i ? inner : Math.min(inner, Math.round(x + ratioAt(j) * exact));
            xs[j] = PAD + x; ws[j] = Math.max(1, right - x); ys[j] = y; hs[j] = height;
            x = right + MEDIA_GAP;
          }
          rows.push({ y, h: height, first, last: i });
          y += height + (lastOne ? 0 : MEDIA_GAP);
          first = i + 1; sum = 0;
        }
      }
      y += SECTION_GAP;
    }
    layout = { width, target, count, xs, ys, ws, hs, shapes, rows, labels, height: rows.length ? y : 0 };
    layoutStale = false;
    canvas.style.height = `${layout.height}px`;
    if (anchor && anchor.index < count) {
      const at = rows[rowAt(layout, ys[anchor.index])];
      scroller.scrollTop = at.y + anchor.offset;
    }
    return layout;
  }

  /** The sections' labels (and an album's head), drawn again when the layout or the head's cover changed. */
  function drawLabels() {
    const of = mode === 'sections' ? layout : null;
    const hero = of?.labels.find(label => label.section.album)?.section?.album;
    const cover = hero ? thumbs.get(hero.key) || null : null;
    const signature = of ? `${of.labels.map(label => `${label.y}:${label.section.label}:${label.section.end - label.section.start}`).join('|')}|${hero ? `${hero.name}\u0000${hero.sub}\u0000${cover}` : ''}` : '';
    if (headsFor === signature) return;
    headsFor = signature;
    for (const element of heads) element.remove();
    heads = [];
    if (!of) return;
    for (const { y, h, section } of of.labels) {
      const element = document.createElement('div');
      element.style.transform = `translate(0, ${y}px)`;
      element.style.height = `${h}px`;
      if (section.album) {
        element.className = 'files-hero';
        element.innerHTML = `<span class="files-cover">${cover ? '<img class="files-thumb" alt="" draggable="false" decoding="async">' : NOTE}</span><span class="files-hero-text"><span class="files-hero-name"></span><span class="files-sub"></span><button type="button" class="files-hero-play" data-hero-play>${PLAY}<span>Play</span></button></span>`;
        const image = element.querySelector('.files-thumb');
        if (image) { image.src = cover; image.addEventListener('error', () => image.replaceWith(document.createRange().createContextualFragment(NOTE)), { once: true }); }
        element.querySelector('.files-hero-name').textContent = displayOf(section.album.name);
        element.querySelector('.files-sub').textContent = section.album.sub || '';
      } else {
        element.className = 'files-section-label';
        element.textContent = `${section.label} · ${section.end - section.start}`;
      }
      canvas.append(element);
      heads.push(element);
    }
  }

  function columns() {
    if (mode === 'list') return 1;
    const of = buildLayout();
    return Math.max(1, Math.round(items.length / Math.max(1, of.rows.length)));
  }
  const pageRows = () => Math.max(1, Math.floor(scroller.clientHeight / ROW) - 1);

  function place(element, index) {
    if (mode === 'sections') {
      element.style.transform = `translate(${layout.xs[index]}px, ${layout.ys[index]}px)`;
      element.style.width = `${layout.ws[index]}px`;
      element.style.height = `${layout.hs[index]}px`;
      return;
    }
    element.style.transform = `translate(6px, ${4 + index * ROW}px)`;
    element.style.width = 'calc(100% - 12px)';
    element.style.height = `${ROW}px`;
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
    const shape = mode === 'sections' ? layout.shapes[index] : 'row';
    if (element._item === item && element._shape === shape && element._thumb === thumb) return;
    element._thumb = thumb;
    element._item = item;
    element._shape = shape;
    element.dataset.shape = shape;
    const kind = kindOf(item);
    element.dataset.kind = kind;
    element.title = item.title || displayOf(item.name);
    // An album: the cover (a picture beside the songs, or the first song's own), the album, its artist.
    if (shape === 'cover') {
      element.innerHTML = `<span class="files-cover">${thumb ? '<img class="files-thumb" alt="" draggable="false" decoding="async">' : NOTE}</span><span class="files-name"></span><span class="files-sub"></span>`;
      const cover = element.querySelector('.files-thumb');
      if (cover) { cover.src = thumb; cover.addEventListener('error', () => cover.replaceWith(document.createRange().createContextualFragment(NOTE)), { once: true }); }
      element.querySelector('.files-name').textContent = displayOf(item.name);
      element.querySelector('.files-sub').textContent = item.sub || '';
      return;
    }
    // A picture or video: itself alone (its name kept, unseen, for renaming; a tooltip); a video marked by a
    // small play sign; one with no thumbnail (an SVG, one not made yet) its kind's icon.
    if (shape === 'media') {
      element.innerHTML = `${thumb ? '<img class="files-thumb" alt="" draggable="false" decoding="async">' : `<span class="files-icon">${kindIcon(kind)}</span>`}${kind === 'video' ? `<span class="files-play">${PLAY}</span>` : ''}<span class="files-name"></span>`;
      const picture = element.querySelector('.files-thumb');
      if (picture) { picture.src = thumb; picture.addEventListener('error', () => picture.replaceWith(document.createRange().createContextualFragment(`<span class="files-icon">${kindIcon(kind)}</span>`)), { once: true }); }
      element.querySelector('.files-name').textContent = displayOf(item.name);
      return;
    }
    // A thumbnail (made in the sandbox, served by token) where there is one, else the kind's icon.
    const icon = `<span class="files-icon${thumb ? ' files-has-thumb' : ''}">${thumb ? '<img class="files-thumb" alt="" draggable="false">' : kindIcon(kind)}</span>`;
    if (shape === 'row') {
      element.innerHTML = `<span class="files-cell files-col-name">${icon}<span class="files-name"></span></span><span class="files-cell files-col-folder"></span><span class="files-cell files-col-modified"></span><span class="files-cell files-col-size"></span><span class="files-cell files-col-type"></span>`;
      // Where a search result is, from where the search began ("·": there itself).
      if (item.rel !== undefined) element.querySelector('.files-col-folder').textContent = displayOf(item.rel) || '·';
      element.querySelector('.files-col-modified').textContent = formatDate(item.mtime, now);
      element.querySelector('.files-col-size').textContent = isFolder(item) ? (item.total != null ? formatSize(item.total) : '') : formatSize(item.size);
      element.querySelector('.files-col-type').textContent = item.typeLabel || typeLabel(item);
    } else {
      element.innerHTML = `${icon}<span class="files-name"></span>`;
    }
    const name = element.querySelector('.files-name');
    // A fast search's result: where its words are, marked (text nodes and <mark>s: never markup from a name).
    if (item.ranges?.length) {
      const shownName = displayOf(item.name);
      name.replaceChildren(...highlightParts(shownName, item.ranges, typeof item.name === 'string' ? item.name : item.name?.text ?? '').map(part => {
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
  }

  // The canvas as tall as all the items now. Set at once whenever they or the layout change, not only in the
  // next frame: a scroll set before then (reveal, a folder's place given back) would be held to the old height.
  function fitCanvas() {
    if (mode === 'sections') { buildLayout(); canvas.style.height = `${layout.height}px`; return; }
    canvas.style.height = `${items.length * ROW + 8}px`;
  }

  function draw() {
    frame = 0;
    now = Date.now();
    const total = items.length;
    fitCanvas();
    drawLabels();
    let from, to, firstShown, lastShown;
    if (mode === 'sections') {
      // A screen's height drawn past each edge; the rows on screen are the thumbnails to make.
      const of = layout, top = scroller.scrollTop, bottom = top + scroller.clientHeight;
      if (of.rows.length) {
        from = of.rows[rowAt(of, top - scroller.clientHeight)].first;
        to = of.rows[rowAt(of, bottom + scroller.clientHeight)].last;
        firstShown = of.rows[rowAt(of, top)].first;
        lastShown = of.rows[rowAt(of, bottom)].last;
      } else { from = 0; to = -1; firstShown = 0; lastShown = -1; }
    } else {
      const rows = total;
      const first = Math.max(0, Math.floor((scroller.scrollTop - 4) / ROW) - OVERSCAN);
      const last = Math.min(rows - 1, Math.ceil((scroller.scrollTop + scroller.clientHeight - 4) / ROW) + OVERSCAN);
      from = first; to = last;
      firstShown = Math.max(0, Math.floor((scroller.scrollTop - 4) / ROW));
      lastShown = Math.min(total - 1, Math.ceil((scroller.scrollTop + scroller.clientHeight - 4) / ROW) + 1);
    }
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
      place(element, index);
    }
    // Which items are on screen (without the rows drawn past each edge): the thumbnails to make.
    const shownRange = `${firstShown}:${lastShown}:${total}`;
    if (shownRange !== range) { range = shownRange; handlers.onRange?.(firstShown, lastShown); }
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };
  const relayout = () => { layoutStale = true; for (const element of drawn.values()) element._item = null; fitCanvas(); schedule(); };

  scroller.addEventListener('scroll', schedule, { passive: true });
  new ResizeObserver(schedule).observe(scroller);

  const indexOf = event => {
    const element = event.target.closest?.('.files-item');
    return element && canvas.contains(element) ? Number(element.dataset.index) : -1;
  };
  scroller.addEventListener('click', event => {
    if (event.target.closest?.('[data-hero-play]')) { handlers.onHeroPlay?.(); return; }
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
      if ((next !== 'list' && next !== 'sections') || next === mode) return;
      mode = next;
      root.dataset.mode = mode;
      layoutStale = true;
      for (const element of drawn.values()) element.remove();
      drawn.clear();
      fitCanvas();
      schedule();
    },
    setItems(next, { keepScroll = true } = {}) {
      items = next;
      layoutStale = true;
      for (const element of drawn.values()) element._item = null;
      fitCanvas();
      if (!keepScroll) scroller.scrollTop = 0;
      schedule();
    },
    /** The sections the items are in (in order, covering them all): [{ kind, start, end, label, album }]. */
    setSections(next) { sections = next || []; relayout(); },
    /** How large (0–4): the pictures' rows, the albums' covers; 0 a row each. */
    setZoom(next) {
      const value = Math.max(0, Math.min(ZOOMS - 1, Math.round(next)));
      if (value === zoom) return;
      zoom = value;
      if (mode === 'sections') relayout();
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
    setThumbs(next) { thumbs = next; headsFor = null; schedule(); },
    /** Each picture's width ÷ height by key (its thumbnail's); the rows laid out again. */
    setRatios(next) { ratios = next; if (mode === 'sections') { layoutStale = true; schedule(); } },
    /**
     * Sections: where an arrow key or Page Up / Down goes from `index` (-1: none yet): left and right the
     * one before and after; up and down the nearest across in the row above or below (into the next
     * section too); a page, the nearest a screen up or down. Null in the list (model.js step does it).
     */
    neighbour(index, key) {
      if (mode !== 'sections' || !items.length) return null;
      // Home and End (and any other key): the model's step.
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(key)) return null;
      const of = buildLayout();
      if (index < 0) return 0;
      if (key === 'ArrowLeft') return Math.max(0, index - 1);
      if (key === 'ArrowRight') return Math.min(items.length - 1, index + 1);
      const down = key === 'ArrowDown' || key === 'PageDown';
      const here = rowAt(of, of.ys[index]);
      let target;
      if (key.startsWith('Page')) {
        const y = of.ys[index] + (down ? 1 : -1) * Math.max(ROW, scroller.clientHeight - ROW);
        target = Math.max(0, Math.min(of.rows.length - 1, rowAt(of, y)));
        if (target === here) target = down ? of.rows.length - 1 : 0;
      } else target = here + (down ? 1 : -1);
      if (target < 0 || target >= of.rows.length) return index;
      const middle = of.xs[index] + of.ws[index] / 2;
      const row = of.rows[target];
      let best = row.first;
      for (let i = row.first; i <= row.last; i++) if (Math.abs(of.xs[i] + of.ws[i] / 2 - middle) < Math.abs(of.xs[best] + of.ws[best] / 2 - middle)) best = i;
      return best;
    },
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
      let top, height;
      if (mode === 'sections') {
        top = layout.ys[index]; height = layout.hs[index];
        // The first in a section: its label shown with it.
        const label = layout.labels.find(each => each.section.start === index);
        if (label) { height += top - label.y; top = label.y; }
      } else { top = 4 + index * ROW; height = ROW; }
      if (top < scroller.scrollTop) scroller.scrollTop = Math.max(0, top - 4);
      else if (top + height > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + height - scroller.clientHeight + 4;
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
    get zoom() { return zoom; },
  };
}
