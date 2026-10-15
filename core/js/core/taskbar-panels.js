/**
 * The taskbar's middle (taskbar.js): the panels shown this session, in the
 * order first opened (open-panels.js), so they stay where they are as you
 * switch. A click shows one; a middle- or right-click closes it (off the
 * bar and the switcher; the most recent other one shows if it was
 * showing). The last one open can't be closed.
 *
 * Entries are { kind, id, label, icon, active, community }: 'panel' now; native windows
 * join as 'window' entries later (phase 3), drawn the same way. A community
 * extension's panel (`community`, the panel registry's record from its tier)
 * says so in its tooltip and has Core's ring on its icon (Q22).
 */
import { activatePanelPlugin, getActivePanelPluginId, listPanelPlugins } from './panel-registry.js';
import { createOpenPanels } from './open-panels.js';
import { escapeHtml } from './escape-html.js';
import { inSession, inShell } from './taskbar.js';
import { taskbarIcon } from './taskbar-icons.js';
import { markedName, markedTitle } from './community-mark.js';

const open = createOpenPanels();
let recent = []; // most recent first, to know which shows after a close

/** Whether a panel is open in the session (the switcher shows only those there). */
export function isPanelOpen(id) {
  return !inSession || open.has(id);
}

/** The bar's entries, in its order. */
export function taskbarEntries() {
  const plugins = new Map(listPanelPlugins().map(plugin => [plugin.id, plugin]));
  const active = getActivePanelPluginId();
  return open.list().filter(id => plugins.has(id)).map(id => ({
    kind: 'panel', id, label: plugins.get(id).label || id, icon: plugins.get(id).icon || '', active: id === active, community: plugins.get(id).community === true,
  }));
}

/** Close a panel (a middle- or right-click on it). */
export function closePanel(id) {
  const { closed, next } = open.close(id, { recent, active: getActivePanelPluginId() });
  if (!closed) return false;
  recent = recent.filter(other => other !== id);
  if (next) activatePanelPlugin(next);
  render();
  window.dispatchEvent(new CustomEvent('atmos:open-panels-changed'));
  return true;
}

/**
 * Icons only, as Windows' taskbar: the name on hover, a pill under the one
 * showing. A panel's own icon (its extension's), else the set's.
 */
function render() {
  // With the shell's windows, the taskbar is a window of its own: it's told (shell-link.js).
  if (inShell) {
    window.atmosCore?.shellLink?.send('panels', { list: taskbarEntries().map(entry => ({ id: entry.id, label: entry.label, icon: entry.icon || '', active: entry.active, community: entry.community })) });
    return;
  }
  const host = document.querySelector('#sidebar-footer .taskbar-panels');
  if (!host) return;
  host.innerHTML = taskbarEntries().map(entry => `
    <button type="button" class="taskbar-entry${entry.active ? ' active' : ''}${entry.community ? ' is-community' : ''}" role="tab" aria-selected="${entry.active}"
      data-kind="${entry.kind}" data-id="${escapeHtml(entry.id)}" title="${escapeHtml(markedTitle(entry.label, entry.community))}"
      aria-label="${escapeHtml(markedName(entry.label, entry.community))}" aria-description="Middle-click or right-click to close">
      <span class="taskbar-entry-icon" aria-hidden="true">${entry.icon || taskbarIcon('panel')}</span>${entry.community ? '<span class="taskbar-entry-mark" aria-hidden="true"></span>' : ''}
    </button>`).join('');
}

function noteShown() {
  const id = getActivePanelPluginId();
  if (!id) return;
  open.shown(id);
  recent = [id, ...recent.filter(other => other !== id)];
  render();
}

if (inSession) {
  const host = document.querySelector('#sidebar-footer .taskbar-panels');
  host?.addEventListener('click', event => {
    const entry = event.target.closest('.taskbar-entry');
    if (entry?.dataset.kind === 'panel') activatePanelPlugin(entry.dataset.id);
  });
  // Middle-click (auxclick) or right-click closes it; no menu of the page's.
  host?.addEventListener('auxclick', event => {
    const entry = event.target.closest('.taskbar-entry');
    if (event.button === 1 && entry) { event.preventDefault(); closePanel(entry.dataset.id); }
  });
  host?.addEventListener('mousedown', event => { if (event.button === 1) event.preventDefault(); }); // no autoscroll
  host?.addEventListener('contextmenu', event => {
    const entry = event.target.closest('.taskbar-entry');
    if (!entry) return;
    event.preventDefault();
    event.stopPropagation();
    closePanel(entry.dataset.id);
  });
  window.addEventListener('atmos:active-panel-changed', noteShown);
  noteShown();
}
