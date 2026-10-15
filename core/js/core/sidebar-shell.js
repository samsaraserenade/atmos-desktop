import { save, onStateLoaded } from '../persist.js';
import { sidebarState } from './sidebar-state.js';
import { appearanceState, setSidebarPosition } from './appearance.js';
import { openMenuAt, closeMenuIn } from './context-menu.js';
import { onShortcut } from './shortcuts.js';
import { getActivePanelPluginId, listPanelPlugins, isWindowedPanel } from './panel-registry.js';
import { getRegisteredSections, setSectionEnabled } from './sidebar-registry.js';
import { sidebarDocument, onSidebarDocument } from './sidebar-document.js';

const LEGACY_ORDER_KEY = 'atmos_section_order';
// Rows in Atmos's widgets are 28px high. Core uses that rhythm for resize
// increments and as the smallest compressed section, but leaves untouched
// sections at their natural content height.
const DEFAULT_SECTION_RESIZE_STEP = 28;
const wiredSections = new WeakSet();


function toggleSettings() {
  import('./settings-menu.js')
    .then(module => module.toggleSettingsMenu())
    .catch(error => console.warn('[settings] settings menu failed to load:', error.message));
}

function openSettings() {
  import('./settings-menu.js')
    .then(module => module.openSettingsMenu())
    .catch(error => console.warn('[settings] settings menu failed to load:', error.message));
}

let footerVersion = null;  // this Atmos's version, once known
let footerUpdate = null;   // what the footer says about a newer one, if any
let extensionAttention = []; // what the Extensions button says needs you (describeExtensionAttention)

function renderFooterVersion() {
  const element = sidebarDocument().getElementById('sidebar-footer-version');
  if (!element) return;
  const text = footerVersion ? `Version ${footerVersion}` : 'Version —';
  element.textContent = footerUpdate ? `${text} · ${footerUpdate.short}` : text;
  element.classList.toggle('update', !!footerUpdate);
  element.title = footerUpdate ? footerUpdate.long : '';
  if (footerUpdate) {
    element.setAttribute('role', 'button');
    element.tabIndex = 0;
  } else {
    element.removeAttribute('role');
    element.removeAttribute('tabindex');
  }
  // The session's taskbar shows ATMOS alone (no version) and no Extensions
  // button: a newer Atmos is a dot on its Settings button instead, and what
  // the Extensions button would say (an approval, an update, a failure) a
  // dot in the negative colour, both said on hover.
  const settingsButton = sidebarDocument().getElementById('sidebar-footer-settings');
  if (settingsButton?.closest('.is-taskbar')) {
    settingsButton.classList.toggle('has-update', !!footerUpdate && !extensionAttention.length);
    settingsButton.classList.toggle('has-attention', extensionAttention.length > 0);
    const said = [footerUpdate?.long, extensionAttention.length ? `Extensions: ${extensionAttention.join(', ')}` : null].filter(Boolean);
    settingsButton.title = said.length ? `Open Settings · ${said.join(' · ')}` : 'Open Settings';
    settingsButton.setAttribute('aria-label', settingsButton.title);
  }
}

function loadSidebarFooterVersion() {
  Promise.resolve(window.atmosCore?.getAppVersion?.())
    .then(appVersion => { footerVersion = appVersion || null; })
    .catch(() => { footerVersion = null; })
    .finally(renderFooterVersion);
  const element = sidebarDocument().getElementById('sidebar-footer-version');
  const open = () => {
    if (!footerUpdate) return;
    import('./settings-menu.js')
      .then(module => module.openAtmosSettings())
      .catch(error => console.warn('[settings] settings menu failed to load:', error.message));
  };
  element?.addEventListener('click', open);
  element?.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); }
  });
}

/** A newer Atmos, said beside the version in the footer; clicking it opens Settings → Atmos. */
function describeAtmosUpdate(summary) {
  if (!summary?.atmosUpdate) return null;
  const { version } = summary.atmosUpdate;
  const self = summary.atmos?.version === version ? summary.atmos : null;
  if (self?.phase === 'ready') return { short: `${version} ready`, long: `Atmos ${version} is ready: restart to update` };
  if (self?.phase === 'downloading') return { short: `downloading ${version}`, long: `Downloading Atmos ${version}` };
  return { short: `${version} available`, long: `Atmos ${version} is available` };
}

