/**
 * Settings → Plugins as a store: cards, a plugin's page, their pictures.
 */
import { view, manager } from './state.js';
import { extensionLabel, extensionIconHtml, FALLBACK_ICON, formatSize } from './controls.js';
import { creatorOf, UNTRUSTED, installedCardHtml, isSlotOnly, foldedLine } from './cards.js';
import { escapeHtml } from '../shared/escape-html.js';
import { managerButton, managerErrorHtml, needsHtml, optionalOffersHtml } from './manager.js';

const _storeMedia = new Map(); // "kind:id|role|n|version" → data: address; null when it has none; false while asked

const _SIGNED_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/></svg>';
const _BACK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';
export const CHECK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9L20 8.5M20 3.5v5h-5"/></svg>';
const _LINKS = [
  ['website', 'Website', '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>'],
  ['source', 'Source code', '<path d="m8 8-4 4 4 4M16 8l4 4-4 4"/>'],
  ['docs', 'Documentation', '<path d="M6 3h9l3 3v15H6z"/><path d="M9 11h6M9 15h6"/>'],
  ['support', 'Support its creator', '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>'],
  ['x', 'X', '<path d="M5 4l14 16M19 4 5 20"/>'],
  ['discord', 'Discord', '<path d="M7 7c3-1.3 7-1.3 10 0l2 9c-2 1.6-4 2.3-5 2.5l-1-2h-2l-1 2C9 18.3 7 17.6 5 16z"/><circle cx="9.5" cy="12.5" r="1"/><circle cx="14.5" cy="12.5" r="1"/>'],
];

