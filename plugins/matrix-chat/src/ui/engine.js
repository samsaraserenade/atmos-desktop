/**
 * The views' way into the Matrix engine, which runs in Matrix Chat's
 * background frame (boot.js). The panel is a frame on the same origin, in
 * the same window, so it calls its functions and reads its live SDK
 * objects (rooms, events) directly; nothing is copied across. The Rooms
 * and Account widgets may be in another window than the engine (Atmos's
 * own, while the Chat panel and the engine have a window of their own), so
 * they reach it through Atmos (engine-remote.js: a copy, named calls, an
 * event per change), with the same functions here.
 *
 * Two things to keep in mind in the views:
 *   - Objects from the engine belong to the background frame's realm, so
 *     `x instanceof Array` (or Error, Blob…) is false for them here. Use
 *     Array.isArray and duck typing.
 *   - Listeners given to the engine outlive this frame unless removed. Every
 *     on…() here is tracked and removed when the frame goes away (pagehide),
 *     whatever the view's own cleanup did.
 */
import atmos from 'atmos-sdk';

async function findEngine() {
  const background = await atmos.background();
  const deadline = Date.now() + 20000;
  while (!background.__matrixEngine) {
    if (Date.now() > deadline) throw new Error('Matrix Chat\'s background frame did not start');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return background.__matrixEngine;
}

export const engine = ['sidebar', 'settings'].includes(atmos.surface.type)
  ? (await import('./engine-remote.js')).remoteEngine
  : await findEngine();

const live = new Set();
function tracked(subscribe) {
  return fn => {
    const off = subscribe(fn);
    let done = false;
    const remove = () => {
      if (done) return;
      done = true;
      live.delete(remove);
      try { off?.(); } catch { /* the engine is going too */ }
    };
    live.add(remove);
    return remove;
  };
}
addEventListener('pagehide', () => { for (const remove of [...live]) remove(); });

const c = engine.client;
const p = engine.preferences;

// Subscriptions (tracked).
export const onRoom = tracked(c.onRoom);
export const onTimeline = tracked(c.onTimeline);
export const onTimelineReset = tracked(c.onTimelineReset);
export const onDecrypted = tracked(c.onDecrypted);
export const onSync = tracked(c.onSync);
export const onReceipt = tracked(c.onReceipt);
export const onUnreadNotifications = tracked(c.onUnreadNotifications);
export const onLocalEcho = tracked(c.onLocalEcho);
export const onAccountChange = tracked(c.onAccountChange);
export const onDeviceTrustChange = tracked(c.onDeviceTrustChange);
export const onTrustChange = tracked(c.onTrustChange);
export const onNotificationSoundChanged = tracked(p.onNotificationSoundChanged);
export const onViewChange = tracked(engine.view.subscribe);

// Everything else is called straight through.
export const {
  acceptDirectRequest, acceptIdentityChange, acceptInvite, acknowledgeRecoveryKey, addFriend, cancelSignIn, getPendingRecoveryKey, getSecureMessagingStatus, getEventTrust, getIdentityChanges, saveTextFile, setUpSecureMessaging, getAccountManagementUrl, getSignInOptions, loginWithOAuth, openLink, addToSpace, browsePublicRooms, canAddToSpace,
  createRoom, createSpace, declineInvite, getInvites, getRoomPermissions, getSpaceChildren, inviteToRoom, joinByAddress, joinSpaceRoom,
  removeFromSpace, removeRoomAvatar, setRoomAvatar, setRoomName, crossSignThisDevice, decryptAttachmentFile,
  editTextMessage, fetchAvatarBytes, fetchMediaBytes, fetchOwnProfile, getCurrentDeviceVerification,
  getDirectRoomIds, getDisplayName, getEventById, getHomeserverUrl, getReadReceipts, getRooms,
  getSavedAccounts, getSessionIssue, getSignInNotice, getUserId, hasSession, importRoomKeyFile, invalidateEventCache,
  joinPublicRoom, leaveRoom, login, logout, markRoomRead, paginateBack, redactEvent, removeAccount,
  requestCurrentDeviceVerification, restoreFromRecoveryKey, sendFileMessage, sendReaction,
  sendTextMessage, stripReplyFallback, switchAccount, updateOwnProfile,
} = c;

export const {
  getNotificationSound, setNotificationSound,
} = p;

export const { relationsForEvent } = engine.relations;

/** Verifying this device from another of yours, run in the engine (engine-api.js): { get, start, confirm, mismatch }; and its changes. */
export const verification = engine.verification;
export const onVerificationChange = tracked(engine.verification.subscribe);
export const { matrixState, save } = engine.state;

/** What the panel shows ({ type: 'none' } or { type: 'room', roomId }), shared by the panel, the sidebar widget and rev/ commands. */
export const currentView = () => engine.view.get();
export const showRoom = roomId => engine.view.showRoom(roomId);
export const showNone = () => engine.view.showNone();
