/**
 * The engine, as views in another window see it (boot.js exposes this):
 * the Rooms and Account widgets live in Atmos's own window, while the
 * engine and the Chat panel may have a window of their own (Atmos's
 * session with the shell's windows). They can't reach this frame's live
 * SDK objects there, so they get:
 *
 *   matrixSnapshot()        what they read, as plain data: the account,
 *                           every room (what the list draws of it), the
 *                           invites, the view, the list's own saved bits
 *   matrixCall(name, args)  what they ask, by name, from a fixed list
 *                           (CALLS). Files and bytes go as base64
 *                           ({ __file } / { __bytes }); a call that may
 *                           take minutes (a browser sign-in, restoring
 *                           message history) answers { __pending: id } at
 *                           once and its result comes as an event
 *   'matrix-change'         an event for each change: { kinds } (rooms,
 *                           sync, account, trust, view, sound,
 *                           verification), or { done: { id, ok, … } }
 *
 * Verifying this device from another one runs here too (createVerification),
 * so the emoji comparison is plain data the widget shows and answers.
 * Session tokens never leave this frame.
 */

const CALLS = new Set([
  // The Rooms widget.
  'leaveRoom', 'acceptDirectRequest', 'getSpaceChildren', 'joinSpaceRoom', 'acceptInvite', 'declineInvite',
  'setRoomName', 'setRoomAvatar', 'removeRoomAvatar', 'removeFromSpace', 'fetchMediaBytes',
  // The Account widget, and signing in from it.
  'acknowledgeRecoveryKey', 'crossSignThisDevice', 'fetchAvatarBytes', 'fetchOwnProfile', 'getCurrentDeviceVerification',
  'getSecureMessagingStatus', 'importRoomKeyFile', 'logout', 'openLink', 'removeAccount', 'restoreFromRecoveryKey',
  'saveTextFile', 'setUpSecureMessaging', 'switchAccount', 'updateOwnProfile',
  'cancelSignIn', 'getSignInOptions', 'login', 'loginWithOAuth',
  // The view, the list's saved bits, the ping, verifying from another device.
  'view.showRoom', 'view.showNone', 'state.save', 'preferences.setNotificationSound',
  'verification.start', 'verification.confirm', 'verification.mismatch',
]);
// Those that may take longer than a call waits (minutes): answered at once, their result as an event.
const LONG = new Set(['loginWithOAuth', 'login', 'restoreFromRecoveryKey', 'crossSignThisDevice', 'importRoomKeyFile', 'setUpSecureMessaging', 'switchAccount']);
// What a widget may save of matrixState: its own list's order and open groups.
const WIDGET_STATE = ['railOrder', 'openSpaces'];

const toBase64 = bytes => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const fromBase64 = text => Uint8Array.from(atob(String(text)), ch => ch.charCodeAt(0));

/** An argument from a view elsewhere: files and bytes back as they were sent. */
function unpack(value) {
  if (Array.isArray(value)) return value.map(unpack);
  if (!value || typeof value !== 'object') return value;
  if (typeof value.__file === 'object' && value.__file) {
    const { name, type, data } = value.__file;
    return new File([fromBase64(data)], String(name || 'file'), { type: String(type || '') });
  }
  if (typeof value.__bytes === 'string') return fromBase64(value.__bytes);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unpack(item)]));
}
/** An answer for a view elsewhere: plain data, bytes as base64; an SDK object (a client, a room) becomes null. */
function pack(value, depth = 0) {
  if (depth > 24) return null;
  if (value instanceof Uint8Array) return { __bytes: toBase64(value) };
  if (value instanceof ArrayBuffer) return { __bytes: toBase64(new Uint8Array(value)) };
  if (Array.isArray(value)) return value.map(item => pack(item, depth + 1));
  if (value instanceof Set) return [...value].map(item => pack(item, depth + 1));
  if (typeof value === 'function') return null;
  if (!value || typeof value !== 'object') return value === undefined ? null : value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, pack(item, depth + 1)]));
}

