/**
 * The first script of every document Atmos serves an extension that doesn't
 * declare "webrtc" (atmos-ext-protocol.cjs): its frame.html and any HTML
 * page of its own. What stops it connecting is the Connection-Allowlist header
 * (extension-frames.cjs, frameConnections), a blank frame of its own included;
 * this makes the names plainly not there, for code that looks. They go before
 * the extension's own code runs, as properties it can't delete, redefine or
 * write back. A classic script, so it runs as it is parsed, ahead of the
 * modules.
 */
'use strict';
for (const name of [
  'RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription',
  'RTCRtpSender', 'RTCRtpReceiver', 'RTCRtpTransceiver',
]) {
  Object.defineProperty(window, name, { value: undefined, configurable: false, writable: false, enumerable: false });
}
