'use strict';
/**
 * Whether each plugin may load (2 November 2026: one rule, whoever made it;
 * what it may do once it does is its access, sdk/plugin-access.mjs):
 *
 *   core/system: part of Atmos
 *     verified    always
 *
 *   bundled: in Atmos's own files
 *     verified    files match the build's integrity.json, or the
 *                 plugin's own signature when there is no integrity.json
 *     unverified  neither (running from source, or an unpacked dev build)
 *     tampered    files differ from integrity.json or the signature — not loaded
 *
 *   installed: yours to approve
 *     approved    you approved exactly these files and permissions; or an
 *                 update of them signed with the key you approved, asking for
 *                 nothing more (approvalOf)
 *     pending     never approved — not loaded
 *     changed     files or permissions changed since approval, and it isn't
 *                 that kind of update — not loaded
 *     blocked     cannot be approved: a missing or invalid plugin.json or
 *                 permissions, or a broken signature — not loaded
 *
 *   a stand-in (a developer folder you let stand in for a plugin; plugin-catalog.cjs)
 *     stand-in    loads unchecked: your approval in Settings is the consent, and
 *                 its files change all the time; the catalog has checked its
 *                 permissions and access are within its own copy's
 *     pending     its own copy is installed and isn't approved (never, or it
 *                 changed since): not loaded, approve that first
 *
 *   a developer folder (--dev-plugin)
 *     developer   loads without approval: whoever started Atmos chose it
 *
 *   any but core/system
 *     incompatible  made for another Atmos: "engines.atmos" doesn't include
 *                 this version, or it needs a newer plugin API or a
 *                 capability this Atmos lacks — not loaded
 *
 *   Each installed one also says whether its author signed it (`authorSignature`:
 *   signed, with the key's id, or unsigned), for Settings. That's who made it,
 *   as far as the key goes; it's never a reason to trust it with more.
 *
 * Approval is consent plus tamper detection. Containment comes from the
 * runtime: a sandboxed plugin runs only in sandboxed frames
 * (plugin-frames.cjs, plugin-frame-host.js), where its declared
 * permissions are enforced. One with full access has none: its approval says so.
 */

const fs = require('fs');
const path = require('path');
const { normalizePermissions, describePermissions, normalizeExports, permissionsAdded } = require('./plugin-permissions.cjs');
const { createHasher, readIntegrityList, compareFiles } = require('./plugin-integrity.cjs');
const { verifyPlugin, verifyAuthorSignature, SIGNATURE_FILE } = require('./plugin-signing.cjs');
const { readJson, writeJson } = require('../system/state/json-files.cjs');
const { describeCommands } = require('./plugin-frames.cjs');
const { fullAccessForWebOnly } = require('../sdk/plugin-access.mjs');

const LOADABLE = new Set(['verified', 'unverified', 'approved', 'developer', 'stand-in']);
// Waiting for you: nothing about it is wrong.
const AWAITING = new Set(['pending', 'changed']);

/** What full access is, on its approval, where no main.cjs says it already. */
function _accessLine(entry, hasMain) {
  if (hasMain) return 'Runs code in Atmos’s main process, with full access to your computer';
  // Full access only for web pages (plugin-access.mjs): not to your computer.
  if (_webOnly(entry, hasMain)) return 'Outside the sandbox only to show web pages: its own code stays in a sandboxed frame';
  return entry.manifest?.library === true
    ? 'Full access to your computer: its code runs inside the plugins that use it, with what they can do'
    : 'Full access to your computer: it runs outside the sandbox';
}

/** Whether its only reason for full access is showing web pages (fullAccessForWebOnly). */
function _webOnly(entry, hasMain) {
  return entry.access === 'full' && fullAccessForWebOnly({ kind: entry.kind, id: entry.id, manifest: entry.manifest, hasMain });
}

function isLoadable(status) {
  return LOADABLE.has(status);
}

/**
 * Why a plugin can never be approved, or null: no plugin.json, or
 * invalid permissions. The plugin manager checks a downloaded package with
 * this before it is staged, so nothing that would be blocked is ever offered
 * for approval.
 */
function installProblem({ manifest, permissionError = null }) {
  if (!manifest) return 'It has no plugin.json, so its permissions are unknown';
  if (manifest.invalid) return `Its plugin.json is invalid: ${manifest.error}`;
  let permissions = null;
  try { permissions = normalizePermissions(manifest.permissions); } catch (error) { permissionError ||= error.message; }
  if (!permissions || permissionError) return `Its permissions are invalid: ${permissionError}`;
  return null;
}

