/**
 * Settings → Extensions: the page itself (Discover, Installed, Updates, and one extension's own page).
 */
import { manager, view, matchesSearch } from './state.js';
import {
  loadStoreMedia, loadGivenFolders, CHECK_ICON, storeItem, storeDetailHtml, storeGridHtml, storeCardHtml,
} from './store.js';
import { hasPendingRestart, wireInstalledCards } from './cards.js';
import { escapeHtml } from '../shared/escape-html.js';
import { formatWhen, extensionLabel, formatSize } from './controls.js';
import { MODE_SOURCES_ICON, renderSourcesList } from './sources.js';
import {
  managerErrorHtml, managerButton, optionalOffersHtml, wireManagerActions, managerRow, fileResultsHtml, missingHtml,
  groupByKind,
} from './manager.js';

/**
 * What removing `extension` would leave unused: installed, removable
 * extensions it depends on (and so on down) that nothing else installed
 * uses, and that aren't already being removed.
 */
function _leftUnused(extension, installed, pendingByKey) {
  const byRef = new Map(installed.map(item => [`${item.kind}:${item.id}`, item]));
  const going = new Set([`${extension.kind}:${extension.id}`,
    ...[...pendingByKey.values()].filter(change => change.action === 'remove').map(change => `${change.kind}:${change.id}`)]);
  const out = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const ref of going) {
      for (const dep of byRef.get(ref)?.dependencies || []) {
        const target = byRef.get(dep.ref);
        if (!target || going.has(dep.ref) || !target.removable || target.access === 'system') continue;
        if ((target.usedBy || []).some(user => !going.has(user.ref) && byRef.has(user.ref))) continue;
        going.add(dep.ref);
        out.push(target);
        changed = true;
      }
    }
  }
  return out;
}

function _openStoreDetail(key) {
  manager.detail = key;
  manager.confirmRemove = null;
  manager.error = null;
  view.renderList();
  if (view.scrollEl) view.scrollEl.scrollTop = 0;
}

/** The cards, tabs, links and pictures of the page just drawn. */
function _wireStore() {
  view.listEl.querySelectorAll('[data-store-open]').forEach(card => card.addEventListener('click', event => {
    if (event.target.closest('a, input, label, select, textarea, button:not([data-store-open-link])')) return;
    _openStoreDetail(card.dataset.storeOpen);
  }));
  view.listEl.querySelectorAll('[data-store-back]').forEach(button => button.addEventListener('click', () => {
    manager.detail = null;
    manager.confirmRemove = null;
    view.renderList();
  }));
  view.listEl.querySelectorAll('[data-store-link]').forEach(button => button.addEventListener('click', () => {
    void window.atmosCore?.web?.openExternal?.(button.dataset.storeLink);
  }));
  view.listEl.querySelectorAll('[data-store-shot]').forEach(button => button.addEventListener('click', () => {
    const open = !button.classList.contains('sx-shot-open');
    view.listEl.querySelectorAll('.sx-shot-open').forEach(other => other.classList.remove('sx-shot-open'));
    button.classList.toggle('sx-shot-open', open);
  }));
  view.headerActionsEl.querySelectorAll('[data-store-tab]').forEach(button => button.addEventListener('click', () => {
    manager.tab = button.dataset.storeTab;
    manager.detail = null;
    manager.mode = 'installed';
    manager.confirmRemove = null;
    view.renderList();
  }));
  view.headerActionsEl.querySelector('[data-store-sources]')?.addEventListener('click', () => {
    manager.mode = manager.mode === 'sources' ? 'installed' : 'sources';
    manager.detail = null;
    view.searchTerm = '';
    view.searchEl.value = '';
    view.renderList();
  });
  loadStoreMedia();
  loadGivenFolders();
}

