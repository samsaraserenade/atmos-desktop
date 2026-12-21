'use strict';
/**
 * Atmos Files' undo (docs/ATMOS_FILES.md, Phase 0): what each Files window
 * did, newest last, and how to take it back. In memory only, at most
 * MAX_ENTRIES per window; gone when the window closes (the Trash still has
 * what was trashed). An entry is one action (a rename, a paste, a trashing
 * of several things): { items }, each item with its own kind:
 *
 *   rename, move    { from, to, id }        put back where it was
 *   copy, mkdir     { to, id }              the copy, the folder, to the Trash
 *   restore         { to, id }              (put back from the Trash) to the Trash again
 *   trash           { trash, name, original, id }  back from the Trash
 *   move-across     { from, to, id, trashed }  (moved to another drive: copied,
 *                   the original to the Trash) the original back, the copy
 *                   to the Trash
 *   replaced        { }                     a paste that replaced something
 *                   and then failed: only what it replaced
 *
 * Any item may carry `replaced` (what a paste replaced, sent to the Trash):
 * once the item is undone, it comes back too.
 *
 * Every step checks first that the entry where it went is still the same
 * one (device and inode, `id`) and that where it goes back to is free. Undo
 * never overwrites; what fails is said, and the rest is still undone.
 */
const MAX_ENTRIES = 50;
const KINDS = new Set(['rename', 'move', 'copy', 'mkdir', 'restore', 'trash', 'move-across', 'replaced']);

function createJournal({ max = MAX_ENTRIES } = {}) {
  const lists = new Map(); // owner key -> entries

  return {
    /** Records what `owner`'s window did: { items }. */
    record(owner, entry) {
      const items = Array.isArray(entry?.items) ? entry.items.filter(item => KINDS.has(item?.kind)) : [];
      if (!items.length) return;
      const list = lists.get(owner.key) || [];
      list.push({ ...entry, items });
      if (list.length > max) list.splice(0, list.length - max);
      lists.set(owner.key, list);
    },
    /** What undo would take back now, or null. */
    peek: owner => lists.get(owner.key)?.at(-1) || null,
    /** The newest entry, taken off the list (undo runs it backwards). */
    take: owner => lists.get(owner.key)?.pop() || null,
    forget(owner) { lists.delete(owner.key); },
    size: owner => lists.get(owner.key)?.length || 0,
  };
}

const coded = code => Object.assign(new Error(code), { code });

/**
 * Takes `entry` back with `ops`:
 *   idOf(path)              the entry's id there, or null if nothing is
 *   rename(from, to)        renames
 *   trash(path)             to the Trash
 *   restore(trash, name, original, { expectId })
 *   mayChange(path)         whether Files may rename or trash it
 * Resolves { undone, failed: [{ path, code }] }.
 */
async function undoEntry(entry, ops) {
  const failed = [];
  let undone = 0;
  const same = async (where, id) => {
    if (await ops.idOf(where) !== id) throw coded('ECHANGED');
    if (!ops.mayChange(where)) throw coded('EACCES');
  };
  const free = async where => {
    if (await ops.idOf(where) !== null) throw coded('EEXIST');
  };
  const back = place => ops.restore(place.trash, place.name, place.original, { expectId: place.id });

  async function undoItem(item) {
    switch (item.kind) {
      case 'rename':
      case 'move':
        await same(item.to, item.id);
        await free(item.from);
        return ops.rename(item.to, item.from);
      case 'copy':
      case 'mkdir':
      case 'restore':
        await same(item.to, item.id);
        return ops.trash(item.to);
      case 'trash':
        return back(item);
      case 'move-across':
        await same(item.to, item.id);
        await back(item.trashed);
        return ops.trash(item.to);
      default:
        return undefined;
    }
  }

  // The last thing done is undone first; what it replaced comes back once it's gone.
  for (const item of [...entry.items].reverse()) {
    const where = item.from || item.original || item.to || item.replaced?.original || '';
    let ok = true;
    if (item.kind !== 'replaced') {
      try { await undoItem(item); undone++; } catch (error) { ok = false; failed.push({ path: where, code: error.code || 'EFAIL' }); }
    }
    if (item.replaced && ok) {
      try { await back(item.replaced); undone++; } catch (error) { failed.push({ path: item.replaced.original, code: error.code || 'EFAIL' }); }
    }
  }
  return { undone, failed };
}

module.exports = { MAX_ENTRIES, createJournal, undoEntry };
