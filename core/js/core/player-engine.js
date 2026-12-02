/**
 * Atmos's player's sound (player.cjs keeps the queue, in the main process):
 * one <audio>, in the hidden background window (or the desktop window when
 * Atmos is one window), playing only what it's told (a media token's URL)
 * and saying what happens, each report with the load it's about
 * (`generation`) so one about a song before is passed over.
 *
 *   told   load { url, generation, play, from, volume } | play | pause |
 *          seek { to } | volume { volume } | stop
 *   says   ready (started, or started again) | loaded { duration } |
 *          time { position, duration } | playing | paused | ended | error
 */
const bridge = window.atmosCore?.player;

if (bridge) {
  const audio = new Audio();
  audio.preload = 'auto';
  // In the page (never shown: no controls), so it can be found there, as Music's engine's was.
  audio.className = 'atmos-player';
  document.body.append(audio);
  let generation = 0;
  let startAt = null; // a load's place to start from, once its length is known
  const report = (type, extra = {}) => { void bridge.report({ type, generation, ...extra }); };

  audio.addEventListener('loadedmetadata', () => {
    if (startAt) { try { audio.currentTime = startAt; } catch { /* past its end */ } }
    startAt = null;
    report('loaded', { duration: Number.isFinite(audio.duration) ? audio.duration : 0 });
  });
  audio.addEventListener('timeupdate', () => report('time', { position: audio.currentTime, duration: Number.isFinite(audio.duration) ? audio.duration : 0 }));
  audio.addEventListener('playing', () => report('playing'));
  audio.addEventListener('pause', () => { if (!audio.ended) report('paused'); });
  audio.addEventListener('ended', () => report('ended'));
  // A song that can't be played (gone, not what it said, a token run out): the player makes it again or skips it.
  audio.addEventListener('error', () => { if (audio.getAttribute('src')) report('error'); });

  const start = () => audio.play().catch(error => {
    // Another load came first (AbortError): nothing to say. Anything else: it can't play.
    if (error?.name !== 'AbortError') report('error');
  });

  bridge.onCommand(command => {
    if (!command || typeof command !== 'object') return;
    if (command.type === 'load') {
      generation = Number(command.generation) || 0;
      startAt = Number(command.from) > 0 ? Number(command.from) : null;
      if (Number.isFinite(command.volume)) audio.volume = Math.min(1, Math.max(0, command.volume));
      audio.src = String(command.url);
      if (command.play) start();
    } else if (command.type === 'play') start();
    else if (command.type === 'pause') audio.pause();
    else if (command.type === 'seek' && Number.isFinite(command.to)) { try { audio.currentTime = command.to; } catch { /* not loaded */ } }
    else if (command.type === 'volume' && Number.isFinite(command.volume)) audio.volume = Math.min(1, Math.max(0, command.volume));
    else if (command.type === 'stop') { audio.pause(); audio.removeAttribute('src'); audio.load(); }
  });

  void bridge.report({ type: 'ready' });
}