/** A room as the Rooms widget draws it (room-list.js, room-projection.js), as plain data. */
function plainRoom(room, selfId) {
  const call = (fn, ...args) => { try { return typeof room[fn] === 'function' ? room[fn](...args) : undefined; } catch { return undefined; } };
  const joined = call('getJoinedMembers') || [];
  const others = joined.filter(member => member.userId !== selfId).slice(0, 2)
    .map(member => ({ userId: member.userId, name: member.name || member.userId, avatar: member.getMxcAvatarUrl?.() || null }));
  const events = room.getLiveTimeline?.()?.getEvents?.() || [];
  let last = null;
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].getType?.() === 'm.room.message') { last = { body: String(events[i].getContent?.().body || ''), ts: events[i].getTs?.() || null }; break; }
  }
  const isSpace = call('isSpaceRoom') === true;
  const children = isSpace ? (room.currentState?.getStateEvents?.('m.space.child') || []).map(event => ({
    stateKey: event.getStateKey?.() ?? event.state_key ?? null,
    via: Array.isArray(event.getContent?.().via) ? event.getContent().via.map(String) : [],
  })) : [];
  const inviter = call('getDMInviter') || null;
  return {
    roomId: room.roomId,
    name: room.name || '',
    membership: call('getMyMembership') || null,
    isSpace,
    avatar: call('getMxcAvatarUrl') || null,
    others,
    joinedCount: call('getJoinedMemberCount') ?? joined.length,
    unread: { total: call('getUnreadNotificationCount', 'total') || 0, highlight: call('getUnreadNotificationCount', 'highlight') || 0 },
    last,
    encrypted: call('hasEncryptionStateEvent') === true,
    alias: call('getCanonicalAlias') || null,
    joinRule: call('getJoinRule') || null,
    myPower: room.getMember?.(selfId)?.powerLevel ?? 0,
    inviter,
    inviterName: inviter ? (room.getMember?.(inviter)?.name || null) : null,
    children,
  };
}

/**
 * Verifying this device from another of yours (emoji comparison), run in
 * the engine: { phase: 'idle' | 'requested' | 'sas' | 'confirming' |
 * 'cancelled' | 'done', emoji: [[symbol, name]…] | null, error }.
 */
function createVerification({ client, changed }) {
  let state = { phase: 'idle', emoji: null, error: null };
  let request = null;
  let verifier = null;
  let callbacks = null;
  let starting = false;
  const listeners = new Set();
  const set = patch => {
    state = { ...state, ...patch };
    changed('verification');
    for (const fn of [...listeners]) { try { fn(state); } catch (error) { console.error('[matrix-chat] verification listener failed:', error); } }
  };

  async function advance() {
    if (!request || starting) return;
    const phase = request.phase;
    if (phase === 3 && !verifier) {
      starting = true;
      try { verifier = await request.startVerification('m.sas.v1'); } catch (error) { set({ phase: 'cancelled', error: error?.message || 'Verification couldn’t start.' }); return; } finally { starting = false; }
    }
    if (phase === 4 && !verifier) verifier = request.verifier;
    if (verifier && !verifier.__atmosWatched) {
      verifier.__atmosWatched = true;
      verifier.on('show_sas', sas => {
        callbacks = sas;
        set({ phase: 'sas', emoji: (sas?.sas?.emoji || []).map(([symbol, name]) => [String(symbol), String(name)]), error: null });
      });
      verifier.on('cancel', () => set({ phase: 'cancelled', emoji: null, error: 'Verification was cancelled.' }));
      verifier.verify().catch(error => {
        if (request?.phase === 5) return;
        set({ phase: 'cancelled', emoji: null, error: error?.message || 'Verification couldn’t be completed.' });
      });
    }
    if (phase === 5) set({ phase: 'cancelled', emoji: null, error: 'Verification was cancelled.' });
    else if (phase === 6) set({ phase: 'done', emoji: null, error: null });
  }

  return {
    get: () => state,
    async start() {
      if (request?.pending) return state;
      request?.off?.('change', advance);
      request = null; verifier = null; callbacks = null;
      set({ phase: 'requested', emoji: null, error: null });
      try {
        request = await client.requestCurrentDeviceVerification();
        request.on('change', advance);
        await advance();
      } catch (error) {
        set({ phase: 'cancelled', error: error?.message || 'Couldn’t start verification.' });
      }
      return state;
    },
    async confirm() {
      if (!callbacks) throw new Error('Nothing to confirm.');
      set({ phase: 'confirming' });
      try { await callbacks.confirm(); } catch (error) { set({ phase: 'sas', error: error?.message || 'Couldn’t confirm verification.' }); throw error; }
      return null;
    },
    mismatch() {
      callbacks?.mismatch();
      set({ phase: 'cancelled', emoji: null, error: 'Cancelled: the emoji didn’t match.' });
      return null;
    },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Signed out or another account: what was under way goes. */
    reset() {
      request?.off?.('change', advance);
      request = null; verifier = null; callbacks = null;
      if (state.phase !== 'idle') set({ phase: 'idle', emoji: null, error: null });
    },
  };
}