function panel() { return sidebarDocument().getElementById('settings-panel-main'); }
function scrollRegion() { return sidebarDocument().getElementById('sidebar-scroll-region'); }
function bottomDock() { return sidebarDocument().getElementById('sidebar-bottom-dock'); }
function topDock() { return sidebarDocument().getElementById('sidebar-top-dock'); }
function sections() { return [...(panel()?.querySelectorAll('.fin-section') || [])]; }

/**
 * Put a section (a widget, holding its extension's frame) in `parent`
 * before `before` (null: at the end). Moving an element that holds an
 * iframe reloads the iframe, so a widget would start over (a docked
 * Balance redrew from scratch whenever another widget was dragged), unless
 * it's moved with moveBefore(), Chromium's state-preserving move. Nothing
 * moves when it's already there.
 */
function place(parent, element, before = null) {
  if (element.parentElement === parent && (before ? element.nextElementSibling === before : parent.lastElementChild === element)) return;
  if (before === element) return;
  if (typeof parent.moveBefore === 'function' && element.isConnected && parent.isConnected) {
    try { parent.moveBefore(element, before); return; } catch { /* not movable atomically: below */ }
  }
  parent.insertBefore(element, before);
}

/** Put `wanted` (in order) at the end of `host`, moving only what isn't already in place. */
function arrange(host, wanted) {
  const current = [...host.children].filter(item => item.matches('.fin-section'));
  const tail = current.slice(current.length - wanted.length);
  if (tail.length === wanted.length && tail.every((item, index) => item === wanted[index])) return;
  for (const section of wanted) place(host, section);
}

function sectionId(section, fallbackIndex = 0) {
  if (!section.dataset.sid) section.dataset.sid = section.id || `sec-${fallbackIndex}`;
  return section.dataset.sid;
}

function isDocked(section) {
  const id = sectionId(section);
  return sidebarState.topDockedSections.includes(id) ? 'top'
    : sidebarState.dockedSections.includes(id) ? 'bottom' : null;
}

/** A widget can say which panels it shows beside by default (`showIn`);
 *  the person's own choice, including an explicit Global (`[]`), wins. */
function defaultPanelScope(section) {
  try {
    const value = JSON.parse(section.dataset.defaultScope || '[]');
    return Array.isArray(value) ? value.filter(id => typeof id === 'string' && id) : [];
  } catch { return []; }
}

function sectionPanelScope(section) {
  const saved = sidebarState.panelScopes[sectionId(section)];
  return Array.isArray(saved) ? saved : defaultPanelScope(section);
}

// With the shell's windows, a panel with a window of its own (Matrix Chat's
// Chat, step 6b) is never this window's active panel: a widget beside it
// shows while its window was the last app in front instead. Atmos's own
// windows coming forward (this one, to use the widget) don't change that;
// another app's, or that window gone, does.
let _panelWindowInFront = null;
window.atmosCore?.windows?.onChange?.(list => {
  if (!Array.isArray(list)) return;
  const front = list.find(item => item?.active);
  let next = _panelWindowInFront;
  if (front?.kind === 'panel' && typeof front.panel === 'string') next = front.panel;
  else if (front?.kind === 'native') next = null;
  if (next && !list.some(item => item?.kind === 'panel' && item.panel === next)) next = null;
  if (next === _panelWindowInFront) return;
  _panelWindowInFront = next;
  applySidebarPanelScopes();
});

/** Re-evaluate every mounted accordion when the active workspace panel changes. */
export function applySidebarPanelScopes() {
  const activePanelId = getActivePanelPluginId();
  const inFront = _panelWindowInFront && isWindowedPanel(_panelWindowInFront) ? _panelWindowInFront : null;
  const registeredPanelIds = new Set(listPanelPlugins().map(plugin => plugin.id));
  for (const section of sections()) {
    const scope = sectionPanelScope(section);
    // A scope whose plugin is temporarily unavailable must not strand the
    // accordion with no route back to its context menu. Treat it as Global
    // until that panel is registered again, while preserving the preference.
    const availableScopes = scope.filter(id => registeredPanelIds.has(id));
    section.hidden = availableScopes.length > 0 && !availableScopes.includes(activePanelId) && !(inFront && availableScopes.includes(inFront));
  }
}

