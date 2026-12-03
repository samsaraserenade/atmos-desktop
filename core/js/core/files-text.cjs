'use strict';
/**
 * Atmos Files' text look (3 December 2026): a text file's content read for
 * Files to show and change, and written back. Not an editor's whole job:
 * a look inside, a quick change, Ctrl+S.
 *
 *   read    a file Files may read, at most MAX_BYTES, UTF-8 (a BOM let go,
 *           said), no NUL byte: else ENOTTEXT / ETOOBIG, never shown garbled
 *   write   only where Files may change things; refused (ECHANGED) if the
 *           file isn't as it was read (its size and time), unless `force`;
 *           written IN PLACE (the same file: its tags, links, owner and
 *           permissions stay), synced to the disk before it says so
 *
 * The page never names a byte range or a mode: it sends the whole text.
 */

const MAX_BYTES = 2 * 1024 * 1024;
const SNIFF = 8192; // a NUL in the first this many bytes: not text
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** `buffer` as text: { text, bom } or null when it isn't UTF-8 text. */
function decode(buffer) {
  if (buffer.subarray(0, SNIFF).includes(0)) return null;
  const bom = buffer.length >= 3 && buffer.subarray(0, 3).equals(BOM);
  try { return { text: strict.decode(bom ? buffer.subarray(3) : buffer), bom }; } catch { return null; }
}

/** `text` as the file's bytes (its BOM put back if it had one). */
function encode(text, { bom = false } = {}) {
  const body = Buffer.from(text, 'utf8');
  return bom ? Buffer.concat([BOM, body]) : body;
}

/** The same file as when read: its size and modified time (to the ms, as Node gives it). */
const unchanged = (stat, seen) => !!seen && stat.size === seen.size && stat.mtimeMs === seen.mtime;

module.exports = { MAX_BYTES, decode, encode, unchanged };
