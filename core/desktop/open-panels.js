/**
 * The panels open in the Atmos session (taskbar-panels.js): each one shown
 * this session, in the order it was first opened. The taskbar lists them so,
 * and never reshuffles them as you switch (click by position); the switcher
 * (Alt+Tab) lists the same ones, most recent first. Closing one takes it off
 * both until it's opened again.
 */
export function createOpenPanels() {
  let ids = [];
  return {
    /** A panel shown: added at the end the first time, where it was after that. */
    shown(id) {
      if (id && !ids.includes(id)) ids = [...ids, id];
    },
    /**
     * Close `id`. `recent` is the panels most recent first (the switcher's);
     * `active`, the one showing. Returns the one to show instead when it was
     * showing (the most recent of the others still open), else null. The
     * last one open stays: the workspace is never left empty.
     */
    close(id, { recent = [], active = null } = {}) {
      if (!ids.includes(id) || ids.length === 1) return { closed: false, next: null };
      ids = ids.filter(other => other !== id);
      if (id !== active) return { closed: true, next: null };
      const next = recent.find(other => other !== id && ids.includes(other)) || ids[ids.length - 1];
      return { closed: true, next };
    },
    /** Forget ids no longer registered (an extension removed). */
    keep(registered) {
      ids = ids.filter(id => registered.includes(id));
    },
    list: () => [...ids],
    has: id => ids.includes(id),
  };
}
