/**
 * The engine as the Rooms and Account widgets see it: through Atmos (it may
 * be in another window: the Chat panel's own, in Atmos's session with the
 * shell's windows), never its live SDK objects. Shaped like the engine
 * boot.js keeps on its window (client, preferences, state, view,
 * verification), so engine.js, room-list.js and settings-menu.js work on
 * either:
 *
 *   - what they read synchronously comes from a copy (engine-api.js
 *     matrixSnapshot), read again on each 'matrix-change' event; rooms are
 *     stand-ins answering what the list asks of a Room (getMyMembership,
 *     isSpaceRoom, getUnreadNotificationCount, its space's children…);
 *   - what they ask goes to the engine by name (matrixCall) and answers as
 *     a promise; files and bytes go as base64; a long one (a browser
 *     sign-in) is answered when its event comes.
 */
import atmos from 'atmos-sdk';

const SELF = 'plugin:matrix-chat';

const toBase64 = bytes => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};
const fromBase64 = text => Uint8Array.from(atob(String(text)), ch => ch.charCodeAt(0));

async function pack(value) {
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return { __file: { name: value.name || 'file', type: value.type || '', data: toBase64(new Uint8Array(await value.arrayBuffer())) } };
  }
  if (value instanceof Uint8Array) return { __bytes: toBase64(value) };
  if (value instanceof ArrayBuffer) return { __bytes: toBase64(new Uint8Array(value)) };
  if (Array.isArray(value)) return Promise.all(value.map(pack));
  if (!value || typeof value !== 'object') return value === undefined ? null : value;
  return Object.fromEntries(await Promise.all(Object.entries(value).map(async ([key, item]) => [key, await pack(item)])));
}
function unpack(value) {
  if (Array.isArray(value)) return value.map(unpack);
  if (!value || typeof value !== 'object') return value;
  if (typeof value.__bytes === 'string') return fromBase64(value.__bytes);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unpack(item)]));
}

// Long calls answered by event: id -> { resolve, reject }, and answers that came first.
const pending = new Map();
const early = new Map();
function settle(id, done) {
  const waiting = pending.get(id);
  if (!waiting) { early.set(id, done); return; }
  pending.delete(id);
  if (done.ok) waiting.resolve(unpack(done.result)); else waiting.reject(new Error(done.error || 'failed'));
}
async function ask(name, ...args) {
  const answer = await atmos.call(SELF, 'matrixCall', name, await pack(args));
  if (answer && typeof answer === 'object' && typeof answer.__pending === 'string') {
    const id = answer.__pending;
    if (early.has(id)) { const done = early.get(id); early.delete(id); return done.ok ? unpack(done.result) : Promise.reject(new Error(done.error || 'failed')); }
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  }
  return unpack(answer);
}

// ── The copy ────────────────────────────────────────────────────────────────
let copy = null;
let rooms = [];
let direct = new Set();

/** A Room as room-list.js and room-projection.js use one, from its plain copy (engine-api.js plainRoom). */
function standIn(data) {
  const selfId = copy?.userId ?? null;
  const memberOf = item => ({ userId: item.userId, name: item.name, getMxcAvatarUrl: () => item.avatar });
  const childEvents = (data.children || []).map(child => ({ getStateKey: () => child.stateKey, getContent: () => ({ via: child.via }), state_key: child.stateKey }));
  return {
    roomId: data.roomId,
    name: data.name,
    getMyMembership: () => data.membership,
    isSpaceRoom: () => data.isSpace === true,
    getMxcAvatarUrl: () => data.avatar,
    getJoinedMembers: () => [...(selfId ? [{ userId: selfId, name: selfId, getMxcAvatarUrl: () => null }] : []), ...data.others.map(memberOf)],
    getJoinedMemberCount: () => data.joinedCount,
    getUnreadNotificationCount: type => (type === 'highlight' ? data.unread.highlight : data.unread.total),
    getLiveTimeline: () => ({
      getEvents: () => (data.last ? [{ getType: () => 'm.room.message', getContent: () => ({ body: data.last.body }), getTs: () => data.last.ts }] : []),
    }),
    hasEncryptionStateEvent: () => data.encrypted,
    getCanonicalAlias: () => data.alias,
    getJoinRule: () => data.joinRule,
    getDMInviter: () => data.inviter,
    getMember: userId => {
      if (userId === selfId) return { userId, name: copy?.displayName || userId, powerLevel: data.myPower };
      if (userId === data.inviter) return { userId, name: data.inviterName || userId, powerLevel: 0 };
      const other = data.others.find(item => item.userId === userId);
      return other ? { ...memberOf(other), powerLevel: 0 } : null;
    },
    currentState: { getStateEvents: type => (type === 'm.space.child' ? childEvents : []) },
  };
}

const matrixState = { railOrder: [], openSpaces: null, lastRooms: {} };
function take(next) {
  copy = unpack(next);
  rooms = copy.rooms.map(standIn);
  direct = new Set(copy.directRoomIds);
  // The list's own saved bits, as the engine keeps them (unless changed here meanwhile).
  matrixState.railOrder = copy.state.railOrder;
  matrixState.openSpaces = copy.state.openSpaces;
  matrixState.lastRooms = copy.state.lastRooms;
}
take(await atmos.call(SELF, 'matrixSnapshot'));

// ── Subscriptions ───────────────────────────────────────────────────────────
const listeners = {
  room: new Set(), timeline: new Set(), receipt: new Set(), unread: new Set(), sync: new Set(), account: new Set(),
  deviceTrust: new Set(), trust: new Set(), decrypted: new Set(), timelineReset: new Set(), localEcho: new Set(),
  view: new Set(), sound: new Set(), verification: new Set(),
};
const on = kind => fn => { listeners[kind].add(fn); return () => listeners[kind].delete(fn); };
const tell = (kind, ...args) => {
  for (const fn of [...listeners[kind]]) {
    try { fn(...args); } catch (error) { console.error(`[matrix-chat] ${kind} listener failed:`, error); }
  }
};

