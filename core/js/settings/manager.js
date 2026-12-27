/**
 * The extension manager as Settings sees it (extension-manager.cjs, in the main process): what it last said, asking
 * it for something, and the rows and buttons that do.
 */
import { view, manager, EXTENSIONS_PAGE_ID } from './state.js';
import { escapeHtml } from '../core/escape-html.js';
import { extensionIconHtml } from './controls.js';

export async function refreshExtensions() {
  try {
    const [plugins, services] = await Promise.all([
      window.atmosCore?.listPlugins?.() ?? [],
      window.atmosCore?.listServices?.() ?? [],
    ]);
    view.extensions = { Plugins: plugins, Services: services };
    if (!view.overlay?.classList.contains('open')) return;
    view.redraw();
  } catch (error) {
    console.warn('[settings] failed to discover extensions:', error.message);
  }
}

export function managerAttentionCount() {
  const summary = manager.latest?.summary;
  return summary ? (summary.updates || 0) + (summary.pending || 0) + (summary.problems?.length || 0) + (summary.approvals?.length || 0) : 0;
}

/** Settings on an extension's own card (from "Review" on the Extensions page, or elsewhere). */
export function openExtensionCard(kind, id) {
  manager.mode = 'installed';
  // Its own page in the store (6 Dec): its switch, approval and details are there.
  manager.tab = 'installed';
  manager.detail = `${kind}:${id}`;
  manager.confirmRemove = null;
  // Every one is on Extensions (the extension manager), what's built in at its foot (28 Oct).
  const page = EXTENSIONS_PAGE_ID;
  if (!view.overlay?.classList.contains('open') && !view.window) { view.page = page; view.searchTerm = ''; view.open(); }
  else view.goTo(page);
  const show = () => {
    const card = view.listEl?.querySelector(`.sm-extension-card[data-key="${CSS.escape(`${kind}:${id}`)}"]`);
    if (!card) return false;
    card.scrollIntoView({ block: 'center' });
    card.classList.add('sm-card-highlight');
    setTimeout(() => card.classList.remove('sm-card-highlight'), 1600);
    return true;
  };
  // The list may still be arriving (openSettingsMenu refreshes it).
  if (!show()) setTimeout(show, 250);
}

/**
 * An extension's settings (28 Oct): Settings on its card, and its Settings pressed: its window shows them (its panel's,
 * or one for them alone), or with Atmos as one window, its card. Resolves once asked (false: it has none here).
 */