export function renderExtensionManagerPage() {
  if (!window.atmosCore?.extensionManager) {
    view.listEl.innerHTML = '<div id="settings-menu-empty">The extension manager is not available.</div>';
    return;
  }
  if (!manager.latest) {
    view.listEl.innerHTML = '<div id="settings-menu-empty">Loading…</div>';
    return;
  }
  const { status, summary } = manager.latest;
  const pendingByKey = new Map(status.pending.map(change => [`${change.kind}:${change.id}`, change]));
  const installedExtensions = [...view.extensions.Plugins, ...view.extensions.Services];
  const sections = [];
  const sourcesMode = manager.mode === 'sources';
  const sourceTrouble = status.sources.some(source => source.ok === false);

  // What's installed, as Installed lists it: apps, then the services no app needs (29 Oct: one an app needs comes
  // and goes with it, its page says so; a search finds it).
  const needed = extension => (extension.usedBy || []).some(user => !user.optional);
  const mine = [...view.extensions.Plugins, ...view.extensions.Services.filter(item => item.access !== 'system' && (view.searchTerm || !needed(item)))];
  const updates = status.packages.filter(item => item.action === 'update' && !pendingByKey.has(`${item.kind}:${item.id}`));
  const matches = item => matchesSearch(item.name, item.id) || (view.searchTerm && matchesSearch(item.line || '', ''));

  // Beside the search box: restart when changes wait, the tabs, check now (when it last did, on hover), and the
  // sources (with a dot when one has a problem).
  const tab = (id, label) => `<button type="button" role="tab" data-store-tab="${id}" aria-selected="${!sourcesMode && manager.tab === id}">${label}</button>`;
  view.headerActionsEl.innerHTML = `
    ${status.pending.length || hasPendingRestart() ? '<button type="button" class="sm-restart-button" data-manager-action="restart">Restart to apply</button>' : ''}
    <span class="sx-tabs" role="tablist" aria-label="Extensions">
      ${tab('discover', 'Discover')}
      ${tab('installed', `Installed <span class="sx-count">${mine.length}</span>`)}
      ${tab('updates', `Updates${updates.length ? ` <span class="sx-pill">${updates.length}</span>` : ''}`)}
    </span>
    <button type="button" class="sx-icon-button" data-manager-action="check" title="${manager.busy.has('check') ? 'Checking…' : `Check for updates${status.checkedAt ? ` (checked ${escapeHtml(formatWhen(status.checkedAt))})` : ''}`}" aria-label="Check for updates"${manager.busy.has('check') ? ' disabled' : ''}>${CHECK_ICON}</button>
    <button type="button" class="sx-icon-button" data-store-sources aria-pressed="${sourcesMode}" title="${sourceTrouble ? 'Sources, files and folders: a source has a problem' : 'Sources, files and folders'}" aria-label="Sources, files and folders">${MODE_SOURCES_ICON}${sourceTrouble ? '<i class="sm-source-dot error"></i>' : ''}</button>`;
  sections.push(managerErrorHtml('check'));

  if (sourcesMode) {
    renderSourcesList(status, sections);
    _wireStore();
    return;
  }

  // Remove, and its confirmation, as each installed extension's page shows them.
  const controls = extension => {
    const key = `${extension.kind}:${extension.id}`;
    const change = pendingByKey.get(key);
    if (change?.action === 'remove') return { remove: managerButton('cancel', 'Undo', { key }), below: '', removing: change };
    if (!extension.removable || change) return { remove: '', below: '' };
    if (manager.confirmRemove !== key) return { remove: managerButton('ask-remove', 'Remove', { key }), below: optionalOffersHtml(key) };
    const bundled = extension.bundledFallback === true;
    const unused = _leftUnused(extension, installedExtensions, pendingByKey);
    return {
      remove: '',
      below: `
        <div class="sm-trust-note sm-trust-review sm-manager-confirm">
          <div>Remove ${escapeHtml(extensionLabel(extension))} when Atmos restarts?${bundled ? ' The version that comes with Atmos is used again.' : ''}</div>
          <label class="sm-manager-choice"><input type="radio" name="remove-data-${escapeHtml(key)}" value="keep" checked> Keep its settings and data</label>
          <label class="sm-manager-choice"><input type="radio" name="remove-data-${escapeHtml(key)}" value="delete"> Delete its settings and data</label>
          ${unused.length ? `<div class="sm-manager-also">Nothing else uses these; remove them too (what they saved stays):</div>
            ${unused.map(item => `<label class="sm-manager-choice"><input type="checkbox" data-also-remove="${escapeHtml(`${item.kind}:${item.id}`)}" checked> ${escapeHtml(extensionLabel(item))}</label>`).join('')}` : ''}
          <div class="sm-trust-actions">
            ${managerButton('remove', 'Remove', { key, primary: true })}
            <button type="button" class="sm-trust-secondary" data-manager-action="keep">Cancel</button>
          </div>
        </div>`,
    };
  };

  // An extension's own page.
  const detail = manager.detail ? storeItem(manager.detail) : null;
  if (manager.detail && !detail) manager.detail = null;
  if (detail) {
    sections.push(storeDetailHtml(detail, pendingByKey, controls));
    view.listEl.innerHTML = sections.join('');
    wireInstalledCards();
    wireManagerActions();
    _wireStore();
    return;
  }

  // What needs you, on every tab: approvals (extensions copied in by hand wait without showing anything), problems,
  // updates that failed, the last Add from a file, and what waits for a restart.
  if (summary.approvals?.length) {
    sections.push(`<div class="sm-manager-heading">Waiting for your approval</div><div class="sm-card-group">`);
    for (const item of summary.approvals) {
      sections.push(managerRow({
        key: `${item.kind}:${item.id}`,
        name: escapeHtml(item.name),
        detail: item.status === 'changed' ? 'Changed since you approved it' : 'Off until you approve it',
        actions: managerButton('review', 'Review', { key: `${item.kind}:${item.id}`, primary: true }),
      }));
    }
    sections.push('</div>');
  }
  if (summary.problems.length) {
    sections.push(`<div class="sm-manager-heading">Needs attention</div>`);
    for (const problem of summary.problems) {
      sections.push(`<div class="sm-trust-note sm-trust-alert sm-manager-problem">${escapeHtml(problem.name)}: ${escapeHtml(problem.reason)}</div>`);
    }
  }
  for (const record of (status.applied || []).filter(item => item.failed)) {
    const what = record.reason ? `didn't start (${escapeHtml(record.reason)})` : "couldn't load";
    sections.push(`<div class="sm-trust-note sm-trust-alert sm-manager-problem">The update of ${escapeHtml(record.id)} to ${escapeHtml(record.version)} ${what}${record.running ? `; ${escapeHtml(record.running.version || '')} is running instead` : record.reason ? '; the version before it runs from the next start' : ''}.</div>`);
  }
  sections.push(fileResultsHtml());
  const carded = new Set(mine.map(extension => `${extension.kind}:${extension.id}`));
  const waiting = status.pending.filter(change => !(change.action === 'remove' && carded.has(`${change.kind}:${change.id}`)));
  if (waiting.length) {
    sections.push(`<div class="sm-manager-heading">Waiting for a restart</div><div class="sm-card-group">`);
    for (const change of waiting) {
      const key = `${change.kind}:${change.id}`;
      const what = change.action === 'remove'
        ? `Remove${change.deleteData ? ', and delete its data' : ', keeping its data'}`
        : `${change.reason === 'update' ? 'Update to' : change.reason === 'dependency' ? 'Install (needed by another extension)' : change.reason === 'recommended' ? 'Install (comes with another extension)' : 'Install'} ${change.version}`;
      const fromRepo = change.community?.repo ? ` · from ${escapeHtml(change.community.repo)}, review after the restart`
        : change.community?.source === 'file' ? ' · from a file, review after the restart' : '';
      sections.push(managerRow({
        key,
        name: escapeHtml(change.displayName || change.id),
        detail: `${escapeHtml(what)}${fromRepo}${change.error ? ` · failed last time: ${escapeHtml(change.error)}` : ''}`,
        actions: managerButton('cancel', 'Cancel', { key }),
        extra: change.action === 'install' ? `${missingHtml(key)}${optionalOffersHtml(key)}` : '',
      }));
    }
    sections.push('</div>');
  }

  let shown = 0;
  const byName = (a, b) => a.name.localeCompare(b.name);
  if (view.searchTerm) {
    // A search (here, or Settings's own) looks through everything: installed and offered alike.
    const keys = new Set([...mine.map(item => `${item.kind}:${item.id}`), ...status.packages.filter(item => item.installedAccess !== 'system').map(item => `${item.kind}:${item.id}`)]);
    const found = [...keys].map(storeItem).filter(Boolean).filter(matches).sort(byName);
    shown = found.length;
    if (found.length) sections.push(storeGridHtml(found, pendingByKey));
  } else if (manager.tab === 'installed') {
    const items = mine.map(extension => storeItem(`${extension.kind}:${extension.id}`)).filter(Boolean).sort(byName);
    shown = items.length;
    if (items.length) sections.push(storeGridHtml(items, pendingByKey));
    else sections.push('<div class="sx-empty">Nothing installed yet. Discover has what your sources offer.</div>');
    // Not what's built into Atmos (Wallpaper): always on, nothing to add or remove (6 Dec).
  } else if (manager.tab === 'updates') {
    if (updates.length) {
      sections.push(groupByKind(updates, item => {
        const key = `${item.kind}:${item.id}`;
        return managerRow({
          key,
          name: `<button type="button" class="sx-name" data-store-open-row="${escapeHtml(key)}">${escapeHtml(item.displayName || item.id)}</button>`,
          detail: `${escapeHtml(item.installedVersion)} → ${escapeHtml(item.version)} · ${escapeHtml(formatSize(item.size))}${item.community ? ` · ${escapeHtml(item.repo)} · asks for approval again` : ''}`,
          actions: managerButton('install', 'Update', { key, primary: true, busyLabel: 'Downloading…' }),
        });
      }));
    } else {
      sections.push(`<div class="sx-empty">Everything is up to date.${status.checkedAt ? ` Checked ${escapeHtml(formatWhen(status.checkedAt))}.` : ''}</div>`);
    }
    shown = updates.length;
  } else {
    // Discover: what the sources offer, installed or not (the card says which), one of them wide when an index
    // features it.
    const offered = status.packages.filter(item => item.installedAccess !== 'system')
      .map(item => storeItem(`${item.kind}:${item.id}`)).filter(Boolean).sort(byName);
    const featured = (status.featured || []).map(id => offered.find(item => item.id === id)).find(Boolean) || null;
    if (featured) sections.push(storeCardHtml(featured, pendingByKey, { wide: true }));
    const rest = offered.filter(item => item !== featured);
    if (rest.length) {
      if (featured) sections.push('<div class="sm-manager-heading sx-section">All extensions</div>');
      sections.push(storeGridHtml(rest, pendingByKey));
    }
    if (!offered.length) {
      sections.push(status.checkedAt
        ? '<div class="sx-empty">Your sources offer no extensions yet. Add a source, or an extension from a file, with the button at the top right.</div>'
        : '<div class="sx-empty">Checking your sources…</div>');
    }
    shown = offered.length;
  }
  if (view.searchTerm && !shown) {
    sections.push(`<div id="settings-menu-empty">No matches for "${escapeHtml(view.searchEl.value.trim())}".</div>`);
  }

  view.listEl.innerHTML = sections.join('');
  view.listEl.querySelectorAll('[data-store-open-row]').forEach(button => button.addEventListener('click', () => _openStoreDetail(button.dataset.storeOpenRow)));
  wireInstalledCards();
  wireManagerActions();
  _wireStore();
}