/** Make the API; `emit(payload)` tells the views (atmos.events.emit('matrix-change', …)). */
export function createEngineApi({ client, preferences, state: { matrixState, save }, view, emit }) {
  // Changes told once per burst (a sync's rooms, receipts and counts at once).
  let kinds = new Set();
  let timer = null;
  function changed(kind) {
    kinds.add(kind);
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const told = [...kinds];
      kinds = new Set();
      emit({ kinds: told });
    }, 120);
  }
  const verification = createVerification({ client, changed });
  client.onRoom(() => changed('rooms'));
  client.onTimeline((_event, _room, toStart) => { if (!toStart) changed('rooms'); });
  client.onReceipt(() => changed('rooms'));
  client.onUnreadNotifications(() => changed('rooms'));
  client.onSync(syncState => changed(`sync:${syncState}`));
  client.onAccountChange(() => { verification.reset(); changed('account'); });
  client.onDeviceTrustChange(() => changed('trust'));
  view.subscribe(() => changed('view'));
  preferences.onNotificationSoundChanged(() => changed('sound'));

  function snapshot() {
    const selfId = client.getUserId();
    const session = client.hasSession();
    const direct = session ? client.getDirectRoomIds() : new Set();
    const rooms = session ? client.getRooms().map(room => plainRoom(room, selfId)) : [];
    const joined = rooms.filter(room => room.membership === 'join');
    return pack({
      hasSession: session,
      userId: selfId,
      homeserver: client.getHomeserverUrl(),
      accountUrl: client.getAccountManagementUrl(),
      displayName: selfId ? client.getDisplayName(selfId) : null,
      // Which accounts are saved: their names only (their sessions stay here).
      savedAccounts: client.getSavedAccounts().map(account => ({ userId: String(account.userId), homeserver: account.homeserver ? String(account.homeserver) : null })),
      sessionIssue: client.getSessionIssue(),
      signInNotice: client.getSignInNotice(),
      pendingRecoveryKey: client.getPendingRecoveryKey(),
      notificationSound: preferences.getNotificationSound(),
      view: view.get(),
      state: { railOrder: matrixState.railOrder ?? [], openSpaces: matrixState.openSpaces ?? null, lastRooms: matrixState.lastRooms ?? {} },
      directRoomIds: [...direct],
      rooms,
      invites: session ? client.getInvites() : [],
      permissions: Object.fromEntries(joined.filter(room => !direct.has(room.roomId)).map(room => [room.roomId, client.getRoomPermissions(room.roomId)])),
      spacesYouLookAfter: joined.filter(room => room.isSpace && client.canAddToSpace(room.roomId)).map(room => room.roomId),
      verification: verification.get(),
    });
  }

  const handlers = {
    'view.showRoom': roomId => view.showRoom(String(roomId)),
    'view.showNone': () => view.showNone(),
    'state.save': patch => {
      for (const key of WIDGET_STATE) if (patch && Object.prototype.hasOwnProperty.call(patch, key) && (patch[key] === null || Array.isArray(patch[key]))) matrixState[key] = patch[key]?.map(String) ?? null;
      save();
      return null;
    },
    'preferences.setNotificationSound': enabled => preferences.setNotificationSound(enabled === true),
    'verification.start': () => verification.start(),
    'verification.confirm': () => verification.confirm(),
    'verification.mismatch': () => verification.mismatch(),
  };
  let nextId = 1;
  async function call(name, args) {
    if (typeof name !== 'string' || !CALLS.has(name)) throw new Error(`Matrix Chat doesn't do ${String(name).slice(0, 40)} from there`);
    const fn = handlers[name] || client[name];
    if (typeof fn !== 'function') throw new Error(`Matrix Chat can't ${name} here`);
    const run = () => Promise.resolve(fn(...unpack(Array.isArray(args) ? args : []))).then(pack);
    if (!LONG.has(name)) return run();
    const id = `${Date.now().toString(36)}-${nextId++}`;
    run().then(result => emit({ done: { id, ok: true, result } }), error => emit({ done: { id, ok: false, error: String(error?.message || error || 'failed') } }));
    return { __pending: id };
  }

  return { snapshot, call, verification };
}
