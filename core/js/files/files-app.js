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
 *   Seeing     each folder in sections by what's in it (folders, albums,
 *              pictures and videos, songs, the rest); Ctrl+1 Details (one
 *              list with columns) on and off; Ctrl+= / Ctrl+- (or Ctrl and
 *              the wheel) larger and smaller; Ctrl+H hidden files; Ctrl+F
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
import { UI, placeIcon } from './icons.js';
import { createView, ZOOMS } from './view.js';
import { openMenuAt, openMenu, closeOpenMenu } from '../core/context-menu.js';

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
        <label class="files-search">${UI.search}<input type="search" placeholder="Filter this folder" spellcheck="false" aria-label="Filter this folder"></label>
        <button type="button" class="files-tool files-subfolders" data-act="subfolders" title="Search subfolders (Ctrl+Shift+F)" aria-label="Search subfolders" aria-pressed="false">${UI.subfolders}</button>
        <div class="files-search-filters" hidden>
          <select class="files-search-type" aria-label="Kind of file">${M.SEARCH_TYPES.map(([value, label]) => `<option value="${value ?? ''}">${label}</option>`).join('')}</select>
          <select class="files-search-within" aria-label="Modified">${M.SEARCH_WITHIN.map(([value, label]) => `<option value="${value ?? ''}">${label}</option>`).join('')}</select>
        </div>
        <label class="files-zoom" title="Size (Ctrl+= and Ctrl+-, or Ctrl and the wheel)">${UI.zoomSmall}<input type="range" min="0" max="4" step="1" aria-label="Size">${UI.zoomLarge}</label>
        <button type="button" class="files-tool files-details" data-act="details" title="Details (Ctrl+1)" aria-label="Details" aria-pressed="false">${UI.list}</button>
        <button type="button" class="files-tool" data-act="more" title="More" aria-label="More">${UI.more}</button>
      </div>
      <div class="files-body"></div>
      ${pick ? '' : `<div class="files-player" hidden>
        <button type="button" class="files-player-cover" title="Queue" aria-label="Queue"></button>
        <div class="files-player-text"><span class="files-player-title"></span><span class="files-player-artist"></span></div>
        <div class="files-player-controls">
          <button type="button" class="files-tool" data-player="previous" title="Previous" aria-label="Previous">${UI.previous}</button>
          <button type="button" class="files-tool files-player-toggle" data-player="toggle" title="Play" aria-label="Play">${UI.play}</button>
          <button type="button" class="files-tool" data-player="next" title="Next" aria-label="Next">${UI.nextSong}</button>
        </div>
        <div class="files-player-seek">
          <span class="files-player-time"></span>
          <div class="files-player-track" role="slider" aria-label="Position" tabindex="-1"><canvas class="files-player-wave"></canvas></div>
          <span class="files-player-length"></span>
        </div>
        <div class="files-player-tools">
          <span class="files-player-volume" aria-live="polite"></span>
          <button type="button" class="files-tool" data-player="shuffle" title="Shuffle" aria-label="Shuffle" aria-pressed="false">${UI.shuffle}</button>
          <button type="button" class="files-tool files-player-repeat" data-player="repeat" title="Repeat: off" aria-label="Repeat">${UI.repeat}<b>1</b></button>
          <button type="button" class="files-tool" data-player="queue" title="Queue" aria-label="Queue">${UI.list}</button>
        </div>
      </div>`}
      <footer class="files-status">
        <span class="files-count"></span>
        <span class="files-index" hidden></span>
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
  const noticeEl = $('.files-notice');
  const transferEl = $('.files-transfer');
  const layer = $('.files-layer');

  let places = null;
  let prefs = { hidden: false, sort: { key: 'name', descending: false }, views: {} };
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

  const view = createView($('.files-body'), {
    onItemClick: (index, event) => clickItem(index, event),
    onItemOpen: index => { const item = active.visible[index]; if (item) void openEntries(active, [item]); },
    onItemMiddle: index => { const item = active.visible[index]; if (item && M.isFolder(item) && itemsHere(active)) openTab({ kind: 'folder', path: pathOf(active, item) }, { focus: false }); },
    onContextMenu: (index, event) => itemMenu(index, event),
    onBackground: event => { if (!event.ctrlKey && !event.shiftKey) select(active, new Set(), null); },
    onSort: key => {
      // Search results keep a sort of their own (relevance first), the folders' left as they are.
      if (active?.location.kind === 'search') {
        const now = active.searchSort;
        // Size starts biggest first (what you sort by size for); the rest A to Z, oldest first.
        active.searchSort = key === now.key ? { key, descending: !now.descending } : { key, descending: key === 'size' };
        if (active.location.fast && key !== 'folder' && key !== 'type') void load(active, { keep: true }); else update(active);
        return;
      }
      if (key === 'folder') return;
      setSort(key === prefs.sort.key ? { key, descending: !prefs.sort.descending } : { key, descending: false });
    },
    onRange: (first, last) => wantThumbs(first, last),
    // An album's own Play, at its head: its songs from the first.
    onHeroPlay: () => {
      const songs = active.visible.filter(item => M.sectionOf(item) === 'songs');
      if (songs.length) void playSongs(songs.map(item => pathOf(active, item)), M.displayOf(songs[0].name));
    },
    onDragStart: (index, event) => dragStart(index, event),
    onDragOver: (index, event) => viewDragOver(index, event),
    onDrop: (index, event) => viewDrop(index, event),
    onDragLeave: () => { spring(null); view.setDropTarget(null); showDrop(null); },
    onDragEnd: event => dragEnd(event),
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
        button.title = row.tag ? `#${row.tag} \u00b7 ${row.count.toLocaleString()}` : row.location.kind === 'trash' ? 'Trash' : M.displayOf(row.location.path);
        button._place = row;
        // A tag's search goes back (Esc, an empty box) to the folder it was opened from.
        const where = () => (row.tag ? { ...row.location, back: backOf(active) } : row.location);
        button.addEventListener('click', () => go(active, where()));
        button.addEventListener('auxclick', event => { if (event.button === 1) openTab(where(), { focus: false }); });
        button.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }); // its own middle click: no autoscroll
        button.addEventListener('contextmenu', event => { event.preventDefault(); placeMenu(row, event); });
        if (row.tag) dropZone(button, () => ({ kind: 'tag', tag: row.tag, label: row.label, key: `tag:${row.tag}` }));
        else dropZone(button, () => folderTarget(row.location, row.label, row.location.kind === 'trash' ? null : () => go(active, row.location)));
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
   * name; a removable one an eject button (unmounted and powered off: safe to pull out).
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
    ];
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'files-drive';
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
  function markPlace() {
    for (const button of sidebar.querySelectorAll('.files-place')) {
      const here = active && sameLocation(button._place.location, active.location);
      button.classList.toggle('active', here);
      if (here) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    }
  }
  /** A search for `tag` (#tag; #"two words"), everywhere in your home, as fast search shows it. */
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

  // A drive came, went or was ejected (files-removable.cjs): the sidebar again.
  api.onPlacesChanged?.(() => { void loadPlaces(); });
  async function loadPlaces() {
    try { places = await api.places(); } catch { places = places || { home: '/', folders: [], drives: [], bookmarks: [] }; }
    drawSidebar();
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
  const sameLocation = (a, b) => a.kind === b.kind && (a.kind === 'trash' || (a.kind === 'search' ? M.sameSearch(a, b) : M.samePath(a.path, b.path)));
  const locationLabel = location => (location.kind === 'trash' ? 'Trash'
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
      scroll: 0, view: 'sections', sections: null, hero: null, albums: undefined, albumTags: new Map(), coverOf: new Map(), then: null, thumbs: new Map(), thumbState: new Map(), ratios: new Map(), order: null,
      searchSort: { key: 'relevance', descending: false }, search: null, // a search's: its sort; its id and what it has said
    };
  }
  function openTab(location, { focus = true, then = null } = {}) {
    if (tabs.length >= MAX_TABS) { notice('Too many tabs'); return null; }
    const tab = newTab(location);
    tab.then = then;
    tabs.splice(active ? tabs.indexOf(active) + 1 : tabs.length, 0, tab);
    tab.view = viewOf(location);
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
  function drawTabs() {
    tabsBar.hidden = !titleBar && tabs.length < 2;
    tabsBar.replaceChildren(...tabs.map(tab => {
      const element = document.createElement('div');
      element.className = `files-tab${tab === active ? ' active' : ''}`;
      element.setAttribute('role', 'tab');
      element.setAttribute('aria-selected', String(tab === active));
      element.innerHTML = `${titleBar ? `<span class="files-tab-icon">${tabIcon(tab.location)}</span>` : ''}<button type="button" class="files-tab-name"></button><button type="button" class="files-tab-close" aria-label="Close tab" title="Close tab (Ctrl+W)">${UI.close}</button>`;
      const name = element.querySelector('.files-tab-name');
      name.textContent = locationLabel(tab.location);
      name.title = tab.location.kind === 'trash' ? 'Trash' : M.displayOf(tab.location.path);
      name.addEventListener('click', () => activate(tab));
      element.addEventListener('auxclick', event => { if (event.button === 1) closeTab(tab); });
      element.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }); // its own middle click: no autoscroll
      element.querySelector('.files-tab-close').addEventListener('click', () => closeTab(tab));
      // A drag held over a tab brings it to the front; dropped on it, into its folder.
      dropZone(element, () => ({ ...folderTarget(tab.location, locationLabel(tab.location), () => activate(tab)), key: `tab:${tab.id}`, readOnly: tab.location.kind === 'folder' && !tab.writable && !tab.loading }));
      return element;
    }), Object.assign(document.createElement('button'), { type: 'button', className: 'files-tab-new', title: 'New tab (Ctrl+T)', innerHTML: UI.plus, onclick: () => openTab(active.location) }));
  }

  /** A tab's small icon in the title bar: where it is (home, a folder, the Trash, a search, a tag's). */
  const tabIcon = location => (location.kind === 'trash' ? UI.trash
    : location.kind === 'search' ? (location.tagged ? UI.tag : UI.search)
      : M.samePath(location.path, homePath()) ? UI.home : UI.folder);

  // The view you chose (files-prefs.cjs view), everywhere but the Trash (Details: where each came from).
  const viewOf = location => (location.kind === 'trash' || prefs.view === 'details' ? 'list' : 'sections');

  /** `tab` to `location`: its history kept (Back), unless `push` is false. */
  function go(tab, location, { push = true, then = null, keepSearch = false } = {}) {
    if (!tab) return;
    closeOpenMenu();
    if (!sameLocation(tab.location, location) && push) {
      tab.back.push({ location: tab.location, select: [...tab.selected][0] || null });
      if (tab.back.length > 100) tab.back.shift();
      tab.forward = [];
    }
    tab.location = location;
    tab.fromLast = false; // went elsewhere: its own errors are its own
    tab.filter = '';
    tab.view = viewOf(location);
    tab.albums = undefined;
    tab.albumTags = new Map();
    if (album?.tab === tab && !album.queue) closeAlbum();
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

  /** A tab's folder (or the Trash) listed; `keep`: what's shown stays until the new list is in (a refresh). */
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
      tab.thumbState = new Map();
      tab.ratios = new Map();
      tab.coverOf = new Map();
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
    if (tab.view === 'sections' && tab.location.kind === 'folder' && !tab.error && !pickRequest) void loadAlbums(tab, request);
    // Its thumbnails asked for afresh: the range on screen can read the same as the last place's (as many
    // items, scrolled to the top), and the view says a range only when it changes.
    if (tab === active && !keep) view.resendRange();
    if (then?.select && keys.has(then.select)) {
      select(tab, new Set([then.select]), then.select);
      revealKey(tab, then.select);
      if (then.rename) startRename(tab, then.select);
    }
  }
  // ── Albums ────────────────────────────────────────────────────────────────
  // A folder of songs is an album: the index finds every one under the folder (files:index-albums), each
  // with its first song and a picture beside them; without the index, only the folder itself. Opened, an
  // album's songs (their tags read in the sandbox: files:album-tracks) in a panel at the right, its cover
  // flown there from the grid; played by Atmos's player (files:player-play), as a song opened here is.
  async function loadAlbums(tab, request) {
    tab.albums = null;
    update(tab);
    let list = [];
    if (indexOn) { try { list = await api.indexAlbums(tab.location.path); } catch { list = []; } }
    else {
      // No index: the folder itself, if it holds songs.
      const songs = tab.entries.filter(entry => M.openRoute(entry) === 'audio' && !entry.hidden).sort(M.comparator({ key: 'name' }));
      const picture = tab.entries.filter(entry => M.kindOf(entry) === 'image').sort((a, b) => Number(/^(cover|folder|front|album)\./i.test(M.displayOf(b.name))) - Number(/^(cover|folder|front|album)\./i.test(M.displayOf(a.name))))[0];
      if (songs.length) list = [{ folder: { path: tab.location.path, name: M.baseOf(tab.location.path) }, first: { ...songs[0], path: pathOf(tab, songs[0]) }, cover: picture ? { ...picture, path: pathOf(tab, picture) } : null, tracks: songs.length }];
    }
    if (tab.request !== request) return;
    tab.albums = list;
    update(tab);
  }
  /** Albums shown as covers: an entry a folder of songs, under its album's name and its artist (the folder above). */
  // A disc or a side of an album in a folder of its own ("CD 2", "Disc 1", "Side B", "12''1", "(Two)", "A"):
  // one album with the folder above, its discs kept apart in the panel.
  const DISC_PREFIX = /^[\s([]*(?:(?:cd|disc|disk|side|lp|vinyl|record|tape)(?![a-z])|(?:12|10|7)\s*(?:''|"|\u2033|in\b|inch))/i;
  const DISC_ALONE = /^[\s([]*(?:[0-9]{1,2}|[a-h]|one|two|three|four|five|six)[\s)\]]*$/i;
  const isDisc = name => { const text = M.displayOf(name); return DISC_PREFIX.test(text) || DISC_ALONE.test(text); };
  /** The tab's albums as shown: a folder of songs each, but discs of one album together: [{ path, name, folders }]. */
  function albumGroups(tab) {
    const groups = new Map();
    for (const found of tab.albums || []) {
      const disc = isDisc(found.folder.name) && M.parentOf(found.folder.path);
      const path = disc || found.folder.path;
      const key = M.keyOf(path);
      let group = groups.get(key);
      if (!group) groups.set(key, group = { path, name: disc ? M.baseOf(disc) : found.folder.name, folders: [] });
      group.folders.push(found);
    }
    for (const group of groups.values()) group.folders.sort((a, b) => M.comparator({ key: 'name' })(a.folder, b.folder));
    return [...groups.values()];
  }
  function albumEntries(tab, groups) {
    // Its name, artist and year from its first song's tags once read (albumTags), the folder's name until then.
    return groups.map(group => {
      const tracks = group.folders.reduce((sum, found) => sum + found.tracks, 0);
      const first = group.folders[0];
      const found = { folders: group.folders, first: first.first, cover: group.folders.find(each => each.cover)?.cover || null, tracks };
      const tags = tab.albumTags.get(M.keyOf(group.path)) || null;
      const artist = tags?.albumArtist || tags?.artist || '';
      const discs = group.folders.length > 1 ? ` \u00b7 ${group.folders.length} discs` : '';
      const sub = [artist, tags?.year].filter(Boolean).join(' \u00b7 ') || (tags ? M.countLabel(tracks, 'song', 'songs') : '');
      return {
        kind: 'folder', name: tags?.album || group.name, path: group.path, id: first.folder.id, album: found, mtime: first.folder.mtime, size: 0, hidden: false,
        sub, title: `${M.displayOf(group.name)} \u00b7 ${M.countLabel(tracks, 'song', 'songs')}${discs}`,
      };
    });
  }

  // Albums' tags, for the ones on screen: their first song's (ffprobe in the sandbox: files:audio-info),
  // three at a time, each once a tab's folder; the grid drawn again a moment after some come in.
  const tagQueue = [];
  let tagsReading = 0, tagRedraw = 0;
  function wantAlbumTags(tab, entries) {
    for (const entry of entries) {
      const key = M.keyOf(entry.path);
      if (tab.albumTags.has(key)) continue;
      tab.albumTags.set(key, null);
      tagQueue.push({ tab, key, request: tab.request, first: entry.album.first.path });
    }
    pumpAlbumTags();
  }
  function pumpAlbumTags() {
    while (tagsReading < 3 && tagQueue.length) {
      const job = tagQueue.shift();
      if (job.tab.request !== job.request) continue;
      tagsReading++;
      api.audioInfo(job.first).then(tags => {
        if (job.tab.request !== job.request) return;
        job.tab.albumTags.set(job.key, tags || {});
        clearTimeout(tagRedraw);
        tagRedraw = setTimeout(() => { if (job.tab.view === 'sections') update(job.tab); }, 120);
      }, () => { job.tab.albumTags.set(job.key, {}); }).finally(() => { tagsReading--; pumpAlbumTags(); });
    }
  }

  // ── The player bar (Atmos's player: player.cjs, in the main process) ─────
  // What's playing, under the folders: its cover (a click: the queue), title and artist, Previous, Play,
  // Next, where it is (click or drag to go there), Shuffle, Repeat (off, all, one) and the queue. The wheel
  // over it is the volume. Hidden with nothing queued.
  const playerBar = $('.files-player');
  let player = null;          // the state as the main process said it
  let playerCover = { key: null, source: null };
  let seeking = null;         // a drag on the position: { fraction }
  let volumeTimer = 0;
  const songTitle = song => song.title || M.displayOf(song.name).replace(/\.[^.]+$/, '');

  // The waveform (Music's, kept: 29 Nov "it's so sexy"): the song's loudness as rounded bars, those played
  // bright, the rest faint, a glowing playhead; while the volume shows (the wheel), lit as far as it. No
  // waveform yet: a faint wave. Drawn ten times a second while playing, at once when anything changes.
  let playerWave = { key: null, points: null, max: 1 };
  let playerAt = { position: 0, length: 0, playing: false, when: 0 };
  let volumeShown = null, waveTimer = 0;
  async function loadWave(where) {
    const key = M.keyOf(where);
    playerWave = { key, points: null, max: 1 };
    drawWave();
    let points = null;
    try { points = await api.playerWaveform(where); } catch { points = null; }
    if (playerWave.key !== key || !Array.isArray(points)) return;
    playerWave = { key, points, max: Math.max(...points) || 1 };
    drawWave();
  }
  function steadyWave() {
    clearInterval(waveTimer);
    if (playerAt.playing && !playerBar.hidden) waveTimer = setInterval(drawWave, 100);
  }
  function drawWave() {
    const canvas = $('.files-player-wave');
    if (!canvas || playerBar.hidden) return;
    const box = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const W = Math.round(box.width), H = Math.round(box.height);
    if (!W || !H) return;
    if (canvas.width !== W * ratio || canvas.height !== H * ratio) { canvas.width = W * ratio; canvas.height = H * ratio; }
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, W, H);
    const ink = getComputedStyle(root).getPropertyValue('--ink-rgb').trim() || '255,255,255';
    const position = playerAt.playing ? Math.min(playerAt.length, playerAt.position + (performance.now() - playerAt.when) / 1000) : playerAt.position;
    const fraction = volumeShown !== null ? volumeShown : playerAt.length ? position / playerAt.length : 0;
    const playedX = fraction * W, mid = H / 2;
    const points = playerWave.points;
    if (!points) {
      context.beginPath();
      context.moveTo(0, mid);
      for (let x = 1; x <= W; x++) context.lineTo(x, mid + Math.sin(x * 0.035) * H * 0.12);
      context.strokeStyle = `rgba(${ink},0.1)`;
      context.lineWidth = 1;
      context.stroke();
    } else {
      // About a bar every 4.5 px, each the mean of its points; rounded, 65% of its slot wide.
      const bins = Math.max(40, Math.min(points.length, Math.round(W / 4.5)));
      const slot = W / bins, barW = Math.max(1, slot * 0.65), gap = (slot - barW) / 2;
      for (let i = 0; i < bins; i++) {
        const start = Math.floor((i * points.length) / bins), end = Math.max(start + 1, Math.floor(((i + 1) * points.length) / bins));
        let sum = 0;
        for (let j = start; j < end; j++) sum += points[j];
        const h = Math.max(1, ((sum / (end - start)) / playerWave.max) * H * 0.44);
        const x = i * slot + gap;
        context.fillStyle = x + barW / 2 < playedX ? `rgb(${ink})` : `rgba(${ink},0.12)`;
        context.beginPath();
        context.roundRect(x, mid - h, barW, h * 2, barW * 0.5);
        context.fill();
      }
    }
    if (volumeShown !== null || !playerAt.length) return;
    // The playhead: a soft line and a glowing dot.
    context.strokeStyle = `rgba(${ink},0.55)`;
    context.lineWidth = 1.5;
    context.shadowColor = `rgba(${ink},0.25)`;
    context.shadowBlur = 5;
    context.beginPath();
    context.moveTo(playedX, mid - H * 0.38);
    context.lineTo(playedX, mid + H * 0.38);
    context.stroke();
    context.fillStyle = `rgb(${ink})`;
    context.shadowColor = `rgba(${ink},0.4)`;
    context.shadowBlur = 7;
    context.beginPath();
    context.arc(playedX, mid, 3.5, 0, Math.PI * 2);
    context.fill();
    context.shadowBlur = 0;
  }
  function drawPlayer(state) {
    player = state;
    if (!playerBar) return;
    const song = state?.queue?.[state.index];
    playerBar.hidden = !song;
    root.classList.toggle('files-playing', !!song);
    if (!song) { clearInterval(waveTimer); if (album?.queue) closeAlbum(); return; }
    $('.files-player-title').textContent = songTitle(song);
    $('.files-player-artist').textContent = [song.artist, song.album].filter(Boolean).join(' \u2014 ');
    const toggle = $('.files-player-toggle');
    const showPause = state.playing;
    if (toggle.dataset.showing !== String(showPause)) { toggle.innerHTML = showPause ? UI.pause : UI.play; toggle.dataset.showing = String(showPause); }
    toggle.title = showPause ? 'Pause' : 'Play';
    const length = state.duration || song.duration || 0;
    const at = seeking ? seeking.fraction * length : state.position;
    $('.files-player-time').textContent = clock(at) || '0:00';
    $('.files-player-length').textContent = clock(length);
    playerAt = { position: at, length, playing: state.playing && !seeking, when: performance.now() };
    if (playerWave.key !== M.keyOf(song.path)) loadWave(song.path);
    drawWave();
    steadyWave();
    const shuffle = playerBar.querySelector('[data-player="shuffle"]');
    shuffle.classList.toggle('active', state.shuffle);
    shuffle.setAttribute('aria-pressed', String(state.shuffle));
    const repeat = playerBar.querySelector('[data-player="repeat"]');
    repeat.classList.toggle('active', state.repeat !== 'off');
    repeat.classList.toggle('one', state.repeat === 'one');
    repeat.title = `Repeat: ${{ off: 'off', all: 'the queue', one: 'this song' }[state.repeat]}`;
    // Its cover: a picture beside it, else its own; asked for once a song.
    const key = M.keyOf(song.path) + (song.cover ? `|${song.cover}` : '');
    if (playerCover.key !== key) {
      playerCover = { key, source: song.cover || song.path };
      const box = $('.files-player-cover');
      box.innerHTML = UI.music;
      api.thumbs('player', null, [playerCover.source], 'normal').then(answered => { for (const item of answered) playerThumb(item.name, item.url); }).catch(() => {});
    }
    if (album?.queue) drawQueue();
  }
  function playerThumb(name, url) {
    if (!url || !playerCover.source || !M.samePath(name, playerCover.source)) return;
    const box = $('.files-player-cover');
    box.innerHTML = '<img alt="" draggable="false">';
    box.querySelector('img').src = url;
  }
  if (playerBar) {
    api.playerState().then(drawPlayer, () => {});
    api.onPlayerState(drawPlayer);
    playerBar.addEventListener('click', event => {
      const button = event.target.closest('[data-player]');
      if (!button) return;
      const name = button.dataset.player;
      if (name === 'queue') { if (album?.queue) closeAlbum(); else openQueue(); return; }
      if (name === 'shuffle') { void api.playerCommand('shuffle', !player?.shuffle); return; }
      if (name === 'repeat') { void api.playerCommand('repeat', { off: 'all', all: 'one', one: 'off' }[player?.repeat || 'off']); return; }
      void api.playerCommand(name);
    });
    $('.files-player-cover').addEventListener('click', () => { if (album?.queue) closeAlbum(); else openQueue(); });
    // Where it is: a click goes there; a drag shows where it would go, and goes there when let go.
    const track = $('.files-player-track');
    new ResizeObserver(() => drawWave()).observe(track);
    const fractionAt = event => { const box = track.getBoundingClientRect(); return Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)); };
    track.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !player) return;
      track.setPointerCapture(event.pointerId);
      seeking = { fraction: fractionAt(event) };
      drawPlayer(player);
    });
    track.addEventListener('pointermove', event => { if (seeking) { seeking.fraction = fractionAt(event); drawPlayer(player); } });
    const letGo = event => {
      if (!seeking) return;
      const length = player?.duration || 0;
      if (length && event.type === 'pointerup') void api.playerCommand('seek', seeking.fraction * length);
      seeking = null;
    };
    track.addEventListener('pointerup', letGo);
    track.addEventListener('pointercancel', letGo);
    // The wheel: the volume, 5% a notch, said for a moment where the tools are.
    playerBar.addEventListener('wheel', event => {
      if (!player) return;
      event.preventDefault();
      const volume = Math.round(Math.min(1, Math.max(0, player.volume + (event.deltaY < 0 ? 0.05 : -0.05))) * 100) / 100;
      player = { ...player, volume };
      void api.playerCommand('volume', volume);
      const said = $('.files-player-volume');
      said.textContent = `Volume ${Math.round(volume * 100)}%`;
      said.classList.add('shown');
      volumeShown = volume;
      drawWave();
      clearTimeout(volumeTimer);
      volumeTimer = setTimeout(() => { said.classList.remove('shown'); volumeShown = null; drawWave(); }, 1200);
    }, { passive: false });
  }

  /** The queue, in the panel at the right: each song (the one playing marked), a click plays it; Clear. */
  function openQueue() {
    closeAlbum();
    album = { queue: true, tab: active };
    if (!albumPanel.isConnected) $('.files-body').append(albumPanel);
    albumPanel.hidden = false;
    $('.files-body').classList.add('files-album-open');
    drawQueue();
  }
  function drawQueue() {
    if (!player) return;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'files-album-close';
    close.title = 'Close (Esc)';
    close.setAttribute('aria-label', 'Close');
    close.innerHTML = UI.close;
    close.addEventListener('click', () => { closeAlbum(); view.focus(); });
    const title = document.createElement('h2');
    title.textContent = 'Queue';
    const meta = document.createElement('div');
    meta.className = 'files-album-meta';
    meta.textContent = M.countLabel(player.queue.length, 'song', 'songs') + (player.shuffle ? ' \u00b7 shuffled' : '');
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'files-album-play files-queue-clear';
    clear.textContent = 'Clear';
    clear.addEventListener('click', () => { void api.playerCommand('clear'); });
    const list = document.createElement('div');
    list.className = 'files-album-tracks';
    list.setAttribute('role', 'list');
    // In play order (shuffled, as it will play), the one playing marked; at most 1,000 around it.
    const from = Math.max(0, player.at - 100);
    list.replaceChildren(...player.order.slice(from, from + 1000).map((index, i) => {
      const song = player.queue[index];
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `files-album-track${index === player.index ? ' current' : ''}`;
      row.setAttribute('role', 'listitem');
      const number = document.createElement('span'); number.textContent = String(from + i + 1);
      const name = document.createElement('span'); name.textContent = songTitle(song) + (song.artist ? ` \u00b7 ${song.artist}` : '');
      const time = document.createElement('span'); time.textContent = clock(song.duration);
      row.append(number, name, time);
      row.title = M.displayOf(song.path);
      row.addEventListener('click', () => { void api.playerCommand('jump', index); });
      return row;
    }));
    albumPanel.replaceChildren(close, title, meta, clear, list);
    list.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  }

  let album = null; // the album open in the panel: { tab, entry, songs, panel }
  const albumPanel = document.createElement('aside');
  albumPanel.className = 'files-album';
  albumPanel.hidden = true;
  albumPanel.setAttribute('aria-label', 'Album');
  const clock = seconds => (Number.isFinite(seconds) && seconds >= 0 ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '');
  function closeAlbum() {
    if (!album) return;
    album = null;
    albumPanel.hidden = true;
    albumPanel.replaceChildren();
    $('.files-body').classList.remove('files-album-open');
  }
  /** An album opened: the panel, its cover flown there from the grid (the tile `from`), its songs as they're read. */
  async function openAlbum(tab, entry, from = null) {
    const mine = album = { tab, entry, songs: null };
    if (!albumPanel.isConnected) $('.files-body').append(albumPanel);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'files-album-close';
    close.title = 'Close (Esc)';
    close.setAttribute('aria-label', 'Close');
    close.innerHTML = UI.close;
    close.addEventListener('click', () => { closeAlbum(); view.focus(); });
    const cover = document.createElement('div');
    cover.className = 'files-cover';
    const url = tab.thumbs.get(M.itemKey(entry));
    cover.innerHTML = url ? '<img class="files-thumb" alt="" draggable="false">' : UI.music;
    if (url) cover.querySelector('img').src = url;
    const title = document.createElement('h2');
    title.textContent = M.displayOf(entry.name);
    const meta = document.createElement('div');
    meta.className = 'files-album-meta';
    meta.textContent = entry.sub;
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'files-album-play';
    play.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg><span>Play</span>`;
    play.addEventListener('click', () => { if (mine.songs?.length) void playSongs(mine.songs.map(song => song.path), mine.songs[0].title || mine.songs[0].name, 0); });
    const list = document.createElement('div');
    list.className = 'files-album-tracks';
    list.setAttribute('role', 'list');
    albumPanel.replaceChildren(close, cover, title, meta, play, list);
    albumPanel.hidden = false;
    // The grid makes room for it (its columns laid out again), the tile clicked kept on screen.
    $('.files-body').classList.add('files-album-open');
    const opened = tab.visible.indexOf(entry);
    if (opened >= 0) requestAnimationFrame(() => view.reveal(opened));
    // The cover flies from its tile to the panel: drawn where the tile's is, then let go to its own place.
    const tile = from?.querySelector('.files-cover');
    if (tile && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const a = tile.getBoundingClientRect(), b = cover.getBoundingClientRect();
      if (a.width && b.width) {
        cover.style.transformOrigin = '0 0';
        cover.style.transform = `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width})`;
        cover.getBoundingClientRect();
        cover.style.transition = 'transform .34s cubic-bezier(.2,.8,.2,1)';
        requestAnimationFrame(() => { cover.style.transform = ''; });
      }
    }
    // Each disc's songs, in disc order; a heading for each when there's more than one.
    const discs = entry.album.folders || [{ folder: { path: entry.path, name: entry.name } }];
    let read;
    try { read = await Promise.all(discs.map(found => api.albumTracks(found.folder.path))); } catch (error) { if (album === mine) meta.textContent = M.errorText(error.code); return; }
    if (album !== mine) return;
    const songs = read.flat();
    mine.songs = songs;
    // Its tags say better than the folders: the album's name, its artist, the year.
    const tagged = songs.find(song => song.album) || {};
    const artist = songs.find(song => song.albumArtist)?.albumArtist || tagged.artist || entry.sub;
    if (tagged.album) title.textContent = tagged.album;
    const year = songs.find(song => song.year)?.year;
    const length = songs.reduce((sum, song) => sum + (song.duration || 0), 0);
    meta.textContent = [artist, year, M.countLabel(songs.length, 'song', 'songs'), length >= 60 ? `${Math.round(length / 60)} min` : ''].filter(Boolean).join(' \u00b7 ');
    const heading = name => { const line = document.createElement('div'); line.className = 'files-album-disc'; line.textContent = M.displayOf(name); return line; };
    let at = 0;
    list.replaceChildren(...read.flatMap((disc, d) => [...(discs.length > 1 && disc.length ? [heading(discs[d].folder.name)] : []), ...disc.map(song => {
      const index = at++;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'files-album-track';
      row.setAttribute('role', 'listitem');
      const number = document.createElement('span'); number.textContent = String(song.track ?? index + 1);
      const name = document.createElement('span'); name.textContent = song.title || M.displayOf(song.name).replace(/\.[^.]+$/, '');
      const time = document.createElement('span'); time.textContent = clock(song.duration);
      row.append(number, name, time);
      row.title = M.displayOf(song.name);
      // From this song on (the album's order), as a song opened in a folder plays with the rest after it.
      row.addEventListener('click', () => void playSongs(songs.map(each => each.path), song.title || song.name, index));
      return row;
    })]));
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
      update(tab);
    }, () => { void load(tab, { keep: true }); });
  });

  function update(tab, { resetScroll = false } = {}) {
    const searching = tab.location.kind === 'search';
    tab.visible = M.visibleEntries(tab.entries, { hidden: prefs.hidden, filter: searching ? '' : tab.filter, sort: searching ? { ...tab.searchSort, mixed: true } : prefs.sort });
    // Choosing: folders always (to go into), files only as the filter shows them, none when a folder is asked for.
    if (pickRequest) tab.visible = tab.visible.filter(item => M.isFolder(item) || (!pickRequest.directory && pickShowsName(item.name)));
    tab.sections = null;
    tab.hero = null;
    if (tab.view === 'sections') arrange(tab);
    if (tab === active) render({ resetScroll });
  }

  // Sections (view.js): the place's items by kind, albums among them as covers where it holds albums
  // (model.js albumsHere), and an album itself headed by its cover and name, its songs first.
  const HERO = 'hero:album';
  function arrange(tab) {
    // A search by name: its results stay in their order (the best first), a row each, the words marked.
    if (tab.location.kind === 'search' && !tab.location.tagged) {
      tab.sections = [{ kind: 'files', start: 0, end: tab.visible.length, label: 'Results' }];
      return;
    }
    let entries = tab.visible, albums = [], hero = null;
    if (tab.location.kind === 'folder' && tab.albums?.length && !pickRequest) {
      const groups = albumGroups(tab);
      const folders = entries.filter(M.isFolder).map(item => pathOf(tab, item));
      const here = M.albumsHere(tab.location.path, folders, groups.map(group => group.path));
      if (here.self && entries.some(item => M.sectionOf(item) === 'songs')) {
        const group = groups.find(each => each.path === here.self);
        const tags = tab.albumTags.get(M.keyOf(group.path)) || null;
        if (!tab.albumTags.has(M.keyOf(group.path))) wantAlbumTags(tab, [{ path: group.path, album: { first: group.folders[0].first } }]);
        const tracks = group.folders.reduce((sum, found) => sum + found.tracks, 0);
        hero = { group, key: HERO, name: tags?.album || group.name, sub: [tags?.albumArtist || tags?.artist, tags?.year, M.countLabel(tracks, 'song', 'songs')].filter(Boolean).join(' \u00b7 ') };
      }
      if (here.shown.length) {
        const shown = new Set(here.shown);
        const typed = tab.filter.trim().toLocaleLowerCase();
        albums = albumEntries(tab, groups.filter(group => shown.has(group.path)))
          .filter(entry => !typed || M.displayOf(entry.name).toLocaleLowerCase().includes(typed) || (entry.sub || '').toLocaleLowerCase().includes(typed));
        if (here.taken.size) entries = entries.filter(item => !(M.isFolder(item) && here.taken.has(M.keyOf(pathOf(tab, item)))));
      }
    }
    const { items, sections } = M.arrangeSections(entries, { albums, album: hero });
    tab.visible = items;
    tab.sections = sections;
    tab.hero = hero;
  }

  // ── Thumbnails ────────────────────────────────────────────────────────────
  // For the images and videos on screen (the view says which), nearest the
  // top first; made in the main process's sandbox (files-sandbox.cjs), each
  // said as it's done. What scrolled away is dropped from the queue there
  // (each ask replaces the last). An SVG keeps its icon.
  let thumbTimer = 0;
  const thumbable = entry => M.openRoute(entry) === 'viewer' && M.extensionOf(entry.name) !== 'svg' && entry.kind === 'file';
  // (A search's results are drawn as they come: their range asked again after each batch is drawn.)
  function wantThumbs(first, last) {
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(() => {
      const tab = active;
      if (!tab || !itemsHere(tab)) return;
      // Search results are in many folders: asked for by their whole paths (the folder's by name).
      const scattered = tab.location.kind === 'search';
      if (!scattered && tab.loading) return;
      // Every shown one not made yet (asked before too: what scrolled off was dropped from the queue), and in
      // sections some way past the screen too (pictures' shapes lay out the rows ahead). Pictures and videos
      // as tiles (zoom 2 and up) and albums' covers large (x-large, 512 px); the rest small.
      const sections = tab.view === 'sections';
      const shown = tab.visible.slice(first, last + 1 + (sections ? 40 : 0));
      const settled = key => ['ready', 'none', 'asked'].includes(tab.thumbState.get(key));
      // Albums: each cover from its picture beside the songs, else the first song's own (asked by whole path).
      const albums = shown.filter(entry => entry.album);
      if (albums.length) wantAlbumTags(tab, albums.slice(0, last - first + 13));
      const covers = albums.filter(entry => !settled(M.itemKey(entry))).map(entry => {
        const source = entry.album.cover?.path ?? entry.album.first.path;
        tab.coverOf.set(M.keyOf(source), M.itemKey(entry));
        tab.thumbState.set(M.itemKey(entry), 'asked');
        return source;
      });
      if (tab.hero && !tab.thumbState.has(HERO)) {
        const source = (tab.hero.group.folders.find(each => each.cover)?.cover ?? tab.hero.group.folders[0].first).path;
        tab.coverOf.set(M.keyOf(source), HERO);
        tab.thumbState.set(HERO, 'asked');
        covers.push(source);
      }
      const files = shown.filter(entry => !entry.album && thumbable(entry) && !['ready', 'none'].includes(tab.thumbState.get(M.itemKey(entry))));
      const large = sections && prefs.zoom >= 2 ? files.filter(entry => M.sectionOf(entry) === 'media') : [];
      const small = files.filter(entry => !large.includes(entry));
      const asked = tab.location;
      const ask = (names, where, size) => {
        if (!names.length) return;
        api.thumbs(tab.id, where, names, size).then(answered => {
          if (tab.location !== asked) return;
          for (const item of answered) gotThumb(tab, item.name, item.url, item.width ? { width: item.width, height: item.height } : null);
        }, () => { for (const name of names) tab.thumbState.delete(tab.coverOf.get(M.keyOf(name)) ?? M.keyOf(name)); });
      };
      const named = list => list.map(entry => (scattered ? entry.path : entry.name));
      for (const name of [...named(large), ...named(small)]) tab.thumbState.set(M.keyOf(name), 'asked');
      const where = scattered ? null : tab.location.path;
      ask(covers, null, 'xlarge');
      ask(named(large), where, 'xlarge');
      ask(named(small), where, 'normal');
    }, 90);
  }
  function gotThumb(tab, name, url, dims = null) {
    // An album's cover: made of its picture or first song, shown on the album.
    const key = tab.coverOf.get(M.keyOf(name)) ?? M.keyOf(name);
    tab.thumbState.set(key, url ? 'ready' : 'none');
    if (!url) return;
    tab.thumbs.set(key, url);
    // Its shape (Immersive lays pictures out by it).
    if (dims?.width > 0 && dims?.height > 0 && tab.ratios.get(key) !== dims.width / dims.height) {
      tab.ratios.set(key, dims.width / dims.height);
      if (tab === active) view.setRatios(tab.ratios);
    }
    if (tab === active) view.setThumbs(tab.thumbs);
  }
  api.onThumb((id, where, name, url, dims) => {
    const tab = tabs.find(item => item.id === id);
    if (id === 'player') { playerThumb(name, url); return; }
    // (Albums' covers are asked for by whole path, as a search's: `where` null.)
    if (tab && ((tab.location.kind === 'folder' && (where === null ? tab.coverOf.has(M.keyOf(name)) : M.samePath(tab.location.path, where))) || (tab.location.kind === 'search' && where === null))) gotThumb(tab, name, url, dims);
  });
  /** A tab's thumbnails let go and asked for again (at the size its view wants now). */
  function freshThumbs(tab) {
    api.releaseThumbs(tab.id).catch(() => {});
    tab.coverOf = new Map();
    tab.thumbs = new Map();
    tab.thumbState = new Map();
    tab.ratios = new Map();
    if (tab === active) { view.setThumbs(tab.thumbs); view.setRatios(tab.ratios); view.resendRange(); }
  }

  // ── Drawing ───────────────────────────────────────────────────────────────
  function render({ resetScroll = false } = {}) {
    const tab = active;
    if (!tab) return;
    const searching = tab.location.kind === 'search';
    view.setMode(tab.view);
    view.setZoom(prefs.zoom);
    view.setSort(searching ? tab.searchSort : prefs.sort);
    view.setFolders(searching);
    view.setItems(tab.visible, { keepScroll: !resetScroll });
    view.setSections(tab.sections);
    view.setState({ selected: tab.selected, focus: tab.focus, cut: cutKeys(tab) });
    view.setThumbs(tab.thumbs);
    view.setRatios(tab.ratios);
    let message = null;
    if (tab.error) message = tab.error === 'EACCES' && tab.location.kind === 'folder' ? 'Atmos Files doesn’t open that, or you don’t have permission' : M.errorText(tab.error);
    else if (!tab.visible.length && !tab.loading) message = searching ? 'Nothing found' : tab.filter ? 'Nothing here matches' : tab.location.kind === 'trash' ? 'The Trash is empty' : 'This folder is empty';
    else if (!tab.visible.length) message = searching ? 'Searching…' : 'Loading…';
    view.setMessage(message);
    root.dataset.place = tab.location.kind;
    drawPath();
    drawTabs();
    markPlace();
    drawCount();
    const details = $('[data-act="details"]');
    details.classList.toggle('active', prefs.view === 'details');
    details.setAttribute('aria-pressed', String(prefs.view === 'details'));
    zoomInput.value = String(prefs.zoom);
    zoomInput.closest('.files-zoom').classList.toggle('off', tab.view !== 'sections');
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
    if (tab.location.kind === 'trash') {
      crumbs.replaceChildren(crumb({ label: 'Trash', icon: UI.trash }, () => {}));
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
  function drawCount() {
    drawPick();
    const tab = active;
    const chosen = selectedEntries(tab);
    let text = M.countLabel(tab.visible.length);
    if (tab.location.kind === 'search' && tab.location.fast) {
      const done = tab.loading ? null : tab.lastFast;
      const parts = [tab.loading ? 'Searching\u2026' : M.countLabel(tab.visible.length, 'result', 'results')];
      if (done && done.matched > tab.visible.length + (done.dropped || 0)) parts.push(`the best ${tab.visible.length.toLocaleString()} of ${done.matched.toLocaleString()}${done.capped ? '+' : ''}`);
      const note = done && M.indexListNote({ shown: done.items.length, dropped: done.dropped });
      if (note) parts.push(note);
      if (done?.problems?.length) parts.push(`not understood: ${done.problems.join(' ')}`);
      if (Number.isFinite(done?.ms)) parts.push(`${done.ms} ms`);
      text = parts.join(' \u00b7 ');
      if (chosen.length) text = `${chosen.length.toLocaleString()} of ${text} selected`;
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
  function clickItem(index, event) {
    const tab = active;
    const key = M.itemKey(tab.visible[index]);
    view.focus();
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
      // An album: a click opens it (its songs at the right), as Music's grid did.
      if (tab.visible[index].album) void openAlbum(tab, tab.visible[index], view.itemElement(index));
    }
  }
  function moveFocus(key, event) {
    const tab = active;
    const order = orderOf(tab).keys;
    // Sections: rows of different lengths (chips, covers, pictures, list rows): by where things are on screen.
    const across = view.neighbour(indexOfKey(tab, tab.focus), key);
    const index = across ?? M.step(indexOfKey(tab, tab.focus), key, { count: order.length, columns: view.columns(), page: view.pageRows() });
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
  /** Sections or Details, for every tab (but the Trash's: Details always), kept. */
  function setView(mode) {
    if (!['sections', 'details'].includes(mode)) return;
    prefs.view = mode;
    api.setPrefs({ view: mode }).catch(() => {});
    for (const tab of tabs) {
      const next = viewOf(tab.location);
      if (next === tab.view) continue;
      tab.view = next;
      if (next === 'sections' && tab.location.kind === 'folder' && tab.albums === undefined && !tab.loading && !pickRequest) void loadAlbums(tab, tab.request);
      update(tab);
    }
    render();
    const index = indexOfKey(active, active.focus);
    if (index >= 0) view.reveal(index);
  }
  /** How large things are in sections (0–4), kept; from Details, back to sections. */
  function setZoom(value) {
    const zoom = Math.max(0, Math.min(ZOOMS - 1, Math.round(value)));
    if (prefs.view === 'details') setView('sections');
    if (zoom === prefs.zoom) return;
    // Pictures as tiles from 2 up, their thumbnails larger: asked for again across that line.
    const crossed = (zoom >= 2) !== (prefs.zoom >= 2);
    prefs.zoom = zoom;
    api.setPrefs({ zoom }).catch(() => {});
    if (crossed) for (const tab of tabs) if (tab.view === 'sections') freshThumbs(tab);
    render();
    const index = indexOfKey(active, active.focus);
    if (index >= 0) view.reveal(index);
  }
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
    if (item.exec) rows.push(['Executable', 'Yes (Atmos Files never runs it)']);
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
  async function openEntries(tab, items, { newTabs = false } = {}) {
    if (tab.location.kind === 'trash') { if (items[0]) void properties(tab, items[0]); return; }
    // An album: Enter (or a double click) plays it from the start; its songs open at a click.
    if (items[0]?.album && !newTabs) {
      const index = tab.visible.indexOf(items[0]);
      if (album?.entry === items[0] && album.songs?.length) { void playSongs(album.songs.map(song => song.path), album.songs[0].title || album.songs[0].name); return; }
      void openAlbum(tab, items[0], index >= 0 ? view.itemElement(index) : null);
      return;
    }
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
    let viewed = false;
    for (const item of files) {
      const route = M.openRoute(item);
      // One viewer for a batch: the first image or video, with the folder's others to step through.
      if (route === 'viewer' && (viewed || viewer)) continue;
      if (route === 'viewer') viewed = true;
      await openFile(tab, item, route);
    }
  }

  /**
   * Open, by where the file goes (model.js openRoute): Atmos's viewer for an
   * image or a video, Atmos's music player for audio (not yet: see
   * openAudio), else its app (gio open). Nothing is ever run.
   */
  async function openFile(tab, item, route = M.openRoute(item)) {
    if (route === 'none') {
      notice(item.kind === 'link' ? `\u201c${M.displayOf(item.name)}\u201d is a link to something that isn\u2019t there` : `\u201c${M.displayOf(item.name)}\u201d isn\u2019t a file an app can open`);
      return;
    }
    if (route === 'viewer' && await openInViewer(tab, item)) return;
    if (route === 'audio') { await openAudio(tab, item); return; }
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
    else if (result.code === 'ENOAPP' || result.why === 'unknown') { if (!quietNoApp) await noAppDialog(tab, item, result.type); return false; }
    else notice(M.errorText(result.code));
    return false;
  }

  async function programDialog(tab, item, result) {
    const choice = await dialog({
      title: `\u201c${M.displayOf(item.name)}\u201d is ${result.why === 'program' ? 'a program' : 'a script'}`,
      text: 'Atmos Files doesn\u2019t run programs or scripts, so nothing was started. If you trust it, run it from the Terminal.',
      rows: propertyRows(tab, item, result.type),
      buttons: [{ id: 'path', label: 'Copy its path' }, { id: 'close', label: 'Close', primary: true }],
    });
    if (choice === 'path') copyPaths([pathOf(tab, item)]);
  }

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
   * Audio: Atmos's player (player.cjs): the opened file plays, the folder's
   * other audio files queued around it in Files' order (the main process
   * checks each by its first bytes). What played before is replaced. When
   * it can't, a notice says why, never silence.
   */
  async function openAudio(tab, item) {
    // The folder's songs (as shown), from this one: Previous goes back through the ones before it.
    const songs = tab.visible.filter(entry => M.openRoute(entry) === 'audio');
    await playSongs(songs.map(entry => pathOf(tab, entry)), item.name, Math.max(0, songs.indexOf(item)));
  }
  /** Songs (`paths`) played by Atmos's player from the one at `start`, the rest queued around it; said. */
  async function playSongs(paths, firstName, start = 0) {
    let result;
    try { result = await api.playerPlay(paths, start); } catch (error) { notice(M.errorText(error.code)); return; }
    if (!result.played) { notice(`\u201c${M.displayOf(firstName)}\u201d isn\u2019t audio Atmos can play`); return; }
    const skipped = result.skipped ? ` (${M.countLabel(result.skipped, 'file', 'files')} that ${result.skipped === 1 ? 'isn\u2019t' : 'aren\u2019t'} audio left out)` : '';
    notice(`Playing \u201c${M.displayOf(firstName)}\u201d${result.played > 1 ? `, ${M.countLabel(result.played - 1, 'more', 'more')} queued` : ''}${skipped}`);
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
    const found = tabs.includes(tab) && sameLocation(tab.location, at) ? M.viewerSet(tab.visible, key) : null;
    if (!found) {
      // Renamed, removed, hidden or left meanwhile: said, never another file shown in its place. Its token let go.
      if (!viewer) api.mediaRelease().catch(() => {});
      notice(`\u201c${M.displayOf(item.name)}\u201d isn\u2019t shown here any more`);
      return true;
    }
    const { set, start } = found;
    const { openViewer } = await import('./viewer.js');
    viewer = openViewer({
      api,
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
    if (tab.location.kind === 'trash') return;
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
    transferEl.hidden = !transfer;
    if (!transfer) return;
    transferEl.querySelector('.files-transfer-label').textContent = transfer.total ? `${transfer.label} · ${M.formatSize(transfer.done)} of ${M.formatSize(transfer.total)}` : transfer.label;
    transferEl.querySelector('i').style.width = `${transfer.total ? Math.round((100 * transfer.done) / transfer.total) : 0}%`;
  }
  transferEl.querySelector('.files-transfer-cancel').addEventListener('click', () => { api.cancel().catch(() => {}); });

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
  // only. Out to another app: the files as file:// URIs, nothing else.
  const SPRING_MS = 800;
  let drag = null;   // Files' own drag: { tab, trash, items, paths, ids, devices, origin, sprung, dropped }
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
  }

  function dragEnd(event) {
    const was = drag;
    drag = null;
    endHover();
    // Let go nowhere (or Esc) after a folder sprang open: back where it started.
    if (was?.sprung && !was.dropped && event.dataTransfer?.dropEffect === 'none' && tabs.includes(was.origin.tab)) go(was.origin.tab, was.origin.location);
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
    if (event.dataTransfer) event.dataTransfer.dropEffect = verdict.effect;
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
      const uris = M.uriList(event.dataTransfer?.getData('text/uri-list'));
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
  const folderTarget = (location, label, springTo) => (location.kind === 'trash'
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
  function itemMenu(index, event) {
    const tab = active;
    if (index < 0) { backgroundMenu(event); return; }
    const key = M.itemKey(tab.visible[index]);
    if (!tab.selected.has(key)) select(tab, new Set([key]), key);
    const items = selectedEntries(tab);
    const one = items.length === 1 ? items[0] : null;
    let rows;
    if (one?.album) {
      // An album: play it, its songs, its folder.
      const playAll = async () => {
        const read = await Promise.all((one.album.folders || []).map(found => api.albumTracks(found.folder.path).catch(() => []))).then(list => list.flat());
        if (read.length) void playSongs(read.map(song => song.path), read[0].title || read[0].name); else notice('No songs Atmos can play there');
      };
      openMenuAt(event, [
        row('Play', UI.open, playAll),
        row('Show songs', UI.music, () => openAlbum(tab, one, view.itemElement(index))),
        row('Open folder', UI.folder, () => go(tab, { kind: 'folder', path: one.path })),
        separator,
        row('Copy path', UI.copy, () => copyPaths([one.path])),
      ], { className: 'files-menu' });
      return;
    }
    if (tab.location.kind === 'trash') {
      rows = [
        row(items.length === 1 ? 'Restore' : `Restore ${M.countLabel(items.length)}`, UI.restore, () => restore(tab)),
        row('Delete permanently\u2026', UI.trash, () => eraseItems(tab, items), { tone: 'danger' }),
        ...(one ? [separator, row('Properties', UI.info, () => properties(tab, one))] : []),
      ];
    } else {
      const folder = one && M.isFolder(one);
      rows = [
        row('Open', UI.open, () => openEntries(tab, items)),
        ...(one && tab.location.kind === 'search' ? [row('Show in folder', UI.showFolder, () => showInFolder(tab, one))] : []),
        ...(folder ? [row('Open in new tab', UI.tab, () => openEntries(tab, items, { newTabs: true }))] : []),
        ...(one && !folder && M.openRoute(one) !== 'none' ? [row('Open with\u2026', UI.open, () => chooseApp(tab, one, null, event))] : []),
        ...(one && M.canBeWallpaper(one) ? [row('Set as Wallpaper', UI.pictures, () => setWallpaper(tab, one))] : []),
        separator,
        row('Cut', UI.cut, () => setClip(tab, 'cut')),
        row('Copy', UI.copy, () => setClip(tab, 'copy')),
        ...(one && (tab.writable || tab.location.kind === 'search') ? [row('Rename', UI.rename, () => startRename(tab, M.itemKey(one)))] : []),
        ...(tab.writable || tab.location.kind === 'search' ? [row('Move to Trash', UI.trash, () => toTrash(tab))] : []),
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
    if (tab.location.kind === 'trash') {
      openMenuAt(event, [
        ...(tab.entries.length ? [row('Empty Trash\u2026', UI.trash, () => emptyTrash(), { tone: 'danger' }), separator] : []),
        row('Refresh', UI.refresh, () => load(tab, { keep: true })),
      ], { className: 'files-menu' });
      return;
    }
    openMenuAt(event, [
      ...(tab.writable ? [row('New folder', UI.newFolder, () => newFolder(tab))] : []),
      ...(clip && tab.writable ? [row(`Paste ${M.countLabel(clip.paths.length)}`, UI.paste, () => paste(tab))] : []),
      ...(tab.writable || clip ? [separator] : []),
      ...viewRows(),
      separator,
      { type: 'toggle', label: 'Show hidden files', checked: prefs.hidden, run: on => setHidden(on), closeOnChange: true },
      row('Add to Places', UI.bookmark, () => bookmark(tab.location.path)),
      row('Copy path', UI.copy, () => copyPaths([tab.location.path])),
      row('Refresh', UI.refresh, () => load(tab, { keep: true })),
    ], { className: 'files-menu' });
  }
  const mark = on => (on ? UI.check : '<svg viewBox="0 0 24 24" aria-hidden="true"></svg>'); // sized as a row's icon by row()
  const viewRows = () => [
    { type: 'heading', label: 'View' },
    { type: 'toggle', label: 'Details', checked: prefs.view === 'details', run: on => setView(on ? 'details' : 'sections'), closeOnChange: true },
    row('Larger', UI.zoomLarge, () => setZoom(prefs.zoom + 1)),
    row('Smaller', UI.zoomSmall, () => setZoom(prefs.zoom - 1)),
    { type: 'heading', label: 'Sort by' },
    ...[['name', 'Name'], ['modified', 'Modified'], ['size', 'Size'], ['type', 'Type']].map(([key, label]) => row(label, mark(prefs.sort.key === key), () => setSort({ key, descending: prefs.sort.key === key ? prefs.sort.descending : false }))),
    { type: 'toggle', label: 'Descending', checked: prefs.sort.descending, run: on => setSort({ ...prefs.sort, descending: on }), closeOnChange: true },
  ];
  function moreMenu(event) {
    openMenuAt(event, [
      ...(writableFolder(active) ? [row('New folder', UI.newFolder, () => newFolder(active))] : []),
      row('New tab', UI.tab, () => openTab(active.location)),
      row('Undo', UI.undo, () => undo()),
      separator,
      ...viewRows(),
      separator,
      { type: 'toggle', label: 'Show hidden files', checked: prefs.hidden, run: on => setHidden(on), closeOnChange: true },
    ], { className: 'files-menu' });
  }
  function placeMenu(place, event) {
    const rows = [
      row('Open', UI.open, () => go(active, place.location)),
      row('Open in new tab', UI.tab, () => openTab(place.location)),
    ];
    if (place.location.kind === 'trash' && !pickRequest) rows.push(separator, row('Empty Trash\u2026', UI.trash, () => emptyTrash(), { tone: 'danger' }));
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
    pathInput.value = tab.location.kind === 'trash' ? '' : M.displayOf(tab.location.path);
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
    if (button.dataset.act === 'details') setView(prefs.view === 'details' ? 'sections' : 'details');
    else if (button.dataset.act === 'back') back(active);
    else if (button.dataset.act === 'forward') forward(active);
    else if (button.dataset.act === 'up') up(active);
    else if (button.dataset.act === 'more') moreMenu(event);
    else if (button.dataset.act === 'subfolders') setSubfolders(!(active.subfolders || active.location.kind === 'search'));
  });
  // The size: its slider, and Ctrl with the wheel over the view (a notch or a trackpad's worth a step).
  const zoomInput = root.querySelector('.files-zoom input');
  zoomInput.addEventListener('input', () => setZoom(Number(zoomInput.value)));
  let wheeled = 0;
  view.scroller.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    wheeled += event.deltaY;
    if (Math.abs(wheeled) < 60) return;
    setZoom(prefs.zoom + (wheeled < 0 ? 1 : -1));
    wheeled = 0;
  }, { passive: false });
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
      if (key === 'Enter') { const one = selectedEntries(tab)[0]; if (one) run(() => properties(tab, one)); return; }
      if (key === 'd' || key === 'D') return run(editPath);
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
      if (key === '1') return run(() => setView(prefs.view === 'details' ? 'sections' : 'details'));
      if (key === '=' || key === '+') return run(() => setZoom(prefs.zoom + 1));
      if (key === '-' || key === '_') return run(() => setZoom(prefs.zoom - 1));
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
      if (album) { run(() => closeAlbum()); return; }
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
    // Albums found before the index was ready (only the folder itself): found again with it.
    if (on) for (const tab of tabs) if (tab.view === 'sections' && tab.location.kind === 'folder' && !tab.loading && !pickRequest) void loadAlbums(tab, tab.request);
  };
  api.onIndexProgress?.(status => { showIndex(status); setIndexOn(status); });
  void api.indexStatus?.().then(status => { showIndex(status); setIndexOn(status); }, () => {});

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
    if (pick && !await startPick()) return;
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

