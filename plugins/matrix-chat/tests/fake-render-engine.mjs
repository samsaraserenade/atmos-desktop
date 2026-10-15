// Stand-in for src/ui/engine.js in tests/malformed-events.test.mjs: what
// message-render.js and room-list.js ask of the engine, from `world`, which
// each test sets. Nothing here fetches or decrypts.
export { stripReplyFallback } from '../src/messaging-service.js';

export const world = { userId: '@me:example.org', rooms: [], direct: new Set(), invites: [] };
export const matrixState = {};
export const save = () => {};

const never = () => new Promise(() => {});
const listen = () => () => {}; // subscribes; returns its unsubscribe

/** The m.annotation / m.replace events in `room` that point at `eventId`. */
export function relationsForEvent(room, eventId, relType) {
  return (room.getLiveTimeline?.()?.getEvents() || []).filter(ev => {
    const rel = ev.getContent()?.['m.relates_to'];
    return rel?.rel_type === relType && rel.event_id === eventId;
  });
}

export const getUserId = () => world.userId;
export const getRooms = () => world.rooms;
export const getDirectRoomIds = () => world.direct;
export const getInvites = () => world.invites;
export const getReadReceipts = () => [];
export const getEventTrust = async () => null;
export const getEventById = async () => null;
export const fetchMediaBytes = never;
export const fetchAvatarBytes = never;
export const decryptAttachmentFile = never;
export const getSpaceChildren = never;
export const getRoomPermissions = () => ({ name: false, avatar: false });
export const canAddToSpace = () => false;
export const onAccountChange = listen;
export const onTimeline = listen;
export const onReceipt = listen;
export const onUnreadNotifications = listen;
export const onSync = listen;
export const onRoom = listen;
export const leaveRoom = never;
export const acceptDirectRequest = never;
export const joinSpaceRoom = never;
export const acceptInvite = never;
export const declineInvite = never;
export const setRoomName = never;
export const setRoomAvatar = never;
export const removeRoomAvatar = never;
export const removeFromSpace = never;
