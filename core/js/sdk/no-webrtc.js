/**
 * The first script of every document Atmos serves an extension that doesn't
 * declare "webrtc" (atmos-ext-protocol.cjs): its frame.html and any HTML
 * page of its own. CSP doesn't cover WebRTC, so a peer connection's STUN and
 * TURN servers could be any host, whatever "network" lists. These go before
 * the extension's own code runs, as properties it can't delete, redefine or
 * write back. A classic script, so it runs as it is parsed, ahead of the
 * modules.
 *
 * Its limit: a blank frame the extension makes itself (an iframe with no
 * src, which frame-src 'none' doesn't stop) has a window of its own that
 * this never ran in, so WebRTC is there again (checked in Chromium 140).
 * Chromium has no switch to take WebRTC from one frame, so this stops an
 * extension using it in passing, not one set on getting it back.
 */
'use strict';
for (const name of [
  'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription',
  'RTCRtpSender', 'RTCRtpReceiver', 'RTCRtpTransceiver',
]) {
  Object.defineProperty(window, name, { value: undefined, configurable: false, writable: false, enumerable: false });
}
