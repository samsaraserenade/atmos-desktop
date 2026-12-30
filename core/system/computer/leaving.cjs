'use strict';
/**
 * What would be lost if Atmos, or one of its windows, went now: a copy half
 * done, a text not saved, an install running in the Terminal. Every way out
 * asks here first: Restart, Shut down and Log out (power-main.cjs), a restart
 * from Settings, a reload into a newer Atmos (web-main.cjs), the Terminal's
 * window and tabs (terminal-main.cjs). Files' own window asks for itself
 * (files-app.js).
 *
 * No dialog: the first time, it isn't done and it's said why, where you chose
 * it; chosen again within AGAIN_MS, it's done. Something new to lose since is
 * said first. From outside (systemctl, a signal, Ctrl+Alt+Delete twice)
 * nothing is asked.
 *
 *   createLeaving({ sources, now })
 *     sources   functions, each giving what would be lost now, in words: ["Files is still copying"]
 *   → { hold(what, again, only) }   null: go on; else what to say. `what`: the way out; `again`: what to
 *                              do to go anyway, in words; `only`: these words instead of every source's
 */
const AGAIN_MS = 15_000;

function createLeaving({ sources = [], now = Date.now, warn = message => console.warn(message) } = {}) {
  let said = null; // { what, losses: Set, at }
  const losing = () => sources.flatMap(source => {
    // One that can't say never keeps you in.
    try { return source() || []; } catch (error) { warn(`[leaving] ${error.message}`); return []; }
  });
  return {
    hold(what, again, only = null) {
      const losses = only || losing();
      if (!losses.length) return null;
      if (said?.what === what && now() - said.at < AGAIN_MS && losses.every(loss => said.losses.has(loss))) return null;
      said = { what, losses: new Set(losses), at: now() };
      return `${losses.join('. ')}. ${again}`;
    },
  };
}

module.exports = { AGAIN_MS, createLeaving };
