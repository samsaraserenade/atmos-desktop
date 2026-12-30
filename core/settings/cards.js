/**
 * An installed plugin's card in Settings → Extensions: what it is, who made it, its trust and approval, its switch.
 */
import { markHtml, CODE_ICON, extensionLabel, RELOAD_ICON, extensionIconHtml, toggleHtml } from './controls.js';
import { view, approvedThisSession } from './state.js';
import { escapeHtml } from '../shared/escape-html.js';
import { managerErrorHtml, refreshPlugins } from './manager.js';
import { unmountSettingsPanel, mountSettingsPanel } from './settings-registry.js';

// Trust states that keep a plugin from loading (see plugin-trust.cjs).
export const UNTRUSTED = new Set(['pending', 'changed', 'blocked', 'tampered', 'incompatible']);

/** Whether a restart would load or unload this plugin. */
/** A slot on the taskbar and nothing else (a clock): its switch is its place there, at once. */
export const isSlotOnly = extension => extension.frame?.slot?.only === true;

function _needsRestart(extension) {
  if (isSlotOnly(extension) && !extension.enabled) return false;
  // Its approval removed this session: it stopped then, so nothing waits
  // for a restart, unless it was approved again since.
  if (extension.stoppedNow) return !extension.approvalChanged;
  // You removed it this session and it stopped then: a restart deletes it, or (cancelled) starts it again.
  if (extension.removedNow) return true;
  if (extension.approvalChanged || extension.developerRestart || _standInPending(extension)) return true;
  const wouldLoad = extension.enabled && !UNTRUSTED.has(extension.status) && !(extension.dependencyProblems || []).length;
  return wouldLoad !== extension.active;
}

/**
 * Whether the developer stand-in setting differs from what this start
 * tried (main.js _describeStandIn): one chosen or cleared since.
 */
function _standInPending(extension) {
  const running = extension.standIn?.folder || null;
  const tried = running || extension.standInRefused?.folder || null;
  return extension.standInSetting ? extension.standInSetting !== tried : !!running;
}

/**
 * A developer folder in place of this plugin's own copy (21 October
 * 2026): an icon beside its name, the tooltip saying which folder and that
 * it's unsigned, one click stopping it. Dim while it waits for a restart,
 * red if it couldn't load.
 */
function _developerMarkHtml(extension) {
  if (extension.status === 'developer') return markHtml(CODE_ICON, `Developer folder: ${extension.path || ''}`);
  if (!extension.mayStandIn) return '';
  const stop = 'data-trust-action="stand-in-clear"';
  if (_standInPending(extension)) {
    return extension.standInSetting
      ? markHtml(CODE_ICON, `Developer folder, unsigned, after a restart: ${extension.standInSetting}. Click to cancel.`, { attrs: stop, state: 'waiting' })
      : markHtml(CODE_ICON, 'Developer folder off after a restart', { state: 'waiting' });
  }
  if (extension.standIn) return markHtml(CODE_ICON, `Developer folder, unsigned: ${extension.standIn.folder}. Click to stop using it.`, { attrs: stop });
  if (extension.standInRefused && extension.standInSetting === extension.standInRefused.folder) {
    return markHtml(CODE_ICON, `${extension.standInRefused.folder} couldn\u2019t load: ${extension.standInRefused.reason}. Click to stop using it.`, { attrs: stop, state: 'alert' });
  }
  return '';
}

/** Why its row has a restart icon: a developer folder changing, or its main-process code changed since this start. */
function _restartReason(extension) {
  if (!extension.mayStandIn) return '';
  if (_standInPending(extension)) return 'Restart Atmos to apply';
  return extension.standIn && extension.developerMainChanged ? 'Main-process code changed: restart Atmos to run it' : '';
}

export function hasPendingRestart() {
  return view.installed.some(_needsRestart);
}

const _SANDBOX_WARNING = 'It runs in its own sandboxed frame: it cannot see the rest of Atmos, '
  + 'your other plugins or your files, can use only what they share with sandboxed plugins, '
  + 'and can only connect to the sites listed above. It can still show you anything '
  + 'inside its own app, so only approve plugins from people you trust.';
