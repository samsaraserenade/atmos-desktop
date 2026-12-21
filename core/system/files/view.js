/**
 * Atmos Files' folder view, of any number of items, drawn only where it's
 * on screen (a folder of 200,000 stays as quick as one of 20): one scroller,
 * a canvas as tall as all of it, and the items in view placed on it, made
 * again as it scrolls. Names go in with textContent; icons are icons.js's
 * fixed markup.
 *
 * One list with sortable columns (name, modified, size, type; a search's
 * folder). (3 Dec 2026: the sections view, its albums and its sizes gone:
 * "the traditional file app or our detailed mode still feels the best UI".)
 *
 *   createView(host, handlers)  handlers: onItemClick(index, event),
 *     onItemOpen(index, event), onItemMiddle(index, event), onRange(first, last)
 *     (the items on screen),
 *     onContextMenu(index | -1, event), onBackground(event), onSort(key),
 *     onDragStart(index, event), onDragOver(index | -1, event),
 *     onDrop(index | -1, event), onDragLeave(event), onDragEnd(event)
 *     (drag and drop: -1 is the folder's background; only an item's icon and name start one),
 *     onBoxStart({ ctrlKey, shiftKey }), onBox([first, last] | null, { start, end } | null), onBoxEnd()
 *     (box selection: a rectangle drawn from a row's empty part or the space below the rows)
 *   setItems(items), setState({ selected, focus, cut }) (sets of keys),
 *   setSort(sort), setMessage(text | null), reveal(index), columns(),
 *   pageRows(), itemElement(index), scrollState(),
 *   setDropTarget(index | null) (the item a drag is over, marked),
 *   setFolders(on) (search results: a Folder column, where each one is),
 *   setRowSize(px) (each row's height; icons and thumbnails grow with it),
 *   setColumnWidths({ folder, modified, size, type }) (px each, or left out: the default)
 *   setSong({ key, playing, at, length, bar } | null) the song playing: its row is its player, the scrubber where its
 *     date, size and type were (bar false: they stay, the preview's waveform is the scrubber); handlers.onSongPlay(index) (the button on a song's icon; none without it),
 *     handlers.onSongSeek(seconds)
 *   handlers.onZoom(step) Ctrl+wheel over the list (+1 bigger, -1 smaller);
 *   handlers.onColumnResize(key, px | null) a column's left edge dragged (null: double-clicked, back to its default)
 */
import { displayOf, itemKey, kindOf, typeLabel, formatSize, formatDate, isFolder, highlightParts, rowsInBox, programTitle, clockOf, albumOf } from './model.js';
import { kindIcon, UI } from './icons.js';

