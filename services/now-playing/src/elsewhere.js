/**
 * What plays in Atmos besides Music, for Music's window (Audio Player's
 * panel shows it when nothing of its own plays: a video in Atmos Browser,
 * say). Shared with Audio Player alone: Atmos checks who calls (exports
 * "official"; `this.caller`), and this checks it's Audio Player. Nothing of
 * what another extension plays reaches any other.
 *
 *   update(sessions)               every list Atmos gives the service
 *   showing(caller, since)         → { revision, session | null }: at once if it
 *                                  changed since `since`, else when it does (20 s at most)
 *   control(caller, id, action)    play/pause, next or previous, for the session shown
 *
 * The session is plain text, `playing`, the actions it takes, and its
 * artwork as image data: a JPEG of 512 pixels a side at most (made here
 * from the Blob or data: URL Atmos gave), never an address to load.
 */
import { chooseSession } from './choose.js';

export const SHOWS_TO = 'plugin:audio-player';
const MUSIC = 'plugin:audio-player';
const ARTWORK_SIDE = 512;
const ARTWORK_MAX = 400 * 1024;      // characters of the data: URL handed over
const WAIT_MS = 20000;
const ACTIONS = ['toggle', 'next', 'previous'];

const text = (value, max = 300) => (typeof value === 'string' ? value.slice(0, max) : '');

/** An image (a Blob, or a data: URL) as a JPEG data: URL at most `side` pixels a side, or null. */
async function smallArtwork(artwork, side = ARTWORK_SIDE) {
  try {
    let blob = artwork;
    if (typeof artwork === 'string') {
      const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+=*)$/.exec(artwork);
      if (!match) return null;
      const bytes = Uint8Array.from(atob(match[2]), character => character.charCodeAt(0));
      blob = new Blob([bytes], { type: match[1] });
    }
    if (!(blob instanceof Blob)) return null;
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.86 });
    const url = await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(jpeg);
    });
    return url && url.length <= ARTWORK_MAX ? url : null;
  } catch {
    return null;
  }
}

export function createElsewhere({ control, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, artwork = smallArtwork } = {}) {
  let revision = 0;
  let shown = null;          // the session as handed over
  let signature = '';
  const waiting = new Set(); // resolve(), for showing() calls waiting for a change
  const artworkMade = new Map(); // artwork key (or the input) -> Promise<data URL | null>

  function mustBeMusic(caller) {
    if (caller !== SHOWS_TO) throw new Error('Only Music is shown what plays elsewhere');
  }

  async function update(sessions) {
    const others = (Array.isArray(sessions) ? sessions : []).filter(session => session?.source?.id !== MUSIC);
    const session = chooseSession(others, null);
    if (!session) { publish(null, ''); return; }
    const key = session.artworkKey || (typeof session.artwork === 'string' ? session.artwork.slice(-64) : null);
    if (key && !artworkMade.has(key)) {
      artworkMade.set(key, artwork(session.artwork));
      while (artworkMade.size > 8) artworkMade.delete(artworkMade.keys().next().value);
    }
    const plain = {
      id: text(session.id, 200), title: text(session.title), artist: text(session.artist), album: text(session.album),
      from: text(session.source?.name, 120), playing: session.playing === true,
      actions: ACTIONS.filter(action => session.actions?.includes(action)),
      artwork: key ? await artworkMade.get(key) : null,
    };
    publish(plain, JSON.stringify(plain));
  }

  function publish(session, nextSignature) {
    if (nextSignature === signature) return;
    signature = nextSignature;
    shown = session;
    revision += 1;
    for (const wake of [...waiting]) wake();
  }

  return {
    update: sessions => { void update(sessions); },
    async showing(caller, since) {
      mustBeMusic(caller);
      if (since !== revision) return { revision, session: shown };
      await new Promise(resolve => {
        const wake = () => { waiting.delete(wake); clearTimer(timer); resolve(); };
        const timer = setTimer(wake, WAIT_MS);
        waiting.add(wake);
      });
      return { revision, session: shown };
    },
    async control(caller, id, action) {
      mustBeMusic(caller);
      if (!shown || id !== shown.id) throw new Error('That isn’t what’s shown any more');
      if (!shown.actions.includes(action)) throw new Error(`${shown.title || 'It'} can’t do that from here`);
      await control(id, action);
      return true;
    },
  };
}