const _FULL_ACCESS_WARNING = 'This plugin has full access to your computer. It isn\u2019t sandboxed: it can read and change your files, '
  + 'run programs, and reach everything Atmos and your other plugins keep, keys and sign-ins too. '
  + 'Approve it only if you trust whoever made it.';
// Full access only to show web pages (plugin-access.mjs fullAccessForWebOnly): its code stays in a frame.
const _WEB_ONLY_WARNING = 'It has full access only to show web pages, from any site, in a browser session of its own. '
  + 'Its own code runs in a sandboxed frame with an origin of its own: it can\u2019t read your files, run programs, '
  + 'or reach what Atmos and your other plugins keep. It can save what pages download to your Downloads folder '
  + 'and open those (documents, media and archives, never programs), open links and windows without asking, '
  + 'and use more of what the plugins it names share. Approve it only if you trust whoever made it.';

/** The warning under an approval: what being outside the sandbox, or in it, means for this one. */
function _accessWarning(extension) {
  if (extension.access !== 'full') return _SANDBOX_WARNING;
  return extension.webOnly ? _WEB_ONLY_WARNING : _FULL_ACCESS_WARNING;
}

/** A line with a long list in it (websites, handlers), as markup: its first three, and the rest behind a click. */
export function foldedLine(line) {
  const [, head, list] = /^(.*?)([^\s,]+(?:, [^\s,]+){7,}[^,]*)$/.exec(line) ?? [];
  if (!list) return escapeHtml(line);
  const names = list.split(', ');
  return `<details class="sm-fold"><summary>${escapeHtml(head + names.slice(0, 3).join(', '))} <span>and ${names.length - 3} more</span></summary>${escapeHtml(names.slice(3).join(', '))}</details>`;
}

function _permissionList(lines, highlight = [], write = escapeHtml) {
  const added = new Set(highlight);
  return `<ul class="sm-permission-list">${(lines || []).map(line => (
    `<li${added.has(line) ? ' class="sm-permission-new"' : ''}>${write(line)}${added.has(line) ? ' <span>new</span>' : ''}</li>`
  )).join('')}</ul>`;
}

/** The summary with what an update added (named host by host) after it, where the summary doesn't already say it. */
function _withAdded(summary, added) {
  const lines = [...(summary || [])];
  for (const line of added || []) if (!lines.includes(line)) lines.push(line);
  return lines;
}

/**
 * Who made it, as it says itself (only Atmos's files and keys get to say
 * Atmos: main.js creatorOf).
 */
export function creatorOf(extension) {
  return extension.creator || '';
}

/**
 * Its signed or unsigned badge. Signed: the files are exactly what its
 * author's key signed. It says who made it as far as that key goes, never
 * that Atmos vouches for it. A developer folder has its icon instead.
 */
function _signatureBadge(extension) {
  if (extension.access === 'system' || extension.source === 'developer') return '';
  const signature = extension.authorSignature;
  if (extension.source !== 'bundled' && !signature) return '';
  if (signature?.status === 'invalid') return ' <span class="sm-tier-badge" data-tier="broken" title="Its files aren’t what its author signed">Signature broken</span>';
  const signed = extension.source === 'bundled' ? extension.status === 'verified' : signature.status === 'signed';
  const title = signed
    ? `Signed by its author${signature?.keyId ? ` (key ${signature.keyId})` : ''}`
    : 'Not signed: its author can’t be checked';
  return ` <span class="sm-tier-badge" data-tier="${signed ? 'signed' : 'unsigned'}" title="${escapeHtml(title)}">${signed ? 'Signed' : 'Unsigned'}</span>`;
}

