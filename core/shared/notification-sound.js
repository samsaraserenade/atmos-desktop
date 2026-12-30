/**
 * The sound a notification comes with, when you turned it on (Settings → Desktop → Notifications): two soft notes,
 * made here, no file. The audio device is let go once they've rung out.
 */
const NOTES = [[659.26, 0], [987.77, 0.11]]; // E5, then B5: [Hz, s after the start]
const LOUDNESS = 0.07;
const RINGS = 0.6; // s, each

export function playNotificationSound(Context = globalThis.AudioContext) {
  if (!Context) return;
  const context = new Context();
  let last = null;
  for (const [pitch, after] of NOTES) {
    const at = context.currentTime + 0.03 + after;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(LOUDNESS, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + RINGS);
    gain.connect(context.destination);
    last = context.createOscillator();
    last.frequency.value = pitch;
    last.connect(gain);
    last.start(at);
    last.stop(at + RINGS);
  }
  last.onended = () => void context.close();
}