export const ROW_SIZES = Object.freeze({ min: 24, normal: 30, max: 96 }); // a list row's height (Ctrl+wheel)
const COLUMN_LIMITS = Object.freeze({ min: 60, max: 600 }); // a column dragged wider or narrower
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

  let items = [];
  let state = { selected: new Set(), focus: null, cut: new Set() };
  let sort = { key: 'name', descending: false };
  const drawn = new Map(); // index -> element
  let frame = 0;
  let thumbs = new Map(); // key -> thumbnail URL
  let programs = new Map(); // key -> { name, version }: a program's own (6 Dec)
  let dropTarget = null;  // the index a drag is over
  let range = '';
  let now = Date.now();
  let row = ROW_SIZES.normal; // a row's height now (setRowSize)

  for (const column of COLUMNS) {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = `files-column files-col-${column.key}`;
    cell.dataset.sort = column.key;
    cell.innerHTML = `<span></span><i aria-hidden="true"></i>`;
    cell.querySelector('span').textContent = column.label;
    cell.addEventListener('click', event => { if (!event.target.closest('.files-col-edge')) handlers.onSort?.(column.key); });
    // Every column but Name has an edge on its left to drag: wider to the left, narrower to the right (Name takes what's left).
    if (column.key !== 'name') {
      const edge = document.createElement('span');
      edge.className = 'files-col-edge';
      edge.title = 'Drag to resize (double-click: back to normal)';
      edge.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        edge.setPointerCapture(event.pointerId);
        const startX = event.clientX, startWidth = cell.getBoundingClientRect().width;
        let width = Math.round(startWidth);
        const move = moveEvent => {
          width = Math.round(Math.max(COLUMN_LIMITS.min, Math.min(COLUMN_LIMITS.max, startWidth + (startX - moveEvent.clientX))));
          root.style.setProperty(`--files-col-${column.key}`, `${width}px`);
        };
        const up = () => {
          edge.removeEventListener('pointermove', move); edge.removeEventListener('pointerup', up); edge.removeEventListener('pointercancel', up);
          handlers.onColumnResize?.(column.key, width);
        };
        edge.addEventListener('pointermove', move);
        edge.addEventListener('pointerup', up);
        edge.addEventListener('pointercancel', up);
      });
      edge.addEventListener('click', event => event.stopPropagation());
      edge.addEventListener('dblclick', event => {
        event.stopPropagation();
        root.style.removeProperty(`--files-col-${column.key}`);
        handlers.onColumnResize?.(column.key, null);
      });
      cell.append(edge);
    }
    header.append(cell);
  }
  // The song playing (setSong) and its scrubber, one element, in whichever row is the song's.
  let albums = null; // Files' Music: 'grouped', 'flat', or null (setAlbums)
  let song = null;
  let scrub = null; // the time under the pointer while its bar is dragged
  const songEl = document.createElement('span');
  songEl.className = 'files-song';
  songEl.innerHTML = '<span class="files-song-at"></span><span class="files-song-bar"><i></i></span><span class="files-song-length"></span>';
  const songBar = songEl.querySelector('.files-song-bar');
  function drawSong() {
    const at = scrub ?? song?.at ?? 0, length = song?.length || 0;
    songEl.querySelector('.files-song-at').textContent = clockOf(at);
    songEl.querySelector('.files-song-length').textContent = length ? clockOf(length) : '';
    songBar.querySelector('i').style.width = `${length ? Math.min(100, (at / length) * 100) : 0}%`;
  }
  songBar.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !song?.length) return;
    event.preventDefault();
    event.stopPropagation(); // not a box
    songBar.setPointerCapture(event.pointerId);
    const move = moveEvent => {
      const rect = songBar.getBoundingClientRect();
      scrub = Math.max(0, Math.min(1, (moveEvent.clientX - rect.left) / rect.width)) * (song?.length || 0);
      drawSong();
    };
    const end = endEvent => {
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) songBar.removeEventListener(type, end);
      songBar.removeEventListener('pointermove', move);
      const to = scrub;
      scrub = null;
      if (endEvent.type === 'pointerup' && to !== null) handlers.onSongSeek?.(to);
    };
    songBar.addEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) songBar.addEventListener(type, end);
    move(event);
  });
  const drawHeader = () => {
    for (const cell of header.children) {
      const active = cell.dataset.sort === sort.key;
      cell.classList.toggle('active', active);
      cell.querySelector('i').innerHTML = active ? (sort.descending ? UI.sortDown : UI.sortUp) : '';
      cell.setAttribute('aria-sort', active ? (sort.descending ? 'descending' : 'ascending') : 'none');
    }
  };

  const pageRows = () => Math.max(1, Math.floor(scroller.clientHeight / row) - 1);

  function place(element, index) {
    element.style.transform = `translate(6px, ${4 + index * row}px)`;
    element.style.width = 'calc(100% - 12px)';
    element.style.height = `${row}px`;
  }

  function fill(element, item, index) {
    const key = itemKey(item);
    element.dataset.index = String(index);
    element.classList.toggle('selected', state.selected.has(key));
    element.classList.toggle('focused', state.focus === key);
    element.classList.toggle('cut', state.cut.has(key));
    element.classList.toggle('hidden-file', !!item.hidden);
    element.classList.toggle('files-drop-target', index === dropTarget);
    element.setAttribute('aria-selected', String(state.selected.has(key)));
    element.classList.toggle('files-playing', song?.key === key);
    element.classList.toggle('files-no-bar', song?.key === key && song.bar === false);
    element.classList.toggle('files-paused', song?.key === key && !song.playing);
    const thumb = thumbs.get(key) || null;
    const program = programs.get(key) || null;
    if (element._item === item && element._thumb === thumb && element._program === program) return;
    element._thumb = thumb;
    element._program = program;
    element._item = item;
    const kind = kindOf(item);
    element.dataset.kind = kind;
    element.title = item.title || displayOf(item.name);
    // A thumbnail (made in the sandbox, served by token) where there is one, else the kind's icon.
    const icon = `<span class="files-icon${thumb ? ' files-has-thumb' : ''}">${thumb ? '<img class="files-thumb" alt="" draggable="false">' : kindIcon(kind)}${kind === 'audio' && handlers.onSongPlay ? `<button type="button" class="files-song-play" tabindex="-1" aria-label="Play or pause">${UI.play}${UI.pause}</button>` : ''}</span>`;
    element.innerHTML = `<span class="files-cell files-col-name"><span class="files-grab" draggable="true">${icon}<span class="files-name"></span><span class="files-sub"></span></span></span><span class="files-cell files-col-folder"></span><span class="files-cell files-col-modified"></span><span class="files-cell files-col-size"></span><span class="files-cell files-col-type"></span>`;
    // Where a search result is, from where the search began ("·": there itself).
    if (item.rel !== undefined) {
      const folder = element.querySelector('.files-col-folder');
      folder.textContent = albums ? albumOf(item).name : displayOf(item.rel) || '·';
      if (albums) folder.title = displayOf(item.rel);
    }
    element.querySelector('.files-col-modified').textContent = formatDate(item.mtime, now);
    element.querySelector('.files-col-size').textContent = isFolder(item) ? (item.total != null ? formatSize(item.total) : '') : formatSize(item.size);
    element.querySelector('.files-col-type').textContent = item.typeLabel || typeLabel(item);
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
      name.textContent = programTitle(displayOf(item.name), program) || displayOf(item.name);
    }
    // A program (an AppImage, a jar): its own name in front, its file's name and version quiet after it.
    const title = programTitle(displayOf(item.name), program);
    if (title) {
      // (Its version only when the file's name doesn't already say it: "SKlauncher-3.2.18.jar".)
      const file = displayOf(item.name), version = program.version && !file.includes(program.version) ? program.version : null;
      element.querySelector('.files-sub').textContent = [item.ranges?.length ? title : file, version].filter(Boolean).join(' · ');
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
    canvas.style.height = `${items.length * row + 8}px`;
  }

  function draw() {
    frame = 0;
    now = Date.now();
    const total = items.length;
    fitCanvas();
    const from = Math.max(0, Math.floor((scroller.scrollTop - 4) / row) - OVERSCAN);
    const to = Math.min(total - 1, Math.ceil((scroller.scrollTop + scroller.clientHeight - 4) / row) + OVERSCAN);
    const firstShown = Math.max(0, Math.floor((scroller.scrollTop - 4) / row));
    const lastShown = Math.min(total - 1, Math.ceil((scroller.scrollTop + scroller.clientHeight - 4) / row)); // (one row past the edge: ceil)
    // (The first row wholly in view.)
    const topRow = Math.max(0, Math.ceil((scroller.scrollTop - 4) / row));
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
      // By album: a line where each begins; its name there, and on the top row when the list is scrolled into it.
      const starts = albums === 'grouped' && (index === 0 || albumOf(items[index - 1]).key !== albumOf(items[index]).key);
      element.classList.toggle('files-album-start', starts && index > 0);
      element.classList.toggle('files-album-row', albums === 'grouped');
      element.classList.toggle('files-album-same', albums === 'grouped' && !starts && index !== topRow);
      if (song && itemKey(items[index]) === song.key && songEl.parentElement !== element) element.append(songEl);
    }
    // Which items are on screen (without the rows drawn past each edge): the thumbnails to make.
    const shownRange = `${firstShown}:${lastShown}:${total}`;
    if (shownRange !== range) { range = shownRange; handlers.onRange?.(firstShown, lastShown); }
  }
  const schedule = () => { if (!frame) frame = requestAnimationFrame(draw); };

  scroller.addEventListener('scroll', schedule, { passive: true });
  // Ctrl+wheel: the rows bigger or smaller (Files keeps the size). Not passive: the page mustn't zoom.
  scroller.addEventListener('wheel', event => {
    if (!event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    handlers.onZoom?.(event.deltaY < 0 ? 1 : -1);
  }, { passive: false });
  new ResizeObserver(schedule).observe(scroller);

  const indexOf = event => {
    const element = event.target.closest?.('.files-item');
    return element && canvas.contains(element) ? Number(element.dataset.index) : -1;
  };
  // A song's button and its scrubber are their own: a click there neither chooses the row nor opens it.
  const onSong = event => !!event.target.closest?.('.files-song-play, .files-song');
  scroller.addEventListener('mousedown', event => { if (onSong(event)) { event.preventDefault(); scroller.focus({ preventScroll: true }); } });
  scroller.addEventListener('click', event => {
    const index = indexOf(event);
    if (onSong(event)) { if (index >= 0 && event.target.closest('.files-song-play')) handlers.onSongPlay?.(index); return; }
    if (index >= 0) handlers.onItemClick?.(index, event);
    else handlers.onBackground?.(event);
  });
  scroller.addEventListener('dblclick', event => {
    if (onSong(event)) return;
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
    if (index < 0 || box?.on) { event.preventDefault(); return; }
    handlers.onDragStart?.(index, event);
  });
  scroller.addEventListener('dragover', event => handlers.onDragOver?.(indexOf(event), event));
  scroller.addEventListener('drop', event => handlers.onDrop?.(indexOf(event), event));
  scroller.addEventListener('dragleave', event => { if (!scroller.contains(event.relatedTarget)) handlers.onDragLeave?.(event); });
  scroller.addEventListener('dragend', event => handlers.onDragEnd?.(event));

  // Box selection, as Windows Explorer's Details view (6 Dec 2026): only an item's icon and name drag it
  // (.files-grab); pressed on the rest of a row (past its name, its other columns) or on the space below the
  // rows and moved, a rectangle, the rows it touches chosen as it goes (onBox; files-app.js makes the selection,
  // model.js boxSelection). The rows come from the numbers (model.js rowsInBox), not from what's drawn: the list
  // is drawn only where it's on screen. Held near the top or bottom edge, the list scrolls. The click that ends a
  // box is swallowed (else the background's click would clear what it chose); a press let go without moving is
  // a click as before.
  const box = createBox();
  function createBox() {
    const SLOP = 4;  // px moved before a press is a box
    const EDGE = 32; // px from the list's top or bottom edge where a box scrolls it
    const win = globalThis;
    const shape = document.createElement('div');
    shape.className = 'files-box';
    shape.hidden = true;
    canvas.append(shape);
    let press = null; // { pointer, from: { x, y } (the list's own coordinates), x, y (the pointer, client), on, rows }
    let swallow = false;
    let tick = 0;
    const at = (x, y) => {
      const rect = scroller.getBoundingClientRect();
      // Held inside the list (a box past its foot would make it longer): as wide as it, as tall as its rows or its window.
      return {
        x: Math.max(0, Math.min(scroller.clientWidth, x - rect.left)),
        y: Math.max(0, Math.min(Math.max(items.length * row + 8, scroller.clientHeight), y - rect.top + scroller.scrollTop)),
      };
    };
    function update() {
      if (!press?.on) return;
      const to = at(press.x, press.y);
      const left = Math.min(press.from.x, to.x), top = Math.min(press.from.y, to.y);
      Object.assign(shape.style, { transform: `translate(${left}px, ${top}px)`, width: `${Math.abs(to.x - press.from.x)}px`, height: `${Math.abs(to.y - press.from.y)}px` });
      const rows = rowsInBox(press.from.y, to.y, { row: row, offset: 4, count: items.length });
      const said = rows ? rows.join(':') : '';
      if (said === press.rows) return;
      press.rows = said;
      // Its ends: the row where it began, and the one the pointer's at (the focus).
      const down = press.from.y <= to.y;
      handlers.onBox?.(rows, rows ? { start: down ? rows[0] : rows[1], end: down ? rows[1] : rows[0] } : null);
    }
    function frame() {
      tick = 0;
      if (!press?.on) return;
      const rect = scroller.getBoundingClientRect();
      const over = press.y < rect.top + EDGE ? press.y - (rect.top + EDGE) : press.y > rect.bottom - EDGE ? press.y - (rect.bottom - EDGE) : 0;
      if (over) {
        const before = scroller.scrollTop;
        scroller.scrollTop += Math.sign(over) * Math.min(48, 2 + Math.abs(over) / 2);
        if (scroller.scrollTop !== before) schedule();
      }
      update();
      tick = requestAnimationFrame(frame);
    }
    function move(event) {
      if (!press || event.pointerId !== press.pointer) return;
      press.x = event.clientX; press.y = event.clientY;
      if (!press.on) {
        if (Math.hypot(event.clientX - press.downX, event.clientY - press.downY) < SLOP) return;
        press.on = true;
        try { scroller.setPointerCapture(press.pointer); } catch {}
        shape.hidden = false;
        handlers.onBoxStart?.({ ctrlKey: press.ctrl, shiftKey: press.shift });
        if (!tick) tick = requestAnimationFrame(frame);
      }
      update();
    }
    function end(event) {
      if (!press || (event && event.pointerId !== press.pointer)) return;
      const was = press;
      press = null;
      win.removeEventListener('pointermove', move, true);
      win.removeEventListener('pointerup', end, true);
      win.removeEventListener('pointercancel', end, true);
      if (tick) { cancelAnimationFrame(tick); tick = 0; }
      shape.hidden = true;
      if (!was.on) return;
      try { scroller.releasePointerCapture(was.pointer); } catch {}
      if (event?.type === 'pointerup') { swallow = true; setTimeout(() => { swallow = false; }); }
      handlers.onBoxEnd?.();
    }
    scroller.addEventListener('pointerdown', event => {
      if (event.button !== 0 || press || event.target.closest?.('.files-grab, .files-song, input, textarea, button')) return;
      if (event.clientX >= scroller.getBoundingClientRect().left + scroller.clientWidth) return; // the scroll bar
      press = { pointer: event.pointerId, from: at(event.clientX, event.clientY), downX: event.clientX, downY: event.clientY, x: event.clientX, y: event.clientY, ctrl: event.ctrlKey, shift: event.shiftKey, on: false, rows: null };
      win.addEventListener('pointermove', move, true);
      win.addEventListener('pointerup', end, true);
      win.addEventListener('pointercancel', end, true);
    });
    // A press that may become a box: no text chosen, no page drag; the list focused (a rename box let go).
    scroller.addEventListener('mousedown', event => {
      if (event.button === 0 && press && !press.on) { event.preventDefault(); scroller.focus({ preventScroll: true }); }
    });
    win.addEventListener?.('click', event => {
      if (!swallow) return;
      swallow = false;
      event.stopPropagation();
      event.preventDefault();
    }, true);
    return {
      get on() { return !!press?.on; },
      /** The items changed under a box: its rows said again. */
      refresh() { if (press?.on) { press.rows = null; update(); } },
    };
  }

  return {
    element: root,
    scroller,
    setItems(next, { keepScroll = true } = {}) {
      items = next;
      for (const element of drawn.values()) element._item = null;
      fitCanvas();
      if (!keepScroll) scroller.scrollTop = 0;
      schedule();
      box.refresh();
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
    /** Files' Music: the Folder column is Album, by album ('grouped'), or each row's ('flat'); null elsewhere. */
    setAlbums(next) {
      if (albums === next) return;
      albums = next;
      const cell = header.querySelector('[data-sort="folder"]');
      cell.firstChild.textContent = albums ? 'Album' : 'Folder';
      for (const element of drawn.values()) element._item = null;
      schedule();
    },
    /** Thumbnails by item key (model.js itemKey): drawn in place of the icons. */
    setThumbs(next, nextPrograms = programs) { thumbs = next; programs = nextPrograms; schedule(); },
    /** The song playing, by its item's key here (or null): its row its player. */
    setSong(next) {
      const same = song && next && song.key === next.key && song.playing === next.playing && song.bar === next.bar;
      song = next;
      drawSong();
      if (same) return; // only its time
      if (!song) { scrub = null; songEl.remove(); }
      schedule();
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
      const top = 4 + index * row, height = row;
      if (top < scroller.scrollTop) scroller.scrollTop = Math.max(0, top - 4);
      else if (top + height > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = top + height - scroller.clientHeight + 4;
      schedule();
    },
    columns: () => 1,
    /** Each row `px` high (ROW_SIZES' range); what was at the top stays at the top. */
    setRowSize(px) {
      const next = Math.round(Math.max(ROW_SIZES.min, Math.min(ROW_SIZES.max, Number(px) || ROW_SIZES.normal)));
      if (next === row) return;
      const at = (scroller.scrollTop - 4) / row;
      row = next;
      root.style.setProperty('--files-row', `${row}px`);
      root.style.setProperty('--files-icon', `${Math.max(16, Math.min(80, row - 10))}px`);
      for (const [index, element] of drawn) place(element, index);
      fitCanvas();
      scroller.scrollTop = Math.max(0, at * row + 4);
      schedule();
    },
    get rowSize() { return row; },
    /** Columns at the widths given ({ folder, modified, size, type }: px), the rest at their own. */
    setColumnWidths(widths) {
      for (const key of ['folder', 'modified', 'size', 'type']) {
        const width = widths?.[key];
        if (Number.isInteger(width)) root.style.setProperty(`--files-col-${key}`, `${width}px`);
        else root.style.removeProperty(`--files-col-${key}`);
      }
    },
    pageRows,
    /** The element showing item `index`, once drawn (the rename box goes over its name). */
    itemElement(index) { draw(); return drawn.get(index) || null; },
    scrollState: () => scroller.scrollTop,
    restoreScroll(top) { fitCanvas(); scroller.scrollTop = top; schedule(); },
    focus() { scroller.focus({ preventScroll: true }); },
  };
}