/** Where an installed plugin came from and whether it is signed, as lines (HTML). */
function _originLines(extension) {
  if (extension.source !== 'installed') return [];
  const lines = [];
  const origin = extension.origin;
  lines.push(origin?.repo
    ? `From github.com/${escapeHtml(origin.repo)}`
    : typeof origin?.file === 'string' ? `Added from a file${origin.file ? ` (${escapeHtml(origin.file)})` : ''}: it doesn’t update itself`
      : extension.authorSignature?.known ? 'From Atmos\u2019s own source' : 'Added by hand (not from a source)');
  const signature = extension.authorSignature;
  if (signature?.status === 'signed') lines.push(`Signed by its author, key ${escapeHtml(signature.keyId)}`);
  else if (signature) lines.push(`Not signed${signature.reason ? ` (${escapeHtml(signature.reason.replace(/^It is /, 'it is '))})` : ''}: Atmos can’t tell who made it, or whether an update comes from the same person`);
  return lines;
}

/** The author's key changed with this version: said where it matters. */
function _keyChangedHtml(extension, tag = 'div') {
  if (!extension.origin?.keyChanged) return '';
  const what = extension.authorSignature?.status === 'signed'
    ? 'This version is signed with a different key than the one before it.'
    : 'This version isn’t signed, though the one before it was.';
  return `<${tag} class="sm-trust-note sm-trust-caution">${what} If you didn’t expect that, the repository may have changed hands.</${tag}>`;
}

/** What it can use of the other plugins it declares (their "exports"). */
function _sharingHtml(extension) {
  const lines = extension.sharing || [];
  if (!lines.length) return '';
  return `<div class="sm-sharing-heading">From other plugins</div>${_permissionList(lines, [], foldedLine)}`;
}

/** What it shares with other plugins (its own "exports"), and with whom. */
function _sharesHtml(extension) {
  const lines = extension.shares || [];
  if (!lines.length) return '';
  return `<div class="sm-sharing-heading">Shares with other plugins</div>${_permissionList(lines, [], foldedLine)}`;
}

/** Holds something sensitive and shares with every extension: say so where it's seen. */
function _sharingRiskHtml(extension, tag = 'div') {
  if (!extension.sharingRisk) return '';
  return `<${tag} class="sm-trust-note sm-trust-caution">${escapeHtml(extension.sharingRisk)}</${tag}>`;
}

/** Version, signer and dependencies, shown in the row's details. */
function _packageDetailsHtml(extension, { inDetail = false } = {}) {
  const names = list => list.map(item => escapeHtml(item.name)).join(', ');
  const required = (extension.dependencies || []).filter(dep => !dep.optional);
  const optional = (extension.dependencies || []).filter(dep => dep.optional);
  const lines = [];
  const publisher = creatorOf(extension);
  if (extension.version && !inDetail) lines.push(`Version ${escapeHtml(extension.version)}${publisher ? ` · ${escapeHtml(publisher)}` : ''}`);
  if (inDetail) { /* its page's Details: Version and From */ } else if (extension.standIn) {
    lines.push(`Unsigned developer folder, standing in for its own copy${extension.standIn.baseVersion ? ` (version ${escapeHtml(extension.standIn.baseVersion)})` : ''}`);
  } else if (extension.source === 'bundled') {
    lines.push(extension.status === 'verified' ? 'Bundled with Atmos, checked' : 'Bundled with Atmos (running from source)');
  }
  if (!inDetail) lines.push(..._originLines(extension));
  if (required.length && !inDetail) lines.push(`Needs ${names(required)}`);
  if (optional.length) lines.push(`Works better with ${names(optional)}${(extension.optionalMissing || []).length ? ` (not loaded: ${extension.optionalMissing.map(escapeHtml).join(', ')})` : ''}`);
  if ((extension.usedBy || []).length) lines.push(`Used by ${names(extension.usedBy)}`);
  return lines.length ? `<ul class="sm-permission-list sm-package-details">${lines.map(line => `<li>${line}</li>`).join('')}</ul>` : '';
}