/**
 * Permissions requested now that the approved set did not include, as
 * readable lines naming every added host. Compared as data, so a fifth
 * host swapped for another shows, where the lines ("… and 1 more") match.
 */
function newlyRequested(current, approved) {
  const added = approved == null ? current : permissionsAdded(current, approved);
  if (!added) return [];
  return describePermissions(added, { everyHost: true }).filter(line => line !== 'No special permissions');
}

/**
 * @param {object} options
 * @param {string} options.approvalsFile   userData/extension-approvals.json
 * @param {string} [options.adoptedFile]   userData/extension-adopted.json (adoptOnce)
 * @param {string} [options.hashCacheFile] userData/extension-hash-cache.json
 * @param {(kind: 'plugins'|'services') => string|null} options.bundledRoot
 * @param {Map} [options.trustedKeys]      from loadTrustedKeys()
 */
function createPluginTrust({
  approvalsFile, adoptedFile = null, hashCacheFile = null, bundledRoot, trustedKeys = new Map(), warn = message => console.warn(message),
  compatibility = () => ({ compatible: true, reason: null }),
}) {
  const fileHasher = createHasher(hashCacheFile);
  // While assessAll runs, each folder's hashes are worked out once: a
  // sandboxed plugin's author signature and its approval fingerprint
  // hash the same files. Each caller gets its own copy of the list (one
  // takes signature.json out of it). Nothing is remembered past the call.
  let trees = null;
  const hasher = {
    hashTree(root) {
      if (!trees) return fileHasher.hashTree(root);
      if (!trees.has(root)) trees.set(root, fileHasher.hashTree(root));
      const tree = trees.get(root);
      return { files: { ...tree.files }, digest: tree.digest };
    },
    save: options => fileHasher.save(options),
  };
  const integrityLists = new Map();
  const results = new Map();

  function integrityFor(kind) {
    // integrity.json sits beside plugins/ and services/ in the bundled root.
    const root = bundledRoot(kind) ? path.dirname(bundledRoot(kind)) : null;
    if (!root) return null;
    if (!integrityLists.has(root)) {
      let list = null;
      try { list = readIntegrityList(root); } catch (error) { list = { error: error.message }; }
      integrityLists.set(root, list);
    }
    return integrityLists.get(root);
  }

  function approvals() {
    const stored = readJson(approvalsFile, {});
    return stored && typeof stored === 'object' ? stored : {};
  }

  function signatureOf(entry) {
    const result = verifyPlugin(entry.path, {
      kind: entry.kind, id: entry.id, manifest: entry.manifest && !entry.manifest.invalid ? entry.manifest : null, trustedKeys, hasher,
    });
    const { status, reason, keyId = null, publisher = null } = result;
    return { status, reason, keyId, publisher };
  }

  function assessBundled(entry, kind) {
    const list = integrityFor(kind);
    if (!list) {
      // No integrity.json: a signed plugin is checked against its own
      // signature; otherwise it is running from source.
      if (fs.existsSync(path.join(entry.path, SIGNATURE_FILE))) {
        const signature = signatureOf(entry);
        if (signature.status === 'verified') return { status: 'verified', reason: null, signature };
        if (signature.status === 'tampered') return { status: 'tampered', reason: signature.reason, signature };
      }
      return { status: 'unverified', reason: 'No integrity list (running from source)' };
    }
    if (list.error) return { status: 'tampered', reason: `integrity.json is unreadable: ${list.error}` };
    const { files } = hasher.hashTree(entry.path);
    const mismatch = compareFiles(files, list.extensions[`${kind}/${entry.id}`]);
    return mismatch
      ? { status: 'tampered', reason: `Files differ from this build of Atmos (${mismatch})` }
      : { status: 'verified', reason: null };
  }

  /** Its author's signature as Settings shows it, or { invalid } when it doesn't match its files. */
  function authorOf(entry) {
    const author = verifyAuthorSignature(entry.path, { kind: entry.kind, id: entry.id, manifest: entry.manifest, hasher, trustedKeys });
    if (author.status === 'invalid') return { invalid: author.reason, keyId: author.keyId };
    return author.status === 'signed'
      ? { status: 'signed', keyId: author.keyId, keyFingerprint: author.keyFingerprint, publisher: author.publisher || null, known: author.known === true }
      : { status: 'unsigned', keyId: author.keyId || null, reason: author.reason || null };
  }

  function assessInstalled(entry, permissions, { developer = false } = {}) {
    const problem = installProblem({ manifest: entry.manifest, permissionError: permissions ? null : entry.permissionError });
    if (problem) return { status: 'blocked', reason: problem };
    // Chosen by whoever started Atmos with --dev-plugin: that is the
    // consent, and its files change all the time.
    if (developer) return { status: 'developer', reason: null };
    // Signed by its author, or not: shown, never a reason to trust it more.
    // A signature that doesn't match its files means they were changed.
    const authorSignature = authorOf(entry);
    if (authorSignature.invalid) return { status: 'blocked', reason: `Its author's signature doesn't match its files: ${authorSignature.invalid}`, authorSignature: { status: 'invalid', keyId: authorSignature.keyId } };
    return { ...approvalOf(entry, permissions, authorSignature), authorSignature };
  }

  /** A folder standing in for a plugin: on the approval of the copy it replaces (one in Atmos's own files needs none). */
  function assessStandIn(entry, permissions) {
    const problem = installProblem({ manifest: entry.manifest, permissionError: permissions ? null : entry.permissionError });
    if (problem) return { status: 'blocked', reason: problem };
    const base = entry.standIn.base;
    if (base.source === 'bundled') return { status: 'stand-in', reason: null };
    let basePermissions = null;
    try { basePermissions = normalizePermissions(base.manifest && !base.manifest.invalid ? base.manifest.permissions : undefined); } catch { /* none */ }
    const author = authorOf(base);
    const approval = basePermissions && !author.invalid ? approvalOf(base, basePermissions, author) : { status: 'blocked' };
    if (approval.status !== 'approved') return { status: 'pending', reason: 'Approve its installed copy first (Settings → Plugins): the developer folder runs on that approval' };
    return { status: 'stand-in', reason: null };
  }

  /**
   * Whether you've approved this copy. The files you approved, or an update of
   * them: signed with the key you approved, asking for no permission you
   * didn't, and no more access. Anything else asks again.
   */
  function approvalOf(entry, permissions, author = null) {
    const { digest } = hasher.hashTree(entry.path);
    const approval = approvals()[`${entry.kind}:${entry.id}`];
    if (!approval) return { status: 'pending', reason: 'Needs your approval before it can load', fingerprint: digest, newPermissions: newlyRequested(permissions, null) };
    if (approval.fingerprint === digest) return { status: 'approved', reason: null, fingerprint: digest, approvedAt: approval.approvedAt };
    const added = newlyRequested(permissions, approval.permissions);
    const asked = approval.permissions || {};
    // Approvals from before webOnly was kept: "web" and nothing else that needs full access may have been only that.
    const wasWebOnly = approval.webOnly ?? (asked.web === true && !['node', 'electron', 'provides'].some(key => asked[key]?.length) && asked.ipc !== true);
    const webOnly = _webOnly(entry, fs.existsSync(path.join(entry.path, 'main.cjs')));
    const moreAccess = entry.access === 'full' && (approval.access !== 'full' || (wasWebOnly && !webOnly));
    const sameKey = author?.status === 'signed' && !!approval.keyFingerprint && author.keyFingerprint === approval.keyFingerprint;
    if (sameKey && !added.length && !moreAccess) return { status: 'approved', reason: null, fingerprint: digest, approvedAt: approval.approvedAt, sameKey: true };
    return {
      status: 'changed',
      reason: moreAccess ? 'It changed since you approved it, and it now asks for full access'
        : added.length ? 'Its files changed since you approved it, and it now asks for more' : 'Its files changed since you approved it',
      fingerprint: digest,
      newPermissions: moreAccess ? [_accessLine(entry, fs.existsSync(path.join(entry.path, 'main.cjs'))), ...added] : added,
    };
  }

  /** Assess one catalog entry. kind is 'plugins' or 'services'. */
  function assess(kind, entry) {
    let permissions = null;
    try {
      permissions = normalizePermissions(entry.manifest && !entry.manifest.invalid ? entry.manifest.permissions : undefined);
    } catch (error) {
      entry = { ...entry, permissionError: error.message };
    }
    let result;
    // Made for another Atmos: nothing else about it matters this session.
    const fits = entry.source !== 'core' && entry.manifest && !entry.manifest.invalid ? compatibility(entry.manifest) : { compatible: true };
    try {
      // The system services are part of Atmos's own files, like the rest of Core.
      result = !fits.compatible ? { status: 'incompatible', reason: fits.reason }
        : entry.source === 'core' ? { status: 'verified', reason: null }
        // Approved by you in Settings to run unsigned (21 October 2026).
        : entry.standIn && entry.kind === 'plugin' ? assessStandIn(entry, permissions)
        : entry.source === 'bundled' ? assessBundled(entry, kind)
          : assessInstalled(entry, permissions, { developer: entry.source === 'developer' });
    } catch (error) {
      result = { status: entry.source === 'bundled' ? 'tampered' : 'blocked', reason: `Could not check its files: ${error.message}` };
    }
    // A bundled plugin with a bad permissions block still loads if its
    // files are intact (the audit test keeps that from shipping), but it gets
    // no gated main-process access.
    const hasMain = fs.existsSync(path.join(entry.path, 'main.cjs'));
    // What it shares with other plugins; a malformed block shares
    // nothing, and no block at all is null (see reachOf()).
    const declared = entry.manifest && !entry.manifest.invalid ? entry.manifest.exports : undefined;
    let shared = declared === undefined || declared === null ? null : normalizeExports(undefined);
    try {
      if (shared) shared = normalizeExports(declared);
    } catch (error) {
      warn(`[extensions] ${entry.kind} '${entry.id}' shares nothing: ${error.message}`);
    }
    const full = {
      ...result,
      loadable: isLoadable(result.status),
      exports: shared,
      permissions: permissions || normalizePermissions(undefined),
      // It's approved on this list, so every host is named, and what it may
      // do outside the sandbox comes first. The rev/ commands it adds are on
      // it too (they run its own code).
      permissionSummary: withCommands(withAccess(entry, describePermissions(permissions || {}, { hasMain, everyHost: true }), hasMain), commandLines(entry)),
      hasMain,
      // Full access only to show web pages: Settings's warning says so.
      webOnly: _webOnly(entry, hasMain),
    };
    return full;
  }

  /** The permission lines, under what full access means where it has it. */
  function withAccess(entry, lines, hasMain) {
    if (entry.access !== 'full') return lines;
    const rest = lines.filter(line => line !== 'No special permissions');
    return hasMain ? rest : [_accessLine(entry, hasMain), ...rest];
  }

  /** The permission lines and its commands' (no "No special permissions" above what it does add). */
  function withCommands(lines, commands) {
    return commands.length ? [...lines.filter(line => line !== 'No special permissions'), ...commands] : lines;
  }

  /** "Adds commands to Atmos's command bar: go, join" for what it declares, or nothing. */
  function commandLines(entry) {
    const names = describeCommands(entry).map(command => command.name);
    if (!names.length) return [];
    return [`Adds ${names.length === 1 ? 'a command' : 'commands'} to Atmos's command bar: ${names.join(', ')}`];
  }

  /**
   * Assess every plugin the catalog lists. `refuse(entry)` may give a
   * reason a loadable copy mustn't run (an update that failed to start, the
   * manager's failedUpdate): it falls back as one that can't load does.
   */
  function assessAll(catalog, { refuse = () => null } = {}) {
    trees = new Map();
    try { assessEvery(catalog, refuse); } finally { trees = null; }
    hasher.save({ prune: true });
  }

  function assessEvery(catalog, refuse) {
    for (const kind of ['plugins', 'services']) {
      for (let entry of [...catalog.list(kind)]) {
        let result = assess(kind, entry);
        const refused = result.loadable && entry.fallback ? refuse(entry) : null;
        if (refused) result = { ...result, loadable: false, status: 'failed', reason: refused };
        // A newer copy that can't load falls back to the next one (usually the
        // copy bundled with Atmos), and says so. One waiting for your approval
        // doesn't: it would never be asked for. (A stand-in does: it's its own
        // copy that waits, and that's what shows.)
        while (!result.loadable && entry.fallback && (entry.standIn || !AWAITING.has(result.status))) {
          warn(`[extensions] ${entry.kind} '${entry.id}' ${entry.version || ''} (${entry.path}) can't load (${result.status}: ${result.reason}); using version ${entry.fallback.version || '(none)'} instead`);
          const failed = { version: entry.version, status: result.status, reason: result.reason };
          entry = catalog.useFallback(kind, entry.id);
          result = { ...assess(kind, entry), fellBackFrom: failed };
        }
        if (!result.loadable) warn(`[extensions] not loading ${entry.kind} '${entry.id}' (${result.status}): ${result.reason}`);
        results.set(`${entry.kind}:${entry.id}`, result);
      }
    }
  }

  /**
   * The assessment made at startup, which decides what loads this session.
   * Approving or revoking only takes effect on the next launch; until then
   * the startup result carries `approvalChanged: true`.
   */
  function get(entry) {
    return results.get(`${entry.kind}:${entry.id}`) || null;
  }

  /**
   * Approve an installed plugin. `fingerprint` is the one the user was
   * shown; if the files changed since, approval is refused so the user
   * never approves something they have not seen. Takes effect on restart.
   * The key it's signed with, and its access, are what an update is held to.
   */
  function approve(kind, entry, fingerprint) {
    if (!entry || entry.source === 'core' || entry.source === 'bundled') throw new Error('Only installed plugins need approval');
    if (entry.source === 'developer') throw new Error('A developer folder loads without approval');
    // Its author signature and fingerprint hash the same files: once.
    trees = new Map();
    let fresh;
    try { fresh = assess(kind, entry); } finally { trees = null; }
    hasher.save();
    if (fresh.status === 'blocked') throw new Error(fresh.reason);
    if (!fingerprint || fresh.fingerprint !== fingerprint) {
      throw new Error('The plugin changed while you were reviewing it. Review it again.');
    }
    const stored = approvals();
    stored[`${entry.kind}:${entry.id}`] = {
      fingerprint,
      permissions: entry.manifest.permissions || {},
      access: entry.access,
      webOnly: fresh.webOnly === true,
      ...(fresh.authorSignature?.status === 'signed' ? { keyFingerprint: fresh.authorSignature.keyFingerprint } : {}),
      approvedAt: new Date().toISOString(),
    };
    writeJson(approvalsFile, stored);
    const startup = results.get(`${entry.kind}:${entry.id}`);
    if (startup) startup.approvalChanged = startup.status !== 'approved';
    return { status: 'approved', restartRequired: true };
  }

  /**
   * Once, the first start with one rule for every plugin (2 November 2026):
   * what was running as official (installed, signed with one of Atmos's keys,
   * its files intact) is approved as it is, so nothing you have stops at that
   * restart. Never again: from then on a package signed with one of those keys
   * asks like any other. Returns how many.
   */
  function adoptOnce(catalog) {
    if (!adoptedFile || fs.existsSync(adoptedFile)) return 0;
    const stored = approvals();
    let count = 0;
    trees = new Map();
    try {
      for (const kind of ['plugins', 'services']) {
        for (const listed of catalog.list(kind)) {
          const entry = listed.standIn?.base || listed;
          const key = `${entry.kind}:${entry.id}`;
          if (entry.source !== 'installed' || Object.hasOwn(stored, key)) continue;
          const author = authorOf(entry);
          if (author.status !== 'signed' || !author.known) continue;
          stored[key] = {
            fingerprint: hasher.hashTree(entry.path).digest,
            permissions: entry.manifest?.permissions || {},
            access: entry.access,
            keyFingerprint: author.keyFingerprint,
            approvedAt: new Date().toISOString(),
            adopted: true,
          };
          count += 1;
        }
      }
    } finally { trees = null; }
    if (count) writeJson(approvalsFile, stored);
    writeJson(adoptedFile, { format: 1, at: new Date().toISOString(), count });
    return count;
  }

  /** Forget an approval; the plugin goes back to pending on the next launch. */
  function revoke(entry) {
    const stored = approvals();
    if (!Object.hasOwn(stored, `${entry.kind}:${entry.id}`)) return;
    delete stored[`${entry.kind}:${entry.id}`];
    writeJson(approvalsFile, stored);
    const startup = results.get(`${entry.kind}:${entry.id}`);
    if (startup) startup.approvalChanged = startup.status === 'approved';
  }

  /** Assess one plugin again (a developer folder's manifest changed) and keep the result. */
  function reassess(kind, entry) {
    const result = assess(kind, entry);
    results.set(`${entry.kind}:${entry.id}`, result);
    return result;
  }

  return { assess, assessAll, reassess, get, approve, adoptOnce, revoke };
}

module.exports = { createPluginTrust, installProblem };
