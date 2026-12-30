/**
 * What an extension may do: one rule for every gate that asks, so they can't
 * disagree. The catalog (extension-catalog.cjs) uses it.
 *
 * Access comes from what an extension declares, which you saw and approved
 * (extension-trust.cjs), never from who made it. A signature says who made
 * it and grants nothing (2 November 2026: there are no official and community
 * extensions any more):
 *
 *   system     part of Atmos itself (core/system)
 *   full       outside the sandbox (declaresFullAccess)
 *   sandboxed  everything else, the default: sandboxed frames in an origin of
 *              its own, reaching only what it declares
 */
export const ACCESS_LEVELS = Object.freeze(['system', 'full', 'sandboxed']);

/**
 * Permissions that only mean something outside the sandbox: what a main.cjs
 * is given ("node", "electron", "ipc", "provides") and web pages (Core's
 * web host).
 */
export const FULL_ACCESS_KEYS = Object.freeze(['node', 'electron', 'ipc', 'provides', 'web']);

// Core gives these services what no other extension gets, by id (where
// you are): whichever copy has the id has full access.
const CORE_PROVIDERS = Object.freeze(['service:location']);

/** The permissions on FULL_ACCESS_KEYS a permissions block as written asks for. */
function fullAccessKeysAsked(permissions) {
  if (!permissions || typeof permissions !== 'object') return [];
  return FULL_ACCESS_KEYS.filter(key => (Array.isArray(permissions[key]) ? permissions[key].length > 0 : permissions[key] === true));
}

/**
 * Why an extension is outside the sandbox: 'main' (it has main-process
 * code), 'provider' (one of Core's providers), 'library' (its code runs in
 * the frames of whatever imports it, with their access), and each
 * permission on FULL_ACCESS_KEYS it asks for. Empty: it's sandboxed.
 */
export function fullAccessReasons({ kind, id, manifest, hasMain = false }) {
  const reasons = [];
  if (hasMain) reasons.push('main');
  if (CORE_PROVIDERS.includes(`${kind}:${id}`)) reasons.push('provider');
  if (!manifest || manifest.invalid) return reasons;
  if (manifest.library === true) reasons.push('library');
  return [...reasons, ...fullAccessKeysAsked(manifest.permissions)];
}

/**
 * Whether an extension is outside the sandbox (fullAccessReasons). Its
 * approval says so (extension-trust.cjs).
 */
export function declaresFullAccess(options) {
  return fullAccessReasons(options).length > 0;
}

/**
 * Whether an extension has full access only to show web pages: "web": true is
 * its one reason, its frames have an origin of their own ("isolation":
 * "origin", so they can't read the storage of the others with full access),
 * and it reads nothing Atmos's page kept ("legacyStorage"). Its code then
 * runs only in sandboxed frames, held to the hosts it lists like any other;
 * the web pages it shows run in Core's web host, in a session of their own.
 * What full access still gives its frames: web pages; links and windows
 * opened without asking; up to 8 keys heard anywhere in Atmos (a boot
 * frame's); what other extensions share with extensions that have full
 * access, for those it names in "invokes". Approval says this instead of
 * "full access to your computer" (Settings, extension-trust.cjs).
 */
export function fullAccessForWebOnly({ kind, id, manifest, hasMain = false }) {
  const reasons = fullAccessReasons({ kind, id, manifest, hasMain });
  return reasons.length === 1 && reasons[0] === 'web'
    && manifest.isolation === 'origin' && manifest.legacyStorage === undefined;
}

/** Whether an extension of `access` is held to its sandbox: everything Atmos doesn't know otherwise is. */
export const isSandboxed = access => access !== 'system' && access !== 'full';