/** Approval, status and permissions shown under a plugin's row. */
function _pluginTrustHtml(extension, { inDetail = false } = {}) {
  const summary = extension.permissionSummary || [];
  const status = extension.status;
  // Removed this session and stopped then, and the removal cancelled since (main.js _stopRemovedNow).
  if (extension.removedNow) {
    return `<div class="sm-trust-note">Kept. It starts again when Atmos restarts.
      <button type="button" class="sm-trust-secondary" data-trust-action="restart">Restart now</button></div>`;
  }
  // Its approval was removed this session: it stopped then (main.js _stopNow).
  if (extension.stoppedNow) {
    return extension.approvalChanged
      ? `<div class="sm-trust-note">Approval removed. It has stopped, and it stays off until you approve it again.
      <button type="button" class="sm-trust-secondary" data-trust-action="approve">Approve again</button></div>`
      : `<div class="sm-trust-note">Approved again. It starts when Atmos restarts.
      <button type="button" class="sm-trust-secondary" data-trust-action="restart">Restart now</button></div>`;
  }
  if (extension.approvalChanged) {
    return `<div class="sm-trust-note">${status === 'approved' ? 'Approval removed.' : 'Approved.'} Restart Atmos to apply.
      <button type="button" class="sm-trust-secondary" data-trust-action="restart">Restart now</button></div>`;
  }
  if (status === 'tampered') {
    const repair = extension.source === 'installed' ? 'Remove it and install it again.' : 'Reinstall Atmos to repair it.';
    return `<div class="sm-trust-note sm-trust-alert">Not loaded: ${escapeHtml(extension.statusReason)}. ${repair}</div>`;
  }
  if (extension.enabled && (extension.dependencyProblems || []).length && !UNTRUSTED.has(status)) {
    return `<div class="sm-trust-note sm-trust-alert">Not loaded: ${extension.dependencyProblems.map(escapeHtml).join('. ')}.</div>`;
  }
  if (status === 'blocked' || status === 'incompatible') {
    return `<div class="sm-trust-note sm-trust-alert">Not loaded: ${escapeHtml(extension.statusReason)}.</div>`;
  }
  if ((status === 'pending' || status === 'changed') && extension.enabled) {
    const title = status === 'pending'
      ? 'This plugin asks to:'
      // Installed from a repository and changed since: an update.
      : extension.origin?.repo
        ? `Updated to ${escapeHtml(extension.version || 'a new version')} since you approved it${(extension.newPermissions || []).length ? ', and it now asks for more' : ''}. Review it again. It asks to:`
        : `${escapeHtml(extension.statusReason)}. Review it again. It asks to:`;
    const origin = _originLines(extension);
    return `
      <div class="sm-trust-note sm-trust-review">
        ${origin.length ? `<ul class="sm-permission-list sm-package-details">${origin.map(line => `<li>${line}</li>`).join('')}</ul>` : ''}
        ${_keyChangedHtml(extension, 'p')}
        <div>${title}</div>
        ${_permissionList(status === 'changed' ? _withAdded(summary, extension.newPermissions) : summary, status === 'changed' ? extension.newPermissions : [])}
        ${_sharingHtml(extension)}
        ${_sharesHtml(extension)}
        ${_sharingRiskHtml(extension, 'p')}
        <p class="sm-trust-warning">${_accessWarning(extension)}</p>
        <div class="sm-trust-actions">
          <button type="button" class="sm-restart-button" data-trust-action="approve">Approve</button>
          <button type="button" class="sm-trust-secondary" data-trust-action="keep-disabled">Keep disabled</button>
        </div>
        <div class="sm-trust-error" hidden></div>
      </div>`;
  }
  // A developer folder that loaded is said by its icon (_developerMarkHtml); one that didn't needs reading.
  const developer = extension.developerIgnored
    ? `<div class="sm-trust-note sm-trust-alert">The developer folder ${escapeHtml(extension.developerIgnored)} has this plugin's id, so it wasn't loaded: it would have used this copy's data. Remove this copy to develop it, or rename the folder.</div>`
    : '';
  const fellBack = extension.fellBackFrom
    ? `<div class="sm-trust-note sm-trust-alert">Version ${escapeHtml(extension.fellBackFrom.version || '')} couldn't load, so ${escapeHtml(extension.version || 'the bundled version')} is running instead. ${escapeHtml(extension.fellBackFrom.reason || extension.fellBackFrom.status)}.</div>`
    : '';
  // Approved just now and loaded without a restart (_loadApprovedNow in main.js).
  const loadedNow = approvedThisSession.has(`${extension.kind}:${extension.id}`) && extension.active
    ? '<div class="sm-trust-note">Approved. It\u2019s running now.</div>'
    : '';
  return `${developer}${fellBack}${loadedNow}${_keyChangedHtml(extension)}${_sharingRiskHtml(extension)}
    <${inDetail ? 'div' : 'details'} class="sm-permissions${inDetail ? ' sx-own-more' : ''}">
      ${inDetail ? '' : '<summary hidden>Details</summary>'}
      ${_packageDetailsHtml(extension, { inDetail })}
      ${inDetail ? '' : _permissionList(summary)}
      ${_sharingHtml(extension)}
      ${_sharesHtml(extension)}
      ${status === 'approved'
        ? '<button type="button" class="sm-trust-secondary" data-trust-action="revoke">Remove approval</button>'
        : ''}
      ${extension.mayStandIn && !extension.standInSetting
        ? '<button type="button" class="sm-trust-secondary" data-trust-action="stand-in">Let a developer folder stand in\u2026</button>'
        : ''}
      <div class="sm-trust-error" hidden></div>
    </${inDetail ? 'div' : 'details'}>`;
}

