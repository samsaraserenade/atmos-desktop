'use strict';
/**
 * Effects' pixel art on the apps' windows (SDK 1.12 atmos.surface.setWindowArt:
 * Weather's settled snow and hail), drawn by Atmos's compositor
 * (compositor/hyprland/src/atmos/artwork.cpp) with each window: it moves with the
 * window exactly and whatever is over the window is over it too, which a
 * drawing in the effects' window, told where the windows are a moment
 * late, can't do.
 *
 * The desktop page hands each effect's art over (effects-layer.js); here
 * it's checked again, its windows' ids (the effects' own, effects-scene.cjs)
 * turned into Hyprland's stable ids (never another window's), all of it
 * written to one file, $XDG_RUNTIME_DIR/atmos/window-art (0600, replaced by
 * a rename), and the compositor told to read it (hypr.cjs windowArt: a fixed
 * line of Lua; nothing of the art goes into it). At most 25 times a second
 * (what came meanwhile goes in the next); again every few seconds while
 * there's any, as the compositor takes away art not said again for 20 seconds
 * (Atmos gone or crashed: never left on the windows).
 *
 * One art: { id, scale, width, height, palette, pixels }: `width` × `height`
 * pixels (at most 1024 × 32), each `scale` points square (1–8; at most 96
 * points high in all), sitting on the window's top (its title bar's) from
 * its left, cut at its right; `palette` up to 16 colours ('#rrggbb' or
 * '#rrggbbaa'), `pixels` a byte per pixel, rows top to bottom, each a
 * colour's index.
 *
 *   cleanArt(list) → [art] | null          checked (null: refused whole)
 *   encodeWindowArt([{ window, …art }]) → Buffer, the compositor's file (src/atmos/art.hpp)
 *   readArtAnswer(answer) → true | false   the compositor read it and draws it
 *   createWindowArt({ write, run, stableOf })
 *     set(owner, list) → Promise<boolean>  an effect's art ([]: none); whether Atmos draws it
 *     clear(owner) / clearAll()
 */

const MAX_ARTS = 64;          // an effect's
const MAX_ENTRIES = 128;      // in the file (src/art.hpp ART_MAX_ENTRIES)
const MAX_WIDTH = 1024;
const MAX_HEIGHT = 32;
const MAX_SCALE = 8;
const MAX_TALL = 96;
const MAX_COLOURS = 16;
const MIN_MS = 40;
const AGAIN_MS = 5000;
const COLOUR = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;

function bytesOf(pixels, length) {
  if (pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray) {
    return pixels.length === length ? new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength) : null;
  }
  if (Array.isArray(pixels) && pixels.length === length && pixels.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) return Uint8Array.from(pixels);
  return null;
}

/** An effect's art checked; anything wrong in any of it and none of it (null). */
function cleanArt(list) {
  if (!Array.isArray(list) || list.length > MAX_ARTS) return null;
  const clean = [];
  for (const art of list) {
    if (!art || typeof art !== 'object') return null;
    const { id, scale, width, height, palette } = art;
    if (!Number.isInteger(id) || id < 1) return null;
    if (!Number.isInteger(scale) || scale < 1 || scale > MAX_SCALE) return null;
    if (!Number.isInteger(width) || width < 1 || width > MAX_WIDTH) return null;
    if (!Number.isInteger(height) || height < 1 || height > MAX_HEIGHT || height * scale > MAX_TALL) return null;
    if (!Array.isArray(palette) || palette.length < 1 || palette.length > MAX_COLOURS) return null;
    const colours = [];
    for (const colour of palette) {
      const said = typeof colour === 'string' && COLOUR.exec(colour);
      if (!said) return null;
      colours.push(((parseInt(said[1], 16) << 8) | parseInt(said[2] ?? 'ff', 16)) >>> 0);
    }
    const pixels = bytesOf(art.pixels, width * height);
    if (!pixels || pixels.some(index => index >= colours.length)) return null;
    clean.push({ id, scale, width, height, palette: colours, pixels: Uint8Array.from(pixels) });
  }
  return clean;
}

/** The compositor's file (compositor/hyprland/src/atmos/art.hpp): `window` is the window's stable id (digits). */
function encodeWindowArt(entries) {
  const list = entries.slice(0, MAX_ENTRIES);
  let size = 12;
  for (const art of list) size += 16 + art.palette.length * 4 + art.width * art.height;
  const out = Buffer.alloc(size);
  out.write('ATMA', 0, 'latin1');
  out.writeUInt32LE(1, 4);
  out.writeUInt32LE(list.length, 8);
  let at = 12;
  for (const art of list) {
    out.writeBigUInt64LE(BigInt(art.window), at);
    out.writeUInt16LE(art.width, at + 8);
    out.writeUInt16LE(art.height, at + 10);
    out.writeUInt8(art.scale, at + 12);
    out.writeUInt8(art.palette.length, at + 13);
    out.writeUInt16LE(0, at + 14);
    at += 16;
    for (const rgba of art.palette) { out.writeUInt32BE(rgba >>> 0, at); at += 4; }
    out.set(art.pixels, at);
    at += art.pixels.length;
  }
  return out;
}

/** `hyprctl eval`'s answer to hypr.cjs windowArt: whether the compositor read the file (an error: no). */
const readArtAnswer = answer => /atmos-art 1/.test(String(answer || ''));

function createWindowArt({ write, run, stableOf, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now, warn = console.warn }) {
  const owners = new Map(); // owner -> its art, checked
  let timer = null;
  let again = null;
  let busy = false;
  let lastAt = -Infinity;
  let waiting = [];
  let warned = false;

  function schedule() {
    if (timer !== null) return;
    timer = setTimer(() => { timer = null; void flush(); }, Math.max(0, MIN_MS - (now() - lastAt)));
    timer?.unref?.();
  }
  function keepSaying() {
    if (owners.size && again === null) {
      again = setTimer(function tick() { again = null; schedule(); keepSaying(); }, AGAIN_MS);
      again?.unref?.();
    } else if (!owners.size && again !== null) {
      clearTimer(again);
      again = null;
    }
  }
  async function flush() {
    if (busy) { schedule(); return; }
    busy = true;
    lastAt = now();
    const answering = waiting;
    waiting = [];
    const entries = [];
    for (const list of owners.values()) {
      for (const art of list) {
        const stable = stableOf(art.id);
        if (stable && /^\d{1,20}$/.test(stable) && entries.length < MAX_ENTRIES) entries.push({ ...art, window: stable });
      }
    }
    let drawn = false;
    try {
      await write(encodeWindowArt(entries));
      drawn = readArtAnswer(await run());
      warned = false;
    } catch (error) {
      if (!warned) { warned = true; warn(`[effects] couldn't put art on the windows: ${error.message}`); }
    }
    busy = false;
    for (const answer of answering) answer(drawn);
    keepSaying();
  }
  const said = () => new Promise(resolve => { waiting.push(resolve); schedule(); });

  return {
    set(owner, list) {
      const clean = cleanArt(list);
      if (typeof owner !== 'string' || !owner || owner.length > 200 || !clean) return Promise.resolve(false);
      if (clean.length) owners.set(owner, clean);
      else owners.delete(owner);
      return said();
    },
    clear(owner) {
      if (owners.delete(owner)) schedule();
    },
    clearAll() {
      if (!owners.size) return;
      owners.clear();
      schedule();
    },
  };
}

module.exports = { cleanArt, encodeWindowArt, readArtAnswer, createWindowArt, MIN_MS, AGAIN_MS };
