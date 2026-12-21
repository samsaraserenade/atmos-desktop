/**
 * Atmos Files' window (docs/ATMOS_FILES.md, Phase 0): tabs, the sidebar's
 * places, the path bar, a folder in a list, grid or compact view, and what
 * you do with what's in it. Everything that touches the disk is the main
 * process's (window.atmosCore.files: files-host.cjs), which checks it all
 * again; this page only asks.
 *
 *   Moving     Back (Alt+Left, Backspace), Forward (Alt+Right), Up (Alt+Up),
 *              Home (Alt+Home), the path typed (Ctrl+L), F5 again
 *   Choosing   arrows, Home/End, Page Up/Down, Shift for a range, Ctrl to
 *              move without choosing (Ctrl+Space chooses), Ctrl+A, typing a
 *              name's start
 *   Doing      Enter opens (Shift+Enter: a folder in a new tab), F2 renames,
 *              Delete to the Trash (Shift+Delete too); in the Trash, Delete
 *              asks, then deletes for good (Empty Trash in its menus), Ctrl+C/X/V, Ctrl+Shift+C the path, Ctrl+Z undoes, Ctrl+Shift+N a new
 *              folder, Alt+Enter its properties, Ctrl+D adds a folder to Places
 *   Preview    Alt+P (or its toolbar button): a panel on the right showing what's
 *              chosen (preview.js); a text file opened shows there, to read and change
 *   Seeing     one list with columns (name, modified, size, type; sorted
 *              by a click on one); Ctrl+H hidden files; Ctrl+F
 *              filters this folder; Ctrl+Shift+F searches its subfolders by
 *              name (Esc stops a search running), Space a quick look
 *   Tabs       Ctrl+T, Ctrl+W, Ctrl+Tab / Ctrl+Shift+Tab, a middle click
 *
 * It opens in the folder you were last in (home the first time, or if
 * that folder's gone), as the file chooser does too unless the app asks
 * for a folder of its own (other than your home).
 *
 * Opening never runs anything: a file goes to its type's app (gio open);
 * a program or a script gets a dialog saying what it is (files-open.cjs).
 */
import * as M from './model.js';
import { UI, placeIcon, kindIcon } from './icons.js';
import { createView, ROW_SIZES } from './view.js';
import { createPreview } from './preview.js';
import { openMenuAt, openMenu, closeOpenMenu } from '../../js/core/context-menu.js';
import { createSong } from './song.js';
import { tabDrag } from '../../js/sdk/tab-drag.js';

const TYPE_AHEAD_MS = 900;
const MAX_OPEN_AT_ONCE = 20;
const MAX_TABS = 32;
const NOTICE_MS = 6000;
const FAST_DEBOUNCE_MS = 30;  // fast search (the index): asked this long after a key, the newest only