/**
 * Its version, who made it, and whether it's off or waits for a restart.
 * Approval and problems are said under the card, a developer folder by its
 * icons.
 */
function _cardDetail(extension, { stateOnly = false } = {}) {
  let state = '';
  if (extension.access !== 'system') {
    const blocked = UNTRUSTED.has(extension.status) || (extension.dependencyProblems || []).length || extension.approvalChanged;
    if (!extension.enabled) state = extension.active && !isSlotOnly(extension) ? 'off after a restart' : 'off';
    else if (!blocked && _needsRestart(extension) && !_restartReason(extension)) state = 'on after a restart';
  }
  return (stateOnly ? [state] : [extension.version, creatorOf(extension), state]).filter(Boolean).map(escapeHtml).join(' · ');
}

/**
 * An installed plugin's card: its switch, Remove where it can be
 * removed (`remove`), and its approval, problems and Details below.
 * `below` goes under the card (Remove's confirmation, optional extras).
 */
export function installedCardHtml(extension, { remove = '', below = '', removing = null, inDetail = false } = {}) {
  if (removing) return _removingCardHtml(extension, removing, remove, { inDetail });
  const key = `${extension.kind}:${extension.id}`;
  const label = extensionLabel(extension);
  const system = extension.access === 'system';
  // Its settings page (28 Oct): in its own window, or under the card where Atmos has no windows for it.
  const settings = _settingsSurfaceOf(extension) ? `<button type="button" class="sm-trust-secondary" data-extension-settings title="${escapeHtml(label)}'s settings">Settings</button>` : '';
  const restartReason = _restartReason(extension);
  const restart = restartReason ? markHtml(RELOAD_ICON, restartReason, { attrs: 'data-trust-action="restart"' }) : '';
  // On its own page (the store): the switch and buttons under a word on whether it's on; its name and badge are above.
  const head = inDetail
    ? `<div class="sm-card-text">
          <div class="sm-card-name">${system ? 'Built in, always on' : !extension.enabled ? 'Off' : isSlotOnly(extension) && extension.active ? 'On the taskbar' : 'On'}${_developerMarkHtml(extension)}</div>
          ${_cardDetail(extension, { stateOnly: true }) ? `<div class="sm-card-detail">${_cardDetail(extension, { stateOnly: true })}</div>` : ''}
        </div>`
    : `<div class="sm-icon">${extensionIconHtml(extension)}</div>
        <div class="sm-card-text">
          <div class="sm-card-name">${escapeHtml(label)}${_developerMarkHtml(extension)}${_signatureBadge(extension)}</div>
          <div class="sm-card-detail">${_cardDetail(extension)}</div>
        </div>`;
  const trust = _pluginTrustHtml(extension, { inDetail });
  // An app with a slot on the taskbar too: shown there once you say.
  const slot = extension.frame?.slot;
  const onTaskbar = slot && !slot.only && extension.enabled && extension.active
    ? `<div class="sm-card-main sm-card-slot"><div class="sm-card-text"><div class="sm-card-name">Show on the taskbar</div></div>${toggleHtml(slot.shown === true, `Show ${label} on the taskbar`)}</div>` : '';
  return `
    <div class="sm-card sm-extension-card sm-manager-row${extension.enabled ? '' : ' disabled'}${inDetail ? ' sx-own' : ''}" data-key="${escapeHtml(key)}">
      <div class="sm-card-main">
        ${head}
        <div class="sm-manager-actions">${restart}${settings}${remove}${system ? '' : toggleHtml(extension.enabled, `Enable ${label}`)}</div>
      </div>
      ${onTaskbar}
      <div class="sm-extension-trust">${trust}</div>
      ${settings ? '<div class="sm-extension-settings sa-card" data-extension-settings-body hidden></div>' : ''}
      ${below}
      ${managerErrorHtml(key)}
    </div>`;
}