function setSectionPanelScope(section, panelId) {
  const id = sectionId(section);
  const scope = sectionPanelScope(section);
  const next = panelId
    ? (scope.includes(panelId) ? scope.filter(item => item !== panelId) : [...scope, panelId])
    : [];
  const fallback = defaultPanelScope(section);
  const sameAsDefault = next.length === fallback.length && next.every(item => fallback.includes(item));
  if (sameAsDefault) delete sidebarState.panelScopes[id];
  else sidebarState.panelScopes[id] = next; // [] = Global, kept so a default can't override it
  applySidebarPanelScopes();
  save();
}

function dataNumber(section, key, fallback = null) {
  const value = Number(section.dataset[key]);
  return Number.isFinite(value) ? value : fallback;
}

function configuredSectionHeight(section) {
  if (section.dataset.resizable === 'false') return null;
  const id = sectionId(section);
  if (Object.prototype.hasOwnProperty.call(sidebarState.sectionHeights, id)) {
    const saved = sidebarState.sectionHeights[id];
    // Older builds stored "auto" when the resize edge was double-clicked.
    // Treat that as a reset to natural/plugin-defined height.
    if (saved !== 'auto' && Number.isFinite(saved)) return saved;
  }
  return dataNumber(section, 'defaultHeight');
}

function clampSectionHeight(section, height) {
  const minimum = Math.max(DEFAULT_SECTION_RESIZE_STEP, dataNumber(section, 'minHeight', DEFAULT_SECTION_RESIZE_STEP));
  return Math.round(Math.max(minimum, height));
}

function snapSectionHeight(section, height) {
  const step = Math.max(1, dataNumber(section, 'resizeStep', DEFAULT_SECTION_RESIZE_STEP));
  const origin = dataNumber(section, 'defaultHeight', DEFAULT_SECTION_RESIZE_STEP);
  return clampSectionHeight(section, origin + Math.round((height - origin) / step) * step);
}

function applySectionHeight(section, previewHeight) {
  const height = previewHeight ?? configuredSectionHeight(section);
  const custom = Number.isFinite(height);
  section.classList.toggle('has-custom-height', custom);
  if (custom) section.style.setProperty('--sidebar-section-height', `${clampSectionHeight(section, height)}px`);
  else section.style.removeProperty('--sidebar-section-height');
}

function applySidebarSectionHeights() {
  sections().forEach(section => applySectionHeight(section));
}

function setSectionHeight(section, height) {
  const id = sectionId(section);
  if (height === null) delete sidebarState.sectionHeights[id];
  else sidebarState.sectionHeights[id] = snapSectionHeight(section, height);
  applySectionHeight(section);
  save();
}

function attachSectionResizeHandle(section) {
  let resizeHandle = section.querySelector('.fin-section-resize-handle');
  if (section.dataset.resizable === 'false') {
    resizeHandle?.remove();
    return;
  }
  if (!resizeHandle) {
    resizeHandle = section.ownerDocument.createElement('div');
    resizeHandle.className = 'fin-section-resize-handle';
    resizeHandle.setAttribute('role', 'separator');
    resizeHandle.setAttribute('aria-orientation', 'horizontal');
    resizeHandle.tabIndex = 0;
    resizeHandle.setAttribute('aria-label', 'Resize sidebar section');
    section.appendChild(resizeHandle);
  }

  let resize = null;
  resizeHandle.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !section.classList.contains('open')) return;
    event.preventDefault();
    event.stopPropagation();
    const body = section.querySelector('.fin-section-body');
    const startHeight = body?.getBoundingClientRect().height || 80;
    resize = { pointerId: event.pointerId, startY: event.clientY, startHeight, previewHeight: startHeight };
    resizeHandle.setPointerCapture(event.pointerId);
    section.classList.add('resizing');
    sidebarDocument().body.classList.add('sidebar-section-resizing');
  });
  resizeHandle.addEventListener('pointermove', event => {
    if (!resize || event.pointerId !== resize.pointerId) return;
    resize.previewHeight = snapSectionHeight(section, resize.startHeight + event.clientY - resize.startY);
    applySectionHeight(section, resize.previewHeight);
  });
  const finishResize = event => {
    if (!resize || event.pointerId !== resize.pointerId) return;
    const height = resize.previewHeight;
    resize = null;
    section.classList.remove('resizing');
    sidebarDocument().body.classList.remove('sidebar-section-resizing');
    setSectionHeight(section, height);
  };
  resizeHandle.addEventListener('pointerup', finishResize);
  resizeHandle.addEventListener('pointercancel', event => {
    if (!resize || event.pointerId !== resize.pointerId) return;
    resize = null;
    section.classList.remove('resizing');
    sidebarDocument().body.classList.remove('sidebar-section-resizing');
    applySectionHeight(section);
  });
  resizeHandle.addEventListener('dblclick', event => {
    event.preventDefault();
    event.stopPropagation();
    setSectionHeight(section, null);
  });
  resizeHandle.addEventListener('keydown', event => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown' && event.key !== 'Home') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Home') {
      setSectionHeight(section, null);
      return;
    }
    const body = section.querySelector('.fin-section-body');
    const current = body?.getBoundingClientRect().height || configuredSectionHeight(section);
    const step = Math.max(1, dataNumber(section, 'resizeStep', DEFAULT_SECTION_RESIZE_STEP));
    setSectionHeight(section, current + (event.key === 'ArrowDown' ? step : -step));
  });
}

