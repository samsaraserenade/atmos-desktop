'use strict';
// What extensions hear from MIDI devices (atmos.midi, SDK 1.10): channel messages, never system ones.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('../sdk/midi-filter.mjs');

test('channel messages pass, as [status, data…]', async () => {
  const { channelMessage } = await load();
  assert.deepEqual(channelMessage([0x90, 60, 100]), [0x90, 60, 100], 'note on');
  assert.deepEqual(channelMessage(Uint8Array.of(0x83, 64, 0)), [0x83, 64, 0], 'note off, channel 4');
  assert.deepEqual(channelMessage([0xb0, 64, 127]), [0xb0, 64, 127], 'sustain pedal');
  assert.deepEqual(channelMessage([0xe0, 0, 64]), [0xe0, 0, 64], 'pitch bend');
  assert.deepEqual(channelMessage([0xc5, 12]), [0xc5, 12], 'program change: one data byte');
  assert.deepEqual(channelMessage([0xd0, 90, 99]), [0xd0, 90], 'channel pressure: one data byte, the rest dropped');
});

test('system messages and malformed ones never pass', async () => {
  const { channelMessage } = await load();
  for (const bytes of [[0xf0, 0x7e, 0x7f, 0x09, 0x01, 0xf7], [0xf8], [0xff], [0xf2, 1, 2], [0xfe], [0x40, 1], [0x90, 200, 1], [0x90, 60], [], null, 'x', [0x90, 1.5, 2]]) {
    assert.equal(channelMessage(bytes), null, JSON.stringify(bytes));
  }
});

// The Atmos page opens MIDI for its frames, so only a window holding a frame
// of an extension declaring "midi" gets it: not the whole atmos-app origin
// (every window of Atmos's). permissions-main.cjs's handler, which has no
// seam of its own: the window's role (window-roles.cjs) says whom it holds.
test('MIDI is granted to the windows that hold a frame of an extension declaring it, never the whole page origin', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', '..', 'system', 'web', 'permissions-main.cjs'), 'utf8');
  // The one place that answers for Atmos's own session: main.js sets no permission handler beside it.
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', '..', 'main.js'), 'utf8'), /setPermission(?:Request|Check)Handler|\.add\('midi(?:Sysex)?'\)/);
  assert.doesNotMatch(main, /\.add\('midi'\)|\.add\('midiSysex'\)/, 'never in the page origin\'s permissions');
  assert.ok(main.includes("if (name === 'midi') { midiRefs.add(refOf(entry)); continue; }"), 'its frame\'s origin doesn\'t get it either');
  assert.ok(main.includes("const record = midiRefs.size ? _roles.ofContents(contents, _isAppUrl) : null;"));
  assert.ok(main.includes("return !!record && (record.extensions === '*' || [...record.extensions].some(ref => midiRefs.has(ref)));"), 'the desktop window, or one speaking for such an extension');
  assert.ok(main.includes("? _originOf(url) === _APP_ORIGIN && midiWindow(contents)"), 'the page itself, in such a window');
  assert.ok(main.includes('const ok = granted(permission, url, contents);') && main.includes('granted(permission, asking(contents, details, requestingOrigin || contents?.getURL?.()), contents)'), 'asked and checked alike');
});
