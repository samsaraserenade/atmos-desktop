import atmos from 'atmos-sdk';

// It declares "webrtc", so its frames keep it (V6; frames.cjs reads this).
window.__webrtc = typeof RTCPeerConnection;

atmos.expose({
  greet: name => `Hello, ${name}! (from ${atmos.extension.id}, ${location.origin})`,
});