function applyDockedSections() {
  const normalHost = scrollRegion();
  const dockHost = bottomDock();
  const topHost = topDock();
  if (!normalHost || !dockHost || !topHost) return;
  for (const section of sections()) {
    const docked = isDocked(section);
    section.classList.toggle('docked-bottom', docked === 'bottom');
    section.classList.toggle('docked-top', docked === 'top');
    if (!docked && section.parentElement !== normalHost) place(normalHost, section);
  }
  const byIds = ids => ids.map(id => sections().find(item => sectionId(item) === id)).filter(Boolean);
  arrange(dockHost, byIds(sidebarState.dockedSections));
  arrange(topHost, byIds(sidebarState.topDockedSections));
  applySidebarSectionHeights();
}

function setSectionDocked(section, docked) {
  const id = sectionId(section);
  sidebarState.dockedSections = sidebarState.dockedSections.filter(item => item !== id);
  sidebarState.topDockedSections = sidebarState.topDockedSections.filter(item => item !== id);
  if (docked === 'bottom') sidebarState.dockedSections.push(id);
  if (docked === 'top') sidebarState.topDockedSections.push(id);
  applyDockedSections();
  saveOrder();
  save();
}

function saveOpenSections() {
  sidebarState.openSections = sections()
    .filter(section => section.classList.contains('open'))
    .map((section, index) => sectionId(section, index));
  save();
}

export function restoreSidebarOpenState() {
  const openIds = new Set(sidebarState.openSections);
  sections().forEach((section, index) => {
    section.classList.toggle('open', openIds.has(sectionId(section, index)));
  });
}

function saveOrder() {
  sidebarState.order = sections().map((section, index) => sectionId(section, index));
  // Keep preferences for temporarily unmounted sections while saving dock order.
  for (const [key, host] of [['dockedSections', bottomDock()], ['topDockedSections', topDock()]]) {
    const ids = [...(host?.children || [])].filter(item => item.matches('.fin-section')).map(item => sectionId(item));
    sidebarState[key] = [...ids, ...sidebarState[key].filter(id => !ids.includes(id))];
  }
  save();
}

function migrateLegacyOrder() {
  if (sidebarState.order.length) return;
  try {
    const legacy = JSON.parse(localStorage.getItem(LEGACY_ORDER_KEY));
    if (Array.isArray(legacy) && legacy.length) {
      sidebarState.order = legacy;
      save();
    }
  } catch {}
  localStorage.removeItem(LEGACY_ORDER_KEY);
}

export function restoreSidebarOrder() {
  const host = scrollRegion();
  if (!host) return;
  sections().forEach(sectionId);
  migrateLegacyOrder();
  arrange(host, sidebarState.order.map(id => sections().find(section => section.dataset.sid === id)).filter(Boolean));
  applyDockedSections();
}

