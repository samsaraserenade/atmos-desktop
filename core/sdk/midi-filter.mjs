/**
 * What an extension hears from MIDI keyboards and controllers
 * (atmos.midi, SDK 1.10): channel messages alone (notes, polyphonic and
 * channel pressure, controls, program changes, pitch bend), input only.
 * Never system messages (0xF0 and up: system-exclusive, which can rewrite a
 * device's settings or firmware, timing, resets). Chromium can't give a
 * frame Web MIDI without system-exclusive messages, so frames never get
 * Web MIDI: the Atmos page opens it and passes on what this lets through.
 * The fake Atmos (testing/fake-atmos.mjs) uses this same filter.
 */

// Data bytes each channel message has after its status byte.
const DATA_BYTES = { 0x80: 2, 0x90: 2, 0xa0: 2, 0xb0: 2, 0xc0: 1, 0xd0: 1, 0xe0: 2 };

/** A channel message as [status, data1, data2?], or null for anything else (or malformed). */
export function channelMessage(bytes) {
  if (!bytes || typeof bytes.length !== 'number' || bytes.length < 2) return null;
  const status = Number(bytes[0]);
  if (!Number.isInteger(status) || status < 0x80 || status >= 0xf0) return null;
  const count = DATA_BYTES[status & 0xf0];
  if (bytes.length < 1 + count) return null;
  const data = [status];
  for (let i = 1; i <= count; i += 1) {
    const value = Number(bytes[i]);
    if (!Number.isInteger(value) || value < 0 || value > 0x7f) return null;
    data.push(value);
  }
  return data;
}