/**
 * The card of a plugin removed at the next start (`change`, its pending
 * removal): dimmed, saying so and whether it still runs until then, with
 * Undo (`undo`). No switch, settings or approval: none of them matter now.
 */
function _removingCardHtml(extension, change, undo, { inDetail = false } = {}) {
  const key = `${extension.kind}:${extension.id}`;
  const label = extensionLabel(extension);
  const data = change.deleteData ? 'Its settings and data go with it.' : 'Its settings and data are kept.';
  // main.js _stopRemovedNow stops a sandboxed one at once; main-process code runs until the restart.
  const now = extension.removedNow && !extension.active ? 'It has stopped.'
    : extension.active ? 'It keeps running until then.' : '';
  const bundled = extension.bundledFallback === true ? ' The version that comes with Atmos is used again.' : '';
  return `
    <div class="sm-card sm-extension-card sm-manager-row sm-removing${inDetail ? ' sx-own' : ''}" data-key="${escapeHtml(key)}">
      <div class="sm-card-main">
        ${inDetail ? '' : `<div class="sm-icon">${extensionIconHtml(extension)}</div>`}
        <div class="sm-card-text">
          <div class="sm-card-name">${inDetail ? 'Removing' : escapeHtml(label)}</div>
          <div class="sm-card-detail">Removed when Atmos restarts</div>
        </div>
        <div class="sm-manager-actions">${undo}</div>
      </div>
      <div class="sm-extension-trust"><div class="sm-trust-note">${[now, data].filter(Boolean).join(' ')}${bundled}</div></div>
      ${managerErrorHtml(key)}
    </div>`;
}

/** A plugin's settings page (its frame's), while it runs: { id } or null. */
function _settingsSurfaceOf(extension) {
  if (!extension?.enabled || extension.active === false || !Array.isArray(extension.frame?.contributions)) return null;
  return extension.frame.contributions.find(item => item.surface === 'settings') || null;
}