export function attachSidebarSection(section, { contextMenuItems } = {}) {
  if (!section || wiredSections.has(section)) return;
  wiredSections.add(section);
  const handle = section.querySelector('.fin-section-label');
  attachSectionResizeHandle(section);
  applySectionHeight(section);

  handle?.addEventListener('click', event => {
    if (event.target.closest('.sd-action, .lib-header-actions, .fin-section-header-extra, input, button')) return;
    event.stopPropagation();
    if (section.dataset.justDragged) { delete section.dataset.justDragged; return; }
    section.classList.toggle('open');
    saveOpenSections();
  });
  section.addEventListener('contextmenu', event => {
    event.preventDefault();
    event.stopPropagation();
    const docked = isDocked(section);
    const label = section.querySelector('.fin-section-name')?.textContent?.trim() || 'Accordion';
    const showMenu = () => {
      const scope = sectionPanelScope(section);
      const panelChoices = listPanelPlugins().map(plugin => ({
        id: `sidebar.scope.${plugin.id}`,
        label: `${scope.includes(plugin.id) ? '✓ ' : ''}${plugin.label}`,
        run: () => { setSectionPanelScope(section, plugin.id); showMenu(); },
      }));
      let settingsItems = [];
      try {
        const contributed = contextMenuItems?.();
        if (Array.isArray(contributed)) {
          settingsItems = contributed.filter(item => item && (
            item.type === 'separator' || item.type === 'meta' ||
            (typeof item.label === 'string' && typeof item.run === 'function')
          ));
        }
      } catch (error) {
        console.error('[sidebar] context menu settings failed for', section.id, error);
      }
      openMenuAt(event, [
        { type: 'meta', label },
        { type: 'separator' },
        { type: 'meta', label: 'Show in' },
        {
          id: 'sidebar.scope.global',
          label: `${scope.length ? '' : '✓ '}Global`,
          run: () => { setSectionPanelScope(section, null); showMenu(); },
        },
        ...panelChoices,
        { type: 'separator' },
        {
          id: docked === 'top' ? 'sidebar.release-top' : 'sidebar.dock-top',
          label: docked === 'top' ? 'Release from top' : 'Dock to top',
          run: () => setSectionDocked(section, docked === 'top' ? null : 'top'),
        },
        {
          id: docked === 'bottom' ? 'sidebar.release-bottom' : 'sidebar.dock-bottom',
          label: docked === 'bottom' ? 'Release from bottom' : 'Dock to bottom',
          run: () => setSectionDocked(section, docked === 'bottom' ? null : 'bottom'),
        },
        ...(settingsItems.length ? [
          { type: 'separator' },
          { type: 'meta', label: 'Settings' },
          ...settingsItems,
        ] : []),
      ]);
    };
    showMenu();
  });
  applySidebarPanelScopes();
  handle?.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('.sd-action, .lib-header-actions, .fin-section-header-extra, input, button')) return;
    dragSection(section, handle, event);
  });
}

/**
 * Moving a widget by its header, with pointer events: the browser's own
 * drag and drop goes through the compositor on Wayland, and over a widget's
 * body its events went into that widget's frame, not here, so a widget only
 * moved over another's header. The pointer is captured, and frames take no
 * pointer while it moves. It moves among the widgets of its own place
 * (the list, or a dock); a click without moving still opens and closes it.
 */
