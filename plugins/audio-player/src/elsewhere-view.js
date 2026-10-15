/**
 * Music's window, when nothing of Music's own plays: what plays elsewhere in
 * Atmos (a video in Atmos Browser, say), from the Now Playing service: its
 * artwork as the main image, its title and artist, and its controls on the
 * artwork as you hover it, which reach that session through the service.
 * Music's own playback always comes first. "Library" puts it away until
 * something else plays.
 *
 * The service hands it over as plain data (services/now-playing
 * src/elsewhere.js), the artwork a small JPEG as a data: URL: nothing here
 * loads an address. It's followed by asking again with the revision last
 * seen; the service answers when that changes.
 */
import atmos from 'atmos-sdk';
import * as player from './client.js';

const SERVICE = 'service:now-playing';
const ARTWORK = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
const ICONS = {
  previous: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M6 6h2v12H6zm3.5 6 8.5 6V6z"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>',
  next: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z"/></svg>',
  note: '<svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
};

/**
 * Whether Music shows what plays elsewhere: something does, nothing of
 * Music's own plays, and Music has nothing loaded unless the other plays
 * (Music paused with a song loaded stays Music's), unless "Library" put
 * that one away.
 */
export function showsElsewhere({ other, localPlaying, localLoaded, putAway = null }) {
  return Boolean(other) && !localPlaying && (other.playing === true || !localLoaded) && putAway !== other.id;
}

/** Follow what plays elsewhere and show it over `host` (the browser) when nothing of Music's own plays. */
export function mountElsewhere(host) {
  const stage = document.createElement('div');
  stage.id = 'mp-elsewhere';
  stage.hidden = true;
  stage.innerHTML = `
    <div class="mp-else-art">
      <img class="mp-else-image" alt="" draggable="false" hidden>
      <div class="mp-else-placeholder">${ICONS.note}</div>
      <div class="mp-else-controls" role="group" aria-label="Controls">
        <button type="button" data-action="previous" title="Previous" aria-label="Previous">${ICONS.previous}</button>
        <button type="button" data-action="toggle" class="mp-else-toggle" title="Play" aria-label="Play">${ICONS.play}</button>
        <button type="button" data-action="next" title="Next" aria-label="Next">${ICONS.next}</button>
      </div>
    </div>
    <div class="mp-else-title"></div>
    <div class="mp-else-artist"></div>
    <div class="mp-else-from"></div>
    <button type="button" class="mp-else-library">Library</button>`;
  host.appendChild(stage);
  const $ = selector => stage.querySelector(selector);

  let other = null;      // what the service shows from elsewhere, or null
  let putAway = null;    // the session "Library" put away
  function render() {
    const show = showsElsewhere({ other, localPlaying: player.playback.playing === true, localLoaded: Boolean(player.engine.trackKey), putAway });
    stage.hidden = !show;
    host.classList.toggle('has-elsewhere', show);
    if (!show) return;
    const image = $('.mp-else-image');
    const artwork = typeof other.artwork === 'string' && ARTWORK.test(other.artwork) ? other.artwork : null;
    if (artwork) { if (image.getAttribute('src') !== artwork) image.src = artwork; image.hidden = false; }
    else { image.removeAttribute('src'); image.hidden = true; }
    $('.mp-else-placeholder').hidden = !!artwork;
    $('.mp-else-title').textContent = other.title || 'Playing';
    $('.mp-else-artist').textContent = other.artist || '';
    $('.mp-else-from').textContent = other.from ? `in ${other.from}` : '';
    for (const button of stage.querySelectorAll('[data-action]')) button.hidden = !other.actions?.includes(button.dataset.action);
    const toggle = $('.mp-else-toggle');
    toggle.innerHTML = other.playing ? ICONS.pause : ICONS.play;
    toggle.title = toggle.ariaLabel = other.playing ? 'Pause' : 'Play';
    $('.mp-else-library').hidden = !player.hasLibrary();
  }

  stage.addEventListener('click', event => {
    const button = event.target.closest('button[data-action]');
    if (button && other) {
      void atmos.call(SERVICE, 'control', other.id, button.dataset.action).catch(error => console.warn('[audio-player] that didn’t reach it:', error.message));
      return;
    }
    if (event.target.closest('.mp-else-library') && other) { putAway = other.id; render(); }
  });
  player.on('playback', render);
  player.on('engine', render);
  player.on('library', render);

  // Followed: asked again with the revision last seen, answered when it changes.
  let alive = true;
  (async () => {
    let revision = -1;
    while (alive) {
      try {
        const answer = await atmos.call(SERVICE, 'showing', revision);
        revision = answer?.revision ?? -1;
        other = answer?.session && typeof answer.session === 'object' ? answer.session : null;
        if (putAway && other?.id !== putAway) putAway = null;
        render();
      } catch {
        // No Now Playing (or an older one): nothing from elsewhere; asked again later.
        other = null;
        render();
        revision = -1;
        await new Promise(resolve => setTimeout(resolve, 30000));
      }
    }
  })();
  return () => { alive = false; stage.remove(); };
}
