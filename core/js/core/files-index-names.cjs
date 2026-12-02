'use strict';
/**
 * Atmos Files' fast search (docs/ATMOS_FILES.md, Phase 1, fast search): the
 * names list, packed, in the index's own process. Every entry's name (lower
 * case) is in a few long strings, each after a newline, so a word is found
 * with the engine's own string search over all of them at once; beside
 * them, typed arrays of what each one is (its id, its folder's, kind, kind
 * of file, size, mtime, project). Made from the index's store as it starts,
 * kept current from what each pass changed (apply), made again when too
 * much of it is left over from changes. The strings are chunks of at most
 * `chunkChars` characters (a name never split): one string can't pass
 * V8's limit (about 2^29 characters), which 2.1 million names of 255
 * bytes would.
 *
 *   createNames(store, { chunkChars })
 *     .rebuild()                 everything again, from the store
 *     .apply(touched, removed, inserted)   a pass's changes (ids)
 *     .search(spec, options)     files-search-query.cjs's spec → { slots, matched, capped }
 *     .row(slot)                 what a result is
 *     .pathOf(slot)              its whole path, from memory (or null)
 *
 * A linear scan: no index of words, no regular expressions.
 */
const F = require('./files-index-facts.cjs');
const Q = require('./files-search-query.cjs');
const { textOf } = require('./files-index-store.cjs');

const KIND_FOLDER = 1;
const TYPE_CODES = Object.freeze(Object.fromEntries(Q.TYPES.map((type, code) => [type, code])));
const MAX_DEPTH = 64;
const CHUNK_CHARS = 1 << 26;
const MAX_CHUNKS = 0xffff; // (a slot's chunk is a Uint16; 5,000,000 names of 255 bytes need under 100)
// Extensions seen, each a number (0: none, or past 65,535 different ones).
const EXT_CODES = new Map();
function extCode(lower) {
  const dot = lower.lastIndexOf('.');
  if (dot <= 0 || dot === lower.length - 1) return 0;
  const ext = lower.slice(dot + 1);
  let code = EXT_CODES.get(ext);
  if (code === undefined) { if (EXT_CODES.size >= 65534) return 0; code = EXT_CODES.size + 1; EXT_CODES.set(ext, code); }
  return code;
}

