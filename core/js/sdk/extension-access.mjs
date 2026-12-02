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

/** Whether a permissions block as written asks for something on FULL_ACCESS_KEYS. */
function asksForFullAccess(permissions) {
  if (!permissions || typeof permissions !== 'object') return false;
  return FULL_ACCESS_KEYS.some(key => (Array.isArray(permissions[key]) ? permissions[key].length > 0 : permissions[key] === true));
}

/**
 * Whether an extension is outside the sandbox: it has main-process code, it's
 * a library (its code runs in the frames of whatever imports it, with their
 * access), it asks for a permission on FULL_ACCESS_KEYS, or it's one of Core's
 * providers. Its approval says so (extension-trust.cjs).
 */
export function declaresFullAccess({ kind, id, manifest, hasMain = false }) {
  if (hasMain || CORE_PROVIDERS.includes(`${kind}:${id}`)) return true;
  if (!manifest || manifest.invalid) return false;
  return manifest.library === true || asksForFullAccess(manifest.permissions);
}

/** Whether an extension of `access` is held to its sandbox: everything Atmos doesn't know otherwise is. */
export const isSandboxed = access => access !== 'system' && access !== 'full';