export function createFilesApp(host, { api, windowed = false, pick = false, titleBar = false, onTitle = () => {}, closeWindow = () => {}, maximiseWindow = () => {} }) {
  const root = document.createElement('div');
  root.className = 'files-app';
  root.tabIndex = -1;
  root.innerHTML = `
    <aside class="files-sidebar" aria-label="Places"></aside>
    <section class="files-main">
      <div class="files-tabs" role="tablist" hidden></div>
      <div class="files-toolbar">
        <div class="files-nav">
          <button type="button" class="files-tool" data-act="back" title="Back (Alt+Left)" aria-label="Back">${UI.back}</button>
          <button type="button" class="files-tool" data-act="forward" title="Forward (Alt+Right)" aria-label="Forward">${UI.forward}</button>
          <button type="button" class="files-tool" data-act="up" title="Up (Alt+Up)" aria-label="Up">${UI.up}</button>
        </div>
        <div class="files-pathbar">
          <div class="files-crumbs" role="navigation" aria-label="Path"></div>
          <input class="files-path-input" type="text" spellcheck="false" aria-label="Path" hidden>
        </div>
        <div class="files-actions" role="toolbar" aria-label="Actions"${pick ? ' hidden' : ''}>
          <button type="button" class="files-tool" data-act="new-folder" title="New folder (Ctrl+Shift+N)" aria-label="New folder">${UI.newFolder}</button>
          <button type="button" class="files-tool" data-act="cut" title="Cut (Ctrl+X)" aria-label="Cut">${UI.cut}</button>
          <button type="button" class="files-tool" data-act="copy" title="Copy (Ctrl+C)" aria-label="Copy">${UI.copy}</button>
          <button type="button" class="files-tool" data-act="paste" title="Paste (Ctrl+V)" aria-label="Paste">${UI.paste}</button>
          <button type="button" class="files-tool" data-act="rename" title="Rename (F2)" aria-label="Rename">${UI.rename}</button>
          <button type="button" class="files-tool" data-act="delete" title="Move to Trash (Delete)" aria-label="Move to Trash">${UI.trash}</button>
        </div>
        <label class="files-search">${UI.search}<input type="search" placeholder="Filter this folder" spellcheck="false" aria-label="Filter this folder"></label>
        <button type="button" class="files-tool files-subfolders" data-act="subfolders" title="Search subfolders (Ctrl+Shift+F)" aria-label="Search subfolders" aria-pressed="false">${UI.subfolders}</button>
        <div class="files-search-filters" hidden>
          <select class="files-search-type" aria-label="Kind of file">${M.SEARCH_TYPES.map(([value, label]) => `<option value="${value ?? ''}">${label}</option>`).join('')}</select>
          <select class="files-search-within" aria-label="Modified">${M.SEARCH_WITHIN.map(([value, label]) => `<option value="${value ?? ''}">${label}</option>`).join('')}</select>
        </div>
        ${pick ? '' : `<button type="button" class="files-tool" data-act="preview" title="Preview (Alt+P)" aria-label="Preview" aria-pressed="false">${UI.preview}</button>`}
        <button type="button" class="files-tool" data-act="more" title="More" aria-label="More">${UI.more}</button>
      </div>
      <div class="files-body"></div>
      <footer class="files-status">
        <span class="files-count"></span>
        <span class="files-index" hidden></span>
        <span class="files-away" hidden><button type="button" class="files-away-play" aria-label="Play or pause"></button><button type="button" class="files-away-name" title="Show in its folder"></button><span class="files-away-time"></span><button type="button" class="files-away-stop" title="Stop" aria-label="Stop">${UI.close}</button></span>
        <span class="files-notice" role="status" aria-live="polite"></span>
        <span class="files-transfer" hidden><span class="files-transfer-label"></span><span class="files-transfer-bar"><i></i></span><button type="button" class="files-transfer-cancel">Cancel</button></span>
      </footer>
      ${pick ? `<div class="files-pickbar">
        <span class="files-pick-asker"></span>
        <label class="files-pick-name" hidden><span>Name</span><input type="text" spellcheck="false" aria-label="Name"></label>
        <select class="files-pick-filter" aria-label="Show" hidden></select>
        <span class="files-pick-chosen" aria-live="polite"></span>
        <button type="button" class="files-pick-cancel">Cancel</button>
        <button type="button" class="files-pick-accept primary">Open</button>
      </div>` : ''}
    </section>
    <div class="files-layer"></div>`;
  host.append(root);
  const $ = selector => root.querySelector(selector);
  const sidebar = $('.files-sidebar');
  const tabsBar = $('.files-tabs');
  // Its window's title bar (Files' own window): the tabs across the top, over the sidebar too, always
  // there (one tab says where you are); the window's buttons at its right end, its empty part the
  // window's to drag (files.css .files-titled), a double-click there maximising.
  if (titleBar) {
    root.classList.add('files-titled');
    root.prepend(tabsBar);
    tabsBar.addEventListener('dblclick', event => { if (event.target === tabsBar) maximiseWindow(); });
  }
  const crumbs = $('.files-crumbs');
  const pathInput = $('.files-path-input');
  const search = $('.files-search input');
  const subfoldersButton = $('.files-subfolders');
  const searchFilters = $('.files-search-filters');
  const searchType = $('.files-search-type');
  const searchWithin = $('.files-search-within');
  const countEl = $('.files-count');
  const songEl = $('.files-away'), songTimeEl = $('.files-away-time');
  const noticeEl = $('.files-notice');
  const transferEl = $('.files-transfer');
  const layer = $('.files-layer');

  let places = null;
  let prefs = { hidden: false, sort: { key: 'name', descending: false }, views: {} };
  let zoomSave = 0; // Ctrl+wheel's size, saved once the wheel rests
  const tabs = [];
  let active = null;
  let tabCount = 0;
  let requestCount = 0;
  const requests = new Map(); // listing request -> tab
  let clip = null;            // { mode: copy | cut, paths, from }
  let transfer = null;        // { plan, label, done, total }
  let noticeTimer = 0;
  let typed = '', typedAt = 0;
  let renaming = null;        // the rename box's close()
  let viewer = null;          // the viewer, while it's open (viewer.js)
  let indexOn = false;        // the file index on and built: the search box is fast search
  let tagList = [];           // your tags (the index's): [{ tag, count }], by name; none while the index is off
  // The file chooser (`pick`: Files' picker window, files-pick.cjs): what it's asked, and the filter shown.
  let pickRequest = null;
  let pickFilterIndex = null;
  let pickShowsName = () => true;
  let boxing = null;          // a box selection, while one's drawn: { tab, base (the keys chosen when it began), mode }

  const view = createView($('.files-body'), {
    // Ctrl+wheel: rows 4 px bigger or smaller a notch; dragged column edges. Both kept (files-prefs.cjs list).
    onZoom: step => {
      const next = Math.max(ROW_SIZES.min, Math.min(ROW_SIZES.max, view.rowSize + step * 4));
      if (next === view.rowSize) return;
      view.setRowSize(next);
      prefs.list = { ...(prefs.list || {}), row: next };
      clearTimeout(zoomSave);
      zoomSave = setTimeout(() => { api.setPrefs({ list: { row: next } }).catch(() => {}); }, 400);
    },
    onColumnResize: (key, width) => {
      const columns = { ...(prefs.list?.columns || {}) };
      if (width === null) delete columns[key]; else columns[key] = width;
      prefs.list = { ...(prefs.list || {}), columns };
      // Saved whole (files-prefs.cjs merges list's keys, not each column): a column taken back is dropped.
      api.setPrefs({ list: { columns } }).catch(() => {});
    },
    onItemClick: (index, event) => clickItem(index, event),
    onItemOpen: index => { cancelSlowRename(); const item = active.visible[index]; if (item) void openEntries(active, [item]); },
    onItemMiddle: index => { const item = active.visible[index]; if (item && M.isFolder(item) && itemsHere(active)) openTab({ kind: 'folder', path: pathOf(active, item) }, { focus: false }); },
    onContextMenu: (index, event) => itemMenu(index, event),
    onBackground: event => { if (!event.ctrlKey && !event.shiftKey) select(active, new Set(), null); },
    onSort: key => {
      // Search results keep a sort of their own (relevance first), the folders' left as they are.
      if (active?.location.kind === 'search') {
        const now = active.searchSort;
        // Music's Album: grouped by it again, as it opened.
        if (active.location.music && key === 'folder') { active.searchSort = { key: 'relevance', descending: false }; update(active, { resetScroll: true }); return; }
        // Size starts biggest first (what you sort by size for); the rest A to Z, oldest first.
        active.searchSort = key === now.key ? { key, descending: !now.descending } : { key, descending: key === 'size' };
        if (active.location.fast && key !== 'folder' && key !== 'type') void load(active, { keep: true }); else update(active);
        return;
      }
      if (key === 'folder') return;
      setSort(key === prefs.sort.key ? { key, descending: !prefs.sort.descending } : { key, descending: false });
    },
    onRange: (first, last) => wantThumbs(first, last),
    ...(pick ? {} : { onSongPlay: index => { const item = active.visible[index]; if (item && itemsHere(active)) void playSong(active, item); } }),
    onSongSeek: seconds => song.seek(seconds),
    onDragStart: (index, event) => dragStart(index, event),
    onDragOver: (index, event) => viewDragOver(index, event),
    onDrop: (index, event) => viewDrop(index, event),
    onDragLeave: () => { spring(null); view.setDropTarget(null); showDrop(null); },
    onDragEnd: event => dragEnd(event),
    // Box selection: what was chosen when it began kept, and the rows it touches put with it (model.js boxSelection).
    onBoxStart: event => { boxing = { tab: active, base: new Set(active.selected), mode: M.boxMode({ ctrl: event.ctrlKey, shift: event.shiftKey }) }; },
    onBox: (rows, ends) => boxSelect(rows, ends),
    onBoxEnd: () => { boxing = null; },
  });

  // ── Places ────────────────────────────────────────────────────────────────
  const homePath = () => places?.home || '/';

  // An added place's icon: Documents, Pictures… their own when it's that folder, else a folder's.
  const placeIdOf = where => (places?.folders || []).find(folder => M.samePath(folder.path, where))?.id || 'folder';

  function drawSidebar() {
    if (!places) return;
    const groups = [
      // Places: Home and Downloads always, then the folders you added (GTK's bookmarks file, in its order:
      // renamed, moved, removed from their menu), then the Trash. Documents, Pictures and the rest only if added.
      ['Places', [
        { id: 'home', label: 'Home', location: { kind: 'folder', path: places.home } },
        ...places.folders.filter(folder => folder.id === 'downloads').map(folder => ({ id: folder.id, label: folder.label, location: { kind: 'folder', path: folder.path } })),
        ...places.bookmarks.map((mark, index, all) => ({ id: placeIdOf(mark.path), label: mark.label, bookmark: mark, first: index === 0, last: index === all.length - 1, location: { kind: 'folder', path: mark.path } })),
        { id: 'trash', label: 'Trash', location: { kind: 'trash' } },
      ]],
      // Types (10 Dec 2026): everything of a kind, wherever it is, not a folder. Every installed app (their
      // desktop entries), opened by a double-click; not in the file chooser.
      // Music (18 Dec): every song the index knows of, as a search for type:audio (needs Index my files).
      ['Types', pick ? [] : [
        { id: 'apps', label: 'Applications', location: { kind: 'apps' } },
        ...(indexOn ? [{ id: 'music', label: 'Music', icon: UI.music, location: musicLocation() }] : []),
      ]],
      // Your tags: each a search for it (#tag), files dropped on one tagged with it.
      ['Tags', indexOn ? tagList.map(item => ({ id: 'tag', label: item.tag, icon: UI.tag, tag: item.tag, count: item.count, location: tagLocation(item.tag) })) : []],
    ];
    sidebar.replaceChildren();
    for (const [title, rows] of groups) {
      if (!rows.length) continue;
      const group = document.createElement('div');
      group.className = 'files-place-group';
      const heading = document.createElement('div');
      heading.className = 'files-place-heading';
      heading.textContent = title;
      group.append(heading);
      for (const row of rows) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'files-place';
        button.innerHTML = `${row.icon || placeIcon(row.id)}<span></span>`;
        button.querySelector('span').textContent = row.label;
        button.title = row.tag ? `#${row.tag} \u00b7 ${row.count.toLocaleString()}` : pathless(row.location) ? locationLabel(row.location) : M.displayOf(row.location.path);
        button._place = row;
        // A tag's search goes back (Esc, an empty box) to the folder it was opened from.
        const where = () => (row.tag ? { ...row.location, back: backOf(active) } : row.location);
        button.addEventListener('click', () => go(active, where()));
        button.addEventListener('auxclick', event => { if (event.button === 1) openTab(where(), { focus: false }); });
        button.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }); // its own middle click: no autoscroll
        button.addEventListener('contextmenu', event => { event.preventDefault(); placeMenu(row, event); });
        if (row.tag) dropZone(button, () => ({ kind: 'tag', tag: row.tag, label: row.label, key: `tag:${row.tag}` }));
        else if (row.location.kind !== 'apps') dropZone(button, () => folderTarget(row.location, row.label, row.location.kind === 'trash' ? null : () => go(active, row.location)));
        group.append(button);
      }
      sidebar.append(group);
    }
    sidebar.append(drawDrives());
    markPlace();
  }
  /**
   * Drives, at the foot of the sidebar: the file system first, then each drive (a USB stick mounted as it's
   * plugged in: files-removable.cjs), each with how full it is as a thin bar and what's free under its
   * name; a removable one an eject button (unmounted and powered off: safe to pull out). Then the drives
   * that aren't mounted but could be (a second disk, a stick unmounted), dimmed: one click mounts and opens it.
   */
  function drawDrives() {
    const group = document.createElement('div');
    group.className = 'files-place-group files-drives';
    const heading = document.createElement('div');
    heading.className = 'files-place-heading';
    heading.textContent = 'Drives';
    group.append(heading);
    const rows = [
      { id: 'root', label: 'File system', icon: UI.root, space: places.root?.space, location: { kind: 'folder', path: '/' } },
      ...places.drives.map(drive => ({ id: 'drive', label: drive.label, icon: drive.removable || /^(vfat|exfat)$/.test(drive.fsType) ? UI.usb : UI.drive, space: drive.space, removable: drive.removable, location: { kind: 'folder', path: drive.path } })),
      ...(places.offers || []).map(offer => ({ id: 'offer', label: offer.label || `${M.formatSize(offer.size)} drive`, icon: offer.removable || /^(vfat|exfat)$/.test(offer.fsType) ? UI.usb : UI.drive,
        device: offer.device, removable: offer.removable, size: offer.size, location: { kind: 'unmounted', path: offer.device } })),
    ];
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'files-drive';
      if (row.id === 'offer') {
        // Not mounted: dimmed, its size and "Not mounted" under its name; a click mounts it (and opens it).
        line.classList.add('files-drive-offer');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'files-place';
        button.innerHTML = `${row.icon}<span class="files-drive-text"><span class="files-drive-name"></span><span class="files-drive-free"></span></span>`;
        button.querySelector('.files-drive-name').textContent = row.label;
        button.querySelector('.files-drive-free').textContent = `${M.formatSize(row.size)} · not mounted`;
        button.title = `${row.device}: click to mount`;
        button._place = row;
        button.addEventListener('click', () => void mountDrive(row));
        button.addEventListener('contextmenu', event => { event.preventDefault(); placeMenu(row, event); });
        line.append(button);
        group.append(line);
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'files-place';
      button.innerHTML = `${row.icon}<span class="files-drive-text"><span class="files-drive-name"></span><span class="files-drive-bar"><i></i></span><span class="files-drive-free"></span></span>`;
      button.querySelector('.files-drive-name').textContent = row.label;
      if (row.space?.total > 0) {
        const used = Math.min(1, Math.max(0, 1 - row.space.free / row.space.total));
        const fill = button.querySelector('.files-drive-bar i');
        fill.style.width = `${(used * 100).toFixed(1)}%`;
        fill.classList.toggle('full', used >= 0.9);
        button.querySelector('.files-drive-free').textContent = `${M.formatSize(row.space.free)} free of ${M.formatSize(row.space.total)}`;
      } else {
        button.querySelector('.files-drive-bar').remove();
      }
      button.title = M.displayOf(row.location.path);
      button._place = row;
      button.addEventListener('click', () => go(active, row.location));
      button.addEventListener('auxclick', event => { if (event.button === 1) openTab(row.location, { focus: false }); });
      button.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); });
      button.addEventListener('contextmenu', event => { event.preventDefault(); placeMenu(row, event); });
      dropZone(button, () => folderTarget(row.location, row.label, () => go(active, row.location)));
      line.append(button);
      if (row.removable) {
        const eject = document.createElement('button');
        eject.type = 'button';
        eject.className = 'files-drive-eject';
        eject.innerHTML = UI.eject;
        eject.title = `Eject \u201c${row.label}\u201d`;
        eject.setAttribute('aria-label', eject.title);
        eject.addEventListener('click', event => { event.stopPropagation(); void ejectDrive(row); });
        line.append(eject);
      }
      group.append(line);
    }
    return group;
  }
  /** A removable drive ejected: tabs inside it go home first (nothing of Files' holding it), then it's unmounted and powered off. */
  async function ejectDrive(row) {
    const where = row.location.path;
    for (const tab of tabs) if (tab.location.kind === 'folder' && M.isInside(tab.location.path, where)) go(tab, { kind: 'folder', path: homePath() });
    notice(`Ejecting \u201c${row.label}\u201d\u2026`);
    try {
      await api.eject(typeof where === 'string' ? where : M.displayOf(where));
      notice(`\u201c${row.label}\u201d can be removed now`);
    } catch (error) {
      notice(error.code === 'EBUSY' ? `\u201c${row.label}\u201d is still in use (a file on it is open)` : error.code === 'ENOTSUP' ? 'Ejecting needs udisks2 (pacman -S udisks2)' : M.errorText(error.code));
    }
    await loadPlaces();
  }
  /** A drive unmounted: tabs inside it go home first, then it comes off (a stick stays powered: Eject to pull it out). */
  async function unmountDrive(row) {
    const where = typeof row.location.path === 'string' ? row.location.path : M.displayOf(row.location.path);
    for (const tab of tabs) if (tab.location.kind === 'folder' && M.isInside(tab.location.path, row.location.path)) go(tab, { kind: 'folder', path: homePath() });
    try {
      await api.unmount(where);
      notice(`\u201c${row.label}\u201d unmounted`);
    } catch (error) {
      notice(error.code === 'EBUSY' ? `\u201c${row.label}\u201d is still in use (a file on it is open)`
        : error.code === 'EACCES' ? `\u201c${row.label}\u201d was mounted by an administrator: sudo umount ${where}`
        : error.code === 'ENOTSUP' ? 'Unmounting needs udisks2 (pacman -S udisks2)' : M.errorText(error.code));
    }
    await loadPlaces();
  }
  /** A drive that isn't mounted, mounted (udisks, as you), then opened here. */
  async function mountDrive(row) {
    notice(`Mounting \u201c${row.label}\u201d\u2026`);
    let mounted;
    try {
      mounted = await api.mount(row.device);
    } catch (error) {
      notice(error.code === 'EACCES' ? `\u201c${row.label}\u201d needs an administrator to mount (an internal disk): in a Terminal, udisksctl mount -b ${row.device} asks for the password`
        : error.code === 'ENOTSUP' ? 'Mounting needs udisks2 (pacman -S udisks2)'
        : error.code === 'EINVAL' ? `\u201c${row.label}\u201d can\u2019t be mounted from here (gone, or mounted already)` : M.errorText(error.code));
      await loadPlaces();
      return;
    }
    await loadPlaces();
    notice(`\u201c${row.label}\u201d mounted`);
    if (active && mounted?.path) go(active, { kind: 'folder', path: mounted.path });
  }
  function markPlace() {
    for (const button of sidebar.querySelectorAll('.files-place')) {
      const here = active && sameLocation(button._place.location, active.location);
      button.classList.toggle('active', here);
      if (here) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
  }
  /** A search for `tag` (#tag; #"two words"), everywhere in your home, as fast search shows it. */
  /** Every song (Types' Music): the index's search for type:audio, from home. */
  const musicLocation = () => ({ kind: 'search', path: homePath(), query: 'type:audio', type: null, within: null, fast: true, music: true, back: null });
  const tagLocation = tag => ({ kind: 'search', path: homePath(), query: `#${/\s/.test(tag) ? `"${tag}"` : tag}`, type: null, within: null, fast: true, tagged: true, back: null });
  /** Where a fast search opened from `tab` goes back to. */
  const backOf = tab => (tab.location.fast ? tab.location.back : tab.location.kind === 'folder' ? tab.location.path : homePath());
  /** Your tags again (the index's list); the sidebar drawn again if they changed. */
  async function loadTags() {
    const before = tagList.map(item => item.tag).join('\n');
    try { tagList = indexOn ? await api.tags() : []; } catch { tagList = []; }
    if (tagList.map(item => item.tag).join('\n') !== before) drawSidebar();
    else for (const button of sidebar.querySelectorAll('.files-place')) {
      const place = button._place;
      const now = place?.tag && tagList.find(item => item.tag === place.tag);
      if (now) { place.count = now.count; button.title = `#${place.tag} \u00b7 ${now.count.toLocaleString()}`; }
    }
  }
  /** Tags written: the sidebar's list again, and every #tag search shown again (what's tagged changed). */
  async function tagsChanged() {
    await loadTags();
    for (const tab of tabs) if (tab.location.kind === 'search' && tab.location.tagged) void load(tab, { keep: true });
  }
  /** `change` ({ add, remove }) on the files at `paths`; what failed said. Their results, or null. */
  async function tagPaths(paths, change) {
    let results;
    try { results = await api.setTags(paths, change); } catch (error) { notice(error.code === 'EINVAL' ? 'That can’t be a tag (no commas or quotes, 64 characters at most)' : M.errorText(error.code)); return null; }
    const failed = results.filter(item => !item.ok);
    if (failed.length) notice(failed.length === results.length ? M.errorText(failed[0].code) : `${M.countLabel(failed.length)} couldn’t be tagged: ${M.errorText(failed[0].code)}`);
    return results;
  }

  // A drive came, went or was ejected, or something was mounted or unmounted anywhere (files-removable.cjs):
  // the sidebar again. And each time the window comes to the front (what changed while it was behind).
  api.onPlacesChanged?.(() => { void loadPlaces(); });
  let placesFocusedAt = 0;
  window.addEventListener('focus', () => {
    if (Date.now() - placesFocusedAt < 1500) return;
    placesFocusedAt = Date.now();
    void loadPlaces();
  });
  async function loadPlaces() {
    try { places = await api.places(); } catch { places = places || { home: '/', folders: [], drives: [], bookmarks: [] }; }
    drawSidebar();
  }

  // ── The preview panel (preview.js): what's chosen, on the right ──
  const preview = createPreview({
    api, host: $('.files-body'), ask: (...args) => dialog(...args),
    onHide: () => setPreview(false),
    onResize: width => { prefs.preview = { ...(prefs.preview || {}), width }; api.setPrefs({ preview: { width } }).catch(() => {}); },
    onEscape: () => view.focus(),
    // The song shown there, played by the one player its row has (song.js).
    song: {
      get now() { return song.now; },
      play: subject => playSong(active, subject),
      playFrom: async (subject, seconds) => { if (song.now && M.samePath(song.now.path, subject.path)) { song.seek(seconds); if (!song.now.playing) await song.toggle(); } else await playSong(active, subject, seconds); },
      // Its waveform came or went: the row's scrubber goes or comes back (one of them at a time).
      onShown: () => drawSong(),
    },
    openPath: path => { if (active) go(active, { kind: 'folder', path: M.parentOf(path) }, { then: { select: M.keyOf(path.split('/').pop()) } }); },
  });
  function setPreview(on) {
    if (pick) return;
    if (!on && preview.dirty) { void preview.settle().then(done => { if (done) setPreview(false); }); return; }
    preview.setOpen(on);
    const button = root.querySelector('[data-act="preview"]');
    button?.classList.toggle('active', on);
    button?.setAttribute('aria-pressed', String(on));
    if (!!prefs.preview?.on !== on) { prefs.preview = { ...(prefs.preview || {}), on }; api.setPrefs({ preview: { on } }).catch(() => {}); }
    if (on) schedulePreview(0);
  }
  /** What the panel shows for what's chosen in `tab` (preview.js show). */
  function subjectOf(tab) {
    const items = tab ? selectedEntries(tab) : [];
    if (!items.length || !itemsHere(tab)) return { key: `none:${tab?.id}`, kind: 'none', title: tab ? locationLabel(tab.location) : '', sub: '', icon: tab ? tabIcon(tab.location) : '' };
    if (items.length > 1) {
      const bytes = items.reduce((sum, item) => sum + (M.isFolder(item) ? 0 : item.size || 0), 0);
      return { key: `many:${items.map(M.itemKey).join('\0')}`, kind: 'many', title: `${M.countLabel(items.length)}`, sub: '', icon: UI.copy, count: items.length, bytes };
    }
    const item = items[0];
    const kind = M.isFolder(item) ? 'folder' : M.openRoute(item) === 'viewer' && M.extensionOf(item.name) !== 'svg' ? (M.kindOf(item) === 'video' ? 'video' : 'image')
      : M.openRoute(item) === 'audio' ? 'audio' : lookable(item) ? 'text' : 'info';
    const thumb = tab.thumbs.get(M.itemKey(item));
    return {
      key: `${kind}:${M.itemKey(item)}:${item.mtime ?? ''}:${item.size ?? ''}`, base: `${tab.id}:${M.itemKey(item)}`, kind, name: item.name, path: pathOf(tab, item),
      sub: [M.typeLabel(item), M.isFolder(item) ? null : M.formatSize(item.size), M.formatDate(item.mtime)].filter(Boolean).join(' \u00b7 '),
      icon: kindIcon(M.kindOf(item)), thumb: thumb || null,
      program: !!item.exec, // a script is shown as text; one that isn't text, its details
      rows: kind === 'image' || kind === 'video' ? [] : propertyRows(tab, item).filter(([label]) => label !== 'Name'),
    };
  }
  // Asked as the choice changes, a moment after (arrowing down a list shows the one you stop on).
  let previewTimer = 0;
  function schedulePreview(ms = 90) {
    if (!preview.open) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => { if (active && preview.open) void preview.show(subjectOf(active)); }, ms);
  }

  // ── Where you were: the folder Files opens in next time (files-prefs.cjs `last`) ──
  // The folder you're in (the tab you're on) once it's shown; a search's or the Trash's not. The file
  // chooser's too: choose a wallpaper from a folder and the next time you choose one, it's there.
  let rememberedPath = null, rememberTimer = 0;
  function remember(tab) {
    if (tab.location.kind !== 'folder' || tab.location.path === rememberedPath) return;
    rememberedPath = tab.location.path;
    clearTimeout(rememberTimer);
    rememberTimer = setTimeout(keepRemembered, 400);
  }
  let keptPath = null;
  /** Kept now (the chooser's window closes the moment you choose: no waiting). */
  function keepRemembered() {
    clearTimeout(rememberTimer);
    if (!rememberedPath || rememberedPath === keptPath) return Promise.resolve();
    keptPath = rememberedPath;
    return api.setPrefs({ last: rememberedPath }).catch(() => {});
  }

  // ── Tabs and where they are ───────────────────────────────────────────────
  // Places with no folder of their own: the Trash, and Applications (every installed app).
  const pathless = location => location.kind === 'trash' || location.kind === 'apps';
  const sameLocation = (a, b) => a.kind === b.kind && (pathless(a) || (a.kind === 'search' ? M.sameSearch(a, b) : M.samePath(a.path, b.path)));
  const locationLabel = location => (location.kind === 'trash' ? 'Trash'
    : location.kind === 'apps' ? 'Applications'
    : location.kind === 'search' && location.music ? 'Music'
    : location.kind === 'search' ? `“${location.query}” in ${locationLabel({ kind: 'folder', path: location.path })}`
    : M.samePath(location.path, homePath()) ? 'Home'
      : location.path === '/' ? 'File system' : M.displayOf(M.baseOf(location.path)));
  // An item's path: its own (a search result's), else in the tab's folder.
  const pathOf = (tab, item) => (item.path !== undefined ? item.path : M.joinPath(tab.location.path, item.name));
  // Where items are things on disk to act on: a folder's, or a search's results.
  const itemsHere = tab => tab.location.kind === 'folder' || tab.location.kind === 'search';

  function newTab(location) {
    return {
      id: `t${++tabCount}`, location, back: [], forward: [], entries: [], visible: [], incoming: null, request: 0,
      loading: false, error: null, writable: false, selected: new Set(), anchor: null, focus: null, filter: '',
      scroll: 0, then: null, thumbs: new Map(), programs: new Map(), thumbState: new Map(), order: null,
      searchSort: { key: 'relevance', descending: false }, search: null, // a search's: its sort; its id and what it has said
    };
  }
  function openTab(location, { focus = true, then = null } = {}) {
    if (tabs.length >= MAX_TABS) { notice('Too many tabs'); return null; }
    const tab = newTab(location);
    tab.then = then;
    tabs.splice(active ? tabs.indexOf(active) + 1 : tabs.length, 0, tab);
    void load(tab);
    if (focus || !active) activate(tab); else drawTabs();
    return tab;
  }
  function closeTab(tab) {
    if (tabs.length === 1) { if (windowed) closeWindow(); return; }
    const index = tabs.indexOf(tab);
    tabs.splice(index, 1);
    api.unwatch(tab.id).catch(() => {});
    api.releaseThumbs(tab.id).catch(() => {});
    stopSearch(tab);
    if (tab.request) api.cancelList(tab.request).catch(() => {});
    if (active === tab) activate(tabs[Math.min(index, tabs.length - 1)]);
    else drawTabs();
  }
  function activate(tab) {
    if (active && active !== tab) active.scroll = view.scrollState();
    active = tab;
    if (!tab.loading && !tab.error) remember(tab);
    search.value = tab.location.kind === 'search' ? tab.location.query : tab.filter;
    drawSearchBar();
    render({ resetScroll: true });
    view.restoreScroll(tab.scroll);
    view.focus();
  }
  // ── Dragging a tab along the strip (18 Dec: "moveable like the browser and terminal"): tab-drag.js ──
  const tabDragging = tabDrag(tabsBar, {
    items: '.files-tab', ignore: '.files-tab-close',
    key: el => el.dataset.tabId,
    onDrop(el, from, to) {
      const tab = tabs.find(item => String(item.id) === el.dataset.tabId);
      if (tab && to !== from) { tabs.splice(tabs.indexOf(tab), 1); tabs.splice(Math.min(to, tabs.length), 0, tab); }
      drawTabs();
    },
    // A click: here, not on the name (the press is the whole tab's, so the name never hears it).
    onRelease(el) {
      const tab = tabs.find(item => String(item.id) === el.dataset.tabId);
      if (tab && tab !== active) activate(tab); else drawTabs();
    },
  });

  function drawTabs() {
    if (tabDragging.pressed) return; // a tab held: drawn again once it's let go
    tabsBar.hidden = !titleBar && tabs.length < 2;
    tabsBar.replaceChildren(...tabs.map(tab => {
      const element = document.createElement('div');
      element.className = `files-tab${tab === active ? ' active' : ''}`;
      element.setAttribute('role', 'tab');
      element.dataset.tabId = tab.id;
      element.setAttribute('aria-selected', String(tab === active));
      element.innerHTML = `${titleBar ? `<span class="files-tab-icon">${tabIcon(tab.location)}</span>` : ''}<button type="button" class="files-tab-name"></button><button type="button" class="files-tab-close" aria-label="Close tab" title="Close tab (Ctrl+W)">${UI.close}</button>`;
      const name = element.querySelector('.files-tab-name');
      name.textContent = locationLabel(tab.location);
      name.title = pathless(tab.location) ? locationLabel(tab.location) : M.displayOf(tab.location.path);
      name.addEventListener('click', () => { if (tab !== active) activate(tab); }); // from the keyboard; a mouse's is onRelease
      element.addEventListener('auxclick', event => { if (event.button === 1) closeTab(tab); });
      element.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }); // its own middle click: no autoscroll
      element.querySelector('.files-tab-close').addEventListener('click', () => closeTab(tab));
      // A drag held over a tab brings it to the front; dropped on it, into its folder.
      // (Applications takes nothing dropped.)
      dropZone(element, () => (tab.location.kind === 'apps' ? null : { ...folderTarget(tab.location, locationLabel(tab.location), () => activate(tab)), key: `tab:${tab.id}`, readOnly: tab.location.kind === 'folder' && !tab.writable && !tab.loading }));
      return element;
    }), Object.assign(document.createElement('button'), { type: 'button', className: 'files-tab-new', title: 'New tab (Ctrl+T)', innerHTML: UI.plus, onclick: () => openTab(active.location) }));
  }

  /** A tab's small icon in the title bar: where it is (home, a folder, the Trash, a search, a tag's). */
  const tabIcon = location => (location.kind === 'trash' ? UI.trash
    : location.kind === 'apps' ? UI.apps
    : location.kind === 'search' ? (location.music ? UI.music : location.tagged ? UI.tag : UI.search)
      : M.samePath(location.path, homePath()) ? UI.home : UI.folder);

  /** `tab` to `location`: its history kept (Back), unless `push` is false. */
  function go(tab, location, { push = true, then = null, keepSearch = false } = {}) {
    if (!tab) return;
    closeOpenMenu();
    if (!sameLocation(tab.location, location) && push) {
      tab.back.push({ location: tab.location, select: [...tab.selected][0] || null });
      if (tab.back.length > 100) tab.back.shift();
      tab.forward = [];
    }
    // Music opens by album, whatever the last search here was sorted by.
    if (location.music && !tab.location.music) tab.searchSort = { key: 'relevance', descending: false };
    tab.location = location;
    tab.fromLast = false; // went elsewhere: its own errors are its own
    tab.filter = '';
    tab.then = then;
    if (location.kind !== 'search') tab.subfolders = false;
    if (tab === active && !keepSearch) search.value = location.kind === 'search' ? location.query : '';
    if (tab === active) drawSearchBar();
    void load(tab);
  }
  function back(tab) {
    const previous = tab.back.pop();
    if (!previous) return;
    tab.forward.push({ location: tab.location, select: [...tab.selected][0] || null });
    go(tab, previous.location, { push: false, then: previous.select ? { select: previous.select } : null });
  }
  function forward(tab) {
    const next = tab.forward.pop();
    if (!next) return;
    tab.back.push({ location: tab.location, select: [...tab.selected][0] || null });
    go(tab, next.location, { push: false });
  }
  function up(tab) {
    // Up from a search: the folder it began in (fast search's: the folder you were in).
    if (tab.location.kind === 'search') { go(tab, { kind: 'folder', path: tab.location.back || tab.location.path }); return; }
    if (tab.location.kind !== 'folder' || tab.location.path === '/') return;
    go(tab, { kind: 'folder', path: M.parentOf(tab.location.path) }, { then: { select: M.keyOf(M.baseOf(tab.location.path)) } });
  }

  // ── Listing ───────────────────────────────────────────────────────────────
  const trashEntry = item => ({
    name: item.name, id: item.id, kind: item.kind, target: null, size: item.size, mtime: item.deletedAt, hidden: false,
    trash: item.trash, original: item.original, damaged: item.damaged,
    typeLabel: item.damaged ? 'No record of where it came from' : `From ${M.displayOf(M.parentOf(item.original))}`,
    title: item.damaged ? M.displayOf(item.name) : M.displayOf(item.original),
  });

  // An installed app as a row: keyed by its desktop file's id (two apps can share a name), its kind of app as its type.
  const appEntry = app => ({
    name: app.name, path: app.id, app: app.id, kind: 'app', target: null, hidden: false,
    icon: typeof app.icon === 'string' && app.icon.startsWith('data:image/') ? app.icon : null,
    typeLabel: app.generic || 'Application', title: app.generic ? `${app.name} \u00b7 ${app.generic}` : app.name,
  });

  /** A tab's folder (or the Trash, or Applications) listed; `keep`: what's shown stays until the new list is in (a refresh). */
  async function load(tab, { keep = false } = {}) {
    if (tab.request) api.cancelList(tab.request).catch(() => {});
    stopSearch(tab);
    const request = ++requestCount;
    tab.request = request;
    requests.set(request, tab);
    tab.loading = true;
    tab.error = null;
    tab.incoming = [];
    tab.keep = keep;
    if (!keep) { tab.entries = tab.incoming; tab.selected = new Set(); tab.anchor = null; tab.focus = null; }
    api.unwatch(tab.id).catch(() => {});
    // Another folder: the last one's thumbnails let go (their queue and tokens).
    if (!keep) {
      api.releaseThumbs(tab.id).catch(() => {});
      tab.thumbs = new Map();
      tab.programs = new Map();
      tab.thumbState = new Map();
    }
    update(tab, { resetScroll: !keep });
    try {
      if (tab.location.kind === 'search' && tab.location.fast) {
        // Fast search: the index's names list, every result checked by the main process (files:index-search).
        tab.writable = false;
        // Sorted by Size, Modified or Name: the index sorts every match (the true biggest), not the best 200 names.
        const order = ['size', 'modified', 'name'].includes(tab.searchSort.key) ? tab.searchSort : null;
        const answer = await api.indexSearch(tab.location.query, { order });
        if (tab.request !== request) return;
        if (answer.stale) return; // a newer search is on its way to this tab
        tab.lastFast = answer;
        tab.entries = answer.items.map((item, rank) => ({ ...item, rank }));
      } else if (tab.location.kind === 'search') {
        tab.writable = false;
        const ended = await runSearch(tab);
        if (tab.request !== request) return;
        if (ended?.error) throw Object.assign(new Error('search'), { code: ended.error });
        tab.lastSearch = ended;
        tab.entries = tab.incoming;
      } else if (tab.location.kind === 'apps') {
        const listed = await api.apps();
        if (tab.request !== request) return;
        tab.entries = listed.map(appEntry);
        tab.writable = false;
        // Their own icons, shown as a thumbnail is (by key; never asked of the sandbox: wantThumbs is for files).
        tab.thumbs = new Map(tab.entries.filter(entry => entry.icon).map(entry => [M.itemKey(entry), entry.icon]));
      } else if (tab.location.kind === 'trash') {
        const listed = await api.trashList();
        if (tab.request !== request) return;
        tab.entries = listed.map(trashEntry);
        tab.writable = false;
      } else {
        const summary = await api.list(request, tab.location.path);
        // Its entries all in: the end said after them (files:listed), at most a moment after the reply.
        await listedEnd(request);
        if (tab.request !== request) return;
        tab.entries = tab.incoming;
        tab.writable = summary.writable;
        if (summary.truncated) notice(`Only the first ${M.countLabel(summary.count)} are shown`);
        api.watch(tab.id, tab.location.path).catch(() => {});
      }
    } catch (error) {
      if (tab.request !== request) return;
      tab.entries = [];
      tab.error = error.code || 'EFAIL';
    } finally {
      requests.delete(request);
    }
    tab.loading = false;
    tab.incoming = null;
    // Opened where you last were, and that folder's gone (a drive taken out, the folder moved): home instead.
    if (tab.fromLast) {
      tab.fromLast = false;
      if (tab.error && tab.location.kind === 'folder') { go(tab, { kind: 'folder', path: homePath() }, { push: false }); return; }
    }
    if (!tab.error && tab === active) remember(tab);
    const keys = new Set(tab.entries.map(entry => M.itemKey(entry)));
    for (const key of tab.selected) if (!keys.has(key)) tab.selected.delete(key);
    if (tab.focus && !keys.has(tab.focus)) tab.focus = null;
    const then = tab.then;
    tab.then = null;
    update(tab, { resetScroll: !keep });
    if (indexOn && tab.location.kind === 'folder' && !tab.error) void folderTotals(tab, request);
    // Its thumbnails asked for afresh: the range on screen can read the same as the last place's (as many
    // items, scrolled to the top), and the view says a range only when it changes.
    if (tab === active && !keep) view.resendRange();
    if (then?.select && keys.has(then.select)) {
      select(tab, new Set([then.select]), then.select);
      revealKey(tab, then.select);
      if (then.rename) startRename(tab, then.select);
    }
  }
  /** The index's sizes for the folders in a tab's folder (everything indexed under each), into its entries. */
  async function folderTotals(tab, request) {
    let list;
    try { list = await api.indexFolderTotals(tab.location.path); } catch { return; }
    if (tab.request !== request || !list.length) return;
    const byKey = new Map(list.map(item => [M.keyOf(item.name), item.total]));
    let changed = false;
    for (const entry of tab.entries) {
      if (!M.isFolder(entry)) continue;
      const total = byKey.get(M.keyOf(entry.name));
      if (total !== undefined && entry.total !== total) { entry.total = total; changed = true; }
    }
    if (changed) update(tab);
  }

  // ── Search (0e) ───────────────────────────────────────────────────────────
  // By name, under the folder the search began in, in a process of the main
  // process's (files-search.cjs): its results come in batches; a new search,
  // leaving it, Esc or closing the tab stops it there and then.
  const SEARCH_DEBOUNCE_MS = 280;
  let searchTimer = 0;
  function runSearch(tab) {
    const location = tab.location;
    return new Promise(resolve => {
      const state = { id: null, location, progress: {}, summary: null, done: false, error: null, early: [], resolve };
      tab.search = state;
      api.searchStart(tab.id, { path: location.path, query: location.query, type: location.type || null, since: M.sinceOf(location.within), hidden: prefs.hidden }).then(({ id }) => {
        if (tab.search !== state) { api.searchCancel(id).catch(() => {}); return; }
        state.id = id;
        for (const [items, progress] of state.early.splice(0)) gotResults(tab, state, items, progress);
        if (state.earlyDone) endSearch(tab, state, state.earlyDone);
      }, error => { state.done = true; state.error = error.code || 'EFAIL'; resolve({ error: state.error }); });
    });
  }
  /** Esc on a search still running: it stops (its process with it), what it found so far stays shown. */
  function cancelSearch(tab) {
    const state = tab.search;
    if (!state || state.done) return;
    if (state.id) api.searchCancel(state.id).catch(() => {});
    endSearch(tab, state, { ...(state.progress || {}), cancelled: true });
    notice('Search stopped');
  }
  function stopSearch(tab) {
    const state = tab.search;
    if (!state) return;
    tab.search = null;
    if (!state.done) {
      state.done = true;
      if (state.id) api.searchCancel(state.id).catch(() => {});
      state.resolve({ cancelled: true });
    }
  }
  let searchDraw = 0;
  function gotResults(tab, state, items, progress) {
    tab.incoming?.push(...items);
    state.progress = progress;
    // Drawn a few times a second as they come, not for every batch.
    if (!searchDraw) searchDraw = setTimeout(() => { searchDraw = 0; if (!tab.keep || tab.search?.done) update(tab); else drawCount(); }, 120);
  }
  function endSearch(tab, state, summary) {
    state.summary = summary;
    state.done = true;
    state.resolve(summary.error ? { error: summary.error } : summary);
  }
  api.onSearchBatch((tabId, id, items, progress) => {
    const tab = tabs.find(item => item.id === tabId);
    const state = tab?.search;
    if (!state || state.done) return;
    if (state.id === null) { state.early.push([items, progress]); return; }
    if (state.id === id) gotResults(tab, state, items, progress);
  });
  api.onSearchDone((tabId, id, summary) => {
    const tab = tabs.find(item => item.id === tabId);
    const state = tab?.search;
    if (!state || state.done) return;
    if (state.id === null) { state.earlyDone = summary; return; }
    if (state.id === id) endSearch(tab, state, summary);
  });
  /** A search of `tab`'s folder (or the folder its search began in) for `query`, with its kind and time; replacing a search there, else a step in its history. */
  function searchFor(tab, query, { type = tab.location.type ?? searchType.value ?? null, within = tab.location.within ?? searchWithin.value ?? null } = {}) {
    const text = query.trim();
    const from = tab.location.kind === 'search' ? tab.location.path : tab.location.kind === 'folder' ? tab.location.path : null;
    if (from === null) return;
    if (!text) { if (tab.location.kind === 'search') go(tab, { kind: 'folder', path: from }, { push: false }); return; }
    const location = { kind: 'search', path: from, query: text, type: type || null, within: within || null };
    if (sameLocation(location, tab.location)) return;
    go(tab, location, { push: tab.location.kind !== 'search', keepSearch: true });
  }
  /**
   * Fast search (the index on): `query` everywhere in your home, from the
   * index's names list (files:index-search), results acting as a search's;
   * an empty box goes back to the folder you were in.
   */
  function fastSearch(tab, query) {
    const text = query.trim();
    const back = tab.location.fast ? tab.location.back : tab.location.kind === 'folder' ? tab.location.path : homePath();
    if (!text) { if (tab.location.fast) go(tab, { kind: 'folder', path: back }, { push: false }); return; }
    const location = { kind: 'search', path: homePath(), query: text, type: null, within: null, fast: true, back, tagged: /(^|\s)-?#\S/.test(text) };
    if (sameLocation(location, tab.location)) return;
    go(tab, location, { push: !tab.location.fast, keepSearch: true });
  }
  /** Search subfolders, on or off (the toggle, Ctrl+Shift+F). Off: back to the folder, what was typed a filter again. */
  function setSubfolders(on) {
    const tab = active;
    if (!tab || (tab.location.kind !== 'folder' && tab.location.kind !== 'search')) return;
    tab.subfolders = on;
    drawSearchBar();
    if (on && search.value.trim()) searchFor(tab, search.value);
    else if (!on && tab.location.kind === 'search') {
      const text = search.value;
      go(tab, { kind: 'folder', path: tab.location.path }, { push: false });
      tab.filter = text;
      search.value = text;
      update(tab);
    }
    search.focus();
  }
  function drawSearchBar() {
    const tab = active;
    const on = !!tab && (tab.subfolders || tab.location.kind === 'search');
    subfoldersButton.classList.toggle('active', on);
    subfoldersButton.setAttribute('aria-pressed', String(on));
    searchFilters.hidden = !on;
    search.placeholder = indexOn ? 'Search your home' : on ? 'Search subfolders by name' : 'Filter this folder';
    root.dataset.index = indexOn ? 'on' : 'off';
    if (tab?.location.kind === 'search') { searchType.value = tab.location.type || ''; searchWithin.value = tab.location.within || ''; }
  }

  // A listing's end (files:listed: after its last chunk), awaited once its reply is in; 2 s at most.
  const listedRequests = new Set();
  const listedWaiters = new Map();
  api.onListed?.(request => {
    const waiter = listedWaiters.get(request);
    if (waiter) { listedWaiters.delete(request); waiter(); return; }
    // (One that failed is never awaited: the oldest let go.)
    listedRequests.add(request);
    if (listedRequests.size > 64) listedRequests.delete(listedRequests.values().next().value);
  });
  function listedEnd(request) {
    if (!api.onListed || listedRequests.delete(request)) return Promise.resolve();
    return new Promise(resolve => {
      const timer = setTimeout(() => { listedWaiters.delete(request); resolve(); }, 2000);
      listedWaiters.set(request, () => { clearTimeout(timer); resolve(); });
    });
  }
  // A folder's first chunk (1,000 entries) drawn at once, as ever; the rest
  // once a frame at most, the ones that came meanwhile together (18 Nov:
  // every chunk filtered and sorted the whole list so far, 2.2 s of sorting
  // for a folder of 35,000 files and 24 s for 100,000, against 0.15 s and
  // 0.8 s once). The view draws on a frame anyway (view.js).
  api.onChunk((request, entries) => {
    const tab = requests.get(request);
    if (!tab || tab.request !== request || !tab.incoming) return;
    tab.incoming.push(...entries);
    if (tab.keep) return;
    if (tab.drawnFor !== request) { tab.drawnFor = request; update(tab); return; }
    if (tab.frameFor === request) return;
    tab.frameFor = request;
    requestAnimationFrame(() => {
      if (tab.frameFor === request) tab.frameFor = 0;
      // Still listing what came (its end draws it whole: load()).
      if (tab.request === request && tab.incoming && !tab.keep) update(tab);
    });
  });
  api.onChanged((id, change) => {
    const tab = tabs.find(item => item.id === id);
    if (!tab || tab.location.kind !== 'folder' || tab.loading) return;
    if (change.all || !Array.isArray(change.names)) { void load(tab, { keep: true }); return; }
    const where = tab.location.path;
    api.infos(where, change.names).then(found => {
      if (tab.location.kind !== 'folder' || !M.samePath(tab.location.path, where) || tab.loading) return;
      const byKey = new Map(tab.entries.map(entry => [M.keyOf(entry.name), entry]));
      change.names.forEach((name, index) => {
        const key = M.keyOf(name);
        if (found[index]) byKey.set(key, found[index]);
        else { byKey.delete(key); tab.selected.delete(key); }
      });
      tab.entries = [...byKey.values()];
      if (tab === active && !preview.dirty) preview.forget();
      update(tab);
    }, () => { void load(tab, { keep: true }); });
  });

  /** Music's Album column: 'grouped' (as it opens: by album), 'flat' (sorted by another column), or null elsewhere. */
  const albumsShown = tab => (!tab.location.music ? null : tab.searchSort.key === 'relevance' ? 'grouped' : 'flat');
  function update(tab, { resetScroll = false } = {}) {
    const searching = tab.location.kind === 'search';
    tab.visible = M.visibleEntries(tab.entries, { hidden: prefs.hidden, filter: searching ? '' : tab.filter, sort: searching ? { ...tab.searchSort, mixed: true } : prefs.sort });
    if (albumsShown(tab) === 'grouped') tab.visible = M.byAlbum(tab.visible);
    // Choosing: folders always (to go into), files only as the filter shows them, none when a folder is asked for.
    if (pickRequest) tab.visible = tab.visible.filter(item => M.isFolder(item) || (!pickRequest.directory && pickShowsName(item.name)));
    if (tab === active) render({ resetScroll });
  }

  // ── Thumbnails ────────────────────────────────────────────────────────────
  // For the images and videos on screen (the view says which), nearest the
  // top first; made in the main process's sandbox (files-sandbox.cjs), each
  // said as it's done. What scrolled away is dropped from the queue there
  // (each ask replaces the last). An SVG keeps its icon.
  let thumbTimer = 0;
  // 6 Dec: a program too (an AppImage, a jar): its own icon, name and version, read in the sandbox (files-programs.cjs).
  const thumbable = entry => entry.kind === 'file' && ((M.openRoute(entry) === 'viewer' && M.extensionOf(entry.name) !== 'svg') || M.isProgramWithIcon(entry));
  // (A search's results are drawn as they come: their range asked again after each batch is drawn.)
  function wantThumbs(first, last) {
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(() => {
      const tab = active;
      if (!tab || !itemsHere(tab)) return;
      // Search results are in many folders: asked for by their whole paths (the folder's by name).
      const scattered = tab.location.kind === 'search';
      if (!scattered && tab.loading) return;
      // Every shown one not made yet (asked before too: what scrolled off was dropped from the queue).
      const files = tab.visible.slice(first, last + 1).filter(entry => thumbable(entry) && !['ready', 'none'].includes(tab.thumbState.get(M.itemKey(entry))));
      const asked = tab.location;
      const ask = (names, where, size) => {
        if (!names.length) return;
        api.thumbs(tab.id, where, names, size).then(answered => {
          if (tab.location !== asked) return;
          for (const item of answered) gotThumb(tab, item.name, item.url, item.program || null);
        }, () => { for (const name of names) tab.thumbState.delete(M.keyOf(name)); });
      };
      const named = list => list.map(entry => (scattered ? entry.path : entry.name));
      for (const name of named(files)) tab.thumbState.set(M.keyOf(name), 'asked');
      ask(named(files), scattered ? null : tab.location.path, 'normal');
    }, 90);
  }
  function gotThumb(tab, name, url, program = null) {
    const key = M.keyOf(name);
    tab.thumbState.set(key, url ? 'ready' : 'none');
    if (!url) return;
    tab.thumbs.set(key, url);
    if (program?.name || program?.version) tab.programs.set(key, program);
    if (tab === active) view.setThumbs(tab.thumbs, tab.programs);
  }
  api.onThumb((id, where, name, url, _dims, program) => {
    const tab = tabs.find(item => item.id === id);
    if (tab && ((tab.location.kind === 'folder' && where !== null && M.samePath(tab.location.path, where)) || (tab.location.kind === 'search' && where === null))) gotThumb(tab, name, url, program);
  });

  // ── Drawing ───────────────────────────────────────────────────────────────
  function render({ resetScroll = false } = {}) {
    const tab = active;
    if (!tab) return;
    const searching = tab.location.kind === 'search';
    view.setSort(searching ? tab.searchSort : prefs.sort);
    view.setFolders(searching);
    view.setAlbums(albumsShown(tab));
    view.setItems(tab.visible, { keepScroll: !resetScroll });
    view.setState({ selected: tab.selected, focus: tab.focus, cut: cutKeys(tab) });
    view.setThumbs(tab.thumbs, tab.programs);
    let message = null;
    if (tab.error) message = tab.error === 'EACCES' && tab.location.kind === 'folder' ? 'Atmos Files doesn’t open that, or you don’t have permission' : M.errorText(tab.error);
    else if (!tab.visible.length && !tab.loading) message = searching ? 'Nothing found' : tab.filter ? 'Nothing here matches' : tab.location.kind === 'trash' ? 'The Trash is empty' : tab.location.kind === 'apps' ? 'No apps found' : 'This folder is empty';
    else if (!tab.visible.length) message = searching ? 'Searching…' : 'Loading…';
    view.setMessage(message);
    root.dataset.place = tab.location.kind;
    drawPath();
    drawTabs();
    markPlace();
    drawCount();
    drawSong();
    $('[data-act="back"]').disabled = !tab.back.length;
    $('[data-act="forward"]').disabled = !tab.forward.length;
    $('[data-act="up"]').disabled = !(searching || (tab.location.kind === 'folder' && tab.location.path !== '/'));
    if (!pickRequest) onTitle(locationLabel(tab.location));
  }
  function cutKeys(tab) {
    if (clip?.mode === 'cut' && tab.location.kind === 'search') return new Set(clip.paths.map(where => M.keyOf(where)));
    if (clip?.mode !== 'cut' || tab.location.kind !== 'folder') return new Set();
    return new Set(clip.paths.filter(where => M.samePath(M.parentOf(where), tab.location.path)).map(where => M.keyOf(M.baseOf(where))));
  }
  function drawPath() {
    const tab = active;
    if (pathless(tab.location)) {
      crumbs.replaceChildren(crumb({ label: locationLabel(tab.location), icon: tabIcon(tab.location) }, () => {}));
      return;
    }
    const pieces = M.segments(tab.location.path, homePath());
    const searching = tab.location.kind === 'search';
    crumbs.replaceChildren(...pieces.flatMap((piece, index) => {
      const button = crumb({ label: piece.label, icon: piece.home ? UI.home : piece.root ? UI.root : null }, () => go(tab, { kind: 'folder', path: piece.path }));
      if (index === pieces.length - 1 && !searching) button.setAttribute('aria-current', 'page');
      dropZone(button, () => ({ kind: 'folder', path: piece.path, label: piece.label, key: `crumb:${M.keyOf(piece.path)}`, readOnly: index === pieces.length - 1 && !tab.writable && !tab.loading, spring: index === pieces.length - 1 ? null : () => go(tab, { kind: 'folder', path: piece.path }) }));
      if (index === 0) return [button];
      const separator = document.createElement('span');
      separator.className = 'files-crumb-sep';
      separator.innerHTML = UI.forward;
      return [separator, button];
    }));
    if (searching) {
      const pill = crumb({ label: `“${tab.location.query}”`, icon: UI.search }, () => search.focus());
      if (tab.location.fast) pill.dataset.fast = '';
      pill.classList.add('files-crumb-search');
      pill.setAttribute('aria-current', 'page');
      pill.title = tab.location.fast ? 'Search results: by name, everywhere in your home (from the file index)' : 'Search results: by name, in this folder and every folder in it';
      crumbs.append(pill);
    }
    crumbs.scrollLeft = crumbs.scrollWidth;
  }
  function crumb({ label, icon }, run) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'files-crumb';
    button.innerHTML = icon ? `${icon}<span></span>` : '<span></span>';
    button.querySelector('span').textContent = label;
    button.addEventListener('click', run);
    return button;
  }
  /** The toolbar's actions, on or off for where you are and what's chosen (as their keys and menus are). */
  function drawActions() {
    const tab = active;
    if (!tab || pick) return;
    const chosen = selectedEntries(tab).length;
    const onDisk = itemsHere(tab);
    const changes = tab.writable || tab.location.kind === 'search';
    const set = (act, on, title = null) => {
      const button = root.querySelector(`.files-actions [data-act="${act}"]`);
      button.disabled = !on;
      if (title) { button.title = title; button.setAttribute('aria-label', title.replace(/ \(.*\)$/, '')); }
    };
    set('new-folder', writableFolder(tab));
    set('cut', onDisk && chosen > 0 && changes);
    set('copy', onDisk && chosen > 0);
    set('paste', !!clip && writableFolder(tab));
    set('rename', chosen === 1 && onDisk && changes);
    set('delete', chosen > 0 && (tab.location.kind === 'trash' || (onDisk && changes)), tab.location.kind === 'trash' ? 'Delete permanently (Delete)' : 'Move to Trash (Delete)');
  }
  function drawCount() {
    drawPick();
    drawActions();
    schedulePreview();
    const tab = active;
    const chosen = selectedEntries(tab);
    let text = M.countLabel(tab.visible.length);
    if (tab.location.kind === 'search' && tab.location.fast) {
      const done = tab.loading ? null : tab.lastFast;
      const count = M.countLabel(tab.visible.length, 'result', 'results');
      const parts = [tab.loading ? 'Searching\u2026' : chosen.length ? `${chosen.length.toLocaleString()} of ${count} selected` : count];
      if (done && done.matched > done.items.length + (done.dropped || 0)) parts.push(`the best ${tab.visible.length.toLocaleString()} of ${done.matched.toLocaleString()}${done.capped ? '+' : ''}`);
      const note = done && M.indexListNote({ shown: done.items.length, dropped: done.dropped });
      if (note) parts.push(note);
      if (done?.problems?.length) parts.push(`not understood: ${done.problems.join(' ')}`);
      if (Number.isFinite(done?.ms)) parts.push(`${done.ms} ms`);
      text = parts.join(' \u00b7 ');
      countEl.textContent = text;
      return;
    }
    if (tab.location.kind === 'search') {
      const state = tab.search;
      const summary = state?.summary || (tab.loading ? null : tab.lastSearch);
      const count = (tab.loading && tab.keep ? tab.incoming?.length : tab.visible.length) ?? 0;
      const parts = [tab.loading ? `Searching… ${M.countLabel(count, 'found', 'found')} so far` : M.countLabel(count, 'result', 'results')];
      if (summary?.capped) parts.push(`showing the first ${count.toLocaleString()}`);
      if (summary?.timedOut) parts.push('stopped after 30 seconds');
      const unreadable = summary?.unreadable ?? state?.progress?.unreadable ?? 0;
      if (unreadable) parts.push(`${M.countLabel(unreadable, 'folder', 'folders')} couldn’t be read`);
      if (summary?.otherDrives) parts.push(`${M.countLabel(summary.otherDrives, 'folder', 'folders')} on other drives not searched`);
      // Quietly: this one walked the folders (the index is off, or not there yet).
      if (!indexOn) parts.push('walked (the file index is off)');
      text = parts.join(' · ');
      if (chosen.length) text = `${chosen.length.toLocaleString()} of ${text} selected`;
      countEl.textContent = text;
      return;
    }
    if (tab.visible.length !== tab.entries.length && !tab.loading) text += ` (${(tab.entries.length - tab.visible.length).toLocaleString()} hidden)`;
    if (chosen.length) {
      const bytes = chosen.reduce((sum, item) => sum + (M.isFolder(item) ? 0 : item.size || 0), 0);
      text = `${chosen.length.toLocaleString()} of ${M.countLabel(tab.visible.length)} selected${bytes ? ` · ${M.formatSize(bytes)}` : ''}`;
    }
    countEl.textContent = text;
  }

  // ── Choosing ──────────────────────────────────────────────────────────────
  // The shown items' keys in order, and each key's place, made once per
  // tab.visible (a key press at 100k items had mapped and scanned them all).
  const orderOf = tab => {
    if (tab.order?.of !== tab.visible) {
      const keys = tab.visible.map(item => M.itemKey(item));
      const at = new Map();
      keys.forEach((key, index) => { if (!at.has(key)) at.set(key, index); });
      tab.order = { of: tab.visible, keys, at };
    }
    return tab.order;
  };
  // In the order shown; from the selection's own keys (one click among 100k
  // items used to look at all of them).
  const selectedEntries = tab => {
    const { at } = orderOf(tab);
    const places = [];
    for (const key of tab.selected) { const index = at.get(key); if (index !== undefined) places.push(index); }
    return places.sort((a, b) => a - b).map(index => tab.visible[index]);
  };
  const indexOfKey = (tab, key) => orderOf(tab).at.get(key) ?? -1;
  function select(tab, keys, focus = tab.focus, anchor = focus) {
    tab.selected = keys;
    tab.focus = focus;
    tab.anchor = anchor;
    if (tab === active) { view.setState({ selected: keys, focus }); drawCount(); }
  }
  function revealKey(tab, key) { if (tab === active) view.reveal(indexOfKey(tab, key)); }
  // A slow second click (18 Dec, as Windows): a click on the name of the one item already chosen, not
  // followed by another click within a double-click's time, renames it. A double-click still opens.
  let slowRename = 0;
  const cancelSlowRename = () => { clearTimeout(slowRename); slowRename = 0; };
  function clickItem(index, event) {
    const tab = active;
    const key = M.itemKey(tab.visible[index]);
    const wasOnly = tab.selected.size === 1 && tab.selected.has(key) && tab.focus === key;
    cancelSlowRename();
    view.focus();
    if (wasOnly && !event.shiftKey && !event.ctrlKey && !event.altKey && event.detail === 1 && event.target?.closest?.('.files-name') && !pathless(tab.location)) {
      slowRename = setTimeout(() => {
        slowRename = 0;
        if (active === tab && tab.selected.size === 1 && tab.selected.has(key)) startRename(tab, key);
      }, 550);
      return;
    }
    if (event.shiftKey) {
      const from = Math.max(0, indexOfKey(tab, tab.anchor ?? key));
      const keys = M.range(orderOf(tab).keys, from, index);
      select(tab, new Set([...(event.ctrlKey ? tab.selected : []), ...keys]), key, tab.anchor ?? key);
    } else if (event.ctrlKey) {
      const keys = new Set(tab.selected);
      if (keys.has(key)) keys.delete(key); else keys.add(key);
      select(tab, keys, key);
    } else {
      select(tab, new Set([key]), key);
    }
  }
  function boxSelect(rows, ends) {
    const tab = active;
    if (!boxing || boxing.tab !== tab) return;
    const order = orderOf(tab).keys;
    const keys = rows ? M.range(order, rows[0], rows[1]) : [];
    // The focus at the row the pointer's at, the anchor (Shift+click's) where the box began.
    if (ends) select(tab, M.boxSelection(boxing.base, keys, boxing.mode), order[ends.end] ?? tab.focus, order[ends.start] ?? tab.anchor);
    else select(tab, M.boxSelection(boxing.base, keys, boxing.mode), boxing.mode === 'replace' ? null : tab.focus, tab.anchor);
  }
  function moveFocus(key, event) {
    const tab = active;
    const order = orderOf(tab).keys;
    const index = M.step(indexOfKey(tab, tab.focus), key, { count: order.length, columns: view.columns(), page: view.pageRows() });
    if (index < 0) return;
    const next = order[index];
    if (event.shiftKey) {
      const from = Math.max(0, indexOfKey(tab, tab.anchor ?? next));
      select(tab, new Set(M.range(order, from, index)), next, tab.anchor ?? next);
    } else if (event.ctrlKey) {
      select(tab, tab.selected, next, tab.anchor);
    } else {
      select(tab, new Set([next]), next);
    }
    view.reveal(index);
  }
  function typeToFind(char) {
    const tab = active;
    const now = Date.now();
    typed = now - typedAt > TYPE_AHEAD_MS ? char : typed + char;
    typedAt = now;
    const start = typed.length === 1 ? indexOfKey(tab, tab.focus) + 1 : Math.max(0, indexOfKey(tab, tab.focus));
    const index = M.findByPrefix(tab.visible, typed, start);
    if (index < 0) return;
    const key = M.itemKey(tab.visible[index]);
    select(tab, new Set([key]), key);
    view.reveal(index);
  }

  // ── Seeing ────────────────────────────────────────────────────────────────
  function setSort(sort) {
    prefs.sort = sort;
    api.setPrefs({ sort }).catch(() => {});
    for (const tab of tabs) update(tab);
  }
  function setHidden(on) {
    prefs.hidden = on;
    api.setPrefs({ hidden: on }).catch(() => {});
    for (const tab of tabs) {
      if (tab.location.kind === 'search') void load(tab, { keep: true });
      else update(tab);
    }
    notice(on ? 'Hidden files shown' : 'Hidden files not shown');
  }

  // ── Notices, dialogs ──────────────────────────────────────────────────────
  function notice(text, action = null) {
    clearTimeout(noticeTimer);
    noticeEl.replaceChildren(document.createTextNode(text));
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action.label;
      button.addEventListener('click', () => { noticeEl.replaceChildren(); action.run(); });
      noticeEl.append(button);
    }
    noticeTimer = setTimeout(() => noticeEl.replaceChildren(), NOTICE_MS);
  }
  function failures(results, what) {
    const failed = results.filter(result => !result.ok && result.code !== 'SKIPPED');
    if (!failed.length) return null;
    const codes = [...new Set(failed.map(result => result.code))];
    return `${M.countLabel(failed.length, 'thing', 'things')} couldn’t be ${what}: ${codes.map(code => M.errorText(code).toLocaleLowerCase()).join('; ')}`;
  }

  /** A dialog over the window: resolves the chosen button's id, or null (Esc, a click outside). */
  function dialog({ title, text = '', rows = [], buttons, input = null, quick = false }) {
    closeOpenMenu();
    return new Promise(resolve => {
      const back = document.createElement('div');
      back.className = 'files-dialog-back';
      const box = document.createElement('div');
      box.className = `files-dialog${quick ? ' files-quick' : ''}`;
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      const heading = document.createElement('h2');
      heading.textContent = title;
      box.append(heading);
      if (text) { const p = document.createElement('p'); p.textContent = text; box.append(p); }
      if (rows.length) {
        const table = document.createElement('dl');
        for (const [label, value] of rows) {
          const dt = document.createElement('dt'); dt.textContent = label;
          const dd = document.createElement('dd'); dd.textContent = value;
          table.append(dt, dd);
        }
        box.append(table);
      }
      let field = null;
      if (input) {
        field = document.createElement('input');
        field.type = 'text';
        field.value = input.value || '';
        field.spellcheck = false;
        field.setAttribute('aria-label', input.label || title);
        box.append(field);
      }
      const actions = document.createElement('div');
      actions.className = 'files-dialog-actions';
      const done = id => {
        back.remove();
        root.removeEventListener('keydown', onKey, true);
        resolve(id === null ? null : field ? { id, value: field.value } : id);
        view.focus();
      };
      for (const button of buttons) {
        const element = document.createElement('button');
        element.type = 'button';
        element.textContent = button.label;
        if (button.primary) element.classList.add('primary');
        if (button.danger) element.classList.add('danger');
        element.addEventListener('click', () => done(button.id));
        actions.append(element);
      }
      box.append(actions);
      back.append(box);
      back.addEventListener('pointerdown', event => { if (event.target === back) done(null); });
      const onKey = event => {
        if (event.key === 'Escape' || (quick && event.key === ' ')) { event.preventDefault(); event.stopPropagation(); done(null); }
        else if (event.key === 'Enter' && (field ? event.target === field : true)) {
          const primary = buttons.find(button => button.primary);
          if (primary) { event.preventDefault(); event.stopPropagation(); done(primary.id); }
        } else event.stopPropagation();
      };
      root.addEventListener('keydown', onKey, true);
      layer.append(back);
      (field || actions.querySelector('.primary') || actions.querySelector('button'))?.focus();
      if (field && input.select) field.setSelectionRange(0, input.select);
    });
  }

  function propertyRows(tab, item, type = null) {
    const rows = [['Name', M.displayOf(item.name)], ['Type', type ? `${M.typeLabel(item)} (${type})` : M.typeLabel(item)]];
    if (!M.isFolder(item)) rows.push(['Size', `${M.formatSize(item.size)} (${(item.size || 0).toLocaleString()} bytes)`]);
    if (tab.location.kind === 'trash') {
      rows.push(['From', item.original ? M.displayOf(item.original) : 'No record'], ['Moved to the Trash', item.mtime ? new Date(item.mtime).toLocaleString() : 'Unknown']);
    } else {
      rows.push(['In', M.displayOf(item.path !== undefined ? M.parentOf(item.path) : tab.location.path)], ['Modified', item.mtime ? new Date(item.mtime).toLocaleString() : 'Unknown']);
    }
    if (item.kind === 'link') rows.push(['Link', item.target === 'broken' ? 'To something that isn’t there' : `To a ${item.target === 'folder' ? 'folder' : 'file'}`]);
    return rows;
  }
  async function properties(tab, item) {
    const rows = propertyRows(tab, item);
    if (tab.location.kind !== 'trash' && item.kind !== 'link') {
      try { const [read] = await api.tagsOf([pathOf(tab, item)]); if (read?.ok) rows.push(['Tags', read.tags.length ? read.tags.join(', ') : 'None']); } catch { /* left out */ }
    }
    return dialog({ title: 'Properties', rows, buttons: [{ id: 'close', label: 'Close', primary: true }] });
  }

  // ── Tags (Alt+T, the menu's Tags…) ────────────────────────────────────────
  /**
   * The chosen items' tags, to add and take away. Each tag is a plain row
   * (a × on hover takes it off); one only some of them have says "2 of 3".
   * The field adds what's typed (Enter, or a comma), your tags offered as you
   * type. Each change is written at once (on the files themselves); closing
   * brings the sidebar's list and any #tag search up to date.
   */
  async function editTags(tab, items) {
    closeOpenMenu();
    const asked = items.slice(0, 1000);
    let read;
    try { read = await api.tagsOf(asked.map(item => pathOf(tab, item))); } catch (error) { notice(M.errorText(error.code)); return; }
    const usable = read.filter(item => item.ok);
    if (!usable.length) { notice(M.errorText(read[0]?.code)); return; }
    const paths = usable.map(item => item.path);
    const counts = new Map(); // tag -> how many of them have it
    const recount = list => { counts.clear(); for (const item of list) if (item.ok) for (const tag of item.tags) counts.set(tag, (counts.get(tag) || 0) + 1); };
    recount(usable);
    let changed = false;
    const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

    const back = make('div', 'files-dialog-back');
    const box = make('div', 'files-dialog files-tags');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', 'Tags');
    const skipped = asked.length - usable.length;
    const about = usable.length === 1 ? M.displayOf(asked.find(item => pathOf(tab, item) === usable[0].path)?.name ?? asked[0].name) : M.countLabel(usable.length);
    const list = make('div', 'files-tags-list');
    list.setAttribute('role', 'list');
    const field = Object.assign(document.createElement('input'), { type: 'text', spellcheck: false, placeholder: 'Add a tag', maxLength: 64 });
    field.setAttribute('aria-label', 'Add a tag');
    const offers = make('div', 'files-tags-suggest');
    offers.setAttribute('role', 'listbox');
    offers.hidden = true;
    const fieldWrap = make('div', 'files-tags-field');
    fieldWrap.append(field, offers);
    const done = make('button', 'primary', 'Done');
    done.type = 'button';
    const actions = make('div', 'files-dialog-actions');
    actions.append(done);
    box.append(make('h2', '', 'Tags'), make('p', 'files-tags-about', skipped ? `${about} · ${M.countLabel(skipped)} can’t take tags` : about), list, fieldWrap, actions);
    back.append(box);

    function drawList() {
      const tags = [...counts.keys()].sort((a, b) => a.localeCompare(b));
      if (!tags.length) { list.replaceChildren(make('div', 'files-tags-empty', 'No tags yet')); return; }
      list.replaceChildren(...tags.map(tag => {
        const line = make('div', 'files-tags-row');
        line.setAttribute('role', 'listitem');
        const some = counts.get(tag) < paths.length ? make('span', 'files-tags-part', `${counts.get(tag)} of ${paths.length}`) : '';
        const remove = make('button', 'files-tags-remove');
        remove.type = 'button';
        remove.innerHTML = UI.close;
        remove.title = `Take off “${tag}”`;
        remove.setAttribute('aria-label', remove.title);
        remove.addEventListener('click', () => { void apply({ remove: [tag] }); field.focus(); });
        line.append(make('span', 'files-tags-name', tag), some, remove);
        return line;
      }));
    }
    async function apply(change) {
      const results = await tagPaths(paths, change);
      if (!results) return false;
      changed = true;
      recount(results);
      drawList();
      return true;
    }

    // Your tags as you type: those starting with it first, then the rest with it in them, most used first;
    // then up to three of your folders' names (the index's: "Trip" for "tr"), offered as tags, never
    // written until one is picked.
    let offered = [], at = -1, folderNames = [], folderTurn = 0, folderTimer = 0;
    const plain = text => text.replace(/\s+/g, ' ').trim().toLowerCase().replace(/^#+/, '');
    function askFolders(typed) {
      clearTimeout(folderTimer);
      const turn = ++folderTurn;
      if (!indexOn || typed.length < 2) { folderNames = []; return; }
      folderTimer = setTimeout(async () => {
        let answer;
        try { answer = await api.indexSearch(`type:folder "${typed.replace(/"/g, '')}"`, { limit: 40 }); } catch { return; }
        if (turn !== folderTurn || answer?.stale || !box.isConnected) return;
        const names = new Set();
        for (const item of answer.items || []) {
          const tag = plain(M.displayOf(item.name));
          if (tag && tag.length <= 64 && !/[,"]/.test(tag) && !tag.startsWith('-')) names.add(tag);
          if (names.size >= 3) break;
        }
        folderNames = [...names];
        drawOffers();
      }, 140);
    }
    function drawOffers() {
      const typed = plain(field.value);
      const everyone = tag => counts.get(tag) === paths.length;
      const tags = !typed ? [] : tagList.filter(item => item.tag.includes(typed) && item.tag !== typed && !everyone(item.tag))
        .sort((a, b) => (b.tag.startsWith(typed) - a.tag.startsWith(typed)) || (b.count - a.count) || a.tag.localeCompare(b.tag)).slice(0, 5);
      const folders = !typed ? [] : folderNames.filter(name => name.includes(typed) && !everyone(name) && !tags.some(item => item.tag === name))
        .map(name => ({ tag: name, folder: true }));
      offered = [...tags, ...folders].slice(0, 8);
      at = Math.min(at, offered.length - 1);
      offers.hidden = !offered.length;
      offers.replaceChildren(...offered.map((item, index) => {
        const option = make('div', `files-tags-option${index === at ? ' active' : ''}`);
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', String(index === at));
        option.append(make('span', '', item.tag), make('span', '', item.folder ? 'folder' : item.count.toLocaleString()));
        option.addEventListener('pointerdown', event => { event.preventDefault(); void add(item.tag); });
        return option;
      }));
    }
    async function add(text) {
      const tag = plain(text);
      if (!tag) return;
      if (await apply({ add: [tag] })) { field.value = ''; at = -1; folderNames = []; askFolders(''); drawOffers(); }
    }
    field.addEventListener('input', () => {
      // A comma ends a tag, as in a list of them.
      if (field.value.includes(',')) { const parts = field.value.split(','); field.value = parts.pop(); for (const part of parts) void add(part); }
      at = -1;
      drawOffers();
      askFolders(plain(field.value));
    });

    const close = () => {
      back.remove();
      root.removeEventListener('keydown', onKey, true);
      view.focus();
      if (changed) void tagsChanged();
    };
    // Keys stay in here (Files' own shortcuts don't see them); typing still types.
    const onKey = event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); if (!offers.hidden) { offered = []; offers.hidden = true; } else close(); return; }
      if (event.target !== field) { if (event.key === 'Enter' && event.target === done) { event.preventDefault(); close(); } return; }
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && offered.length) {
        event.preventDefault();
        // Down from the field to the first offer and on; past the last (or up from the first), the field again.
        if (event.key === 'ArrowDown') at = at + 1 >= offered.length ? -1 : at + 1;
        else at = at < 0 ? offered.length - 1 : at - 1;
        drawOffers();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (at >= 0 && offered[at]) void add(offered[at].tag);
        else if (plain(field.value)) void add(field.value);
        else close();
      }
    };
    done.addEventListener('click', close);
    back.addEventListener('pointerdown', event => { if (event.target === back) close(); });
    root.addEventListener('keydown', onKey, true);
    drawList();
    layer.append(back);
    field.focus();
  }

  /** "Tag everything inside": one tag for every file under a folder (hidden ones aside), its own name offered. */
  async function tagInside(tab, item) {
    const shown = M.displayOf(item.name);
    const offer = shown.toLowerCase().replace(/[,"]/g, ' ').replace(/\s+/g, ' ').trim();
    const answer = await dialog({
      title: 'Tag everything inside',
      text: `Every file in \u201c${shown}\u201d and the folders in it gets this tag (hidden files aside). Nothing is moved.`,
      input: { value: offer, label: 'Tag', select: offer.length },
      buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Tag them', primary: true }],
    });
    const tag = answer?.id === 'ok' ? answer.value.replace(/\s+/g, ' ').trim().toLowerCase().replace(/^#+/, '') : '';
    if (!tag) return;
    notice('Tagging\u2026');
    let done;
    try { done = await api.tagInside(pathOf(tab, item), { add: [tag] }); }
    catch (error) { notice(error.code === 'EINVAL' ? 'That can\u2019t be a tag (no commas or quotes, 64 characters at most)' : M.errorText(error.code)); return; }
    const parts = [`${M.countLabel(done.tagged, 'file', 'files')} tagged \u201c${tag}\u201d`];
    if (done.already) parts.push(`${done.already.toLocaleString()} had it already`);
    if (done.failed) parts.push(`${done.failed.toLocaleString()} couldn\u2019t be`);
    if (done.capped) parts.push('stopped at 20,000');
    notice(parts.join(' \u00b7 '));
    await tagsChanged();
  }

  // ── Opening ───────────────────────────────────────────────────────────────
  /** An installed app started (Hyprland starts it: it outlives Atmos); why not, said. */
  async function launchApp(item) {
    let result;
    try { result = await api.launchApp(item.app); } catch (error) { notice(M.errorText(error.code)); return; }
    notice(result?.ok ? `Opening ${item.name}` : result?.error || `${item.name} didn\u2019t start`);
  }
  async function openEntries(tab, items, { newTabs = false } = {}) {
    if (tab.location.kind === 'trash') { if (items[0]) void properties(tab, items[0]); return; }
    if (tab.location.kind === 'apps') { for (const item of items.slice(0, MAX_OPEN_AT_ONCE)) void launchApp(item); return; }
    // Choosing: a folder is gone into; a file opened is the one chosen (to save: its name taken).
    if (pickRequest && itemsHere(tab)) {
      const folder = items.length === 1 && M.isFolder(items[0]) ? items[0] : null;
      if (folder) { go(tab, { kind: 'folder', path: pathOf(tab, folder) }); return; }
      const files = items.filter(item => !M.isFolder(item));
      if (!files.length) return;
      if (pickRequest.kind === 'save') { pickName.value = M.displayOf(files[0].name); pickName.focus(); drawPick(); return; }
      if (pickRequest.kind === 'open' && !pickRequest.directory) void pickAccept(files);
      return;
    }
    const folders = items.filter(M.isFolder);
    const files = items.filter(item => !M.isFolder(item)).slice(0, MAX_OPEN_AT_ONCE);
    folders.forEach((item, index) => {
      const location = { kind: 'folder', path: pathOf(tab, item) };
      if (index === 0 && !newTabs && !files.length && folders.length === 1) go(tab, location);
      else openTab(location, { focus: index === 0 && !newTabs });
    });
    let viewed = false, sung = false;
    for (const item of files) {
      const route = M.openRoute(item);
      // One viewer for a batch: the first image or video, with the folder's others to step through.
      if (route === 'viewer' && (viewed || viewer)) continue;
      if (route === 'viewer') viewed = true;
      // One song at a time: the first.
      if (route === 'audio' && sung) continue;
      if (route === 'audio') sung = true;
      await openFile(tab, item, route);
    }
  }

  /**
   * Open, by where the file goes (model.js openRoute): Atmos's viewer for an
   * image or a video, a song in its row (playSong), else its app (gio open).
   * Nothing is ever run.
   */
  async function openFile(tab, item, route = M.openRoute(item)) {
    if (route === 'none') {
      notice(item.kind === 'link' ? `\u201c${M.displayOf(item.name)}\u201d is a link to something that isn\u2019t there` : `\u201c${M.displayOf(item.name)}\u201d isn\u2019t a file an app can open`);
      return;
    }
    if (route === 'viewer' && await openInViewer(tab, item)) return;
    if (route === 'audio') { await playSong(tab, item); return; }
    await openWithApp(tab, item);
  }

  /** Its type's app (gio open): what it said, a program's dialog, or the no-app dialog. Resolves whether it opened. */
  async function openWithApp(tab, item, { quietNoApp = false } = {}) {
    let result;
    try { result = await api.open(pathOf(tab, item)); } catch (error) { notice(M.errorText(error.code)); return false; }
    if (result.folder) { go(tab, { kind: 'folder', path: result.folder }); return true; }
    if (result.ok) return true;
    if (result.why === 'program' || result.why === 'script') await programDialog(tab, item, result);
    else if (result.why === 'not-a-file') notice(`\u201c${M.displayOf(item.name)}\u201d isn\u2019t a file an app can open`);
    else if (result.code === 'ENOAPP' || result.why === 'unknown') {
      // No app opens it: Files shows it if it's text (a .txt, a .md, a config), else says so.
      if (lookable(item) && await lookInside(tab, item, { quiet: true })) return true;
      if (!quietNoApp) await noAppDialog(tab, item, result.type);
      return false;
    }
    else notice(M.errorText(result.code));
    return false;
  }

  async function programDialog(tab, item, result) {
    // A Windows program, with Wine installed: it may run, but only from this button (never by opening it).
    const windows = /\.(exe|msi|bat|com)$/i.test(M.displayOf(item.name));
    const wine = windows && await api.wine?.().catch(() => false);
    const choice = await dialog({
      title: `\u201c${M.displayOf(item.name)}\u201d is ${result.why === 'program' ? (windows ? 'a Windows program' : 'a program') : 'a script'}`,
      text: wine ? 'Atmos Files never runs a program by opening it. If you trust it, run it with Wine.'
        : windows ? 'Atmos Files doesn\u2019t run programs, so nothing was started. Install Wine to run Windows programs from here.'
          : 'Atmos Files doesn\u2019t run programs or scripts, so nothing was started. If you trust it, run it from the Terminal.',
      rows: propertyRows(tab, item, result.type),
      buttons: [...(result.why === 'script' ? [{ id: 'look', label: 'Look inside' }] : []), { id: 'path', label: 'Copy its path' }, ...(wine ? [{ id: 'close', label: 'Close' }, { id: 'wine', label: 'Run with Wine', primary: true }] : [{ id: 'close', label: 'Close', primary: true }])],
    });
    if (choice === 'wine') {
      try { await api.runWithWine(pathOf(tab, item)); notice(`Starting ${madeName(item.name)} with Wine\u2026`); } catch (error) { notice(M.errorText(error.code)); }
    }
    if (choice === 'path') copyPaths([pathOf(tab, item)]);
    if (choice === 'look') await lookInside(tab, item);
  }

  // ── The text look (text.js): a text file's content in the window, to read and change ──
  const lookable = item => !M.isFolder(item) && (item.kind === 'file' || (item.kind === 'link' && item.target === 'file'))
    && !['viewer', 'audio'].includes(M.openRoute(item));
  /**
   * `item` shown as text, in the preview panel (opened for it): resolves whether something was shown or said
   * (`quiet`: not text says nothing, false). `focus`: its text takes the keys (Look inside), else the list keeps them.
   */
  async function lookInside(tab, item, { quiet = false, focus = true } = {}) {
    if (viewer) return true;
    const where = pathOf(tab, item);
    let read;
    try { read = await api.readText(where); } catch (error) {
      if (quiet && (error.code === 'ENOTTEXT' || error.code === 'ETOOBIG')) return false;
      const name = M.displayOf(item.name);
      notice(error.code === 'ENOTTEXT' ? `\u201c${name}\u201d isn\u2019t text` : error.code === 'ETOOBIG' ? `\u201c${name}\u201d is too big to show here (2 MB at most)` : M.errorText(error.code));
      return true;
    }
    const key = M.itemKey(item);
    if (tab === active && !(tab.selected.size === 1 && tab.selected.has(key))) select(tab, new Set([key]), key);
    setPreview(true);
    await preview.show(subjectOf(tab));
    if (focus) preview.focus();
    return true;
  }

  // ── The song playing (song.js): its row is its player; away from it, the status line has it ──
  const song = createSong({ api, onChange: full => { if (full) drawSong(); else tickSong(); } });
  let songKey = null; // its item's key in the tab shown, or null
  /** `item`'s song played (or paused, if it's the one playing); one Files can't play goes to its app. */
  async function playSong(tab, item, from = 0) {
    const name = M.displayOf(item.name);
    if (!await song.open(pathOf(tab, item), name, { from })) await openWithApp(tab, item);
  }
  function tickSong() {
    const now = song.now;
    preview.tick();
    view.setSong(now && songKey ? { key: songKey, playing: now.playing, at: now.at, length: now.length, bar: !preview.showsSong(now.path) } : null);
    if (now && !songKey) songTimeEl.textContent = now.length ? `${M.clockOf(now.at)} / ${M.clockOf(now.length)}` : M.clockOf(now.at);
  }
  function drawSong() {
    const now = song.now, tab = active;
    const key = !now || !tab ? null : tab.location.kind === 'search' ? M.keyOf(now.path)
      : tab.location.kind === 'folder' && M.samePath(M.parentOf(now.path), tab.location.path) ? M.keyOf(M.baseOf(now.path)) : null;
    songKey = key && tab.visible.some(item => M.itemKey(item) === key) ? key : null;
    songEl.hidden = !now || !!songKey;
    if (now) {
      songEl.querySelector('.files-away-play').innerHTML = now.playing ? UI.pause : UI.play;
      songEl.querySelector('.files-away-name').textContent = now.name;
    }
    tickSong();
  }
  songEl.querySelector('.files-away-play').addEventListener('click', () => { void song.toggle(); });
  songEl.querySelector('.files-away-stop').addEventListener('click', () => song.stop());
  songEl.querySelector('.files-away-name').addEventListener('click', () => {
    const now = song.now;
    if (now && active) go(active, { kind: 'folder', path: M.parentOf(now.path) }, { then: { select: M.keyOf(M.baseOf(now.path)) } });
  });
  /** What the viewer had open let go, the song playing kept. */
  const releaseMedia = () => api.mediaRelease(song.token ? [song.token] : []);

  /** Nothing opens this type: said in a dialog, never silently (with Open with when gio knows other apps for it). */
  async function noAppDialog(tab, item, type) {
    const found = await api.appsFor(pathOf(tab, item)).catch(() => ({ apps: [] }));
    const choice = await dialog({
      title: `No app opens \u201c${M.displayOf(item.name)}\u201d`,
      text: `Nothing on this computer is set to open ${type || 'this kind of file'}.`,
      rows: propertyRows(tab, item, type),
      buttons: [...(found.apps?.length ? [{ id: 'with', label: 'Open with\u2026' }] : []), { id: 'close', label: 'Close', primary: true }],
    });
    if (choice === 'with') await chooseApp(tab, item, found);
  }

  /**
   * Space: a quick look. An image or a video in the viewer, in the window
   * (Space or Esc closes it, the arrows step through the folder, Enter goes
   * full screen); a folder, its count and size; a song, its tags (read in
   * the sandbox); anything else, what Properties says. The same viewer and
   * tokens as Open.
   */
  let looking = false;
  async function quickLook(tab, item) {
    if (viewer || looking || !itemsHere(tab)) return;
    looking = true;
    try { await quickLookAt(tab, item); } finally { looking = false; }
  }
  async function quickLookAt(tab, item) {
    if (M.openRoute(item) === 'viewer' && M.extensionOf(item.name) !== 'svg' && await openInViewer(tab, item, { quick: true })) return;
    // A file that's text: its content, to read and change (text.js). Anything else: its properties, as before.
    if (lookable(item) && await lookInside(tab, item, { quiet: true, focus: false })) return;
    const rows = propertyRows(tab, item);
    let title = M.displayOf(item.name);
    if (M.isFolder(item)) {
      const info = await api.folderInfo(pathOf(tab, item)).catch(() => null);
      if (info) {
        rows.splice(1, 0, ['Contains', `${info.capped ? 'at least ' : ''}${M.countLabel(info.items)}${info.folders ? ` (${M.countLabel(info.folders, 'folder', 'folders')} inside, all told)` : ''}`],
          ['Size', `${info.capped ? 'at least ' : ''}${M.formatSize(info.bytes)}`]);
      }
    } else if (M.openRoute(item) === 'audio') {
      const tags = await api.audioInfo(pathOf(tab, item)).catch(() => null);
      if (tags?.title) title = tags.title;
      const extra = [['Artist', tags?.artist], ['Album', tags?.album], ['Length', Number.isFinite(tags?.duration) ? `${Math.floor(tags.duration / 60)}:${String(Math.round(tags.duration % 60)).padStart(2, '0')}` : null]].filter(([, value]) => value);
      rows.splice(1, 0, ...extra);
    }
    await dialog({ title, rows, buttons: [{ id: 'close', label: 'Close', primary: true }], quick: true });
  }

  /** The viewer at `item`, the folder's images and videos (as shown now) to step through. Resolves false to fall back to its app. */
  async function openInViewer(tab, item, { quick = false } = {}) {
    if (!itemsHere(tab)) return false;
    // What was opened, by key and where: while its media is asked for, the folder can be listed again (new objects) or left.
    const key = M.itemKey(item);
    const at = tab.location;
    let first;
    try { first = await api.media(pathOf(tab, item)); } catch (error) {
      // Its content isn't an image or a video (a name that says otherwise): its app, with Open's own checks.
      if (error.code === 'ENOTMEDIA') return false;
      notice(M.errorText(error.code));
      return true;
    }
    if (first.kind === 'audio') { releaseMedia().catch(() => {}); return false; } // a song named as a picture: its app
    const found = tabs.includes(tab) && sameLocation(tab.location, at) ? M.viewerSet(tab.visible, key) : null;
    if (!found) {
      // Renamed, removed, hidden or left meanwhile: said, never another file shown in its place. Its token let go.
      if (!viewer) releaseMedia().catch(() => {});
      notice(`\u201c${M.displayOf(item.name)}\u201d isn\u2019t shown here any more`);
      return true;
    }
    const { set, start } = found;
    const { openViewer } = await import('./viewer.js');
    viewer = openViewer({
      api: { ...api, mediaRelease: releaseMedia },
      items: set.map(entry => ({ key: M.itemKey(entry), path: pathOf(tab, entry), name: entry.name })),
      start,
      first,
      quick,
      // Back to Files: its keyboard, and the selection as it was.
      onClose: () => { viewer = null; view.focus(); },
    });
    return true;
  }

  /** Open with: the apps gio has for its type (Atmos's viewer first for an image or a video), in a menu where `at` was. */
  async function chooseApp(tab, item, found = null, at = null) {
    const path = pathOf(tab, item);
    const list = found || await api.appsFor(path).catch(error => ({ apps: [], error: error.code }));
    if (list.blocked === 'program' || list.blocked === 'script') { await programDialog(tab, item, { why: list.blocked, type: list.type }); return; }
    const rows = [];
    if (M.openRoute(item) === 'viewer') rows.push(row('Atmos Viewer', UI.eye, () => openInViewer(tab, item).then(shown => { if (!shown) notice('That isn\u2019t an image or a video Atmos can show'); })));
    if (lookable(item)) rows.push(row('Atmos Files (as text)', UI.eye, () => lookInside(tab, item)));
    for (const app of list.apps || []) {
      rows.push(row(app.default ? `${app.name} (default)` : app.name, UI.open, async () => {
        let result;
        try { result = await api.openWith(path, app.id); } catch (error) { notice(M.errorText(error.code)); return; }
        if (result.why === 'program' || result.why === 'script') await programDialog(tab, item, result);
        else if (!result.ok) notice(M.errorText(result.code));
      }));
    }
    if (!rows.length) { notice(`No app is set up for ${list.type || 'this kind of file'}`); return; }
    if (at) openMenuAt(at, rows, { className: 'files-menu', title: 'Open with' });
    else {
      const box = root.getBoundingClientRect();
      openMenu(box.left + box.width / 2 - 120, box.top + box.height / 3, rows, { className: 'files-menu', title: 'Open with' });
    }
  }

  // ── Doing ─────────────────────────────────────────────────────────────────
  const writableFolder = tab => tab.location.kind === 'folder' && tab.writable;

  function startRename(tab, key) {
    if (!writableFolder(tab) && tab.location.kind !== 'search') return;
    const index = indexOfKey(tab, key);
    if (index < 0) return;
    view.reveal(index);
    const element = view.itemElement(index);
    const nameEl = element?.querySelector('.files-name');
    if (!nameEl) return;
    renaming?.(false);
    const item = tab.visible[index];
    const text = M.displayOf(item.name);
    const field = document.createElement('input');
    field.className = 'files-rename';
    field.value = text;
    field.spellcheck = false;
    field.setAttribute('aria-label', 'New name');
    const box = nameEl.getBoundingClientRect();
    const base = root.getBoundingClientRect();
    Object.assign(field.style, { left: `${box.left - base.left - 4}px`, top: `${box.top - base.top - 3}px`, width: `${Math.max(box.width + 24, 220)}px` });
    layer.append(field);
    field.focus();
    field.setSelectionRange(0, M.stemLength(text, M.isFolder(item)));
    let finished = false;
    const finish = async commit => {
      if (finished) return;
      finished = true;
      renaming = null;
      const value = field.value.replace(/[\r\n]+/g, ' ').trim();
      field.remove();
      view.focus();
      if (!commit || !value || value === text) return;
      try {
        const now = await api.rename(pathOf(tab, item), value);
        tab.then = { select: tab.location.kind === 'search' ? M.keyOf(now) : M.keyOf(M.baseOf(now)) };
        void load(tab, { keep: true });
        notice(`Renamed to “${M.displayOf(M.baseOf(now))}”`, { label: 'Undo', run: undo });
      } catch (error) {
        notice(M.errorText(error.code));
      }
    };
    renaming = commit => void finish(commit);
    field.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); void finish(true); }
      if (event.key === 'Escape') { event.preventDefault(); void finish(false); }
    });
    field.addEventListener('blur', () => void finish(true));
  }

  async function newFolder(tab) {
    if (!writableFolder(tab)) { notice('Atmos Files can’t make a folder here'); return; }
    const name = M.newFolderName(tab.entries.map(entry => entry.name));
    try {
      const made = await api.mkdir(tab.location.path, name);
      tab.then = { select: M.keyOf(M.baseOf(made)), rename: true };
      void load(tab, { keep: true });
    } catch (error) {
      notice(M.errorText(error.code));
    }
  }

  /** An empty text file here, its name chosen to be typed over (as New folder's). */
  async function newTextFile(tab) {
    if (!writableFolder(tab)) { notice('Atmos Files can\u2019t make a file here'); return; }
    const name = M.newFileName(tab.entries.map(entry => entry.name));
    try {
      const made = await api.mkfile(tab.location.path, name);
      tab.then = { select: M.keyOf(M.baseOf(made)), rename: true };
      void load(tab, { keep: true });
    } catch (error) {
      notice(M.errorText(error.code));
    }
  }

  async function toTrash(tab) {
    const items = selectedEntries(tab);
    if (!items.length || !itemsHere(tab)) return;
    let results;
    try { results = await api.trash(items.map(item => pathOf(tab, item))); } catch (error) { notice(M.errorText(error.code)); return; }
    trashed(results, items.length === 1 ? items[0].name : null);
    if (tab.location.kind === 'search') void load(tab, { keep: true });
  }
  // What went to the Trash, said (with Undo): Delete's and a drop's.
  function trashed(results, name = null) {
    const moved = results.filter(result => result.ok).length;
    const problem = failures(results, 'moved to the Trash');
    if (problem) notice(problem, moved ? { label: 'Undo', run: undo } : null);
    else notice(moved === 1 && name !== null ? `“${M.displayOf(name)}” moved to the Trash` : `${M.countLabel(moved)} moved to the Trash`, { label: 'Undo', run: undo });
  }

  async function restore(tab) { await restoreItems(tab, selectedEntries(tab)); }
  // Back where they came from (Restore, and a drag out of the Trash).
  async function restoreItems(tab, chosen) {
    const items = chosen.filter(item => !item.damaged);
    if (!items.length) { notice('The Trash has no record of where that came from'); return; }
    let results;
    try { results = await api.restore(items.map(item => ({ trash: item.trash, name: item.name }))); } catch (error) { notice(M.errorText(error.code)); return; }
    const back = results.filter(result => result.ok).length;
    notice(failures(results, 'restored') || `${M.countLabel(back)} put back`, back ? { label: 'Undo', run: undo } : null);
    for (const each of tabs) void load(each, { keep: true });
  }

  /**
   * Deleted for good, out of the Trash (Delete permanently; Delete in the
   * Trash): always asked first, Cancel the default so Enter never deletes.
   */
  async function eraseItems(tab, chosen) {
    if (!chosen.length) return;
    const one = chosen.length === 1 ? chosen[0] : null;
    const choice = await dialog({
      title: one ? `Delete “${M.displayOf(one.name)}” permanently?` : `Delete ${M.countLabel(chosen.length)} permanently?`,
      text: 'This can’t be undone.',
      buttons: [{ id: 'cancel', label: 'Cancel', primary: true }, { id: 'erase', label: 'Delete permanently', danger: true }],
    });
    if (choice !== 'erase') return;
    let results;
    try { results = await api.erase(chosen.map(item => ({ trash: item.trash, name: item.name, id: item.id }))); } catch (error) { notice(M.errorText(error.code)); return; }
    const gone = results.filter(result => result.ok).length;
    notice(failures(results, 'deleted') || (one ? `“${M.displayOf(one.name)}” deleted permanently` : `${M.countLabel(gone)} deleted permanently`));
    for (const each of tabs) if (each.location.kind === 'trash') void load(each, { keep: true });
    void loadPlaces();
  }
  /** Everything in the Trash (yours and your drives') deleted for good, asked first. */
  async function emptyTrash() {
    let listed;
    try { listed = await api.trashList(); } catch (error) { notice(M.errorText(error.code)); return; }
    if (!listed.length) { notice('The Trash is empty'); return; }
    const choice = await dialog({
      title: `Empty the Trash?`,
      text: `${M.countLabel(listed.length)} will be deleted permanently. This can’t be undone.`,
      buttons: [{ id: 'cancel', label: 'Cancel', primary: true }, { id: 'empty', label: 'Empty Trash', danger: true }],
    });
    if (choice !== 'empty') return;
    let results;
    try { results = await api.emptyTrash(); } catch (error) { notice(M.errorText(error.code)); return; }
    const gone = results.filter(result => result.ok).length;
    notice(failures(results, 'deleted') || `Trash emptied: ${M.countLabel(gone)} deleted permanently`);
    for (const each of tabs) if (each.location.kind === 'trash') void load(each, { keep: true });
    void loadPlaces();
  }

  function copyPaths(paths) {
    api.copyText(paths.map(M.displayOf).join('\n')).then(() => notice(paths.length === 1 ? 'Path copied' : 'Paths copied'), error => notice(M.errorText(error.code)));
  }
  /** Ctrl+Shift+C: the path of what's chosen, or with nothing chosen, of the folder (as the menus' Copy path). */
  function copyChosenPaths(tab) {
    if (pathless(tab.location)) return;
    const items = selectedEntries(tab);
    if (items.length) copyPaths(items.map(item => pathOf(tab, item)));
    else if (tab.location.kind === 'folder') copyPaths([tab.location.path]);
  }
  function setClip(tab, mode) {
    const items = selectedEntries(tab);
    if (!items.length || !itemsHere(tab)) return;
    clip = { mode, paths: items.map(item => pathOf(tab, item)) };
    notice(`${M.countLabel(items.length)} to ${mode === 'cut' ? 'move' : 'copy'}: paste them where they go (Ctrl+V)`);
    render();
  }

  async function paste(tab) {
    if (!clip) return;
    if (tab.location.kind === 'search') { notice('Paste into a folder: search results aren’t one (Show in folder, or go to the folder first)'); return; }
    if (!writableFolder(tab)) { notice('Atmos Files can’t paste here'); return; }
    const { mode, paths } = clip;
    const how = mode === 'cut' ? 'move' : 'copy';
    const results = await transferInto(tab.location.path, how, () => api.plan(paths, tab.location.path, how));
    if (results && mode === 'cut' && results.every(result => result.ok || result.code === 'SKIPPED')) clip = null;
  }

  /**
   * Copy or move into the folder `where`, as `makePlan()` plans it (a paste's
   * paths, or a drop's checked id): what's in the way asked about (Replace,
   * Keep both, Skip), the progress with Cancel, the result said with Undo.
   * Paste and drag and drop both come this way. Resolves the results, or null.
   */
  async function transferInto(where, how, makePlan) {
    if (transfer) { notice('Another copy or move is still going'); return null; }
    let plan;
    try { plan = await makePlan(); } catch (error) { notice(M.errorText(error.code)); return null; }
    if (!plan.items.length) { notice('They’re here already'); return null; }
    const conflicts = plan.items.filter(item => item.conflict);
    let answers = {};
    if (conflicts.length) {
      const label = locationLabel({ kind: 'folder', path: where });
      const choice = await dialog({
        title: conflicts.length === 1 ? `“${M.displayOf(conflicts[0].name)}” is already in “${label}”` : `${M.countLabel(conflicts.length, 'thing', 'things')} of the same names are already in “${label}”`,
        text: 'Replace sends what’s there now to the Trash first; nothing is overwritten.',
        buttons: [
          { id: 'cancel', label: 'Cancel' },
          { id: 'skip', label: conflicts.length === 1 ? 'Skip' : 'Skip them' },
          { id: 'keep-both', label: 'Keep both', primary: true },
          { id: 'replace', label: conflicts.length === 1 ? 'Replace' : 'Replace them' },
        ],
      });
      if (!choice || choice === 'cancel') return null;
      answers = { all: choice };
    }
    transfer = { plan: plan.id, label: `${how === 'move' ? 'Moving' : 'Copying'} ${M.countLabel(plan.items.length)}`, done: 0, total: 0 };
    drawTransfer();
    let results;
    try {
      results = await api.paste(plan.id, answers);
    } catch (error) {
      transfer = null;
      drawTransfer();
      notice(M.errorText(error.code));
      return null;
    }
    transfer = null;
    drawTransfer();
    const done = results.filter(result => result.ok).length;
    const cancelled = results.some(result => result.code === 'ECANCELED');
    const problem = cancelled ? 'Cancelled: what was being copied went to the Trash' : failures(results, how === 'move' ? 'moved' : 'copied');
    notice(problem || `${M.countLabel(done)} ${how === 'move' ? 'moved' : 'copied'}`, done ? { label: 'Undo', run: undo } : null);
    // Every tab showing where they went (what's new chosen) or where they came from.
    const made = results.filter(result => result.ok && M.samePath(M.parentOf(result.to), where)).map(result => M.keyOf(M.baseOf(result.to)));
    for (const tab of tabs) {
      if (!itemsHere(tab)) continue;
      if (tab.location.kind === 'folder' && M.samePath(tab.location.path, where) && made.length) tab.then = { select: made[0] };
      void load(tab, { keep: true });
    }
    return results;
  }
  api.onProgress((plan, progress) => {
    if (!transfer || transfer.plan !== plan) return;
    transfer.done = Number(progress.done) || 0;
    transfer.total = Number(progress.total) || 0;
    drawTransfer();
  });
  function drawTransfer() {
    transferEl.hidden = !transfer && !tool;
    if (!transfer && tool) {
      const step = tool.count > 1 ? ` ${tool.index + 1} of ${tool.count}` : '';
      transferEl.querySelector('.files-transfer-label').textContent = `${tool.label}${step}${tool.fraction !== null ? ` \u00b7 ${Math.round(tool.fraction * 100)}%` : '\u2026'}`;
      transferEl.querySelector('i').style.width = `${tool.fraction !== null ? Math.round(100 * ((tool.index + tool.fraction) / Math.max(1, tool.count))) : 0}%`;
      return;
    }
    if (!transfer) return;
    transferEl.querySelector('.files-transfer-label').textContent = transfer.total ? `${transfer.label} · ${M.formatSize(transfer.done)} of ${M.formatSize(transfer.total)}` : transfer.label;
    transferEl.querySelector('i').style.width = `${transfer.total ? Math.round((100 * transfer.done) / transfer.total) : 0}%`;
  }
  transferEl.querySelector('.files-transfer-cancel').addEventListener('click', () => { (transfer || !tool ? api.cancel() : api.cancelTool()).catch(() => {}); });

  // ── Tools (files-tools.cjs): convert, zip, extract; one at a time, its progress in the status line ──
  let tool = null; // { label, index, count, fraction }
  api.onToolProgress?.(progress => {
    if (!tool) return;
    tool.index = Number.isInteger(progress.index) ? progress.index : 0;
    tool.fraction = Number.isFinite(progress.fraction) ? progress.fraction : null;
    drawTransfer();
  });
  /** `fn()` as the tool running now, said in the status line with Cancel: its answer, or null (said why). */
  async function runTool(label, count, fn) {
    if (tool || transfer) { notice('Wait for the one going now (or cancel it)'); return null; }
    tool = { label, index: 0, count, fraction: null };
    drawTransfer();
    try { return await fn(); } catch (error) { notice(M.errorText(error.code)); return null; } finally { tool = null; drawTransfer(); }
  }
  /** What a tool made, shown: its tab's folder listed again with it chosen. */
  function showMade(tab, made) {
    if (!made.length || tab.location.kind !== 'folder') return;
    const first = made[0];
    if (M.samePath(M.parentOf(first), tab.location.path)) tab.then = { select: M.keyOf(M.baseOf(first)) };
    void load(tab, { keep: true });
  }
  const madeName = where => `\u201c${M.displayOf(M.baseOf(where))}\u201d`;
  // What each kind of file can become (files-tools.cjs PRESETS, by id): the Convert to row, then the rest.
  const CONVERT = {
    video: [['mp4', 'MP4'], ['webm', 'WebM'], ['gif', 'GIF'], ['audio', 'MP3']],
    audio: [['mp3', 'MP3'], ['opus', 'Opus'], ['flac', 'FLAC'], ['wav', 'WAV']],
    image: [['png', 'PNG'], ['jpg', 'JPEG'], ['webp', 'WebP']],
  };
  const SAME_EXT = { mp4: ['mp4', 'm4v'], webm: ['webm'], gif: ['gif'], mp3: ['mp3'], opus: ['opus'], flac: ['flac'], wav: ['wav'], png: ['png'], jpg: ['jpg', 'jpeg'], webp: ['webp'] };
  /** The kind every one of `items` is (image, video, audio: what ffmpeg converts), or null. */
  function mediaKind(items) {
    const kinds = new Set(items.map(item => (M.isFolder(item) ? null : M.kindOf(item))));
    const [kind] = kinds;
    return kinds.size === 1 && CONVERT[kind] ? kind : null;
  }
  /** The Convert rows for `items` (one kind): a row of formats (not the one they all are), and the copies made smaller. */
  function convertRows(tab, items, at) {
    const kind = mediaKind(items);
    if (!kind || !itemsHere(tab)) return [];
    const exts = new Set(items.map(item => M.extensionOf(item.name)));
    const formats = CONVERT[kind].filter(([id]) => !(exts.size === 1 && SAME_EXT[id === 'audio' ? 'mp3' : id]?.includes([...exts][0])));
    // One row; its formats in a menu of their own (as Open with's apps), so the item menu stays short.
    return [row('Convert\u2026', UI.convert, () => setTimeout(() => openMenuAt(at, [
      ...formats.map(([id, label]) => row(id === 'audio' ? 'MP3 (its sound)' : label, UI.convert, () => convertItems(tab, items, id, label))),
      ...(kind === 'video' ? [separator, row('Make a smaller copy', UI.down, () => convertItems(tab, items, 'smaller', 'a smaller copy'))] : []),
      ...(kind === 'image' ? [separator, row('Make a half-size copy', UI.down, () => convertItems(tab, items, 'half', 'half size'))] : []),
    ], { className: 'files-menu', title: 'Convert' }), 0))];
  }
  async function convertItems(tab, items, id, label) {
    const results = await runTool(`Converting to ${label}`, items.length, () => api.convert(items.map(item => pathOf(tab, item)), id));
    if (!results) return;
    const made = results.filter(result => result.ok).map(result => result.to);
    const failed = results.filter(result => !result.ok && result.code !== 'ECANCELED');
    const parts = [];
    if (made.length) parts.push(made.length === 1 ? `Made ${madeName(made[0])}` : `Made ${M.countLabel(made.length)}`);
    if (failed.length) parts.push(`${failed.length === results.length ? '' : `${M.countLabel(failed.length)} not: `}${M.errorText(failed[0].code)}`);
    notice(parts.join(' \u00b7 ') || 'Cancelled');
    showMade(tab, made);
  }
  async function zipItems(tab, items) {
    const done = await runTool('Zipping', 1, () => api.compress(items.map(item => pathOf(tab, item))));
    if (!done) return;
    notice(`Made ${madeName(done.to)}`);
    showMade(tab, [done.to]);
  }
  async function extractItem(tab, item) {
    const done = await runTool(`Extracting ${madeName(item.name)}`, 1, () => api.extract(pathOf(tab, item)));
    if (!done) return;
    notice(`Extracted to ${madeName(done.to)}`);
    showMade(tab, [done.to]);
  }
  // Archives bsdtar reads (files-tools.cjs ARCHIVE_ENDS): Extract here.
  const ARCHIVE = /\.(zip|7z|rar|tar|tgz|txz|tbz2?|tzst|cpio|iso|xar|cab|lha|lzh|tar\.(gz|xz|bz2|zst|lz|lzma))$/i;
  const isArchive = item => !M.isFolder(item) && ARCHIVE.test(M.displayOf(item.name));

  /** Duplicate: each beside itself, as "name (2)" (a copy into its own folder). */
  async function duplicate(tab) {
    const items = selectedEntries(tab);
    if (!items.length || !writableFolder(tab)) return;
    const where = tab.location.path;
    await transferInto(where, 'copy', () => api.plan(items.map(item => pathOf(tab, item)), where, 'copy'));
  }
  /** Move to… / Copy to…: a folder chosen in Files' picker, then the same move or copy as a paste. */
  async function sendTo(tab, how) {
    const items = selectedEntries(tab);
    if (!items.length || !itemsHere(tab)) return;
    const from = tab.location.kind === 'folder' ? tab.location.path : null;
    let where;
    try {
      where = await api.chooseFolder({ title: `${how === 'move' ? 'Move' : 'Copy'} ${items.length === 1 ? madeName(items[0].name) : M.countLabel(items.length)} to\u2026`, acceptLabel: how === 'move' ? 'Move here' : 'Copy here', from: typeof from === 'string' ? from : null });
    } catch (error) { notice(M.errorText(error.code)); return; }
    if (!where) return;
    await transferInto(where, how, () => api.plan(items.map(item => pathOf(tab, item)), where, how));
  }

  async function undo() {
    let result;
    try { result = await api.undo(); } catch (error) { notice(M.errorText(error.code)); return; }
    if (result.nothing) { notice('Nothing to undo'); return; }
    notice(result.failed.length ? `Undone, except ${M.countLabel(result.failed.length, 'thing', 'things')}: ${[...new Set(result.failed.map(item => M.errorText(item.code).toLocaleLowerCase()))].join('; ')}` : 'Undone');
    for (const tab of tabs) void load(tab, { keep: true });
  }

  // ── Drag and drop ─────────────────────────────────────────────────────────
  // Onto a folder (in the view, the sidebar, a tab, the path bar), the Trash
  // or the folder shown. A move on the same drive, a copy onto another;
  // Ctrl copies, Shift moves; the pointer and the status line say which.
  // Held over a folder SPRING_MS, it opens (Esc, the drag let go, comes
  // back). The main process checks what was dropped (files-drop.cjs: Files'
  // own items by device and inode, another app's file:// URIs only), then
  // the same plan, paste and Trash as the keys run. Out of the Trash: Restore
  // only. Out to another app: the files themselves, as the system's file drag
  // (files:drag-out: a browser's upload takes them, another file manager
  // copies them), started from the main process; inside Files that same drag
  // is still Files' own (its state kept here), so a drop is a move or copy.
  const SPRING_MS = 800;
  const NATIVE_SETTLE_MS = 400; // the system's drag over: its drop (if into Files) is let in first
  let drag = null;   // Files' own drag: { tab, trash, items, paths, ids, devices, origin, sprung, dropped, native }
  let hover = null;  // { key, timer }: a folder about to spring open
  let marked = null; // the element marked as where it would go (not the view's items: the view marks those)
  const devices = new Map(); // path key -> its drive, or 'asking'

  // The drive a folder is on, once known (asked of the main process the first time).
  function deviceOf(where) {
    const key = M.keyOf(where);
    const known = devices.get(key);
    if (typeof known === 'number' || known === null) return known;
    if (known !== 'asking') {
      devices.set(key, 'asking');
      api.device(where).then(dev => devices.set(key, Number(dev)), () => devices.set(key, null));
    }
    return undefined;
  }
  const deviceOfEntry = entry => (entry.kind === 'folder' && typeof entry.id === 'string' ? Number(entry.id.split(':')[0]) : undefined);

  function dragStart(index, event) {
    const tab = active;
    const item = tab.visible[index];
    if (!item || (!itemsHere(tab) && tab.location.kind !== 'trash')) { event.preventDefault(); return; }
    const key = M.itemKey(item);
    if (!tab.selected.has(key)) select(tab, new Set([key]), key);
    const items = selectedEntries(tab);
    if (tab.location.kind === 'trash') {
      // Out of the Trash: back where they came from, nothing else (and nothing for other apps).
      drag = { tab, trash: true, items };
      event.dataTransfer.effectAllowed = 'move';
      return;
    }
    const paths = items.map(entry => pathOf(tab, entry));
    drag = {
      tab, trash: false, items, paths, ids: items.map(entry => entry.id),
      devices: new Set(items.map(entry => String(entry.id).split(':')[0])),
      origin: { tab, location: tab.location }, sprung: false, dropped: false,
    };
    event.dataTransfer.effectAllowed = 'copyMove';
    // Other apps get the files as file:// URIs, and only that.
    event.dataTransfer.setData('text/uri-list', paths.map(M.fileUri).join('\r\n'));
    // A real drag (the pointer's, not a page's own events): the page's drag (a link, to a browser) stopped, and
    // the system's file drag started instead, by the main process, from here. It answers once the drag is over
    // (a drop into Files has come first: the state is kept a moment for it). A name that isn't text: the page's.
    if (event.isTrusted && api.dragOut && paths.every(where => typeof where === 'string')) {
      event.preventDefault();
      const mine = drag;
      mine.native = true;
      api.dragOut(items.map((entry, index) => ({ path: paths[index], id: entry.id })))
        .catch(error => { if (drag === mine) notice(M.errorText(error.code)); })
        .finally(() => setTimeout(() => { if (drag === mine) dragEnd(null); }, NATIVE_SETTLE_MS));
    }
  }

  function dragEnd(event) {
    const was = drag;
    drag = null;
    endHover();
    // Let go nowhere (or Esc) after a folder sprang open: back where it started. (The system's drag says nothing
    // of where it went: not dropped in Files is taken as that.)
    const nowhere = was?.native ? !was.dropped : event?.dataTransfer?.dropEffect === 'none';
    if (was?.sprung && !was.dropped && nowhere && tabs.includes(was.origin.tab)) go(was.origin.tab, was.origin.location);
  }

  /** What a drag over `target` would do: { effect: 'copy' | 'move' | 'none', mode, text }. */
  function judge(target, event) {
    const none = text => ({ effect: 'none', mode: null, text });
    if (!target) return none('');
    if (target.kind === 'results') return none('Drop onto a folder: search results aren’t one');
    if (target.kind === 'tag') {
      if (!drag) return none('Drag files from Atmos Files onto a tag');
      if (drag.trash) return none('Restore them first');
      return { effect: 'copy', mode: 'tag', text: `Tag ${M.countLabel(drag.items.length)} \u201c${target.tag}\u201d` };
    }
    const external = !drag;
    if (external) {
      const types = [...(event.dataTransfer?.types || [])];
      if (!types.includes('text/uri-list') && !types.includes('Files')) return none('Only files can be dropped here');
    }
    const count = external ? 'them' : M.countLabel(drag.items.length);
    if (drag?.trash) {
      if (target.kind === 'trash') return none('They’re in the Trash');
      return { effect: 'move', mode: 'restore', text: `Put ${count} back where they came from` };
    }
    if (target.kind === 'trash') return { effect: 'move', mode: 'trash', text: `Move ${count} to the Trash` };
    if (target.readOnly) return none(`Atmos Files can’t put things in “${target.label}”`);
    if (drag && drag.paths.some(where => M.isInside(target.path, where))) return none('Not into itself');
    let sameDevice = null;
    if (drag) {
      const there = target.device ?? deviceOf(target.path);
      if (typeof there === 'number') sameDevice = [...drag.devices].every(dev => Number(dev) === there);
    }
    const mode = M.dropMode({ sameDevice, ctrl: event.ctrlKey, shift: event.shiftKey });
    if (drag && mode === 'move' && drag.paths.every(where => M.samePath(M.parentOf(where), target.path))) return none('They’re here already');
    if (!mode) {
      // Not known yet (another app's files: what they are is read on the drop).
      return { effect: event.shiftKey ? 'move' : 'copy', mode: null, text: `Move ${count} to “${target.label}” if on the same drive, else copy (Ctrl: copy, Shift: move)` };
    }
    return { effect: mode, mode, text: `${mode === 'move' ? 'Move' : 'Copy'} ${count} to “${target.label}” (${mode === 'move' ? 'Ctrl: copy' : 'Shift: move'})` };
  }

  function showDrop(text) {
    countEl.classList.toggle('files-drop-status', !!text);
    if (text) countEl.textContent = text; else drawCount();
  }
  function markDrop(element) {
    if (marked === element) return;
    marked?.classList.remove('files-drop-target');
    marked = element;
    marked?.classList.add('files-drop-target');
  }
  function endHover() {
    clearTimeout(hover?.timer);
    hover = null;
    markDrop(null);
    view.setDropTarget(null);
    showDrop(null);
  }
  // Held over a folder: it opens (a tab: it comes to the front).
  function spring(target) {
    const key = target?.spring ? target.key : null;
    if (hover?.key === key) return;
    clearTimeout(hover?.timer);
    hover = key ? { key, timer: setTimeout(() => {
      hover = null;
      if (drag) drag.sprung = true;
      target.spring();
    }, SPRING_MS) } : null;
  }

  /** A drag over `target` (made by targetFor…): allowed or not, said, marked, perhaps springing open. */
  function dragOver(target, event, element = null) {
    const verdict = judge(target, event);
    if (verdict.effect !== 'none') event.preventDefault();
    // The system's drag offers copy (and link) only: a move inside Files is shown as copy to it, done as a move.
    if (event.dataTransfer) event.dataTransfer.dropEffect = verdict.effect === 'move' && drag?.native ? 'copy' : verdict.effect;
    showDrop(verdict.text);
    markDrop(verdict.effect === 'none' ? null : element);
    spring(target);
  }

  async function dropOn(target, event) {
    event.preventDefault();
    const verdict = judge(target, event);
    const internal = drag;
    if (internal) internal.dropped = true;
    endHover();
    if (!target || verdict.effect === 'none') { if (verdict.text) notice(verdict.text); return; }
    if (target.kind === 'tag') {
      const results = await tagPaths(internal.paths, { add: [target.tag] });
      if (results?.some(item => item.ok)) { notice(`Tagged \u201c${target.tag}\u201d`); await tagsChanged(); }
      return;
    }
    if (internal?.trash) { await restoreItems(internal.tab, internal.items); return; }
    let what;
    if (internal) {
      what = { items: internal.paths.map((where, index) => ({ path: where, id: internal.ids[index] })) };
    } else {
      let uris = M.uriList(event.dataTransfer?.getData('text/uri-list'));
      // Another app's files as the system's file drag (no URIs to the page): their paths, from the files.
      if (!uris.length && event.dataTransfer?.files?.length && api.droppedPaths) uris = api.droppedPaths(event.dataTransfer.files).map(M.fileUri);
      if (!uris.length) { notice('Only files can be dropped here'); return; }
      what = { uris };
    }
    let checked;
    try { checked = await api.dropSources(what, target.kind === 'trash' ? null : target.path); } catch (error) { notice(M.errorText(error.code)); return; }
    if (target.kind === 'trash') {
      let results;
      try { results = await api.dropTrash(checked.id); } catch (error) { notice(M.errorText(error.code)); return; }
      trashed(results);
      for (const tab of tabs) void load(tab, { keep: true });
      return;
    }
    const how = M.dropMode({ sameDevice: checked.sameDevice, ctrl: event.ctrlKey, shift: event.shiftKey }) || 'copy';
    await transferInto(target.path, how, () => api.dropPlan(checked.id, how));
  }

  // Where a drag is: the view's item (a folder) or its background (the folder shown).
  function targetInView(index) {
    const tab = active;
    if (!tab) return null;
    const item = index >= 0 ? tab.visible[index] : null;
    if (item && M.isFolder(item) && itemsHere(tab) && !(drag && drag.items.includes(item) && drag.tab === tab)) {
      const where = pathOf(tab, item);
      return { kind: 'folder', path: where, label: M.displayOf(item.name), device: deviceOfEntry(item), key: `item:${M.keyOf(where)}`, index, spring: () => go(tab, { kind: 'folder', path: where }) };
    }
    if (item && drag && drag.items.includes(item) && drag.tab === tab && M.isFolder(item)) return { kind: 'self', label: '' };
    if (tab.location.kind === 'trash') return drag && !drag.trash ? { kind: 'trash', key: 'trash-view' } : null;
    if (tab.location.kind === 'search') return { kind: 'results' };
    if (tab.location.kind !== 'folder') return null;
    return { kind: 'folder', path: tab.location.path, label: locationLabel(tab.location), readOnly: !tab.writable && !tab.loading, key: null };
  }
  function viewDragOver(index, event) {
    const target = targetInView(index);
    if (target?.kind === 'self') { if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'; showDrop('Not onto itself'); view.setDropTarget(null); return; }
    dragOver(target, event);
    view.setDropTarget(target?.index ?? null);
  }
  function viewDrop(index, event) {
    const target = targetInView(index);
    if (target?.kind === 'self') { event.preventDefault(); endHover(); if (drag) drag.dropped = true; return; }
    void dropOn(target, event);
  }
  /** A place, a tab or a piece of the path bar as where a drag goes (its own element marked). */
  function dropZone(element, targetOf) {
    element.addEventListener('dragover', event => dragOver(targetOf(), event, element));
    element.addEventListener('dragleave', event => { if (!element.contains(event.relatedTarget)) { if (marked === element) markDrop(null); spring(null); showDrop(null); } });
    element.addEventListener('drop', event => { event.stopPropagation(); void dropOn(targetOf(), event); });
  }
  const folderTarget = (location, label, springTo) => (location.kind === 'apps' ? null
    : location.kind === 'trash'
    ? { kind: 'trash', key: 'trash', spring: springTo }
    : { kind: 'folder', path: location.path, label, key: `place:${M.keyOf(location.path)}`, spring: springTo });
  // A drop anywhere else in the window does nothing (never the page opening a file).
  document.addEventListener('dragover', event => { if (!event.defaultPrevented && event.dataTransfer) event.dataTransfer.dropEffect = 'none'; });
  document.addEventListener('drop', event => event.preventDefault());
  window.addEventListener('keydown', event => { if (event.key === 'Escape' && hover) endHover(); }, true);

  async function bookmark(where) {
    try { await api.bookmark(where); await loadPlaces(); notice('Added to Places'); } catch (error) { notice(M.errorText(error.code)); }
  }

  // ── Menus ─────────────────────────────────────────────────────────────────
  // Atmos's menus size an icon by its class (context-menu.css .ctx-ico): without it, an SVG drew at full size.
  const menuIcon = svg => (svg ? svg.replace('<svg ', '<svg class="ctx-ico" ') : '');
  const row = (label, icon, run, extra = {}) => ({ label, icon: menuIcon(icon), run, ...extra });
  const separator = { type: 'separator' };
  async function itemMenu(index, event) {
    const tab = active;
    if (index < 0) { backgroundMenu(event); return; }
    const key = M.itemKey(tab.visible[index]);
    if (!tab.selected.has(key)) select(tab, new Set([key]), key);
    const items = selectedEntries(tab);
    const one = items.length === 1 ? items[0] : null;
    let rows;
    if (tab.location.kind === 'apps') {
      // One app: Open, Show launcher file, Properties. Several: Open them.
      const info = one ? await api.appInfo(one.app).catch(() => null) : null;
      rows = [
        row(items.length === 1 ? 'Open' : `Open ${M.countLabel(items.length)}`, UI.open, () => openEntries(tab, items)),
        ...(info?.file ? [separator, row('Show launcher file', UI.showFolder, () => go(tab, { kind: 'folder', path: M.parentOf(info.file) }, { then: { select: M.keyOf(info.file.slice(info.file.lastIndexOf('/') + 1)) } }))] : []),
        ...(info ? [row('Properties', UI.info, () => appProperties(info))] : []),
      ];
    } else if (tab.location.kind === 'trash') {
      rows = [
        row(items.length === 1 ? 'Restore' : `Restore ${M.countLabel(items.length)}`, UI.restore, () => restore(tab)),
        row('Delete permanently\u2026', UI.trash, () => eraseItems(tab, items), { tone: 'danger' }),
        ...(one ? [separator, row('Properties', UI.info, () => properties(tab, one))] : []),
      ];
    } else {
      const folder = one && M.isFolder(one);
      const changeable = tab.writable || tab.location.kind === 'search';
      // The everyday edits as one row of icons at the top (as Windows 11's), then what to do with it.
      const quick = [
        { id: 'cut', label: 'Cut', icon: UI.cut, run: () => setClip(tab, 'cut') },
        { id: 'copy', label: 'Copy', icon: UI.copy, run: () => setClip(tab, 'copy') },
        ...(writableFolder(tab) ? [{ id: 'duplicate', label: 'Duplicate', icon: UI.duplicate, run: () => duplicate(tab) }] : []),
        ...(one && changeable ? [{ id: 'rename', label: 'Rename', icon: UI.rename, run: () => startRename(tab, M.itemKey(one)) }] : []),
        ...(changeable ? [{ id: 'trash', label: 'Move to Trash', icon: UI.trash, run: () => toTrash(tab) }] : []),
      ];
      rows = [
        { type: 'buttons', id: 'files-quick', buttons: quick },
        separator,
        row('Open', UI.open, () => openEntries(tab, items)),
        ...(one && tab.location.kind === 'search' ? [row('Show in folder', UI.showFolder, () => showInFolder(tab, one))] : []),
        ...(folder ? [row('Open in new tab', UI.tab, () => openEntries(tab, items, { newTabs: true }))] : []),
        ...(one && !folder && M.openRoute(one) !== 'none' ? [row('Open with\u2026', UI.open, () => chooseApp(tab, one, null, event))] : []),
        ...(one && M.canBeWallpaper(one) ? [row('Set as Wallpaper', UI.pictures, () => setWallpaper(tab, one))] : []),
        separator,
        ...convertRows(tab, items, event),
        ...(one && isArchive(one) && writableFolder(tab) ? [row('Extract here', UI.archive, () => extractItem(tab, one))] : []),
        ...(tab.location.kind === 'folder' && writableFolder(tab) && !(one && isArchive(one)) ? [row('Compress to ZIP', UI.archive, () => zipItems(tab, items))] : []),
        ...(changeable ? [row('Move to\u2026', UI.showFolder, () => sendTo(tab, 'move'))] : []),
        row('Copy to\u2026', UI.showFolder, () => sendTo(tab, 'copy')),
        separator,
        ...(folder ? [row('Add to Places', UI.bookmark, () => bookmark(pathOf(tab, one)))] : []),
        ...(folder ? [row('Tag everything inside\u2026', UI.tag, () => tagInside(tab, one))] : []),
        row('Tags\u2026', UI.tag, () => editTags(tab, items)),
        row(items.length === 1 ? 'Copy path' : 'Copy paths', UI.copy, () => copyPaths(items.map(item => pathOf(tab, item)))),
        ...(one ? [row('Properties', UI.info, () => properties(tab, one))] : []),
      ];
    }
    openMenuAt(event, rows, { className: 'files-menu' });
  }
  /** An app's Properties: what it is, what it runs, where its launcher is. */
  function appProperties(info) {
    return dialog({
      title: info.name,
      rows: [['Kind', info.generic || 'Application'], ['Runs', info.exec], ['Steam game', info.steam ? `App ${info.steam}` : null], ['Launcher', info.file]].filter(([, value]) => value),
      buttons: [{ id: 'close', label: 'Close', primary: true }],
    });
  }
  /** The image or video as Atmos's wallpaper (the main process checks it, and Atmos's page shows it). */
  async function setWallpaper(tab, item) {
    try { await api.wallpaper(pathOf(tab, item)); notice('Set as the wallpaper'); } catch (error) { notice(M.errorText(error.code)); }
  }
  /** A search result in its folder, chosen there. */
  function showInFolder(tab, item) {
    go(tab, { kind: 'folder', path: M.parentOf(item.path) }, { then: { select: M.keyOf(item.name) } });
  }
  function backgroundMenu(event) {
    const tab = active;
    if (tab.location.kind === 'search') {
      openMenuAt(event, [
        { type: 'toggle', label: 'Show hidden files', checked: prefs.hidden, run: on => setHidden(on), closeOnChange: true },
        row('Search again', UI.refresh, () => load(tab, { keep: true })),
      ], { className: 'files-menu' });
      return;
    }
    if (tab.location.kind === 'apps') {
      openMenuAt(event, [row('Refresh', UI.refresh, () => load(tab, { keep: true }))], { className: 'files-menu' });
      return;
    }
    if (tab.location.kind === 'trash') {
      openMenuAt(event, [
        ...(tab.entries.length ? [row('Empty Trash\u2026', UI.trash, () => emptyTrash(), { tone: 'danger' }), separator] : []),
        row('Refresh', UI.refresh, () => load(tab, { keep: true })),
      ], { className: 'files-menu' });
      return;
    }
    openMenuAt(event, [
      ...(tab.writable ? [row('New folder', UI.newFolder, () => newFolder(tab)), row('New file', UI.newFile, () => newTextFile(tab))] : []),
      ...(clip && tab.writable ? [row(`Paste ${M.countLabel(clip.paths.length)}`, UI.paste, () => paste(tab))] : []),
      ...(tab.writable || clip ? [separator] : []),
      { type: 'toggle', label: 'Show hidden files', checked: prefs.hidden, run: on => setHidden(on), closeOnChange: true },
      row('Add to Places', UI.bookmark, () => bookmark(tab.location.path)),
      row('Copy path', UI.copy, () => copyPaths([tab.location.path])),
      row('Refresh', UI.refresh, () => load(tab, { keep: true })),
    ], { className: 'files-menu' });
  }
  function moreMenu(event) {
    openMenuAt(event, [
      ...(writableFolder(active) ? [row('New file', UI.newFile, () => newTextFile(active))] : []),
      row('Undo', UI.undo, () => undo()),
      separator,
      { type: 'toggle', label: 'Show hidden files', checked: prefs.hidden, run: on => setHidden(on), closeOnChange: true },
      ...indexRows(),
    ], { className: 'files-menu' });
  }
  /**
   * "Index my files" and its options (10 Dec 2026: out of Settings, here where its search and its status line are):
   * the options only while it's on. Not in the file chooser.
   */
  function indexRows() {
    if (pickRequest || !api.setIndex || !indexState) return [];
    const on = !!indexState.on;
    return [
      separator,
      { type: 'heading', label: 'File index' },
      { type: 'toggle', label: 'Index my files', checked: on, run: value => changeIndex({ on: value }), closeOnChange: true },
      ...(on ? [
        { type: 'toggle', label: 'Fast name search', checked: !!indexState.fts, run: value => changeIndex({ fts: value }), closeOnChange: true },
        { type: 'toggle', label: 'Include hidden folders', checked: !!indexState.hidden, run: value => changeIndex({ hidden: value }), closeOnChange: true },
        { type: 'toggle', label: 'Include code projects', checked: !!indexState.includeRepos, run: value => changeIndex({ includeRepos: value }), closeOnChange: true },
      ] : []),
    ];
  }
  async function changeIndex(change) {
    let status;
    try { status = await api.setIndex(change); } catch (error) { notice(M.errorText(error.code)); return; }
    if (!status) return;
    if (status.error) notice(status.error === 'EINVAL' ? 'Switch Atmos Files on first (Settings \u2192 Files)' : 'The file index didn\u2019t change: try again');
    else if (change.on === true) notice('Indexing your files\u2026');
    else if (change.on === false) notice('File index off and deleted');
    gotIndex(status);
  }
  function placeMenu(place, event) {
    if (place.id === 'offer') { openMenuAt(event, [row('Mount', UI.drive, () => mountDrive(place))], { className: 'files-menu' }); return; }
    const rows = [
      row('Open', UI.open, () => go(active, place.location)),
      row('Open in new tab', UI.tab, () => openTab(place.location)),
    ];
    if (place.location.kind === 'trash' && !pickRequest) rows.push(separator, row('Empty Trash\u2026', UI.trash, () => emptyTrash(), { tone: 'danger' }));
    if (place.id === 'drive') rows.push(separator, ...(place.removable ? [row('Eject', UI.eject, () => ejectDrive(place))] : []), row('Unmount', UI.eject, () => unmountDrive(place)));
    if (place.bookmark) {
      const move = step => async () => { try { await api.moveBookmark(place.bookmark.path, step); await loadPlaces(); } catch (error) { notice(M.errorText(error.code)); } };
      rows.push(separator,
        row('Rename\u2026', UI.rename, async () => {
          const answer = await dialog({ title: 'Rename place', input: { value: place.label, label: 'Name' }, buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Rename', primary: true }] });
          if (answer?.id !== 'ok') return;
          try { await api.renameBookmark(place.bookmark.path, answer.value.trim()); await loadPlaces(); } catch (error) { notice(M.errorText(error.code)); }
        }),
        ...(place.first ? [] : [row('Move up', UI.up, move(-1))]),
        ...(place.last ? [] : [row('Move down', UI.down, move(1))]),
        row('Remove from Places', UI.close, async () => {
          try { await api.unbookmark(place.bookmark.path); await loadPlaces(); } catch (error) { notice(M.errorText(error.code)); }
        }));
    }
    openMenuAt(event, rows, { className: 'files-menu' });
  }

  // ── The path typed ────────────────────────────────────────────────────────
  function editPath() {
    const tab = active;
    pathInput.hidden = false;
    crumbs.hidden = true;
    pathInput.value = pathless(tab.location) ? '' : M.displayOf(tab.location.path);
    pathInput.focus();
    pathInput.select();
  }
  function endPathEdit() { pathInput.hidden = true; crumbs.hidden = false; }
  pathInput.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') { event.preventDefault(); endPathEdit(); view.focus(); }
    if (event.key === 'Enter') {
      event.preventDefault();
      const typedText = pathInput.value.trim();
      let typedPath = typedText;
      if (typedText === '~') typedPath = homePath();
      else if (typedText.startsWith('~/')) typedPath = M.joinPath(homePath(), typedText.slice(2).replace(/\/+$/, '')) ;
      else if (!typedText.startsWith('/')) { notice('Type a path from / or ~'); return; }
      if (typeof typedPath === 'string' && typedPath.length > 1) typedPath = typedPath.replace(/\/+$/, '') || '/';
      endPathEdit();
      go(active, { kind: 'folder', path: typedPath });
      view.focus();
    }
  });
  pathInput.addEventListener('blur', endPathEdit);
  $('.files-pathbar').addEventListener('click', event => { if (event.target === crumbs || event.target.classList.contains('files-pathbar')) editPath(); });

  // ── The filter ────────────────────────────────────────────────────────────
  search.addEventListener('input', () => {
    const tab = active;
    // The index on: everything in your home by name, as you type (the newest asked only).
    if (indexOn && tab.location.kind !== 'trash') {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => fastSearch(tab, search.value), FAST_DEBOUNCE_MS);
      return;
    }
    if (tab.subfolders || tab.location.kind === 'search') {
      // Searched after a pause in typing; typing again ends the search running.
      clearTimeout(searchTimer);
      if (tab.search && !tab.search.done) stopSearch(tab);
      searchTimer = setTimeout(() => searchFor(tab, search.value), SEARCH_DEBOUNCE_MS);
      return;
    }
    tab.filter = search.value;
    update(tab, { resetScroll: true });
  });
  for (const select of [searchType, searchWithin]) {
    select.addEventListener('change', () => {
      const tab = active;
      if (tab.location.kind === 'search') searchFor(tab, tab.location.query, { type: searchType.value || null, within: searchWithin.value || null });
      else if (search.value.trim()) searchFor(tab, search.value, { type: searchType.value || null, within: searchWithin.value || null });
    });
  }
  search.addEventListener('keydown', event => {
    event.stopPropagation();
    // Fast search's results: Enter opens the first (or the one chosen), Ctrl+Enter shows it in its folder.
    if (event.key === 'Enter' && active.location.fast && !active.loading) {
      event.preventDefault();
      clearTimeout(searchTimer);
      const item = selectedEntries(active)[0] || active.visible[0];
      if (!item) return;
      if (event.ctrlKey || event.metaKey) showInFolder(active, item); else void openEntries(active, [item]);
      return;
    }
    if (event.key === 'F' && (event.ctrlKey || event.metaKey) && event.shiftKey) { event.preventDefault(); setSubfolders(!(active.subfolders || active.location.kind === 'search')); return; }
    // Hidden files on or off from the box too (a search runs again with them).
    if ((event.key === 'h' || event.key === 'H') && (event.ctrlKey || event.metaKey) && !event.shiftKey) { event.preventDefault(); setHidden(!prefs.hidden); return; }
    if (event.key === 'Escape' && active.search && !active.search.done) { event.preventDefault(); cancelSearch(active); return; }
    if (event.key === 'Escape') { search.value = ''; active.filter = ''; if (active.location.kind === 'search') go(active, { kind: 'folder', path: active.location.back || active.location.path }, { push: false }); else update(active); view.focus(); }
    if (event.key === 'Enter' || event.key === 'ArrowDown') { event.preventDefault(); view.focus(); if (active.visible.length && !active.selected.size) moveFocus('Home', event); }
  });

  // ── The toolbar ───────────────────────────────────────────────────────────
  root.querySelector('.files-toolbar').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.act === 'back') back(active);
    else if (button.dataset.act === 'forward') forward(active);
    else if (button.dataset.act === 'up') up(active);
    else if (button.dataset.act === 'more') moreMenu(event);
    else if (button.dataset.act === 'preview') setPreview(!preview.open);
    else if (button.dataset.act === 'new-folder') void newFolder(active);
    else if (button.dataset.act === 'cut') setClip(active, 'cut');
    else if (button.dataset.act === 'copy') setClip(active, 'copy');
    else if (button.dataset.act === 'paste') void paste(active);
    else if (button.dataset.act === 'rename') { const one = selectedEntries(active); if (one.length === 1) startRename(active, M.itemKey(one[0])); }
    else if (button.dataset.act === 'delete') void (active.location.kind === 'trash' ? eraseItems(active, selectedEntries(active)) : toTrash(active));
    else if (button.dataset.act === 'subfolders') setSubfolders(!(active.subfolders || active.location.kind === 'search'));
  });
  // The mouse's own back and forward buttons.
  root.addEventListener('mouseup', event => {
    if (event.button === 3) { event.preventDefault(); back(active); }
    if (event.button === 4) { event.preventDefault(); forward(active); }
  });

  // ── Keys ──────────────────────────────────────────────────────────────────
  root.addEventListener('keydown', event => {
    if (!active || event.defaultPrevented) return;
    const tab = active;
    const ctrl = event.ctrlKey || event.metaKey;
    const key = event.key;
    const run = action => { event.preventDefault(); action(); };
    if (event.target.closest?.('input, textarea')) return;
    if (event.altKey && !ctrl) {
      if (key === 'ArrowLeft') return run(() => back(tab));
      if (key === 'ArrowRight') return run(() => forward(tab));
      if (key === 'ArrowUp') return run(() => up(tab));
      if (key === 'Home') return run(() => go(tab, { kind: 'folder', path: homePath() }));
      if (key === 'Enter') { const one = selectedEntries(tab)[0]; if (one && tab.location.kind !== 'apps') run(() => properties(tab, one)); return; }
      if (key === 'd' || key === 'D') return run(editPath);
      if (key === 'p' || key === 'P') return run(() => setPreview(!preview.open));
      if ((key === 't' || key === 'T') && itemsHere(tab)) { const items = selectedEntries(tab); if (items.length) run(() => editTags(tab, items)); return; }
      return;
    }
    if (ctrl) {
      const lower = key.toLowerCase();
      if (lower === 'l') return run(editPath);
      if (lower === 'f' && event.shiftKey) return run(() => setSubfolders(!(tab.subfolders || tab.location.kind === 'search')));
      if (lower === 'f') return run(() => search.focus());
      if (lower === 'a') return run(() => select(tab, new Set(tab.visible.map(item => M.itemKey(item))), tab.focus));
      if (lower === 'c' && event.shiftKey) return run(() => copyChosenPaths(tab));
      if (lower === 'c') return run(() => setClip(tab, 'copy'));
      if (lower === 'x') return run(() => setClip(tab, 'cut'));
      if (lower === 'v') return run(() => paste(tab));
      if (lower === 'z' && !event.shiftKey) return run(undo);
      if (lower === 'n' && event.shiftKey) return run(() => newFolder(tab));
      if (lower === 'h') return run(() => setHidden(!prefs.hidden));
      if (lower === 't') return run(() => openTab(tab.location));
      if (lower === 'w') return run(() => closeTab(tab));
      if (lower === 'd' && tab.location.kind === 'folder') return run(() => bookmark(tab.location.path));
      // Ctrl+Enter on a search's result: Show in folder.
      if (key === 'Enter' && tab.location.kind === 'search') return run(() => { const one = selectedEntries(tab)[0]; if (one) showInFolder(tab, one); });
      if (key === 'Tab' || key === 'PageDown' || key === 'PageUp') {
        const step = key === 'PageUp' || (key === 'Tab' && event.shiftKey) ? -1 : 1;
        return run(() => activate(tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]));
      }
      if (key === ' ') return run(() => { if (!tab.focus) return; const keys = new Set(tab.selected); if (keys.has(tab.focus)) keys.delete(tab.focus); else keys.add(tab.focus); select(tab, keys, tab.focus, tab.anchor); });
    }
    if (['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageDown', 'PageUp'].includes(key)) return run(() => moveFocus(key, event));
    if (key === 'Enter') {
      const items = selectedEntries(tab);
      if (items.length) run(() => openEntries(tab, items, { newTabs: event.shiftKey }));
      return;
    }
    if (key === 'Backspace') return run(() => back(tab));
    if (key === 'F2') { const one = selectedEntries(tab); if (one.length === 1) run(() => startRename(tab, M.itemKey(one[0]))); return; }
    if (key === 'F5') return run(() => load(tab, { keep: true }));
    if (key === 'Delete') return run(() => (tab.location.kind === 'trash' ? eraseItems(tab, selectedEntries(tab)) : toTrash(tab)));
    if (key === 'Escape') {
      if (tab.search && !tab.search.done) { run(() => cancelSearch(tab)); return; }
      if (tab.selected.size) run(() => select(tab, new Set(), tab.focus));
      // Choosing, with nothing else to let go: Esc cancels, as a file dialog's does.
      else if (pickRequest) run(() => pickCancel());
      return;
    }
    // Space: a quick look at the focused item (typing a name's start, a space belongs to it).
    if (key === ' ' && !ctrl && !event.altKey && !event.shiftKey && !(typed && Date.now() - typedAt < TYPE_AHEAD_MS)) {
      const item = tab.visible[indexOfKey(tab, tab.focus)] || selectedEntries(tab)[0];
      if (item) return run(() => quickLook(tab, item));
      return;
    }
    if (key.length === 1 && !ctrl && !event.altKey && (key !== ' ' || typed)) return run(() => typeToFind(key));
  });

  // ── Folders asked for from outside (rev/files <path>) ──────────────────────
  async function takePending() {
    let pending = [];
    try { pending = await api.takePending(); } catch { return; }
    for (const asked of pending) {
      // A folder, or { path, select }: a folder with an item in it to choose ("Show in folder" from elsewhere in Atmos).
      const where = asked && typeof asked === 'object' && 'path' in asked ? asked.path : asked;
      const then = asked && typeof asked === 'object' && asked.select ? { select: M.keyOf(asked.select) } : null;
      const location = { kind: 'folder', path: where };
      // The window's first tab, still where it started and untouched: it goes there instead.
      if (tabs.length === 1 && !active.back.length && !active.forward.length && active.untouched) { active.untouched = false; go(active, location, { push: false, then }); }
      else openTab(location, { then });
    }
  }
  api.onPending(() => { if (!pickRequest) void takePending(); });

  // ── The file index's state (files-index.cjs): its first build, a pause in live updates ──
  const indexEl = $('.files-index');
  function showIndex(status) {
    const line = M.indexLine(status);
    indexEl.hidden = !line;
    indexEl.textContent = line?.text || '';
    indexEl.title = line?.title || '';
  }
  // Fast search is the search box's while the index is on and built (files-index.cjs).
  const setIndexOn = status => {
    const on = !!status?.on && !!status?.stats;
    if (on === indexOn) return;
    indexOn = on;
    drawSearchBar(); void loadTags(); drawSidebar();
  };
  // What it says last (its switch and options for the ⋯ menu: indexRows).
  let indexState = null;
  function gotIndex(status) {
    if (!status || typeof status !== 'object') return;
    indexState = status;
    showIndex(status);
    setIndexOn(status);
  }
  api.onIndexProgress?.(gotIndex);
  void api.indexStatus?.().then(gotIndex, () => {});

  // ── Choosing, as the file chooser (`pick`) ─────────────────────────────────
  const pickbar = $('.files-pickbar');
  const pickName = pickbar?.querySelector('.files-pick-name input') || null;
  const pickFilter = pickbar?.querySelector('.files-pick-filter') || null;
  const pickChosen = pickbar?.querySelector('.files-pick-chosen') || null;
  const pickAcceptButton = pickbar?.querySelector('.files-pick-accept') || null;
  const pickAskerEl = pickbar?.querySelector('.files-pick-asker') || null;
  // Its first moments, as it's shown and each time it's shown again, take no keys or clicks:
  // an app can't time its request to land under your typing (model.js quietTime).
  const pickQuiet = M.quietTime();
  if (pick) {
    const ignore = event => { if (pickQuiet.holds()) { event.preventDefault(); event.stopImmediatePropagation(); } };
    for (const type of M.PICK_QUIET_EVENTS) window.addEventListener(type, ignore, true);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pickQuiet.begin(); });
    pickQuiet.begin();
  }
  /** What Open / Save would take now: its button on or off, and what it would take said beside it. */
  function drawPick() {
    if (!pickRequest || !active) return;
    const tab = active;
    const chosen = selectedEntries(tab);
    let ready = false, said = '';
    if (pickRequest.kind === 'open' && pickRequest.directory) {
      const one = chosen.length === 1 && M.isFolder(chosen[0]) ? chosen[0] : null;
      ready = !!one || tab.location.kind === 'folder';
      said = one ? M.displayOf(one.name) : tab.location.kind === 'folder' ? `This folder: ${locationLabel(tab.location)}` : '';
    } else if (pickRequest.kind === 'open') {
      const files = chosen.filter(item => !M.isFolder(item));
      ready = files.length > 0 && (pickRequest.multiple || files.length === 1);
      said = files.length > 1 ? `${files.length} files` : files.length ? M.displayOf(files[0].name) : '';
    } else {
      ready = tab.location.kind === 'folder' && tab.writable !== false && (pickRequest.kind === 'save-files' || !!pickName.value.trim());
      said = tab.location.kind === 'folder' ? `In ${locationLabel(tab.location)}` : 'Choose a folder to save in';
    }
    pickAcceptButton.disabled = !ready;
    pickChosen.textContent = said;
  }
  /** A name already in this folder (to save over: asked first). */
  const nameHere = (tab, name) => tab.entries.find(entry => M.displayOf(entry.name) === name) || null;
  async function pickAccept(files = null) {
    const tab = active;
    if (!pickRequest || !tab) return;
    let chosen;
    if (pickRequest.kind === 'open' && pickRequest.directory) {
      const one = selectedEntries(tab).filter(M.isFolder);
      const where = one.length === 1 ? pathOf(tab, one[0]) : tab.location.kind === 'folder' ? tab.location.path : null;
      if (!where) return;
      chosen = { paths: [where] };
    } else if (pickRequest.kind === 'open') {
      const list = (files || selectedEntries(tab)).filter(item => !M.isFolder(item));
      if (!list.length) return;
      chosen = { paths: (pickRequest.multiple ? list : list.slice(0, 1)).map(item => pathOf(tab, item)) };
    } else {
      if (tab.location.kind !== 'folder') { notice('Choose a folder to save in'); return; }
      const names = pickRequest.kind === 'save' ? [pickName.value.trim()] : pickRequest.files;
      if (!names[0]) { pickName.focus(); return; }
      const here = names.map(name => nameHere(tab, name)).filter(Boolean);
      // A folder of that name: gone into, as a file dialog does.
      if (pickRequest.kind === 'save' && here[0] && M.isFolder(here[0])) { go(tab, { kind: 'folder', path: pathOf(tab, here[0]) }); return; }
      if (here.length) {
        const choice = await dialog({
          title: here.length === 1 ? `Replace \u201c${M.displayOf(here[0].name)}\u201d?` : `Replace ${here.length} files?`,
          text: here.length === 1 ? 'Something of that name is already here; saving replaces it.' : 'Files of those names are already here; saving replaces them.',
          buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'replace', label: 'Replace', primary: true }],
        });
        if (choice !== 'replace') return;
      }
      chosen = { folder: tab.location.path, name: pickRequest.kind === 'save' ? names[0] : null };
    }
    chosen.filter = pickFilterIndex;
    // Where it was chosen from: where the chooser opens next time.
    if (tab.location.kind === 'folder') remember(tab);
    await keepRemembered();
    // For this request (its nonce): never another's the window is shown again for.
    try { await api.pickAnswer(pickRequest.nonce, chosen); } catch (error) { notice(M.errorText(error.code)); }
  }
  function pickCancel() { void api.pickAnswer(pickRequest?.nonce, null).catch(() => closeWindow()); }
  async function startPick() {
    try { pickRequest = await api.pickRequest(); } catch { pickRequest = null; }
    // Opened with nothing asked (left over, or asked already): nothing to choose.
    if (!pickRequest) { closeWindow(); return false; }
    onTitle(pickRequest.title, { whole: true });
    // Who asks, from the portal's app id: the title above is the app's own words.
    pickAskerEl.textContent = M.pickAsker(pickRequest);
    pickAskerEl.title = pickAskerEl.textContent;
    pickAcceptButton.textContent = pickRequest.acceptLabel;
    pickQuiet.begin();
    if (pickRequest.kind === 'save') {
      pickName.closest('label').hidden = false;
      pickName.value = pickRequest.currentName || '';
      pickName.addEventListener('input', drawPick);
      pickName.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); void pickAccept(); } else if (event.key === 'Escape') { event.preventDefault(); pickCancel(); } });
    }
    if (pickRequest.filters.length && !pickRequest.directory) {
      pickFilter.hidden = false;
      pickFilter.replaceChildren(...pickRequest.filters.map((filter, index) => new Option(filter.name, String(index))));
      // Each filter's test made once, the first time it's chosen, with the answers it has kept.
      const filterTests = [];
      const choose = index => {
        pickFilterIndex = index;
        pickShowsName = filterTests[index] ??= M.globTest(pickRequest.filters[index]?.globs);
        pickFilter.value = String(index);
        for (const tab of tabs) update(tab);
      };
      pickFilter.addEventListener('change', () => choose(Number(pickFilter.value)));
      choose(pickRequest.currentFilter ?? 0);
    }
    pickbar.querySelector('.files-pick-cancel').addEventListener('click', pickCancel);
    pickAcceptButton.addEventListener('click', () => { void pickAccept(); });
    return true;
  }

  // ── Start ─────────────────────────────────────────────────────────────────
  async function start() {
    try { prefs = { ...prefs, ...await api.prefs() }; } catch { /* the defaults */ }
    if (prefs.list) { view.setRowSize(prefs.list.row); view.setColumnWidths(prefs.list.columns); }
    if (pick && !await startPick()) return;
    if (!pick && prefs.preview) {
      $('.files-body').style.setProperty('--files-preview-width', `${prefs.preview.width || 380}px`);
      if (prefs.preview.on) setPreview(true);
    }
    await loadPlaces();
    // Where you last were (home the first time, or if it's gone). The file chooser where the app asks,
    // unless that's just your home (where apps start when they've nothing better: Atmos's own wallpaper
    // picker, a page's file input): where you last were, there too.
    const last = typeof prefs.last === 'string' && prefs.last.startsWith('/') ? prefs.last : null;
    rememberedPath = last;
    keptPath = last;
    const asked = pickRequest?.currentFolder && !M.samePath(pickRequest.currentFolder, homePath()) ? pickRequest.currentFolder : null;
    const first = openTab({ kind: 'folder', path: asked || last || homePath() });
    if (first) { first.untouched = true; first.fromLast = !!last && !asked; }
    root.addEventListener('pointerdown', () => { if (active) active.untouched = false; }, { once: true });
    // Choosing: no folders asked for elsewhere (they're Files' own window's); the name to save as has the keyboard.
    if (pickRequest) { if (pickRequest.kind === 'save') { pickName.focus(); pickName.setSelectionRange(0, pickName.value.lastIndexOf('.') > 0 ? pickName.value.lastIndexOf('.') : pickName.value.length); } else view.focus(); return; }
    await takePending();
  }
  void start();

  return {
    element: root,
    /** A folder in a new tab (rev/files <path> in Atmos's one window). */
    open(where) { if (where) openTab({ kind: 'folder', path: where }); },
    focus: () => view.focus(),
    refreshPlaces: loadPlaces,
  };
}

