/**
 * This page window's side of the relay between Atmos's page windows
 * (frame-relay.cjs): requests for what it
 * holds, answered by the handler for their kind, and requests of its own
 * for what another window holds. The main process has already checked the
 * caller and the shape; a handler still treats the payload as data.
 */
const relay = window.atmosCore?.frameRelay || null;
const handlers = new Map(); // kind -> async ({ caller, target, payload }) => result

/** Answer requests of `kind` with `handler`. */
export function onRelay(kind, handler) {
  handlers.set(kind, handler);
}

const pushHandlers = new Map(); // topic -> Set<fn>

/** Hear what the hubs' window says of `topic` (a hub's value, its start). Returns the unsubscribe. */
export function onPush(topic, fn) {
  if (!pushHandlers.has(topic)) pushHandlers.set(topic, new Set());
  pushHandlers.get(topic).add(fn);
  return () => pushHandlers.get(topic)?.delete(fn);
}

/** The hubs' window: tell the others. */
export function relayPush(topic, payload = null) {
  relay?.push?.(topic, payload);
}

relay?.onPush?.((topic, payload) => {
  for (const fn of [...(pushHandlers.get(topic) || [])]) {
    try { fn(payload); } catch (error) { console.error(`[relay] ${topic}:`, error); }
  }
});

/** Whether this window can reach another (the Atmos session with the shell's windows). */
export const relayAvailable = () => !!relay;

/** Ask the window holding `target`; resolves with its answer. */
export function relayRequest(kind, caller, target, payload = null) {
  if (!relay) return Promise.reject(new Error('no other Atmos windows here'));
  return relay.request(kind, caller, target, payload);
}

// Core's own round trip (the relay's check): which window answered.
onRelay('ping', ({ payload }) => ({ pong: payload, from: location.pathname.replace(/^\//, '') }));

relay?.onRequest(async message => {
  const handler = handlers.get(message?.kind);
  if (!handler) { relay.reply(message?.id, false, `nothing here answers ${String(message?.kind).slice(0, 40)}`); return; }
  try {
    relay.reply(message.id, true, await handler({ caller: message.caller, target: message.target, payload: message.payload, info: message.info ?? null }));
  } catch (error) {
    relay.reply(message.id, false, error?.message || 'failed');
  }
});