function _hashOf(text) {
  let hash = 2166136261;
  for (const char of String(text)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash;
}

function _installedOf(key) {
  return view.installed.find(item => `${item.kind}:${item.id}` === key) || null;
}

function _packageOf(key) {
  return (manager.latest?.status?.packages || []).find(item => `${item.kind}:${item.id}` === key) || null;
}

/** Links from an installed plugin.json: https only, the kinds Settings knows. */
function _ownLinks(links) {
  if (!links || typeof links !== 'object' || Array.isArray(links)) return null;
  const out = {};
  for (const [kind] of _LINKS) {
    if (typeof links[kind] === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(links[kind])) out[kind] = links[kind];
  }
  return Object.keys(out).length ? out : null;
}

/** Whether it's signed, as the store's badge says it: { tier, title } or null (built in, a developer folder). */
function _storeTier(installed, pkg) {
  if (installed) {
    if (installed.access === 'system' || installed.source === 'developer') return null;
    const signature = installed.authorSignature;
    if (signature?.status === 'invalid') return { tier: 'broken', title: 'Its files aren’t what its creator signed' };
    if (installed.source === 'bundled') return installed.status === 'verified' ? { tier: 'signed', title: 'Comes with Atmos, signed' } : null;
    if (signature?.status === 'signed') return { tier: 'signed', title: `Signed by its creator (key ${signature.keyId})` };
    if (signature) return { tier: 'unsigned', title: 'Not signed: Atmos can’t tell who made it' };
    return null;
  }
  if (!pkg) return null;
  if (!pkg.community) return { tier: 'signed', title: 'From Atmos’s own source, signed' };
  return pkg.keyId
    ? { tier: 'signed', title: `Signed by its creator (key ${pkg.keyId}); checked when it downloads` }
    : { tier: 'unsigned', title: 'Not signed: Atmos can’t tell who made it' };
}

/** One plugin as the store shows it, from the copy installed here and what a source offers. */
export function storeItem(key) {
  const installed = _installedOf(key);
  const pkg = _packageOf(key);
  if (!installed && !pkg) return null;
  const [kind, id] = key.split(':');
  const manifest = installed?.manifest && !installed.manifest.invalid ? installed.manifest : null;
  const store = pkg?.store || null;
  const ownShots = Array.isArray(manifest?.screenshots) ? Math.min(manifest.screenshots.length, 4) : 0;
  const publisher = pkg && !pkg.community && pkg.publisher === 'atmos' ? 'Atmos' : (pkg?.publisher || pkg?.repo || '');
  return {
    key, kind, id, installed, pkg,
    name: installed ? extensionLabel(installed) : (pkg.displayName || id.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')),
    line: (typeof manifest?.description === 'string' && manifest.description) || pkg?.description || '',
    about: (typeof manifest?.about === 'string' && manifest.about.trim()) || store?.about || '',
    links: _ownLinks(manifest?.links) || store?.links || {},
    by: ((installed && creatorOf(installed)) || publisher).replace(/^atmos$/, 'Atmos'),
    version: installed?.version || manifest?.version || pkg?.version || '',
    hasBanner: !!(manifest?.banner || store?.banner),
    hasIcon: !!(manifest?.icon || store?.icon),
    screenshots: Math.max(ownShots, store?.screenshots?.length || 0),
    tier: _storeTier(installed, pkg),
  };
}

function _mediaRef(item, role, n = 0) {
  return `${item.key}|${role}|${n}|${item.version}`;
}

function _tierBadgeHtml(tier) {
  if (!tier) return '';
  const label = tier.tier === 'signed' ? 'Signed' : tier.tier === 'broken' ? 'Signature broken' : 'Unsigned';
  return `<span class="sx-badge" data-tier="${tier.tier}" title="${escapeHtml(tier.title)}">${tier.tier === 'signed' ? _SIGNED_ICON : ''}${label}</span>`;
}

/** A word or two on a card: on, off, waiting, an update. */
function _storeState(item, pendingByKey) {
  const change = pendingByKey.get(item.key);
  if (change) return change.action === 'remove' ? 'Removed on restart' : 'On restart';
  if (item.pkg?.action === 'update') return 'Update';
  const ext = item.installed;
  if (!ext) return '';
  if (UNTRUSTED.has(ext.status) && ext.enabled) return ext.status === 'pending' || ext.status === 'changed' ? 'Needs approval' : 'Not loaded';
  if (ext.access === 'system') return 'Built in';
  return ext.enabled ? 'Installed' : 'Off';
}

function _bannerHtml(item, cls = 'sx-banner') {
  const media = item.hasBanner ? ` data-store-media="${escapeHtml(_mediaRef(item, 'banner'))}"` : '';
  return `<div class="${cls} sx-pattern-${_hashOf(item.id) % 6}"${media}></div>`;
}

/** A plugin's card on the front: its name and whose it is; what it does is on its page. */
export function storeCardHtml(item, pendingByKey, { wide = false } = {}) {
  const state = _storeState(item, pendingByKey);
  const head = `
    <div class="sx-card-head">
      <button type="button" class="sx-name" data-store-open-link>${escapeHtml(item.name)}</button>
      ${_tierBadgeHtml(item.tier)}
      ${state ? `<span class="sx-state">${escapeHtml(state)}</span>` : ''}
    </div>
    ${item.by ? `<div class="sx-by">by ${escapeHtml(item.by)}</div>` : ''}`;
  if (wide) {
    return `
      <article class="sx-card sx-featured" data-store-open="${escapeHtml(item.key)}">
        ${_bannerHtml(item)}
        <div class="sx-card-body">
          <div class="sx-kicker">Featured</div>
          ${head}
        </div>
      </article>`;
  }
  return `
    <article class="sx-card" data-store-open="${escapeHtml(item.key)}">
      ${_bannerHtml(item)}
      <div class="sx-card-body">${head}</div>
    </article>`;
}

export function storeGridHtml(items, pendingByKey) {
  return `<div class="sx-grid">${items.map(item => storeCardHtml(item, pendingByKey)).join('')}</div>`;
}

function _aboutHtml(text) {
  return String(text).split(/\n\s*\n/).map(part => part.trim()).filter(Boolean)
    .map(part => `<p class="sx-about">${escapeHtml(part).replace(/\n/g, '<br>')}</p>`).join('');
}

/** What it needs, by name. */
function _needsNames(item) {
  const deps = item.pkg?.dependencies || [];
  const named = Array.isArray(deps) ? deps.filter(dep => !dep.optional).map(dep => dep.name || dep.id) : [];
  if (named.length) return named.join(', ');
  const own = (item.installed?.dependencies || []).filter(dep => !dep.optional).map(dep => dep.name || dep.id);
  return own.length ? own.join(', ') : 'Nothing else';
}

function _whereFrom(item) {
  const ext = item.installed;
  if (ext?.access === 'system' || ext?.source === 'core') return 'Built into Atmos';
  if (ext?.source === 'developer' || ext?.standIn) return 'Developer folder, unsigned';
  if (ext?.source === 'bundled') return 'Comes with Atmos';
  const origin = ext?.origin;
  if (origin?.repo) return `github.com/${origin.repo}`;
  if (typeof origin?.file === 'string') return 'A file';
  if (item.pkg?.community) return item.pkg.repo ? `github.com/${item.pkg.repo}` : 'A source you added';
  if (item.pkg || ext?.authorSignature?.known) return 'Atmos’s own source';
  return 'Added by hand';
}

const _ACCESS_ICONS = {
  full: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9zM9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 14h3M1 9h3M1 14h3"/>',
  programs: '<path d="m4 17 6-5-6-5M12 19h8"/>',
  files: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  device: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  windows: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  dialog: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15h4M14 15h3"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  clipboard: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1"/>',
  playing: '<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  other: '<circle cx="12" cy="12" r="2"/>',
};
// The permission lines Atmos writes (plugin-permissions.cjs, plugin-trust.cjs) as a short name and an icon.
const _ACCESS_SHORT = new Map([
  ['Runs code in Atmos’s main process, with full access to your computer', ['full', 'Full access to your computer']],
  ['Full access to your computer: it runs outside the sandbox', ['full', 'Full access to your computer']],
  ['Run other programs on your computer', ['programs', 'Runs other programs']],
  ['Read and write files on your computer', ['files', 'Your files']],
  ['Open network connections or run a local server', ['network', 'Network connections']],
  ['Read information about your computer', ['device', 'Computer details']],
  ['Read Atmos app details and folders', ['folder', 'Atmos’s folders']],
  ['Control Atmos windows', ['windows', 'Atmos windows']],
  ['Show open and save dialogs', ['dialog', 'Open and save dialogs']],
  ['Open files, folders and links in other apps', ['open', 'Opens things in other apps']],
  ['Use the clipboard from the main process', ['clipboard', 'Clipboard']],
  ['Read the clipboard', ['clipboard', 'Reads the clipboard']],
  ['Make network requests from the main process', ['network', 'Network requests']],
  ['Connect to any website or server, including this computer and your home network', ['network', 'Any website']],
  ['Encrypt data with your system’s secure storage', ['lock', 'Secure storage']],
  ['Read files in folders you choose', ['folder', 'Folders you choose: read']],
  ['See what’s playing in any app, and control it', ['playing', 'Sees and controls what’s playing']],
  ['Read and change files in folders you choose', ['folder', 'Folders you choose: read and change']],
]);
/** What it can reach, one row each: an icon and a few words, the whole sentence on hover. `fold`: long lists behind a click, never while you're deciding. */
function _accessHtml(lines, fold = false) {
  const rows = lines.map(line => {
    const [kind, short] = _ACCESS_SHORT.get(line) || [/^Connect to /.test(line) ? 'network' : 'other', line];
    const icon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${_ACCESS_ICONS[kind]}</svg>`;
    return `<li title="${escapeHtml(line)}"${kind === 'full' ? ' class="sx-access-full"' : ''}>${icon}<span>${fold ? foldedLine(short) : escapeHtml(short)}</span></li>`;
  });
  return `<ul class="sx-access">${rows.join('')}</ul>`;
}

/** A plugin's own page. `controls(plugin)`: its Remove button and confirmation (as on its card before). */
export function storeDetailHtml(item, pendingByKey, controls) {
  const ext = item.installed;
  const pkg = item.pkg;
  const change = pendingByKey.get(item.key);
  const iconFallback = ext ? extensionIconHtml(ext) : FALLBACK_ICON;
  const icon = `
    <div class="sx-hero-icon">
      ${item.hasIcon ? `<img alt="" hidden data-store-media="${escapeHtml(_mediaRef(item, 'icon'))}">` : ''}
      <span class="sx-icon-fallback">${iconFallback}</span>
    </div>`;
  const links = _LINKS.filter(([kind]) => item.links[kind])
    .map(([kind, label, path]) => `<button type="button" class="sx-link" data-store-link="${escapeHtml(item.links[kind])}" title="${escapeHtml(`${label}: ${item.links[kind]}`)}" aria-label="${escapeHtml(label)}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg></button>`).join('');
  const shots = Array.from({ length: item.screenshots }, (_, n) => `<button type="button" class="sx-shot" data-store-shot aria-label="Screenshot ${n + 1}, larger"><img alt="" hidden data-store-media="${escapeHtml(_mediaRef(item, 'screenshot', n))}"></button>`).join('');

  // What can be done: install, update, wait for a restart, or (installed) everything its card had.
  let action = '';
  if (change && !(change.action === 'remove' && ext)) {
    action = `
      <div class="sx-action" data-key="${escapeHtml(item.key)}">
        <div class="sx-action-note">${change.action === 'remove' ? 'Removed when Atmos restarts.' : `${change.reason === 'update' ? 'Updates to' : 'Installs'} ${escapeHtml(change.version || '')} when Atmos restarts.`}</div>
        <div class="sx-action-buttons">
          <button type="button" class="sm-restart-button" data-manager-action="restart">Restart now</button>
          ${managerButton('cancel', 'Cancel', { key: item.key })}
        </div>
        ${managerErrorHtml(item.key)}
      </div>`;
  } else if (!ext && pkg) {
    action = `
      <div class="sx-action" data-key="${escapeHtml(item.key)}">
        <div class="sx-action-buttons">${managerButton('install', 'Install', { key: item.key, primary: true, busyLabel: 'Downloading…' }).replace('class="sm-restart-button"', 'class="sm-restart-button sx-primary"')}</div>
        ${pkg.community ? '<div class="sx-action-note">You approve what it asks for before it runs.</div>' : ''}
        ${needsHtml({ dependencies: pkg.dependencies })}
        ${optionalOffersHtml(item.key)}
        ${managerErrorHtml(item.key)}
      </div>`;
  }
  const update = ext && pkg?.action === 'update' && !change
    ? `<div class="sx-action" data-key="${escapeHtml(item.key)}">
        <div class="sx-action-buttons">${managerButton('install', `Update to ${pkg.version}`, { key: item.key, primary: true, busyLabel: 'Downloading…' }).replace('class="sm-restart-button"', 'class="sm-restart-button sx-primary"')}</div>
        ${pkg.community ? '<div class="sx-action-note">It asks for your approval again.</div>' : ''}
        ${managerErrorHtml(item.key)}
      </div>` : '';
  const own = ext ? installedCardHtml(ext, { ...controls(ext), inDetail: true }) : '';

  const facts = [
    ['Version', ext && pkg?.action === 'update' ? `${ext.version || ''} → ${pkg.version}` : item.version],
    ['Size', pkg?.size ? formatSize(pkg.size) : ''],
    ['Kind', ext && isSlotOnly(ext) ? 'Taskbar' : ''],
    ['From', _whereFrom(item)],
    ['Needs', _needsNames(item)],
  ].filter(([, value]) => value);
  const asks = ext ? (ext.permissionSummary || []) : (pkg?.asks || []);
  return `
    <div class="sx-detail">
      <div class="sx-hero">
        ${_bannerHtml(item, 'sx-hero-banner')}
        <button type="button" class="sx-back" data-store-back>${_BACK_ICON}Plugins</button>
        ${icon}
      </div>
      <div class="sx-detail-body">
        <div class="sx-detail-main">
          <div class="sx-title-row"><h2 class="sx-title">${escapeHtml(item.name)}</h2>${_tierBadgeHtml(item.tier)}</div>
          <div class="sx-by-row">${item.by ? `<span>by ${escapeHtml(item.by)}</span>` : ''}${links ? `<span class="sx-links">${links}</span>` : ''}</div>
          ${shots ? `<div class="sx-shots">${shots}</div>` : ''}
          <h3 class="sx-heading">About</h3>
          ${_aboutHtml(item.about || item.line || 'Its creator hasn’t said more about it.')}
        </div>
        <aside class="sx-side">
          ${update}${action}${own}
          <div class="sx-heading">Details</div>
          <dl class="sx-facts">${facts.map(([label, value]) => `<dt>${label}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>
          ${asks.length ? `<div class="sx-heading">${ext ? 'Access' : 'It asks for'}</div>${_accessHtml(asks, ext?.active === true)}` : ''}
          ${ext && asks.some(line => / in folders you choose$/.test(line)) ? `<div class="sx-heading">Folders it can reach</div><ul class="sx-given" data-store-folders="${escapeHtml(item.key)}"><li class="sx-given-none">…</li></ul>` : ''}
        </aside>
      </div>
    </div>`;
}

/** The pictures the page just drawn shows: each asked for once, put in place as it comes. */
export function loadStoreMedia() {
  const api = window.atmosCore?.extensionManager;
  if (!api?.media || !view.listEl) return;
  const apply = (node, url) => {
    // An icon drawn in currentColor (an SVG): in the text colour, as a panel's is.
    const glyph = node.tagName === 'IMG' && node.closest('.sx-hero-icon') && url.startsWith('data:image/svg+xml;base64,') && atob(url.slice(26)).includes('currentColor');
    if (glyph) {
      const mark = document.createElement('span');
      mark.className = 'atmos-extension-icon';
      mark.style.setProperty('--atmos-extension-icon', `url("${url}")`);
      node.closest('.sx-hero-icon').querySelector('.sx-icon-fallback').replaceChildren(mark);
    } else if (node.tagName === 'IMG') {
      node.src = url;
      node.hidden = false;
      node.closest('.sx-hero-icon')?.classList.add('sx-has-media');
    } else {
      node.style.backgroundImage = `url("${url}")`;
      node.classList.add('sx-has-media');
    }
  };
  view.listEl.querySelectorAll('[data-store-media]').forEach(node => {
    const ref = node.dataset.storeMedia;
    const known = _storeMedia.get(ref);
    if (typeof known === 'string') { apply(node, known); return; }
    if (known !== undefined) return;
    const [key, role, n] = ref.split('|');
    const [kind, id] = key.split(':');
    _storeMedia.set(ref, false);
    Promise.resolve(api.media(kind, id, role, Number(n))).then(url => {
      const ok = typeof url === 'string' && url.startsWith('data:image/');
      _storeMedia.set(ref, ok ? url : null);
      if (ok) view.listEl?.querySelectorAll(`[data-store-media="${CSS.escape(ref)}"]`).forEach(found => apply(found, url));
    }, () => _storeMedia.set(ref, null));
  });
}

/** The folders an installed plugin was given (atmos.folders), each with Take back. */
export function loadGivenFolders() {
  const api = window.atmosCore?.extensionManager;
  const list = view.listEl?.querySelector('[data-store-folders]');
  if (!list || !api?.givenFolders) return;
  const [kind, id] = list.dataset.storeFolders.split(':');
  const draw = folders => {
    if (!list.isConnected) return;
    list.innerHTML = folders.length
      ? folders.map(folder => `<li title="${escapeHtml(folder.path)}"><span class="sx-given-path">${escapeHtml(_homeShort(folder.path))}</span><button type="button" class="sx-given-forget" data-given-forget="${escapeHtml(folder.path)}">Take back</button></li>`).join('')
      : '<li class="sx-given-none">None yet: it asks when it needs one.</li>';
    list.querySelectorAll('[data-given-forget]').forEach(button => button.addEventListener('click', async () => {
      button.disabled = true;
      await api.forgetGivenFolder(kind, id, button.dataset.givenForget).catch(() => {});
      draw(await api.givenFolders(kind, id).catch(() => []));
    }));
  };
  Promise.resolve(api.givenFolders(kind, id)).then(folders => draw(Array.isArray(folders) ? folders : []), () => draw([]));
}
/** A path with a home folder (/home/you) as ~. */
const _homeShort = where => String(where).replace(/^\/home\/[^/]+(?=\/|$)/, '~');
