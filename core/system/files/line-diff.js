/**
 * What changed between two versions of a text, by line: for the history in
 * Atmos Files' preview (history.js). Lines both have once are matched first
 * (a moved brace doesn't tie unrelated code together), then what lies between
 * them line by line.
 */
const SMALL = 400_000; // compared every line with every line up to this many pairs

/** Pairs [i, j] of the lines `a` and `b` have in common, in order. */
function common(a, b, aFrom, aTo, bFrom, bTo, out) {
  while (aFrom < aTo && bFrom < bTo && a[aFrom] === b[bFrom]) out.push([aFrom++, bFrom++]);
  const tail = [];
  while (aTo > aFrom && bTo > bFrom && a[aTo - 1] === b[bTo - 1]) tail.push([--aTo, --bTo]);
  if (aFrom < aTo && bFrom < bTo) {
    const anchors = unique(a, b, aFrom, aTo, bFrom, bTo);
    if (anchors.length) {
      let i = aFrom, j = bFrom;
      for (const [x, y] of anchors) {
        if (x < i || y < j) continue; // taken already, run on from the one before
        common(a, b, i, x, j, y, out);
        out.push([x, y]);
        i = x + 1; j = y + 1;
      }
      common(a, b, i, aTo, j, bTo, out);
    } else if ((aTo - aFrom) * (bTo - bFrom) <= SMALL) longest(a, b, aFrom, aTo, bFrom, bTo, out);
  }
  for (let i = tail.length - 1; i >= 0; i--) out.push(tail[i]);
}

/** The lines each side has exactly once, the most of them that keep their order. */
function unique(a, b, aFrom, aTo, bFrom, bTo) {
  const seen = new Map();
  const count = (lines, from, to, side) => {
    for (let i = from; i < to; i++) {
      const at = seen.get(lines[i]) || seen.set(lines[i], [0, 0, 0, 0]).get(lines[i]);
      at[side]++; at[side + 2] = i;
    }
  };
  count(a, aFrom, aTo, 0);
  count(b, bFrom, bTo, 1);
  const pairs = [...seen.values()].filter(at => at[0] === 1 && at[1] === 1).map(at => [at[2], at[3]]).sort((x, y) => x[0] - y[0]);
  const ends = [], before = new Array(pairs.length);
  pairs.forEach(([, y], i) => {
    let low = 0, high = ends.length;
    while (low < high) { const mid = (low + high) >> 1; if (pairs[ends[mid]][1] < y) low = mid + 1; else high = mid; }
    before[i] = low ? ends[low - 1] : -1;
    ends[low] = i;
  });
  const kept = [];
  for (let i = ends.length ? ends[ends.length - 1] : -1; i >= 0; i = before[i]) kept.push(pairs[i]);
  return kept.reverse();
}

function longest(a, b, aFrom, aTo, bFrom, bTo, out) {
  const n = aTo - aFrom, m = bTo - bFrom, wide = m + 1;
  const best = new Uint32Array((n + 1) * wide);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    best[i * wide + j] = a[aFrom + i] === b[bFrom + j] ? best[(i + 1) * wide + j + 1] + 1 : Math.max(best[(i + 1) * wide + j], best[i * wide + j + 1]);
  }
  for (let i = 0, j = 0; i < n && j < m;) {
    if (a[aFrom + i] === b[bFrom + j]) out.push([aFrom + i++, bFrom + j++]);
    else if (best[(i + 1) * wide + j] >= best[i * wide + j + 1]) i++;
    else j++;
  }
}

/**
 * Both versions as one text, a changed place's old lines just over its new
 * ones: { text, kinds: for each line -1 (taken out), 1 (added) or 0 (both),
 * numbers: its number in its own version, added, removed: how many }.
 */
export function mergeOf(before, after) {
  const a = before ? before.split('\n') : [], b = after ? after.split('\n') : [];
  const kept = [];
  common(a, b, 0, a.length, 0, b.length, kept);
  const lines = [], kinds = [], numbers = [];
  const put = (line, kind, number) => { lines.push(line); kinds.push(kind); numbers.push(number); };
  let i = 0, j = 0;
  for (const [x, y] of [...kept, [a.length, b.length]]) {
    for (; i < x; i++) put(a[i], -1, i + 1);
    for (; j < y; j++) put(b[j], 1, j + 1);
    if (j < b.length) put(b[j], 0, j + 1);
    i = x + 1; j = y + 1;
  }
  return { text: lines.join('\n'), kinds, numbers, added: b.length - kept.length, removed: a.length - kept.length };
}
