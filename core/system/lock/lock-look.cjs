'use strict';
/**
 * The lock screen's look (linux/programs/atmos-lock, linux/system/hyprlock.conf): the theme's
 * colours, font and corners, and a still of the wallpaper as Atmos shows it,
 * kept in Atmos's folder (lock/look.conf, lock/wallpaper.jpg) for the lock
 * screen to read when Atmos can't be asked: at Super+L, and when the computer
 * starts, before Atmos does. Atmos's page sends it as the theme or the
 * wallpaper changes (system/lock/lock-look.js); everything is checked
 * here before anything is written, and atmos-lock checks it again as it reads
 * it (as text, never run).
 *
 *   look.conf   one "name value" a line: ink, surface and workspace ("r,g,b"),
 *               tint and negative ("#rrggbb"), font (a family's name), corners
 *               (px), and wallpaper (wallpaper.jpg) while there is one
 *
 * save(look): look's still is a JPEG's bytes (the wallpaper changed), null (no
 * wallpaper now) or left out (the wallpaper as it was). The still is written
 * before look.conf, so look.conf never names a still that isn't there; each
 * through a file beside it, renamed into place. Resolves true once written,
 * false when something in it isn't what it should be (nothing written then).
 */
const fs = require('fs');
const path = require('path');

const MAX_STILL_BYTES = 24 * 1024 * 1024;
const STILL = 'wallpaper.jpg';
const RGB = /^(\d{1,3}),(\d{1,3}),(\d{1,3})$/;
const HEX = /^#[0-9a-f]{6}$/;
// A family's name as fontconfig has it; atmos-lock takes the same.
const FONT = /^[A-Za-z0-9][A-Za-z0-9 ._&+-]{0,63}$/;
const MAX_CORNERS = 24;

const rgbOk = value => typeof value === 'string' && RGB.test(value) && value.split(',').every(part => Number(part) <= 255);
const hexOf = value => (typeof value === 'string' && HEX.test(value.toLowerCase()) ? value.toLowerCase() : null);

/** The look's lines, checked: { ink, surface, workspace, tint, negative, font, corners }, or null if any is wrong. */
function checkLook(look) {
  if (!look || typeof look !== 'object') return null;
  const { ink, surface, workspace, font } = look;
  const tint = hexOf(look.tint), negative = hexOf(look.negative);
  const corners = Number(look.corners);
  if (![ink, surface, workspace].every(rgbOk) || !tint || !negative) return null;
  if (typeof font !== 'string' || !FONT.test(font)) return null;
  if (!Number.isInteger(corners) || corners < 0 || corners > MAX_CORNERS) return null;
  return { ink, surface, workspace, tint, negative, font, corners };
}

/** look.conf's text for a checked look, naming the still when there is one. */
function lookConfText(look, { still = false } = {}) {
  return [
    '# The lock screen\'s look (linux/programs/atmos-lock reads it as text, never runs it): written by Atmos as its theme or wallpaper changes.',
    `ink ${look.ink}`, `surface ${look.surface}`, `workspace ${look.workspace}`,
    `tint ${look.tint}`, `negative ${look.negative}`,
    `font ${look.font}`, `corners ${look.corners}`,
    ...(still ? [`wallpaper ${STILL}`] : []),
  ].join('\n') + '\n';
}

/** A JPEG's bytes, by its first three (FF D8 FF), at most MAX_STILL_BYTES; else null. */
function stillBytes(value) {
  if (!(value instanceof Uint8Array) || value.length < 4 || value.length > MAX_STILL_BYTES) return null;
  return value[0] === 0xff && value[1] === 0xd8 && value[2] === 0xff ? Buffer.from(value.buffer, value.byteOffset, value.length) : null;
}

/** folder: Atmos's lock/ folder (made, yours alone, as it's first written). */
function createLockLook({ folder }) {
  const write = (name, data) => {
    const file = path.join(folder, name);
    fs.writeFileSync(`${file}.new`, data, { mode: 0o600 });
    fs.renameSync(`${file}.new`, file);
  };
  return {
    async save(look) {
      const checked = checkLook(look);
      if (!checked) return false;
      const still = look.still === undefined ? undefined : look.still === null ? null : stillBytes(look.still);
      if (look.still !== undefined && look.still !== null && !still) return false;
      try {
        fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
        if (still) write(STILL, still);
        else if (still === null) fs.rmSync(path.join(folder, STILL), { force: true });
        const hasStill = (() => { try { return fs.lstatSync(path.join(folder, STILL)).isFile(); } catch { return false; } })();
        write('look.conf', lookConfText(checked, { still: hasStill }));
        return true;
      } catch (error) {
        console.warn('[lock-look] not saved:', error.code || error.message);
        return false;
      }
    },
  };
}

module.exports = { MAX_STILL_BYTES, checkLook, lookConfText, createLockLook };
