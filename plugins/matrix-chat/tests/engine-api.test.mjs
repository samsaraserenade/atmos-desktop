import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngineApi } from '../src/engine-api.js';

/** A client, preferences, state and view as boot.js has them, faked; what the API emitted. */
function setup() {
  const listeners = {};
  const on = kind => fn => { (listeners[kind] ||= new Set()).add(fn); return () => listeners[kind].delete(fn); };
  const fire = (kind, ...args) => { for (const fn of listeners[kind] || []) fn(...args); };
  const member = (userId, name, avatar = null) => ({ userId, name, powerLevel: userId === '@me:test' ? 100 : 0, getMxcAvatarUrl: () => avatar });
  const room = {
    roomId: '!dm:test', name: 'Friend',
    getMyMembership: () => 'join', isSpaceRoom: () => false, getMxcAvatarUrl: () => null,
    getJoinedMembers: () => [member('@me:test', 'Me'), member('@friend:test', 'Friend', 'mxc://test/friend')],
    getJoinedMemberCount: () => 2,
    getUnreadNotificationCount: type => (type === 'highlight' ? 1 : 3),
    getLiveTimeline: () => ({ getEvents: () => [{ getType: () => 'm.room.message', getContent: () => ({ body: 'hi' }), getTs: () => 1700000000000 }] }),
    hasEncryptionStateEvent: () => true, getCanonicalAlias: () => null, getJoinRule: () => 'invite', getDMInviter: () => null,
    getMember: userId => (userId === '@me:test' ? member('@me:test', 'Me') : null),
  };
  const space = {
    roomId: '!space:test', name: 'Space', getMyMembership: () => 'join', isSpaceRoom: () => true, getMxcAvatarUrl: () => null,
    getJoinedMembers: () => [], getJoinedMemberCount: () => 5, getUnreadNotificationCount: () => 0, getLiveTimeline: () => null,
    currentState: { getStateEvents: () => [{ getStateKey: () => '!dm:test', getContent: () => ({ via: ['test'] }) }, { getStateKey: () => '!gone:test', getContent: () => ({}) }] },
    getMember: () => null,
  };
  let request = null;
  const calls = [];
  const client = {
    hasSession: () => true, getUserId: () => '@me:test', getHomeserverUrl: () => 'https://test', getAccountManagementUrl: () => null,
    getDisplayName: () => 'Me', getSessionIssue: () => null, getSignInNotice: () => null, getPendingRecoveryKey: () => null,
    getSavedAccounts: () => [{ userId: '@me:test', homeserver: 'https://test', accessToken: 'SECRET', refreshToken: 'SECRET2', deviceId: 'D' }],
    getRooms: () => [room, space], getDirectRoomIds: () => new Set(['!dm:test']), getInvites: () => [],
    getRoomPermissions: () => ({ name: true, avatar: true }), canAddToSpace: id => id === '!space:test',
    onRoom: on('room'), onTimeline: on('timeline'), onReceipt: on('receipt'), onUnreadNotifications: on('unread'),
    onSync: on('sync'), onAccountChange: on('account'), onDeviceTrustChange: on('deviceTrust'),
    fetchMediaBytes: async () => new Uint8Array([1, 2, 255]),
    updateOwnProfile: async ({ displayName, avatarFile }) => { calls.push({ displayName, name: avatarFile?.name, size: avatarFile?.size, type: avatarFile?.type }); return { ok: true }; },
    switchAccount: async () => ({ client: new (class MatrixClient { constructor() { this.self = this; } })() }),
    loginWithOAuth: () => new Promise(resolve => setTimeout(() => resolve({ userId: '@me:test' }), 20)),
    leaveRoom: async () => { throw new Error('not allowed'); },
    requestCurrentDeviceVerification: async () => {
      const handlers = {};
      request = {
        phase: 2, pending: true, verifier: null,
        on: (name, fn) => { handlers[name] = fn; }, off() {},
        change(phase) { this.phase = phase; handlers.change?.(); },
        async startVerification() {
          const own = {};
          const verifier = { on: (name, fn) => { own[name] = fn; }, verify: async () => {}, show: sas => own.show_sas(sas), cancel: () => own.cancel() };
          request.verifier = verifier;
          return verifier;
        },
      };
      return request;
    },
  };
  const matrixState = { railOrder: ['!space:test'], openSpaces: null, lastRooms: {}, matrixSession: { accessToken: 'SECRET' } };
  let saved = 0;
  const viewListeners = new Set();
  let current = { type: 'none' };
  const view = { get: () => current, showRoom: id => { current = { type: 'room', roomId: id }; for (const fn of viewListeners) fn(current); }, showNone() {}, subscribe: fn => { viewListeners.add(fn); return () => viewListeners.delete(fn); } };
  const preferences = { getNotificationSound: () => true, setNotificationSound() {}, onNotificationSoundChanged: on('sound') };
  const emitted = [];
  const api = createEngineApi({ client, preferences, state: { matrixState, save: () => { saved += 1; } }, view, emit: payload => emitted.push(payload) });
  return { api, fire, emitted, matrixState, saved: () => saved, calls, request: () => request };
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('the snapshot: what the widgets draw, as plain data, and no session token', () => {
  const { api } = setup();
  const snapshot = api.snapshot();
  assert.doesNotMatch(JSON.stringify(snapshot), /SECRET/);
  assert.deepEqual(snapshot.savedAccounts, [{ userId: '@me:test', homeserver: 'https://test' }]);
  const dm = snapshot.rooms.find(room => room.roomId === '!dm:test');
  assert.deepEqual(dm.others, [{ userId: '@friend:test', name: 'Friend', avatar: 'mxc://test/friend' }]);
  assert.deepEqual(dm.unread, { total: 3, highlight: 1 });
  assert.deepEqual(dm.last, { body: 'hi', ts: 1700000000000 });
  assert.equal(dm.myPower, 100);
  assert.deepEqual(snapshot.rooms.find(room => room.isSpace).children, [{ stateKey: '!dm:test', via: ['test'] }, { stateKey: '!gone:test', via: [] }]);
  assert.deepEqual(snapshot.directRoomIds, ['!dm:test']);
  assert.deepEqual(snapshot.spacesYouLookAfter, ['!space:test']);
  assert.deepEqual(JSON.parse(JSON.stringify(snapshot)), snapshot, 'plain JSON');
});

test('calls: only those listed; bytes and files as base64; an SDK object comes back as null; errors as they were', async () => {
  const { api, calls, matrixState, saved } = setup();
  await assert.rejects(api.call('getClient', []), /doesn't do getClient/);
  await assert.rejects(api.call('constructor', []), /doesn't do/);
  assert.deepEqual(await api.call('fetchMediaBytes', ['mxc://x']), { __bytes: btoa(String.fromCharCode(1, 2, 255)) });
  await api.call('updateOwnProfile', [{ displayName: 'New', avatarFile: { __file: { name: 'me.png', type: 'image/png', data: btoa('abc') } } }]);
  assert.deepEqual(calls[0], { displayName: 'New', name: 'me.png', size: 3, type: 'image/png' });
  await assert.rejects(api.call('leaveRoom', ['!dm:test']), /not allowed/);
  // The widget's own saved bits only.
  await api.call('state.save', [{ railOrder: ['!dm:test'], openSpaces: ['__direct__'], matrixSession: { accessToken: 'EVIL' } }]);
  assert.deepEqual(matrixState.railOrder, ['!dm:test']);
  assert.deepEqual(matrixState.openSpaces, ['__direct__']);
  assert.equal(matrixState.matrixSession.accessToken, 'SECRET');
  assert.equal(saved(), 1);
});

test('a long call (a browser sign-in) answers at once, its result as an event; one that returns a client, null', async () => {
  const { api, emitted } = setup();
  const answer = await api.call('loginWithOAuth', ['https://test']);
  assert.match(answer.__pending, /./);
  await wait(40);
  assert.deepEqual(emitted.find(item => item.done)?.done, { id: answer.__pending, ok: true, result: { userId: '@me:test' } });
  const switched = await api.call('switchAccount', ['@me:test']);
  await wait(10);
  assert.deepEqual(emitted.find(item => item.done?.id === switched.__pending).done.result, { client: null });
});

test('changes are told once per burst, by kind', async () => {
  const { api, fire, emitted } = setup();
  fire('room'); fire('receipt'); fire('timeline', {}, {}, false); fire('timeline', {}, {}, true); fire('sync', 'SYNCING'); fire('account');
  await wait(200);
  const told = emitted.filter(item => item.kinds);
  assert.equal(told.length, 1);
  assert.deepEqual(new Set(told[0].kinds), new Set(['rooms', 'sync:SYNCING', 'account']));
  assert.ok(api.snapshot());
});

test('verifying this device from another: requested, the emoji to compare, confirmed; or cancelled', async () => {
  const { api, request } = setup();
  const seen = [];
  api.verification.subscribe(state => seen.push(state.phase));
  assert.equal((await api.call('verification.start', [])).phase, 'requested');
  request().change(3); // ready: the comparison starts
  await wait(5);
  let confirmed = false;
  request().verifier.show({ sas: { emoji: [['🐶', 'Dog'], ['🔑', 'Key']] }, confirm: async () => { confirmed = true; }, mismatch() {} });
  assert.deepEqual(api.snapshot().verification, { phase: 'sas', emoji: [['🐶', 'Dog'], ['🔑', 'Key']], error: null });
  await api.call('verification.confirm', []);
  assert.equal(confirmed, true);
  request().change(6);
  assert.equal(api.snapshot().verification.phase, 'done');
  assert.deepEqual(seen.slice(0, 3), ['requested', 'sas', 'confirming']);
  // Another time: the emoji don't match.
  await api.call('verification.start', []);
  request().change(3);
  await wait(5);
  let mismatched = false;
  request().verifier.show({ sas: { emoji: [] }, confirm: async () => {}, mismatch: () => { mismatched = true; } });
  await api.call('verification.mismatch', []);
  assert.equal(mismatched, true);
  assert.equal(api.snapshot().verification.phase, 'cancelled');
});