function dragSection(section, handle, down) {
  const startY = down.clientY;
  let moved = false;
  try { handle.setPointerCapture(down.pointerId); } catch { /* the pointer's gone */ }
  const move = event => {
    if (!moved) {
      if (Math.abs(event.clientY - startY) < 5) return;
      moved = true;
      section.style.opacity = '0.35';
      sidebarDocument().documentElement.classList.add('sidebar-dragging');
    }
    const parent = section.parentElement;
    const over = [...parent.children].find(item => item !== section && item.matches('.fin-section') && (() => {
      const box = item.getBoundingClientRect();
      return event.clientY >= box.top && event.clientY < box.bottom;
    })());
    sections().forEach(item => item.classList.toggle('drag-over', item === over));
    if (!over) return;
    const box = over.getBoundingClientRect();
    if (event.clientY > box.top + box.height / 2) place(parent, section, over.nextElementSibling);
    else place(parent, section, over);
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    handle.removeEventListener('lostpointercapture', end);
    if (!moved) return;
    moved = false;
    section.dataset.justDragged = '1'; // the click this pointerup makes
    setTimeout(() => { delete section.dataset.justDragged; }, 0);
    section.style.opacity = '';
    sidebarDocument().documentElement.classList.remove('sidebar-dragging');
    sections().forEach(item => item.classList.remove('drag-over'));
    saveOrder();
    applyDockedSections();
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('lostpointercapture', end);
}

export function openSidebar() {
  sidebarDocument().getElementById('settings-drawer')?.classList.add('open');
  document.body.classList.add('drawer-open');
  sidebarState.open = true;
  save();
}

export function closeSidebar() {
  closeMenuIn(sidebarDocument()); // not left open for the next time it's shown
  sidebarDocument().getElementById('settings-drawer')?.classList.remove('open');
  document.body.classList.remove('drawer-open');
  sidebarState.open = false;
  save();
}

export function toggleSidebar() {
  sidebarState.open ? closeSidebar() : openSidebar();
}

document.getElementById('acc-sidebar')?.addEventListener('click', event => {
  event.stopImmediatePropagation();
  event.stopPropagation();
  toggleSidebar();
}, true);

document.getElementById('acc-plugin-settings')?.addEventListener('click', event => {
  event.stopImmediatePropagation();
  event.stopPropagation();
  toggleSettings();
}, true);

// Ctrl+Shift+` opens and closes the sidebar and Ctrl+` Settings, from
// anywhere, even while typing (shortcuts.js; keymap.mjs has every key).
// Moving the sidebar to the other side is a command (rev/sidebar-side).
onShortcut('sidebar', () => toggleSidebar());
onShortcut('settings', () => toggleSettings());

/** The sidebar to the other side of the window (rev/sidebar-side). */
export function flipSidebarSide() {
  setSidebarPosition(appearanceState.sidebarPosition === 'left' ? 'right' : 'left');
}

// An older event name for the same (e2e scripts).
window.addEventListener('atmos:toggle-sidebar', () => toggleSidebar());

sidebarDocument().getElementById('sidebar-footer-settings')?.addEventListener('click', event => {
  event.stopPropagation();
  // The taskbar's Settings with an extension waiting: on the extension manager.
  if (extensionAttention.length && event.currentTarget.closest('.is-taskbar')) {
    import('./settings-menu.js')
      .then(module => module.openExtensionManager())
      .catch(error => console.warn('[settings] settings menu failed to load:', error.message));
    return;
  }
  openSettings();
});

// The Extensions button: opens Settings on the extension manager, and turns
// the negative colour when a community extension waits for approval, an
// update is available, a change waits for a restart, or an extension failed
// to load. The tooltip says which.
const extensionsButton = sidebarDocument().getElementById('sidebar-footer-extensions');
extensionsButton?.addEventListener('click', event => {
  event.stopPropagation();
  import('./settings-menu.js')
    .then(module => module.openExtensionManager())
    .catch(error => console.warn('[settings] settings menu failed to load:', error.message));
});

function describeExtensionAttention(summary) {
  const lines = [];
  // A community extension copied in by hand shows nothing until approved.
  const approvals = summary?.approvals || [];
  if (approvals.length) {
    lines.push(approvals.length === 1
      ? `${approvals[0].name} needs your approval`
      : `${approvals.length} extensions need your approval`);
  }
  if (summary?.problems?.length) {
    lines.push(summary.problems.length === 1
      ? `${summary.problems[0].name} didn't load`
      : `${summary.problems.length} extensions didn't load`);
  }
  if (summary?.updates) lines.push(`${summary.updates} update${summary.updates === 1 ? '' : 's'} available`);
  if (summary?.pending) lines.push('Restart to apply changes');
  return lines;
}

function showExtensionAttention(summary) {
  const lines = describeExtensionAttention(summary);
  extensionAttention = lines;
  if (!extensionsButton) return;
  extensionsButton.classList.toggle('attention', lines.length > 0);
  const label = lines.length ? `Extensions: ${lines.join(', ')}` : 'Extensions';
  extensionsButton.title = label;
  extensionsButton.setAttribute('aria-label', label);
}

function showManagerSummary(summary) {
  showExtensionAttention(summary);
  footerUpdate = describeAtmosUpdate(summary);
  renderFooterVersion();
}

// Only in Atmos's own page (index.html), where the sidebar is: a panel's
// window loads this module too (through the frame host) and may not ask for
// these (the main process refused them, in the session's log, 9 October).
if (/\/index\.html$/.test(location.pathname)) {
  window.atmosCore?.extensionManager?.onChange?.(payload => showManagerSummary(payload?.summary));
  Promise.resolve(window.atmosCore?.extensionManager?.status?.())
    .then(payload => showManagerSummary(payload?.summary))
    .catch(() => {});
  loadSidebarFooterVersion();
}

// The back button does nothing, in this page and in the sidebar's window
// (step 7) alike. The middle button is the page's own: a middle click no
// longer opens Settings (it did until 15 October 2026), so it scrolls
// (Chromium's autoscroll, main.js) and pastes where Linux pastes with it.
const _listening = new WeakSet();
function listenForPointerGestures(doc) {
  if (_listening.has(doc)) return;
  _listening.add(doc);
  // The mouse back button does nothing in Atmos's own page (it used to switch
  // panels). Chromium treats it as "go back" unless mousedown is cancelled,
  // which would take the page or a frame back through its history. Pages in
  // Atmos Browser are their own web contents and keep it.
  for (const type of ['mousedown', 'mouseup', 'auxclick']) {
    doc.addEventListener(type, event => { if (event.button === 3) event.preventDefault(); });
  }
}
listenForPointerGestures(document);
onSidebarDocument(listenForPointerGestures);

sections().forEach(attachSidebarSection);
onStateLoaded(() => {
  const drawer = sidebarDocument().getElementById('settings-drawer');
  drawer?.classList.toggle('open', sidebarState.open);
  document.body.classList.toggle('drawer-open', sidebarState.open);
  restoreSidebarOrder();
  restoreSidebarOpenState();
  applySidebarPanelScopes();
  applySidebarSectionHeights();
});

window.addEventListener('atmos:active-panel-changed', applySidebarPanelScopes);
window.addEventListener('resize', applySidebarSectionHeights);

panel()?.addEventListener('wheel', event => event.stopPropagation(), { passive: true });

// ── Widgets by command (rev/widget, command-list.js) ─────────────────────────

const widgetSection = id => sidebarDocument().getElementById(`fin-section-${id}`);

/** The sidebar's widgets, in sidebar order: { id, label, enabled, open, docked, away }. */
export function listSidebarWidgets() {
  const position = new Map(sections().map((section, index) => [section.id, index]));
  return getRegisteredSections()
    .map(widget => {
      const section = widgetSection(widget.id);
      return {
        id: widget.id, label: widget.label, enabled: widget.enabled && !!section,
        open: !!section?.classList.contains('open'), docked: section ? isDocked(section) : null,
        away: !!section?.hidden,
      };
    })
    .sort((a, b) => (position.get(`fin-section-${a.id}`) ?? 1e9) - (position.get(`fin-section-${b.id}`) ?? 1e9));
}

/** Draw the eye to a widget a command just changed. */
function ping(section) {
  section.classList.remove('is-pinged');
  void section.offsetWidth;
  section.classList.add('is-pinged');
  setTimeout(() => section.classList.remove('is-pinged'), 1200);
}

/**
 * `rev/widget <id>:<action>`: show (the sidebar opened on it, put back if
 * hidden), fold, unfold, top, bottom, release, hide; for "all", fold and
 * unfold every widget. The sidebar opens to show what changed. Returns
 * what happened, said for a moment where the bar was.
 */
export function runWidgetCommand(id, action) {
  if (id === 'all') {
    const open = action === 'unfold';
    sections().filter(section => !section.hidden).forEach(section => section.classList.toggle('open', open));
    saveOpenSections();
    openSidebar();
    return open ? 'Every widget unfolded' : 'Every widget folded';
  }
  const widget = getRegisteredSections().find(item => item.id === id);
  if (!widget) return 'That widget is gone';
  if (action === 'hide') {
    setSectionEnabled(id, false);
    return `${widget.label} hidden: rev/widget ${widget.label} brings it back`;
  }
  if (!widgetSection(id)) setSectionEnabled(id, true);
  const section = widgetSection(id);
  if (!section) return `${widget.label} couldn't be shown`;
  openSidebar();
  let said = null;
  if (action === 'show' || action === 'unfold') section.classList.add('open');
  else if (action === 'fold') { section.classList.remove('open'); said = `${widget.label} folded`; }
  else if (action === 'top' || action === 'bottom') { setSectionDocked(section, action); said = `${widget.label} docked to the ${action}`; }
  else if (action === 'release') { setSectionDocked(section, null); said = `${widget.label} undocked`; }
  saveOpenSections();
  if (section.hidden) {
    const scope = sectionPanelScope(section);
    const names = listPanelPlugins().filter(plugin => scope.includes(plugin.id)).map(plugin => plugin.label);
    return `${widget.label} shows beside ${names.join(' and ') || 'another panel'}`;
  }
  requestAnimationFrame(() => {
    section.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    ping(section);
  });
  return said;
}
