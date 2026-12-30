/**
 * Settings → Extensions → Sources: where packages come from.
 */
import { escapeHtml } from '../shared/escape-html.js';
import { matchesSearch, view, manager } from './state.js';
import { managerButton, managerErrorHtml, fileResultsHtml, wireManagerActions } from './manager.js';

const _SOURCE_WEB_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/></svg>`;
const _SOURCE_FOLDER_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>`;
const _SOURCE_ADD_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;

/** A source's error in a few words; the full message is its tooltip. */
function _sourceProblem(error) {
  const text = String(error || '');
  if (/CERT|certificate/i.test(text)) return 'Certificate not trusted';
  if (/NAME_NOT_RESOLVED|ENOTFOUND|NAME_RESOLUTION/i.test(text)) return 'Address not found';
  if (/INTERNET_DISCONNECTED|NETWORK_CHANGED|ENETUNREACH/i.test(text)) return 'Offline';
  if (/TIMED_OUT|timed out|stalled/i.test(text)) return 'Timed out';
  if (/ENOENT|no such file|not found/i.test(text)) return 'Not found';
  if (/signature|signed/i.test(text)) return 'Signature not valid';
  return "Couldn't be read";
}

const _SOURCE_REPO_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="8" r="2.2"/><path d="M6 8.2v7.6"/><path d="M18 10.2c0 4-6 3-11 6"/></svg>`;

function _sourceCardHtml(source) {
  const web = /^https?:/i.test(source.location);
  let title = source.name;
  let where = source.location;
  if (source.community) {
    title = source.repo;
    where = `github.com/${source.repo} · latest release`;
  } else if (web) {
    try {
      const url = new URL(source.location);
      title ||= url.hostname;
      where = `${url.hostname}${url.pathname.replace(/\/$/, '')}`;
    } catch { /* shown as written */ }
  } else {
    title ||= source.location.split(/[\\/]/).filter(Boolean).pop() || source.location;
  }
  const state = source.ok === true ? 'ok' : source.ok === false ? 'error' : 'idle';
  const label = state === 'ok' ? `${source.packages} package${source.packages === 1 ? '' : 's'}`
    : state === 'error' ? _sourceProblem(source.error) : 'Not checked yet';
  const origin = source.community ? 'GitHub' : source.origin === 'built-in' ? 'Built in' : source.origin === 'session' ? 'This session' : '';
  const refused = (source.refused || []).map(item => `${escapeHtml(item.id)} (${escapeHtml(item.reason)})`);
  return `
    <div class="sm-card sm-manager-source${state === 'error' ? ' sm-trust-alert' : ''}" data-location="${escapeHtml(source.location)}">
      <div class="sm-card-main">
        <div class="sm-icon">${source.community ? _SOURCE_REPO_ICON : web ? _SOURCE_WEB_ICON : _SOURCE_FOLDER_ICON}</div>
        <div class="sm-card-text">
          <div class="sm-card-name">${escapeHtml(title)}${origin ? ` <span class="sm-source-tag">${origin}</span>` : ''}</div>
          <div class="sm-card-detail" title="${escapeHtml(source.location)}">${escapeHtml(where)}</div>
        </div>
        <span class="sm-source-state ${state}"${state === 'error' ? ` title="${escapeHtml(source.error || '')}"` : ''}><i class="sm-source-dot ${state}"></i>${escapeHtml(label)}</span>
        ${source.origin === 'user' ? '<button type="button" class="sm-trust-secondary" data-manager-action="remove-source">Remove</button>' : ''}
      </div>
      ${refused.length ? `<div class="sm-trust-note sm-trust-caution">Not offered: ${refused.join(', ')}.</div>` : ''}
    </div>`;
}

/** A developer folder kept from Settings (Sources' list): its path and Remove. */
function _devFolderCardHtml(folder) {
  const title = folder.split(/[\\/]/).filter(Boolean).pop() || folder;
  return `
    <div class="sm-card sm-manager-source" data-location="${escapeHtml(folder)}">
      <div class="sm-card-main">
        <div class="sm-icon">${_SOURCE_FOLDER_ICON}</div>
        <div class="sm-card-text">
          <div class="sm-card-name">${escapeHtml(title)} <span class="sm-source-tag">Developing</span></div>
          <div class="sm-card-detail" title="${escapeHtml(folder)}">${escapeHtml(folder)}</div>
        </div>
        <button type="button" class="sm-trust-secondary" data-manager-action="forget-dev-folder"${manager.busy.has('devfolder') ? ' disabled' : ''}>Remove</button>
      </div>
    </div>`;
}

export const MODE_SOURCES_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>`;

const _FILE_ADD_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 12v6M9 15h6"/></svg>`;
const _FOLDER_DEVELOP_ICON = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="m10 11-2 2 2 2M14 11l2 2-2 2"/></svg>`;

/** Settings → Extensions switched to its sources: where packages come from, and adding one. */
export function renderSourcesList(status, sections) {
  const shown = status.sources.filter(source => matchesSearch(source.name || '', source.location));
  const devFolders = (manager.latest?.devFolders || []).filter(folder => matchesSearch(folder.split(/[\\/]/).filter(Boolean).pop() || '', folder));
  sections.push(`
    <div class="sm-source-list">
      ${shown.map(_sourceCardHtml).join('')}
      ${devFolders.map(_devFolderCardHtml).join('')}
      ${view.searchTerm && !shown.length && !devFolders.length ? `<div id="settings-menu-empty">No matches for "${escapeHtml(view.searchEl.value.trim())}".</div>` : ''}
      ${manager.addingSource ? `
        <form class="sm-manager-add-source">
          <span class="sm-icon">${_SOURCE_ADD_ICON}</span>
          <input type="text" placeholder="github.com/owner/repo, a folder or an https:// address" aria-label="New source">
          ${managerButton('add-source', 'Add', { key: 'source', primary: true, busyLabel: 'Checking…' })}
          <button type="button" class="sm-trust-secondary" data-manager-action="cancel-add-source">Cancel</button>
        </form>
        ${managerErrorHtml('source')}`
        : `<button type="button" class="sm-source-add" data-manager-action="show-add-source"><span class="sm-icon">${_SOURCE_ADD_ICON}</span>Add a source</button>`}
      <div class="sm-source-more">
        <button type="button" class="sm-source-add" data-manager-action="add-file"${manager.busy.has('file') ? ' disabled' : ''}><span class="sm-icon">${_FILE_ADD_ICON}</span>${manager.busy.has('file') ? 'Checking…' : 'Add from a file…'}</button>
        <button type="button" class="sm-source-add" data-manager-action="develop-folder"${manager.busy.has('folder') ? ' disabled' : ''}><span class="sm-icon">${_FOLDER_DEVELOP_ICON}</span>Develop from a folder…</button>
      </div>
      ${managerErrorHtml('file')}${managerErrorHtml('folder')}${managerErrorHtml('devfolder')}${fileResultsHtml()}
      <p class="sm-source-hint">A file installs now (an update, on restart) and doesn't update itself. Opening a .atmos file anywhere does the same. A folder loads now, without approval, and is kept for the next start; remove it here to stop developing it.</p>
    </div>`);
  view.listEl.innerHTML = sections.join('');
  wireManagerActions();
}