function createNames(store, { chunkChars = CHUNK_CHARS } = {}) {
  const { db } = store;
  let chunks = [''];              // '\n' + name + '\n' + name …, lower case, a chunk at most chunkChars
  let firsts = [0];               // each chunk's first slot
  let chunkOf = new Uint16Array(0); // each slot's chunk
  let starts = new Int32Array(0); // where each slot's name begins in its chunk
  let lengths = new Int32Array(0);
  let ids = new Int32Array(0), parents = new Int32Array(0), repos = new Int32Array(0);
  let kinds = new Uint8Array(0), types = new Uint8Array(0), alive = new Uint8Array(0);
  let sizes = new Float64Array(0), mtimes = new Float64Array(0);
  let extCodes = new Uint16Array(0); // each name's extension, as a number (EXT_CODES): ext: without reading the name
  let depths = new Uint8Array(0);  // how deep each is under the root (shorter paths first); 255 not yet known
  let hiddens = new Uint8Array(0); // 1: hidden, or in a hidden folder (after what isn't); worked out with the depths
  let depthsStale = false;
  let totals = new Float64Array(0); // each folder's files' bytes, everything indexed under it (worked out when asked)
  let totalsStale = true;
  let originals = [];             // each name in its own case (for word starts in camelCase), as text
  let slotOf = new Int32Array(0); // entry id → slot + 1 (0: none)
  let count = 0, dead = 0;
  let rootId = 0, rootPath = '';
  let projects = new Map();       // repo id → { rel, name } (lower case)

  const grow = (array, size) => { const next = new array.constructor(size); next.set(array.subarray(0, Math.min(array.length, size))); return next; };
  function ensure(capacity) {
    if (capacity <= ids.length) return;
    const size = Math.max(capacity, Math.ceil(ids.length * 1.5), 1024);
    starts = grow(starts, size); chunkOf = grow(chunkOf, size); lengths = grow(lengths, size); ids = grow(ids, size); parents = grow(parents, size);
    repos = grow(repos, size); kinds = grow(kinds, size); types = grow(types, size); alive = grow(alive, size);
    sizes = grow(sizes, size); mtimes = grow(mtimes, size); depths = grow(depths, size); hiddens = grow(hiddens, size); extCodes = grow(extCodes, size);
  }
  /**
   * Each slot's depth, and whether it's hidden or in a hidden folder, from
   * its folders' (a folder moved, or names added before their folder:
   * worked out again).
   */
  function computeDepths() {
    depths.fill(255, 0, count);
    for (let slot = 0; slot < count; slot++) {
      if (depths[slot] !== 255) continue;
      const chain = [];
      let at = slot;
      while (at >= 0 && depths[at] === 255 && chain.length < MAX_DEPTH) { chain.push(at); at = parents[at] ? slotFor(parents[at]) : -1; }
      const known = at >= 0 && depths[at] !== 255;
      let depth = known ? depths[at] : -1;
      let hidden = known ? hiddens[at] : 0;
      for (let i = chain.length - 1; i >= 0; i--) {
        const each = chain[i];
        depths[each] = Math.min(254, ++depth);
        hidden = hidden || (ids[each] !== rootId && originals[each].startsWith('.') ? 1 : 0);
        hiddens[each] = hidden;
      }
    }
    depthsStale = false;
  }
  // Folder totals: every file's size added up into each folder above it, deepest first (one pass a bucket of
  // depth). Only what's indexed counts: what the index leaves out (node_modules, caches, hidden folders
  // unless asked) isn't in a folder's total.
  function computeTotals() {
    if (depthsStale) computeDepths();
    totals = new Float64Array(count);
    const buckets = Array.from({ length: 256 }, () => []);
    for (let slot = 0; slot < count; slot++) if (slotOf[ids[slot]] === slot + 1) buckets[depths[slot]].push(slot);
    for (let depth = 255; depth >= 0; depth--) {
      for (const slot of buckets[depth]) {
        const up = parents[slot] ? slotFor(parents[slot]) : -1;
        if (up < 0 || up === slot) continue;
        totals[up] += kinds[slot] === KIND_FOLDER ? totals[slot] : kinds[slot] === 0 ? sizes[slot] : 0;
      }
    }
    totalsStale = false;
  }
  const sizeAt = slot => (kinds[slot] === KIND_FOLDER ? totals[slot] : sizes[slot]);

  function mapId(id, slot) {
    if (id >= slotOf.length) slotOf = grow(slotOf, Math.max(id + 1, Math.ceil(slotOf.length * 1.5), 1024));
    slotOf[id] = slot + 1;
  }
  const slotFor = id => (id > 0 && id < slotOf.length ? slotOf[id] - 1 : -1);

  /** The root (the folder indexed): made by the store before any pass logs a change, so read from it. */
  function readRoot() {
    const root = db.prepare('SELECT id, name FROM entries WHERE parent IS NULL').get();
    rootId = root?.id ?? 0;
    rootPath = root ? textOf(root.name) : '';
  }
  function readProjects() {
    projects = new Map();
    for (const row of db.prepare('SELECT id, rel FROM repos').all()) {
      const rel = String(row.rel).toLowerCase();
      projects.set(row.id, { rel, name: rel.split('/').filter(Boolean).at(-1) || rel });
    }
  }

  /**
   * Names added at the end of the list: each one's chunk and start noted
   * as it comes, the text joined onto its chunk once, at end().
   */
  function writer() {
    let last = chunks.length - 1, length = chunks[last].length, parts = [];
    const flush = () => { if (parts.length) chunks[last] += parts.join(''); parts = []; };
    return {
      add(slot, lower) {
        const part = `\n${lower}`;
        if (length > 0 && length + part.length > chunkChars && chunks.length < MAX_CHUNKS) {
          flush();
          chunks.push(''); firsts.push(slot); last++; length = 0;
        }
        chunkOf[slot] = last;
        starts[slot] = length + 1;
        parts.push(part);
        length += part.length;
      },
      end: flush,
    };
  }
  /** The name in a slot, lower case. */
  const nameAt = slot => chunks[chunkOf[slot]].substr(starts[slot], lengths[slot]);

  /** A row of the store, appended (its name through `write`, a writer()). */
  function append(row, write) {
    const text = textOf(row.name);
    const lower = text.toLowerCase();
    ensure(count + 1);
    const slot = count++;
    write.add(slot, lower);
    lengths[slot] = lower.length;
    ids[slot] = row.id;
    parents[slot] = row.parent ?? 0;
    repos[slot] = row.repo ?? 0;
    kinds[slot] = row.kind;
    types[slot] = row.kind === KIND_FOLDER ? TYPE_CODES.folder : TYPE_CODES[F.typeOf(text)];
    sizes[slot] = row.size;
    mtimes[slot] = row.mtime;
    extCodes[slot] = extCode(lower);
    alive[slot] = row.parent == null ? 0 : 1; // the root itself is never a result
    originals[slot] = text;
    mapId(row.id, slot);
    totalsStale = true;
  }

  const self = {
    /** Everything again, from the store. */
    rebuild() {
      count = 0; dead = 0; originals = [];
      slotOf = new Int32Array(0);
      chunks = ['']; firsts = [0];
      const write = writer();
      for (const row of db.prepare('SELECT id, parent, name, kind, size, mtime, repo FROM entries ORDER BY id').iterate()) {
        append(row, write);
        if (row.parent == null) { rootId = row.id; rootPath = textOf(row.name); }
      }
      write.end();
      readProjects();
      computeDepths();
    },
    /**
     * A pass's changes: `touched` ids (new, changed, moved, renamed, their
     * project changed) read again; `removed` ids gone with all under them;
     * `inserted` the touched ids that are new rows (SQLite gives a removed
     * row's id out again: the id then names another row). When too much of
     * the list is then left over, it's made again.
     */
    apply(touched, removed, inserted = new Set()) {
      if (!rootId) readRoot();
      totalsStale = true;
      const get = db.prepare('SELECT id, parent, name, kind, size, mtime, repo FROM entries WHERE id = ?');
      let projectsChanged = false;
      const drop = slot => {
        if (!alive[slot]) return;
        alive[slot] = 0; dead++;
        if (slotOf[ids[slot]] === slot + 1) slotOf[ids[slot]] = 0;
      };
      // Rows gone (removed, or their id now another row's): a folder's id is
      // kept in `cut`, as everything under it went with it (the store's cascade).
      const cut = new Set();
      const gone = id => {
        const slot = slotFor(id);
        if (slot < 0) return;
        if (kinds[slot] === KIND_FOLDER) cut.add(id);
        drop(slot);
      };
      for (const id of removed) gone(id);
      for (const id of inserted) gone(id);
      // Then the touched, read again: where each is now.
      const fresh = new Set(); // their slots
      const write = writer();
      for (const id of touched) {
        const row = get.get(id);
        if (!row) { gone(id); continue; }
        const slot = slotFor(id);
        if (row.kind === KIND_FOLDER) projectsChanged = true;
        const text = textOf(row.name);
        if (slot >= 0 && originals[slot] === text) {
          // The same name: what it is, where it is, changed in place.
          if (parents[slot] !== (row.parent ?? 0)) depthsStale = true;
          parents[slot] = row.parent ?? 0; repos[slot] = row.repo ?? 0; kinds[slot] = row.kind;
          sizes[slot] = row.size; mtimes[slot] = row.mtime;
          types[slot] = row.kind === KIND_FOLDER ? TYPE_CODES.folder : TYPE_CODES[F.typeOf(text)];
          fresh.add(slot);
          continue;
        }
        if (slot >= 0) drop(slot);
        append(row, write);
        fresh.add(count - 1);
        depthsStale = true;
      }
      write.end();
      // Last, what was under a folder gone. Its links up are followed as they
      // were, up to a row read again just now: that one is where it is now
      // and still there, and so is all under it (a folder moved out of one
      // removed in the same pass keeps everything in it). One pass over the
      // list for them all (a pass per folder, a new Set per slot: 50 folders
      // at 205k entries took 368 ms), and nothing dropped until it's done.
      if (cut.size) {
        const under = [];
        for (let slot = 0; slot < count; slot++) {
          if (!alive[slot] || fresh.has(slot)) continue;
          let parent = parents[slot];
          for (let hops = 0; parent && hops < MAX_DEPTH; hops++) {
            if (cut.has(parent)) { under.push(slot); break; }
            const at = slotFor(parent);
            if (at < 0 || fresh.has(at)) break;
            parent = parents[at];
          }
        }
        for (const slot of under) drop(slot);
      }
      if (projectsChanged) readProjects();
      if (dead > 1000 && dead > count / 4) self.rebuild();
    },
    /** Whether slot is under (inside) any of the folder ids in `folders`. */
    under(slot, folders) {
      let parent = parents[slot];
      for (let hops = 0; parent && hops < MAX_DEPTH; hops++) {
        if (folders.has(parent)) return true;
        const at = slotFor(parent);
        if (at < 0) return false;
        parent = parents[at];
      }
      return false;
    },
    /**
     * A slot's whole path as the store's pathOf gives it (a byte string),
     * from what's in memory; null when that can't say it exactly (a name
     * that isn't UTF-8 is held here as text with U+FFFD in it, or deeper
     * than MAX_DEPTH): the store's pathOf then.
     */
    pathOf(slot) {
      if (ids[slot] === rootId || !rootPath || rootPath.includes('\uFFFD')) return null;
      const rel = self.relOf(slot);
      if (rel === null || rel.includes('\uFFFD')) return null;
      return Buffer.from(`${rootPath}/${rel}`, 'utf8').toString('latin1').replace(/^\/+/, '/');
    },
    /** A slot's path under the root, as text ("Pictures/a.png"), or null (deeper than MAX_DEPTH: never a path cut short). */
    relOf(slot) {
      const names = [originals[slot]];
      let parent = parents[slot];
      for (let hops = 0; parent && parent !== rootId; hops++) {
        const at = hops < MAX_DEPTH ? slotFor(parent) : -1;
        if (at < 0) return null;
        names.push(originals[at]);
        parent = parents[at];
      }
      return names.reverse().join('/');
    },
    /** The folder ids an `in:` names: a folder's name anywhere, or a path (~/…, or absolute under the root). */
    foldersFor(where) {
      const found = new Set();
      const root = rootPath.toLowerCase();
      let rel = null;
      if (where === '~' || where === root) return new Set([rootId]);
      if (where.startsWith('~/')) rel = where.slice(2);
      else if (where.startsWith('/')) rel = where.startsWith(`${root}/`) ? where.slice(root.length + 1) : null;
      if (where.startsWith('/') && rel === null) return found; // outside the root: nothing
      const last = (rel ?? where).split('/').at(-1);
      for (let slot = 0; slot < count; slot++) {
        if (!alive[slot] || kinds[slot] !== KIND_FOLDER || lengths[slot] !== last.length) continue;
        if (nameAt(slot) !== last) continue;
        if (rel === null || self.relOf(slot)?.toLowerCase() === rel) found.add(ids[slot]);
      }
      return found;
    },
    /**
     * The slots matching `spec` (files-search-query.cjs), best first, at most
     * `limit`: by tier (the whole name, its start, word starts, a part), then
     * (unless files in code projects count) outside a project first, then
     * what isn't hidden (nor in a hidden folder) first, then (words typed)
     * the shorter path or (filters alone) the newest, then the newest. { slots, tiers, matched, capped }: `capped` when the names
     * starting with the first word were enough and the rest weren't looked
     * at (then `matched` counts only those: "at least").
     *
     * Two passes over the one string of names: the names that start with the
     * first word ("\n" + it), then, only if those aren't `limit`, every name
     * with the longest word anywhere in it. The best `limit` are kept as they
     * come (a heap), never all of them sorted.
     *
     * `allow` (a Set of entry ids: those with every tag asked) limits it to
     * those, looked at one by one; `deny` (the same) leaves those out.
     */
    search(spec, { limit = 200, includeRepos = true, allow = null, deny = null, order = null } = {}) {
      if (depthsStale) computeDepths();
      // `order` ({ key: size | modified | name, descending }): the best `limit` by that over every match
      // (never cut short by the first word's pass), as a list sorted by it shows; folders by their total.
      const by = order && ['size', 'modified', 'name'].includes(order.key) ? order.key : null;
      if (by === 'size' && totalsStale) computeTotals();
      const sign = order?.descending ? -1 : 1;
      const filters = spec.filters || {};
      const extensions = filters.ext ? new Set(filters.ext.map(ext => EXT_CODES.get(ext) ?? -1)) : null;
      const type = filters.type != null ? TYPE_CODES[filters.type] : null;
      const inside = filters.in != null ? self.foldersFor(filters.in) : null;
      let projectIds = null;
      if (filters.project != null) {
        projectIds = new Set();
        for (const [id, project] of projects) if (project.rel === filters.project || project.name === filters.project) projectIds.add(id);
      }
      const none = { slots: [], tiers: [], matched: 0, capped: false };
      if ((inside && !inside.size) || (projectIds && !projectIds.size)) return none;
      const fits = slot => {
        if (!alive[slot]) return false;
        if (deny && deny.has(ids[slot])) return false;
        if (allow && !allow.has(ids[slot])) return false;
        if (type !== null && types[slot] !== type) return false;
        if (extensions && !extensions.has(extCodes[slot])) return false;
        if (filters.size) for (const { op, bytes } of filters.size) {
          if (kinds[slot] === KIND_FOLDER) return false;
          const size = sizes[slot];
          if (!(op === '>' ? size > bytes : op === '<' ? size < bytes : op === '<=' ? size <= bytes : op === '=' ? size === bytes : size >= bytes)) return false;
        }
        if (filters.modified) for (const { after, before } of filters.modified) {
          if (after != null && !(mtimes[slot] >= after)) return false;
          if (before != null && !(mtimes[slot] < before)) return false;
        }
        // In the project: not the project's own folder.
        if (projectIds && (!projectIds.has(repos[slot]) || projectIds.has(ids[slot]))) return false;
        if (inside && !self.under(slot, inside)) return false;
        return true;
      };
      // The tier of a slot's name (files-search-query.cjs tierOf: its own case for camelCase word starts).
      const words = spec.terms || [];
      const tierAt = slot => Q.tierOf(spec, nameAt(slot), originals[slot]);
      // The best `limit`, kept in a heap whose top is the worst of them.
      const byTime = !words.length;
      const ordered = by === 'size' ? (a, b) => sign * (sizeAt(a) - sizeAt(b))
        : by === 'modified' ? (a, b) => sign * (mtimes[a] - mtimes[b])
        : by === 'name' ? (a, b) => { const x = nameAt(a), y = nameAt(b); return sign * (x < y ? -1 : x > y ? 1 : 0); }
        : () => 0;
      const better = (a, ta, b, tb) => ordered(a, b) || (ta - tb)
        || (includeRepos ? 0 : (repos[a] ? 1 : 0) - (repos[b] ? 1 : 0))
        || hiddens[a] - hiddens[b]
        || (byTime ? mtimes[b] - mtimes[a] : 0)
        || (depths[a] * 12 + lengths[a]) - (depths[b] * 12 + lengths[b])
        || mtimes[b] - mtimes[a]
        || a - b;
      const heapSlots = [], heapTiers = [];
      const worse = (i, j) => better(heapSlots[i], heapTiers[i], heapSlots[j], heapTiers[j]) > 0;
      const swap = (i, j) => { [heapSlots[i], heapSlots[j]] = [heapSlots[j], heapSlots[i]]; [heapTiers[i], heapTiers[j]] = [heapTiers[j], heapTiers[i]]; };
      const offer = (slot, tier) => {
        if (heapSlots.length < limit) {
          heapSlots.push(slot); heapTiers.push(tier);
          for (let i = heapSlots.length - 1; i > 0;) { const up = (i - 1) >> 1; if (!worse(i, up)) break; swap(i, up); i = up; }
          return;
        }
        if (better(slot, tier, heapSlots[0], heapTiers[0]) >= 0) return;
        heapSlots[0] = slot; heapTiers[0] = tier;
        for (let i = 0; ;) {
          const left = 2 * i + 1, right = left + 1;
          let top = i;
          if (left < heapSlots.length && worse(left, top)) top = left;
          if (right < heapSlots.length && worse(right, top)) top = right;
          if (top === i) break;
          swap(i, top); i = top;
        }
      };
      let matched = 0, capped = false;
      const consider = slot => {
        if (!fits(slot)) return;
        const tier = tierAt(slot);
        if (tier < 0) return;
        matched++;
        offer(slot, tier);
      };
      // The slot whose name is at `at` in chunk `c` (its slots' starts go up).
      const slotAt = (c, at) => {
        let low = firsts[c], high = (c + 1 < firsts.length ? firsts[c + 1] : count) - 1;
        while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= at) low = mid; else high = mid - 1; }
        return low;
      };
      // (Only for a short first word, where very many names have it: a longer one is rarer, and one pass less is faster.)
      const first = words[0] && !words[0].glob && words[0].text.length <= 3 ? words[0].text : '';
      if (allow) {
        // Tagged: only those (fewer than the names, by far).
        for (const id of allow) { const slot = slotFor(id); if (slot >= 0) consider(slot); }
      } else if (first) {
        // Names that start with the first word: tiers 0 and 1, better than any other.
        const key = `\n${first}`;
        chunks.forEach((chunk, c) => { for (let at = chunk.indexOf(key); at >= 0; at = chunk.indexOf(key, at + 1)) consider(slotAt(c, at + 1)); });
        if (heapSlots.length >= limit && !by) capped = true;
      }
      if (!capped && !allow) {
        const anchor = Q.anchorOf(spec);
        if (anchor) {
          // Every name with the longest word in it (one hit a name), but those already looked at.
          chunks.forEach((chunk, c) => {
            for (let from = 0; ;) {
              const at = chunk.indexOf(anchor, from);
              if (at < 0) break;
              const slot = slotAt(c, at);
              if (!first || !chunk.startsWith(first, starts[slot])) consider(slot);
              from = starts[slot] + lengths[slot] + 1;
            }
          });
        } else {
          for (let slot = 0; slot < count; slot++) consider(slot);
        }
      }
      const sorted = heapSlots.map((slot, i) => i).sort((i, j) => better(heapSlots[i], heapTiers[i], heapSlots[j], heapTiers[j]));
      return { slots: sorted.map(i => heapSlots[i]), tiers: sorted.map(i => heapTiers[i]), matched, capped };
    },
    /** What a slot is: { id, name (lower), text, kind }. */
    row: slot => ({ id: ids[slot], name: nameAt(slot), text: originals[slot], kind: kinds[slot] }),
    /**
     * The albums under the folder `id` (itself included): every folder
     * holding songs directly, with how many, its first song by name and a
     * picture beside them for its cover (cover/folder/front/album.* first):
     * [{ folder, first, cover, tracks }] (entry ids; cover null), at most
     * `limit`, by folder path. Hidden ones (or in hidden folders) left out.
     */
    albumsUnder(id, { limit = 5000 } = {}) {
      if (depthsStale) computeDepths();
      const audio = TYPE_CODES.audio, image = TYPE_CODES.image;
      const inside = new Set([id]);
      const albums = new Map(); // folder id -> { first slot, tracks }
      const pictures = new Map(); // folder id -> picture slot (a named cover beats any other)
      const named = /^(cover|folder|front|album)\.[a-z0-9]+$/;
      for (let slot = 0; slot < count; slot++) {
        if (!alive[slot] || hiddens[slot] || kinds[slot] === KIND_FOLDER) continue;
        const type = types[slot];
        if (type !== audio && type !== image) continue;
        const parent = parents[slot];
        if (parent !== id && !self.under(slot, inside)) continue;
        if (type === audio) {
          const album = albums.get(parent);
          if (!album) albums.set(parent, { first: slot, tracks: 1 });
          else { album.tracks++; if (nameAt(slot) < nameAt(album.first)) album.first = slot; }
        } else {
          const had = pictures.get(parent);
          if (had === undefined || (named.test(nameAt(slot)) && !named.test(nameAt(had))) || (named.test(nameAt(slot)) === named.test(nameAt(had)) && nameAt(slot) < nameAt(had))) pictures.set(parent, slot);
        }
      }
      const out = [];
      for (const [folder, { first, tracks }] of albums) {
        const picture = pictures.get(folder);
        out.push({ folder, first: ids[first], cover: picture === undefined ? null : ids[picture], tracks });
      }
      const pathKey = folder => { const slot = slotFor(folder); return slot >= 0 ? (self.pathOf(slot) ?? '') : ''; };
      return out.map(album => ({ ...album, key: pathKey(album.folder) })).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)).slice(0, limit).map(({ key, ...album }) => album);
    },
    /** A slot's size: a file's own, a folder's total (everything indexed under it). */
    sizeOf(slot) { if (totalsStale) computeTotals(); return sizeAt(slot); },
    /** The slot of an entry id, or -1. */
    slotOf: id => slotFor(id),
    /** How many names (alive), and roughly what holding them costs (bytes). */
    stats() {
      const typed = ids.length * (4 * 6 + 2 + 1 * 4 + 8 * 2) + slotOf.byteLength;
      let chars = 0, bytes = 0;
      for (const chunk of chunks) {
        let one = true;
        for (let i = 0; i < chunk.length && one; i += 997) if (chunk.charCodeAt(i) > 255) one = false;
        chars += chunk.length; bytes += chunk.length * (one ? 1 : 2);
      }
      return { names: count - dead, slots: count, blobChars: chars, chunks: chunks.length, approxBytes: typed + bytes + count * 40 };
    },
  };
  return self;
}

module.exports = { createNames };
