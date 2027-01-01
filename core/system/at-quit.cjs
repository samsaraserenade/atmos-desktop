'use strict';
/** What each part of Atmos stops as Atmos quits, in the order it was asked for; one that fails doesn't keep the rest from it. */
const parts = [];
function atQuit(app, stop) {
  if (!parts.length) {
    app.on('will-quit', () => {
      for (const each of parts) { try { each(); } catch (error) { console.warn('[quit]', error?.message || error); } }
    });
  }
  parts.push(stop);
}
module.exports = { atQuit };