let reading = null;
let kindsWaiting = new Set();
async function changed(kinds) {
  for (const kind of kinds) kindsWaiting.add(kind);
  if (reading) return;
  reading = (async () => {
    while (kindsWaiting.size) {
      const now = kindsWaiting;
      kindsWaiting = new Set();
      try { take(await atmos.call(SELF, 'matrixSnapshot')); } catch (error) { console.warn('[matrix-chat] the engine couldn’t be read:', error.message); return; }
      // The account first (the list resets itself), then what changed with it.
      if (now.has('account')) tell('account', { userId: copy.userId, homeserver: copy.homeserver });
      if (now.has('rooms') || now.has('account')) {
        tell('room'); tell('timeline', null, null, false); tell('receipt'); tell('unread');
      }
      for (const kind of now) if (kind.startsWith('sync:')) tell('sync', kind.slice(5));
      if (now.has('trust')) tell('deviceTrust');
      if (now.has('view')) tell('view', copy.view);
      if (now.has('sound')) tell('sound', copy.notificationSound);
      if (now.has('verification')) tell('verification', copy.verification);
    }
  })().finally(() => { reading = null; });
}
atmos.events.on('matrix-change', event => {
  if (event?.done && typeof event.done.id === 'string') { settle(event.done.id, event.done); return; }
  if (Array.isArray(event?.kinds)) void changed(event.kinds);
});

// ── The engine's shape ──────────────────────────────────────────────────────
const client = {
  // Read from the copy.
  hasSession: () => copy.hasSession,
  getUserId: () => copy.userId,
  getHomeserverUrl: () => copy.homeserver,
  getAccountManagementUrl: () => copy.accountUrl,
  getDisplayName: userId => (userId && userId === copy.userId ? copy.displayName : null),
  getSavedAccounts: () => copy.savedAccounts.map(account => ({ ...account })),
  getSessionIssue: () => copy.sessionIssue,
  getSignInNotice: () => copy.signInNotice,
  getPendingRecoveryKey: () => copy.pendingRecoveryKey,
  getRooms: () => rooms,
  getDirectRoomIds: () => new Set(direct),
  getInvites: () => copy.invites.map(invite => ({ ...invite })),
  getRoomPermissions: roomId => ({ name: false, avatar: false, ...(copy.permissions[roomId] || {}) }),
  canAddToSpace: spaceId => copy.spacesYouLookAfter.includes(spaceId),
  // Asked of the engine.
  acknowledgeRecoveryKey: () => { copy.pendingRecoveryKey = null; void ask('acknowledgeRecoveryKey').catch(() => {}); },
  logout: () => { void ask('logout').catch(error => console.warn('[matrix-chat] log out:', error.message)); },
  removeAccount: userId => {
    copy.savedAccounts = copy.savedAccounts.filter(account => account.userId !== userId);
    void ask('removeAccount', userId).catch(error => console.warn('[matrix-chat] remove account:', error.message));
  },
  cancelSignIn: () => { void ask('cancelSignIn').catch(() => {}); },
};
for (const name of [
  'leaveRoom', 'acceptDirectRequest', 'getSpaceChildren', 'joinSpaceRoom', 'acceptInvite', 'declineInvite', 'setRoomName',
  'setRoomAvatar', 'removeRoomAvatar', 'removeFromSpace', 'fetchMediaBytes', 'crossSignThisDevice', 'fetchAvatarBytes',
  'fetchOwnProfile', 'getCurrentDeviceVerification', 'getSecureMessagingStatus', 'importRoomKeyFile', 'openLink',
  'restoreFromRecoveryKey', 'saveTextFile', 'setUpSecureMessaging', 'switchAccount', 'updateOwnProfile', 'getSignInOptions',
  'login', 'loginWithOAuth',
]) client[name] = (...args) => ask(name, ...args);
for (const [name, kind] of Object.entries({
  onRoom: 'room', onTimeline: 'timeline', onReceipt: 'receipt', onUnreadNotifications: 'unread', onSync: 'sync',
  onAccountChange: 'account', onDeviceTrustChange: 'deviceTrust', onTrustChange: 'trust', onDecrypted: 'decrypted',
  onTimelineReset: 'timelineReset', onLocalEcho: 'localEcho',
})) client[name] = on(kind);

export const remoteEngine = Object.freeze({
  client,
  preferences: {
    getNotificationSound: () => copy.notificationSound,
    setNotificationSound: enabled => ask('preferences.setNotificationSound', enabled === true),
    onNotificationSoundChanged: on('sound'),
  },
  relations: { relationsForEvent: () => null },
  state: {
    matrixState,
    // What the list saves of its own (its order, its open groups), kept by the engine.
    save: () => { void ask('state.save', { railOrder: matrixState.railOrder, openSpaces: matrixState.openSpaces }).catch(error => console.warn('[matrix-chat] the list couldn’t be saved:', error.message)); },
  },
  view: {
    get: () => copy.view,
    showRoom: roomId => { void ask('view.showRoom', String(roomId)).catch(error => console.warn('[matrix-chat] open room:', error.message)); },
    showNone: () => { void ask('view.showNone').catch(() => {}); },
    subscribe: on('view'),
  },
  verification: {
    get: () => copy.verification,
    start: () => ask('verification.start'),
    confirm: () => ask('verification.confirm'),
    mismatch: () => ask('verification.mismatch'),
    subscribe: on('verification'),
  },
});
