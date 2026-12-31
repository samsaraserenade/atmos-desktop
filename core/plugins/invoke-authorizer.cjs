'use strict';
/**
 * Who may call a plugin's main.cjs IPC handlers. plugin-host.cjs asks
 * `authorize` before every handler runs; the relay between Atmos's windows
 * (frame-relay.cjs) asks `authorizeCall` before a method another plugin
 * exposed. Moved out of main.js so it can be unit-tested
 * (invoke-authorizer.test.cjs); main.js gives it what it reads:
 *
 *   actsFor(event, ref)   whether the sender is a window of Atmos's page that may
 *                         speak for the plugin `ref` (window-roles.cjs)
 *   entryOf(ref)          the catalog entry for "plugin:<id>" / "service:<id>", or null
 *   isActive(entry)       whether it loads this session
 *   trustOf(entry)        its trust record ({ permissions: { invokes }, exports }), or null
 *
 * A plugin reaches another's IPC handlers, events, exposed methods and
 * resource providers only when it declares it in "permissions.invokes" and
 * the other lists them in "exports" for its access (plugin-permissions.cjs).
 */
const { reachOf: permittedReach, reaches } = require('./plugin-permissions.cjs');

const NONE = Object.freeze({ ipc: Object.freeze([]), events: Object.freeze([]), methods: Object.freeze([]), config: Object.freeze([]) });
const NOUNS = Object.freeze({ ipc: 'handler', methods: 'method' });

function createInvokeAuthorizer({ actsFor, entryOf, isActive, trustOf }) {
  /** What `entry` may use of the plugin `targetRef`: { ipc, events, methods }, or null for itself. */
  function reachOf(entry, targetRef) {
    const target = entryOf(targetRef);
    if (!target) return { ipc: [], events: [], methods: [], config: [] };
    return permittedReach(
      { kind: entry.kind, id: entry.id, access: entry.access, invokes: trustOf(entry)?.permissions.invokes || [] },
      { kind: target.kind, id: target.id, exports: trustOf(target)?.exports },
    ) || null;
  }

  /**
   * Checked before every main.cjs IPC handler runs. Only a window of the
   * Atmos page (never a frame) can call, and only on behalf of a framed
   * plugin (`caller`, stamped by Core's bridge) that window may speak
   * for: a window hosting one plugin's panel can't pass for another. The
   * page's own code never invokes a main.cjs handler. Returns a refusal, or
   * null.
   */
  function authorize(event, caller, { kind, id, name }) {
    if (typeof caller !== 'string' || !actsFor(event, caller)) return 'Not allowed';
    return refusal(caller, `${kind}:${id}`, 'ipc', name, 'invoke');
  }

  /**
   * A method another plugin's boot frame exposed (atmos.call), asked for
   * from another window through the relay, as `caller` (which the main
   * process has checked the window speaks for). The calling window's bridge
   * checks the same for its frames; this is for a window taken over, which
   * skips its bridge. Returns a refusal, or null.
   */
  function authorizeCall(caller, target, method) {
    if (typeof caller !== 'string' || typeof target !== 'string' || typeof method !== 'string') return 'Not allowed';
    return refusal(caller, target, 'methods', method, 'call');
  }

  /** Its own, always; another's, only running, declared and shared with it. */
  function refusal(caller, target, kind, name, verb) {
    if (caller === target) return null;
    const entry = entryOf(caller);
    if (!entry || !isActive(entry)) return `${caller} is not running`;
    if (!(trustOf(entry)?.permissions.invokes || []).includes(target)) return `${caller} is not permitted to ${verb} ${target}`;
    const reach = reachOf(entry, target) || NONE;
    if (!reaches(reach[kind], name)) return `${target} doesn't share its '${name}' ${NOUNS[kind]} with ${entry.access === 'sandboxed' ? 'sandboxed' : 'other'} plugins`;
    return null;
  }

  return { authorize, authorizeCall, reachOf };
}

module.exports = { createInvokeAuthorizer };