export async function openExtensionSettings(kind, id) {
  openExtensionCard(kind, id);
  for (let tries = 0; tries < 40; tries += 1) {
    const card = view.listEl?.querySelector(`.sm-extension-card[data-key="${CSS.escape(`${kind}:${id}`)}"]`);
    const button = card?.querySelector('[data-extension-settings]');
    if (button) {
      if (card.querySelector('[data-extension-settings-body]')?.hidden !== false) button.click();
      return true;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  return false;
}

function _setManager(payload) {
  if (!payload?.status) return;
  manager.latest = { status: payload.status, summary: payload.summary, devFolders: payload.devFolders || [] };
  if (!view.overlay?.classList.contains('open')) return;
  view.renderAtmos();
  if (view.page === EXTENSIONS_PAGE_ID) view.redraw();
  else view.renderNav();
}

export async function loadManager() {
  const api = window.atmosCore?.extensionManager;
  if (!api) return;
  if (!manager.subscribed) {
    manager.subscribed = true;
    api.onChange(payload => {
      _setManager(payload);
      // Installed lists (versions, "Used by") may have changed too.
      void refreshExtensions();
    });
  }
  try { _setManager(await api.status()); } catch (error) { console.warn('[settings] extension manager unavailable:', error.message); }
}

/** Run a manager request, showing it as busy and its error beside `key`. */
export async function managerRequest(key, run) {
  manager.busy.add(key);
  manager.error = null;
  view.renderAtmos();
  view.renderList();
  try {
    const payload = await run(window.atmosCore.extensionManager);
    if (payload?.status) _setManager(payload);
    return payload;
  } catch (error) {
    manager.error = { key, message: String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '') };
    return null;
  } finally {
    manager.busy.delete(key);
    view.renderAtmos();
    if (view.page === EXTENSIONS_PAGE_ID) view.renderList();
  }
}

export function managerErrorHtml(key) {
  return manager.error?.key === key ? `<div class="sm-trust-error">${escapeHtml(manager.error.message)}</div>` : '';
}

/**
 * What an extension needs, as chips: its required dependencies ("Needs"),
 * its optional ones ("Optional"), and for a service what uses it ("Used by").
 * `dependencies` is [{ name, optional }]; `usedBy` is [{ name }].
 */
export function needsHtml({ dependencies = [], usedBy = [] } = {}) {
  const chips = (items, extra = '') => items.map(item => `<span class="sm-manager-chip${extra}">${escapeHtml(item.name)}</span>`).join('');
  // System services (Audio, Wallpaper) are always there: not worth a chip.
  const required = dependencies.filter(dep => !dep.optional && !dep.system);
  const optional = dependencies.filter(dep => dep.optional && !dep.system);
  const parts = [];
  if (required.length) parts.push(`<span class="sm-manager-needs-label">Needs</span>${chips(required)}`);
  if (optional.length) parts.push(`<span class="sm-manager-needs-label">Optional</span>${chips(optional, ' optional')}`);
  if (usedBy.length) parts.push(`<span class="sm-manager-needs-label">Used by</span>${chips(usedBy, ' used-by')}`);
  return parts.length ? `<div class="sm-manager-needs">${parts.join('')}</div>` : '';
}

/** Rows split into Plugins and Services, each a list or grid of cards. */
export function groupByKind(items, render) {
  const out = [];
  for (const [kind, label] of [['plugin', 'Plugins'], ['service', 'Services']]) {
    const mine = items.filter(item => item.kind === kind);
    if (!mine.length) continue;
    out.push(`<div class="sm-manager-subheading">${label}<span>${mine.length}</span></div>`);
    out.push(`<div class="sm-card-group">${mine.map(render).join('')}</div>`);
  }
  return out.join('');
}

export function managerRow({ key, name, detail, actions = '', extra = '', needs = '' }) {
  const running = [...view.extensions.Plugins, ...view.extensions.Services].find(item => `${item.kind}:${item.id}` === key);
  return `
    <div class="sm-card sm-manager-row" data-key="${escapeHtml(key)}">
      <div class="sm-card-main sm-manager-main">
        <div class="sm-icon">${extensionIconHtml(running)}</div>
        <div class="sm-card-text">
          <div class="sm-card-name">${name}</div>
          <div class="sm-card-detail">${detail}</div>
          ${needs}
        </div>
        <div class="sm-manager-actions">${actions}</div>
      </div>
      ${extra}
      ${managerErrorHtml(key)}
    </div>`;
}

export function managerButton(action, label, { key, primary = false, busyLabel = null } = {}) {
  const busy = key && manager.busy.has(key);
  return `<button type="button" class="${primary ? 'sm-restart-button' : 'sm-trust-secondary'}" data-manager-action="${action}"${busy ? ' disabled' : ''}>${escapeHtml(busy && busyLabel ? busyLabel : label)}</button>`;
}

/**
 * Optional extensions a row's extension can use (its optional dependencies
 * that a source has and that aren't installed), each with its own Install.
 */
/** What an extension waiting for a restart needs and nothing brings (status.missing): said at once. */
export function missingHtml(key) {
  const item = (manager.latest?.status?.missing || []).find(entry => `${entry.kind}:${entry.id}` === key);
  if (!item) return '';
  return item.needs.map(dep => `<div class="sm-trust-note sm-trust-alert">${escapeHtml(item.name)} needs ${escapeHtml(dep.name)}${dep.range && dep.range !== '*' ? ` ${escapeHtml(dep.range)}` : ''} — add it from a file</div>`).join('');
}

/** Each file of the last Add from a file: what it added, or why it couldn't. */
export function fileResultsHtml() {
  if (!manager.fileResults?.length) return '';
  return `<div class="sm-manager-file-results">${manager.fileResults.map(result => (result.error
    ? `<div class="sm-trust-note sm-trust-alert">${escapeHtml(result.file)}: ${escapeHtml(result.error)}</div>`
    : `<div class="sm-trust-note">${escapeHtml(result.file)}: ${escapeHtml((result.changes || []).map(change => `${change.displayName || change.id} ${change.version}`).join(', '))}, ${(result.changes || []).every(change => change.now) ? 'installed' : 'installed at the next restart'}</div>`)).join('')}</div>`;
}

export function optionalOffersHtml(key) {
  const offers = manager.latest?.status?.optional?.[key] || [];
  return offers.map(offer => {
    const target = `${offer.kind}:${offer.id}`;
    const busy = manager.busy.has(target);
    return `
      <div class="sm-trust-note sm-manager-optional" data-target="${escapeHtml(target)}">
        <span>Optional: ${escapeHtml(offer.displayName || offer.id)} ${escapeHtml(offer.version)}${offer.description ? ` · ${escapeHtml(offer.description)}` : ''}</span>
        <button type="button" class="sm-trust-secondary" data-manager-action="install-optional"${busy ? ' disabled' : ''}>${busy ? 'Downloading…' : 'Install'}</button>
        ${managerErrorHtml(target)}
      </div>`;
  }).join('');
}

/** The manager's buttons, switches and forms on the page just drawn (Extensions, or Atmos's own). */
export function wireManagerActions() {
  view.headerActionsEl.querySelectorAll('[data-extensions-mode]').forEach(button => button.addEventListener('click', () => {
    if (manager.mode === button.dataset.extensionsMode) return;
    manager.mode = button.dataset.extensionsMode;
    view.searchTerm = '';
    view.searchEl.value = '';
    view.renderList();
  }));
  view.listEl.querySelector('.sm-manager-add-source')?.addEventListener('submit', event => {
    event.preventDefault();
    view.listEl.querySelector('.sm-manager-add-source [data-manager-action="add-source"]')?.click();
  });

  [...view.listEl.querySelectorAll('[data-manager-action]'), ...view.headerActionsEl.querySelectorAll('[data-manager-action]')]
    .forEach(button => button.addEventListener('click', event => onManagerAction(event, button)));
}

/** A manager button pressed: on a page, or in Atmos's own block above the page list. */
export function onManagerAction(event, button) {
  event.preventDefault();
  const action = button.dataset.managerAction;
  const row = button.closest('[data-key]');
  const key = row?.dataset.key;
  const [kind, id] = (key || '').split(':');
  if (action === 'restart') return window.atmosCore?.restartAtmos?.();
  if (action === 'review') return openExtensionCard(kind, id);
  if (action === 'check') return managerRequest('check', api => api.checkForUpdates());
  if (action === 'download-atmos') return managerRequest('atmos', api => api.openAtmosDownload());
  if (action === 'atmos-page') return managerRequest('atmos-page', api => api.openAtmosDownload());
  if (action === 'get-atmos') return managerRequest('atmos', api => api.downloadAtmosUpdate());
  if (action === 'install-atmos') return managerRequest('atmos', api => api.installAtmosUpdate());
  if (action === 'install') return managerRequest(key, api => api.install(kind, id));
  if (action === 'install-optional') {
    const target = button.closest('[data-target]')?.dataset.target || '';
    const [targetKind, targetId] = target.split(':');
    return managerRequest(target, api => api.install(targetKind, targetId));
  }
  // A removal undone: its card is drawn again as it is now (stopped this session, if it was).
  if (action === 'cancel') return managerRequest(key, api => api.cancel(kind, id)).then(payload => (payload ? refreshExtensions() : null));
  if (action === 'ask-remove') { manager.confirmRemove = key; manager.error = null; return view.renderList(); }
  if (action === 'keep') { manager.confirmRemove = null; return view.renderList(); }
  if (action === 'remove') {
    const deleteData = row.querySelector('input[value="delete"]')?.checked === true;
    const also = [...row.querySelectorAll('input[data-also-remove]:checked')].map(input => input.dataset.alsoRemove.split(':'));
    // The extension first, so what only it needed is free to go.
    return managerRequest(key, async api => {
      let payload = await api.remove(kind, id, { deleteData });
      for (const [alsoKind, alsoId] of also) payload = await api.remove(alsoKind, alsoId, { deleteData });
      return payload;
    }).then(async payload => {
      if (payload) manager.confirmRemove = null;
      // Whether it stopped at once (main.js _stopRemovedNow): the cards say.
      if (payload) await refreshExtensions();
      view.renderList();
    });
  }
  if (action === 'remove-source') {
    const location = button.closest('[data-location]')?.dataset.location;
    return managerRequest('source', api => api.removeSource(location));
  }
  if (action === 'forget-dev-folder') {
    const folder = button.closest('[data-location]')?.dataset.location;
    if (!folder) return undefined;
    return managerRequest('devfolder', api => api.forgetDevFolder(folder));
  }
  // Atmos asks which file or folder; once added, the list shows it (waiting for a restart, or running).
  if (action === 'add-file' || action === 'develop-folder') {
    const key = action === 'add-file' ? 'file' : 'folder';
    if (action === 'add-file') manager.fileResults = null;
    return managerRequest(key, api => (action === 'add-file' ? api.addFromFile() : api.developFolder())).then(payload => {
      if (!payload || payload.canceled) return;
      if (action === 'add-file') {
        manager.fileResults = payload.results || null;
        // Nothing added: stay beside the button, where each file's reason shows.
        if (!(payload.changes || []).length) return view.renderList();
      }
      manager.mode = 'installed';
      view.renderList();
    });
  }
  if (action === 'show-add-source') {
    manager.addingSource = true;
    manager.error = null;
    view.renderList();
    return view.listEl.querySelector('.sm-manager-add-source input')?.focus();
  }
  if (action === 'cancel-add-source') { manager.addingSource = false; manager.error = null; return view.renderList(); }
  if (action === 'add-source') {
    const input = view.listEl.querySelector('.sm-manager-add-source input');
    const value = input?.value || '';
    return managerRequest('source', api => api.addSource(value)).then(payload => {
      if (payload) { manager.addingSource = false; view.renderList(); }
      else {
        const again = view.listEl.querySelector('.sm-manager-add-source input');
        if (again) { again.value = value; again.focus(); }
      }
    });
  }
  return undefined;
}