/** Approve, Keep disabled, Remove approval, Restart and the switch on the cards just drawn (in the sheet, or `host`). */
export function wireInstalledCards(host = view.listEl) {
  const all = view.installed;
  host.querySelectorAll('.sm-extension-card[data-key]').forEach(card => {
    const extension = all.find(item => `${item.kind}:${item.id}` === card.dataset.key);
    if (!extension) return;
    const { kind, id } = extension;
    // Settings: a window for them alone; with none (Atmos as one window), they're shown here, under it.
    card.querySelector('[data-extension-settings]')?.addEventListener('click', async () => {
      const surface = _settingsSurfaceOf(extension);
      const body = card.querySelector('[data-extension-settings-body]');
      if (!surface || !body) return;
      if (!body.hidden) { unmountSettingsPanel(surface.id); body.hidden = true; return; }
      const where = await Promise.resolve(window.atmosCore?.openPluginSettings?.(kind, id)).catch(() => 'here');
      if (where === 'window') return;
      body.hidden = false;
      mountSettingsPanel(surface.id, body);
    });
    card.querySelectorAll('[data-trust-action]').forEach(button => button.addEventListener('click', async () => {
      const action = button.dataset.trustAction;
      const errorEl = card.querySelector('.sm-trust-error');
      button.disabled = true;
      try {
        if (action === 'restart') {
          window.atmosCore?.restartAtmos?.();
          return;
        }
        if (action === 'approve') {
          const result = await window.atmosCore?.approvePlugin?.(kind, id, extension.fingerprint);
          if (result?.loaded?.length) {
            // Loaded at once (the frame host registers its surfaces, from
            // the main process's extensions:loaded): say so on its card.
            for (const item of result.loaded) approvedThisSession.add(`${item.kind}:${item.id}`);
            await refreshPlugins();
            return;
          }
          // Stopped this session: it starts at the next start; the card says so.
          if (extension.stoppedNow) { await refreshPlugins(); return; }
          extension.approvalChanged = true;
        } else if (action === 'revoke') {
          const result = await window.atmosCore?.revokePluginApproval?.(kind, id);
          extension.approvalChanged = true;
          // Stopped at once (main.js _stopNow), with anything that needed it.
          if (result?.stopped?.length) { await refreshPlugins(); return; }
        } else if (action === 'stand-in') {
          // main.js asks for the folder and the confirmation (the system's dialogs).
          const result = await window.atmosCore?.chooseStandIn?.(id);
          if (!result) { button.disabled = false; return; }
          await refreshPlugins();
          return;
        } else if (action === 'stand-in-clear') {
          await window.atmosCore?.clearStandIn?.(id);
          await refreshPlugins();
          return;
        } else if (action === 'keep-disabled') {
          await window.atmosCore?.setPluginEnabled?.(kind, id, false);
          extension.enabled = false;
        }
        view.redraw();
      } catch (error) {
        button.disabled = false;
        console.warn(`[settings] ${action} failed for ${kind} '${id}':`, error.message);
        if (errorEl) {
          errorEl.hidden = false;
          errorEl.textContent = String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
        }
      }
    }));

    // Clicking the card (not its switch or buttons) shows or hides its details.
    const details = card.querySelector('.sm-extension-trust > details.sm-permissions');
    const main = card.querySelector('.sm-card-main');
    if (details && main) {
      const sync = () => {
        main.setAttribute('aria-expanded', String(details.open));
        card.classList.toggle('open', details.open);
      };
      main.setAttribute('role', 'button');
      main.tabIndex = 0;
      sync();
      details.addEventListener('toggle', sync);
      main.addEventListener('click', event => {
        if (event.target.closest('button, input, label, a, select, textarea')) return;
        details.open = !details.open;
      });
      main.addEventListener('keydown', event => {
        if (event.target !== main || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        details.open = !details.open;
      });
    }

    const onTaskbar = card.querySelector('.sm-card-slot input');
    onTaskbar?.addEventListener('change', async () => {
      onTaskbar.disabled = true;
      if (await window.atmosCore?.taskbar?.turnSlot?.(`${kind}:${id}`, onTaskbar.checked).catch(() => false)) extension.frame.slot.shown = onTaskbar.checked;
      else onTaskbar.checked = !onTaskbar.checked;
      onTaskbar.disabled = false;
    });

    const toggle = card.querySelector('.sm-card-main:not(.sm-card-slot) input[type="checkbox"]');
    toggle?.addEventListener('change', async () => {
      const nextEnabled = toggle.checked;
      toggle.disabled = true;
      try {
        await window.atmosCore?.setPluginEnabled?.(kind, id, nextEnabled);
        extension.enabled = nextEnabled;
        if (isSlotOnly(extension)) await refreshPlugins(); // started or gone already
        else view.redraw();
      } catch (error) {
        toggle.checked = !nextEnabled;
        toggle.disabled = false;
        console.warn(`[settings] failed to update ${kind} '${id}':`, error.message);
      }
    });
  });
}
