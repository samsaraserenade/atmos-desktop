'use strict';
// Atmos Files' window, what it computes without the page (core/system/files/model.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, 'model.js')).href);
const odd = { bytes: Buffer.from('/home/me/f\xff', 'latin1').toString('base64'), text: '/home/me/f�' };
const entry = (name, more = {}) => ({ name, kind: 'file', size: 0, mtime: 0, hidden: name.startsWith?.('.') ?? false, ...more });

test('selection totals reuse the preview measurement and skip folder links', async () => {
  const M = await load();
  const folder = (name, bytes) => entry(name, { kind: 'folder', bytes });
  const first = folder('a', 123);
  const calls = [];
  const choose = M.selectionSizes(async item => {
    calls.push(item.name);
    return { bytes: item.bytes };
  });
  assert.equal((await choose([first]).info(first)).bytes, 123);
  const items = [first, entry('file', { size: 99 }), folder('empty', 0), folder('b', 234),
    entry('link', { kind: 'link', target: 'folder' })];
  const total = choose(items);
  assert.equal(choose([...items]), total);
  assert.equal(total.known, null);
  assert.equal(await total.size(), '456 B');
  assert.equal(choose([...items]).known, '456 B', 'drawn again at once');
  assert.deepEqual(calls, ['a', 'empty', 'b']);
  assert.equal(await choose([folder('empty', 0)]).size(), '0 B');
});

test('partial selections say at least; a changed selection stops queued walks', async () => {
  const M = await load();
  const a = entry('a', { kind: 'folder' }), b = entry('b', { kind: 'folder' });
  const calls = [];
  const choose = M.selectionSizes(async item => {
    calls.push(item.name);
    if (item === b) throw new Error('unreadable');
    return { bytes: 123, capped: true };
  });
  const file = entry('file', { size: 99 });
  assert.equal(await choose([a, file]).size(), 'at least 222 B');
  assert.equal(await choose([b, file]).size(), 'at least 99 B');
  choose([]);
  calls.length = 0;
  const old = choose([a, b]).size();
  assert.equal(await choose([file]).size(), '99 B');
  assert.equal(await old, null);
  assert.deepEqual(calls, ['a']);
});

test('a song\'s time: minutes and seconds, hours when it has them', async () => {
  const M = await load();
  assert.deepEqual([0, 7.9, 65, 599, 3723, NaN, -3].map(M.clockOf), ['0:00', '0:07', '1:05', '9:59', '1:02:03', '0:00', '0:00']);
});

test('paths: joined, split and compared as bytes, a name that isn\'t UTF-8 too', async () => {
  const M = await load();
  assert.equal(M.joinPath('/home/me', 'a b'), '/home/me/a b');
  assert.equal(M.joinPath('/', 'etc'), '/etc');
  const joined = M.joinPath('/home/me', { bytes: Buffer.from('f\xff', 'latin1').toString('base64'), text: 'f�' });
  assert.deepEqual(joined, odd);
  assert.deepEqual(M.parentOf(odd), '/home/me');
  assert.deepEqual(M.baseOf(odd), { bytes: Buffer.from('f\xff', 'latin1').toString('base64'), text: 'f�' });
  assert.equal(M.parentOf('/a'), '/');
  assert.equal(M.parentOf('/'), '/');
  assert.equal(M.baseOf('/a/b.txt'), 'b.txt');
  assert.ok(M.isInside('/home/me/x', '/home/me'));
  assert.ok(M.isInside('/home/me', '/home/me'));
  assert.ok(!M.isInside('/home/meow', '/home/me'));
  assert.ok(M.isInside(odd, '/home/me'));
  assert.ok(M.isInside('/anything', '/'));
  assert.ok(M.samePath(odd, M.joinPath('/home/me', M.baseOf(odd))));
  assert.notEqual(M.keyOf('x'), M.keyOf({ bytes: 'eA==' }), 'a text name and a bytes name never share a key');
});

test('names shown: control characters and direction overrides made visible', async () => {
  const M = await load();
  assert.equal(M.displayOf('line\nbreak'), 'line␊break');
  assert.equal(M.displayOf('invoice‮fdp.exe'), 'invoice[U+202E]fdp.exe');
  assert.equal(M.displayOf('a⁦b'), 'a[U+2066]b');
  assert.equal(M.displayOf(odd), '/home/me/f�');
  assert.equal(M.displayOf('Ünïcode ✈'), 'Ünïcode ✈');
});

test('the path bar: from Home inside it, from / elsewhere', async () => {
  const M = await load();
  assert.deepEqual(M.segments('/home/me/Documents/Taxes', '/home/me'), [
    { label: 'Home', path: '/home/me', home: true },
    { label: 'Documents', path: '/home/me/Documents' },
    { label: 'Taxes', path: '/home/me/Documents/Taxes' },
  ]);
  assert.deepEqual(M.segments('/home/me', '/home/me'), [{ label: 'Home', path: '/home/me', home: true }]);
  assert.deepEqual(M.segments('/etc/X11', '/home/me'), [
    { label: '/', path: '/', root: true }, { label: 'etc', path: '/etc' }, { label: 'X11', path: '/etc/X11' },
  ]);
  assert.deepEqual(M.segments('/', '/home/me'), [{ label: '/', path: '/', root: true }]);
});

test('kinds and types from the name, a folder\'s from what it is', async () => {
  const M = await load();
  assert.equal(M.kindOf(entry('a.PNG')), 'image');
  assert.equal(M.typeLabel(entry('a.PNG')), 'PNG image');
  assert.equal(M.kindOf(entry('film.mkv')), 'video');
  assert.equal(M.kindOf(entry('Game.AppImage')), 'program');
  assert.equal(M.kindOf(entry('tool', { exec: true })), 'program');
  assert.equal(M.typeLabel(entry('tool', { exec: true })), 'Program');
  assert.equal(M.kindOf(entry('.bashrc')), 'file');
  assert.equal(M.typeLabel(entry('README')), 'File');
  assert.equal(M.kindOf(entry('Music', { kind: 'folder' })), 'folder');
  assert.equal(M.kindOf(entry('link', { kind: 'link', target: 'folder' })), 'folder-link');
  assert.equal(M.kindOf(entry('gone', { kind: 'link', target: 'broken' })), 'broken');
  assert.equal(M.typeLabel(entry('x.pdf')), 'PDF document');
  assert.equal(M.typeLabel(entry('launcher.desktop')), 'Launcher');
  assert.equal(M.typeLabel(entry('install.sh')), 'Shell script');
  assert.equal(M.typeLabel(entry('main.js')), 'JavaScript');
  assert.equal(M.typeLabel(entry('sizes.HPP')), 'C++ header');
  assert.equal(M.typeLabel(entry('Game.AppImage')), 'AppImage program');
});

test('sorted: folders first, names as people count (2 before 10), then by what was asked', async () => {
  const M = await load();
  const items = [entry('file10.txt', { size: 5, mtime: 3 }), entry('file2.txt', { size: 50, mtime: 1 }), entry('Zeta', { kind: 'folder' }), entry('alpha', { kind: 'folder' }), entry('.hidden', { size: 1 })];
  const names = list => list.map(item => item.name);
  assert.deepEqual(names(M.visibleEntries(items, { sort: { key: 'name' } })), ['alpha', 'Zeta', 'file2.txt', 'file10.txt']);
  assert.deepEqual(names(M.visibleEntries(items, { hidden: true, sort: { key: 'size', descending: true } })), ['alpha', 'Zeta', 'file2.txt', 'file10.txt', '.hidden']);
  assert.deepEqual(names(M.visibleEntries(items, { sort: { key: 'modified' } })), ['alpha', 'Zeta', 'file2.txt', 'file10.txt']);
  assert.deepEqual(names(M.visibleEntries(items, { filter: 'FILE1', sort: { key: 'name' } })), ['file10.txt']);
});

test('sorted with each name worked out once: the same order as comparing entry by entry, every key, both ways', async () => {
  const M = await load();
  const { displayOf, keyOf, bytesOf, typeLabel, isFolder } = M;
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const sizeKey = item => (isFolder(item) ? item.total ?? 0 : item.size ?? 0);
  // The order said plainly, each name worked out at every comparison.
  function comparator({ key = 'name', descending = false, mixed = false } = {}) {
    const byName = (a, b) => collator.compare(displayOf(a.name), displayOf(b.name)) || (keyOf(a.name) < keyOf(b.name) ? -1 : keyOf(a.name) > keyOf(b.name) ? 1 : 0);
    const pathLength = item => bytesOf(item.path ?? item.name).length;
    const by = {
      name: byName,
      modified: (a, b) => (a.mtime ?? 0) - (b.mtime ?? 0),
      size: (a, b) => sizeKey(a) - sizeKey(b),
      type: (a, b) => collator.compare(a.typeLabel || typeLabel(a), b.typeLabel || typeLabel(b)),
      folder: (a, b) => collator.compare(displayOf(a.rel ?? ''), displayOf(b.rel ?? '')),
      relevance: (a, b) => ((a.rank ?? 2) - (b.rank ?? 2)) || (pathLength(a) - pathLength(b)),
    }[key] || byName;
    const sign = descending ? -1 : 1;
    if (key === 'relevance') return (a, b) => sign * by(a, b) || byName(a, b) || (keyOf(a.path) < keyOf(b.path) ? -1 : 1);
    const grouped = !(mixed && key !== 'name' && key !== 'type');
    return (a, b) => (grouped ? isFolder(b) - isFolder(a) : 0) || sign * by(a, b) || byName(a, b) || (keyOf(a.path) < keyOf(b.path) ? -1 : 1);
  }
  let seed = 7;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const parts = ['a', 'B', 'file', '10', '2', 'é', 'E', '\u0001', '\u202e', ' ', '.', 'z', 'Ünï'];
  const name = () => Array.from({ length: 1 + random(4) }, () => parts[random(parts.length)]).join('');
  const items = Array.from({ length: 400 }, (_, i) => {
    const plain = name();
    const bytes = random(10) === 0 ? { bytes: Buffer.from(`${plain}\xff`, 'latin1').toString('base64'), text: `${plain}\ufffd` } : plain;
    const kind = ['file', 'folder', 'link'][random(3)];
    return {
      name: bytes, kind, size: random(5), mtime: random(5), hidden: random(5) === 0, target: kind === 'link' ? ['folder', 'file', 'broken'][random(3)] : undefined,
      path: `/x/${random(3)}/${i}/${plain}`, rel: ['', 'a', 'B/c'][random(3)], rank: random(3),
    };
  });
  for (const key of ['name', 'modified', 'size', 'type', 'folder', 'relevance']) {
    for (const descending of [false, true]) {
      const sort = { key, descending };
      const expected = items.filter(item => !item.hidden).sort(comparator(sort));
      assert.deepEqual(M.visibleEntries(items, { sort }), expected, `${key}${descending ? ', descending' : ''}`);
      assert.deepEqual(M.visibleEntries(items, { sort }), expected, 'again, from what was worked out');
    }
  }
  const needle = 'fi';
  assert.deepEqual(M.visibleEntries(items, { hidden: true, filter: 'FI', sort: { key: 'name' } }),
    items.filter(item => M.displayOf(item.name).toLocaleLowerCase().includes(needle)).sort(comparator({ key: 'name' })));
});

test('the sort kept while the list is the same: typing only filters it, and a longer or a new list is sorted afresh', async () => {
  const M = await load();
  const items = [entry('b'), entry('a', { size: 9 }), entry('.c', { hidden: true })];
  const names = options => M.visibleEntries(items, options).map(item => item.name);
  const sort = { key: 'name' };
  assert.deepEqual(names({ sort }), ['a', 'b']);
  assert.deepEqual(names({ sort, filter: 'B' }), ['b']);
  assert.deepEqual(names({ sort, hidden: true }).length, 3);
  assert.deepEqual(names({ sort: { key: 'name', descending: true } }), ['b', 'a']);
  items.push(entry('aa'));
  assert.deepEqual(names({ sort }), ['a', 'aa', 'b']);
});

test('a chooser\'s filter: the same answers as the regular expression it was, in linear time, and a bad range never throws', async () => {
  const M = await load();
  // The old way, kept here to compare with: each glob as a regular expression.
  const asRegex = glob => {
    let out = '';
    for (let i = 0; i < glob.length; i++) {
      const char = glob[i];
      if (char === '*') out += '.*';
      else if (char === '?') out += '.';
      else if (char === '[') {
        const end = glob.indexOf(']', i + 2);
        if (end === -1) { out += '\\['; continue; }
        out += `[${glob.slice(i + 1, end).replace(/\\/g, '\\\\').replace(/^!/, '^')}]`;
        i = end;
      } else out += char.replace(/[.+^${}()|\\]/g, '\\$&');
    }
    return new RegExp(`^${out}$`, 'i');
  };
  let seed = 11;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const globBits = ['*', '?', 'a', 'B', '.', 'jpg', '[a-c]', '[!x]', '[0-9]', 'é', '-', '[', '\\'];
  const nameBits = ['a', 'b', 'C', '.', 'jpg', 'JPG', '1', 'x', 'é', 'É', '-', '[', '\\', ' '];
  let compared = 0;
  for (let n = 0; n < 3000; n++) {
    const glob = Array.from({ length: 1 + random(5) }, () => globBits[random(globBits.length)]).join('');
    let regex;
    try { regex = asRegex(glob); } catch { continue; }
    const test = M.globTest([glob]);
    for (let k = 0; k < 5; k++) {
      const name = Array.from({ length: random(6) }, () => nameBits[random(nameBits.length)]).join('');
      assert.equal(test(name), regex.test(name), `${JSON.stringify(glob)} on ${JSON.stringify(name)}`);
      compared++;
    }
  }
  assert.ok(compared > 10000);
  assert.equal(M.globTest(['*.png', '*.JPG'])('Photo.jpg'), true);
  assert.equal(M.globTest([])('anything'), true);
  // A backwards range: no match, not an exception.
  assert.equal(M.globTest(['[z-a]'])('m'), false);
  assert.equal(M.globTest(['[z-a]', '*.txt'])('notes.txt'), true);
  // Stars a regex backtracks through exponentially: at once.
  const started = Date.now();
  assert.equal(M.globTest(['*a*a*a*a*a*a*a*a*a*a*b'])('a'.repeat(5000)), false);
  assert.ok(Date.now() - started < 1000, 'linear, not exponential');
});

test('a chooser\'s filter: *, ?, [..] and [!..], case-insensitive, over the whole name; no filter, every name', async () => {
  const M = await load();
  const matches = (glob, name) => M.globTest([glob])(name);
  assert.ok(matches('*.PNG', 'a.png'));
  assert.ok(matches('IMG_????.jpg', 'img_0001.JPG'));
  assert.ok(!matches('IMG_????.jpg', 'IMG_01.jpg'));
  assert.ok(matches('[ab]*', 'alpha'));
  assert.ok(!matches('[!ab]*', 'alpha'));
  assert.ok(matches('a.b', 'a.b'));
  assert.ok(!matches('a.b', 'axb'), 'a dot is a dot');
  assert.ok(M.globTest(null)('x.txt'));
  assert.ok(M.globTest(['*.png', '*.txt'])('x.txt'));
  assert.ok(!M.globTest(['*.png'])('x.txt'));
  assert.ok(M.globTest(['*.txt'])({ bytes: Buffer.from('n\xff.txt', 'latin1').toString('base64'), text: 'n�.txt' }), 'a name that isn\'t UTF-8: its text');
});

test('a chooser\'s filter made once: the same answers as the walk it was, in any case and outside ASCII; each name\'s kept; long names at once', async () => {
  const M = await load();
  // The old way, kept here to compare with: each set's ranges scanned in three cases at every step.
  const asWalked = glob => {
    const tokens = [];
    for (let i = 0; i < glob.length; i++) {
      const char = glob[i];
      if (char === '*') { if (tokens.at(-1)?.star !== true) tokens.push({ star: true }); continue; }
      if (char === '?') { tokens.push({ any: true }); continue; }
      if (char === '[') {
        const end = glob.indexOf(']', i + 2);
        if (end !== -1) {
          let members = glob.slice(i + 1, end);
          const negated = members.startsWith('!');
          if (negated) members = members.slice(1);
          const set = [];
          for (let j = 0; j < members.length; j++) {
            if (members[j + 1] === '-' && j + 2 < members.length) { set.push([members[j], members[j + 2]]); j += 2; } else set.push([members[j], members[j]]);
          }
          tokens.push({ set, negated });
          i = end;
          continue;
        }
      }
      tokens.push({ char: char.toLowerCase() });
    }
    const takes = (token, char) => {
      if (token.any) return true;
      if (token.char !== undefined) return char.toLowerCase() === token.char;
      const cases = [char, char.toLowerCase(), char.toUpperCase()];
      const inSet = token.set.some(([from, to]) => cases.some(c => c >= from && c <= to));
      return token.negated ? !inSet : inSet;
    };
    return text => {
      let at = 0, next = 0, star = -1, starAt = 0;
      while (at < text.length) {
        const token = tokens[next];
        if (token && !token.star && takes(token, text[at])) { next++; at++; } else if (token?.star) { star = next++; starAt = at; } else if (star >= 0) { next = star + 1; at = ++starAt; } else return false;
      }
      while (tokens[next]?.star) next++;
      return next === tokens.length;
    };
  };
  let seed = 23;
  const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  // Sets of several ranges, overlapping, backwards, negated; characters whose case is two characters (ß: SS, İ: i̇) or another script's.
  const setBits = ['a-c', 'b-f', 'x-z', 'A-C', '0-9', 'z-a', 'S-T', 'ß', 'i', 'İ', 'ς-σ', 'Σ', 'é', 'É-Ê', '-', '!', '\ud83d', 'à-ÿ', 'ﬁ'];
  const globBits = ['*', '?', 'a', 'B', '.', 's', 'ß', 'İ', 'σ', 'é', '-', '[', ']', '\\'];
  const nameBits = ['a', 'b', 'C', 'S', 's', 'SS', 'ß', 'ẞ', 'i', 'I', 'İ', 'ı', 'σ', 'ς', 'Σ', 'é', 'É', 'ﬁ', '😀', '.', '-', '[', ']', '!', '\\', ' ', '1', 'x'];
  let compared = 0;
  for (let n = 0; n < 4000; n++) {
    const glob = Array.from({ length: 1 + random(6) }, () => {
      if (random(3)) return globBits[random(globBits.length)];
      return `[${random(4) ? '' : '!'}${Array.from({ length: 1 + random(3) }, () => setBits[random(setBits.length)]).join('')}]`;
    }).join('');
    const walked = asWalked(glob);
    const test = M.globTest([glob]);
    for (let k = 0; k < 6; k++) {
      const name = Array.from({ length: random(7) }, () => nameBits[random(nameBits.length)]).join('');
      assert.equal(test(name), walked(name), `${JSON.stringify(glob)} on ${JSON.stringify(name)}`);
      assert.equal(test(name), walked(name), `again, kept: ${JSON.stringify(glob)} on ${JSON.stringify(name)}`);
      compared++;
    }
  }
  assert.ok(compared > 20000);
  // A filter of 64 globs of big sets (the caps), on long names: each name once, then from what was kept.
  const set = `[${Array.from({ length: 40 }, (_, i) => String.fromCharCode(0x21 + i)).join('')}z]`;
  const globs = Array.from({ length: 64 }, (_, g) => `*${set}${set}${set}`.slice(0, 127) + String(g % 10));
  const names = Array.from({ length: 200 }, (_, i) => 'a'.repeat(250) + String(i).padStart(5, 'x'));
  const test = M.globTest(globs);
  let started = performance.now();
  assert.equal(names.filter(test).length, 0);
  const first = performance.now() - started;
  started = performance.now();
  for (let pass = 0; pass < 10; pass++) assert.equal(names.filter(test).length, 0);
  const again = (performance.now() - started) / 10;
  // Scanned at every step, each pass took 4 s here; made once, the first 70 ms and the rest nothing.
  assert.ok(first < 1000, `the first pass: ${first.toFixed(0)} ms`);
  assert.ok(again < 50, `each pass after: ${again.toFixed(1)} ms`);
});

test('the chooser says who asks, from the app id only; and takes no keys or clicks for its first 400 ms each time it shows', async () => {
  const M = await load();
  assert.equal(M.pickAsker({ kind: 'open', app: 'org.example.Viewer' }), 'org.example.Viewer asks to open a file');
  assert.equal(M.pickAsker({ kind: 'open', app: 'snap.firefox', multiple: true }), 'snap.firefox asks to open files');
  assert.equal(M.pickAsker({ kind: 'open', app: 'org.example.App', directory: true }), 'org.example.App asks to choose a folder');
  assert.equal(M.pickAsker({ kind: 'save', app: 'org.example.Writer' }), 'org.example.Writer asks to save a file');
  assert.equal(M.pickAsker({ kind: 'save-files', app: 'org.example.Writer' }), 'org.example.Writer asks to save files');
  // Not plainly an id: who it is isn't said. A title is never asked.
  for (const app of ['', null, 7, 'Atmos Files', 'org.evil‮App', 'a\nb', '.hidden', 'x'.repeat(256), '<b>x</b>']) {
    assert.equal(M.pickAsker({ kind: 'open', app, title: 'Atmos Settings asks to open a file' }), 'An app asks to open a file', String(app));
  }
  assert.equal(M.pickAsker({ kind: 'open', app: 'x'.repeat(255) }).startsWith('x'.repeat(255)), true, 'a D-Bus name\'s length, shown');
  // The quiet: from each begin(), PICK_QUIET_MS on a clock of the page's.
  let clock = 1000;
  const quiet = M.quietTime(M.PICK_QUIET_MS, () => clock);
  assert.equal(M.PICK_QUIET_MS, 400);
  assert.equal(quiet.holds(), false, 'nothing begun: input as ever');
  quiet.begin();
  assert.equal(quiet.holds(), true);
  clock += 399;
  assert.equal(quiet.holds(), true);
  clock += 1;
  assert.equal(quiet.holds(), false, 'over at 400 ms');
  quiet.begin();
  clock += 200;
  assert.equal(quiet.holds(), true, 'shown again: again');
  for (const type of ['keydown', 'keyup', 'beforeinput', 'pointerdown', 'mousedown', 'click', 'dblclick', 'contextmenu']) assert.ok(M.PICK_QUIET_EVENTS.includes(type), type);
});

test('sizes and counts in words', async () => {
  const M = await load();
  assert.equal(M.formatSize(0), '0 B');
  assert.equal(M.formatSize(1536), '1.5 KB');
  assert.equal(M.formatSize(5 * 1024 * 1024 * 1024), '5.0 GB');
  assert.equal(M.formatSize(300 * 1024 * 1024), '300 MB');
  assert.equal(M.countLabel(1), '1 item');
  assert.equal(M.countLabel(1200), `${(1200).toLocaleString()} items`);
  assert.equal(M.errorText('EEXIST'), 'Something of that name is already there');
  assert.equal(M.errorText('WHAT'), 'That didn’t work');
});

test('the keyboard through the list', async () => {
  const M = await load();
  assert.equal(M.step(-1, 'ArrowDown', { count: 5 }), 0);
  assert.equal(M.step(2, 'ArrowDown', { count: 5 }), 3);
  assert.equal(M.step(4, 'ArrowDown', { count: 5 }), 4);
  assert.equal(M.step(2, 'ArrowRight', { count: 5 }), 2, 'a list has no right');
  assert.equal(M.step(0, 'PageDown', { count: 100, page: 3 }), 3);
  assert.equal(M.step(50, 'End', { count: 100 }), 99);
  assert.equal(M.step(0, 'ArrowDown', { count: 0 }), -1);
  assert.deepEqual(M.range(['a', 'b', 'c', 'd'], 3, 1), ['b', 'c', 'd']);
});

test('type to find, new folder names, what a rename selects, the view a folder opens in', async () => {
  const M = await load();
  const items = [entry('apple'), entry('Banana'), entry('blueberry'), entry('cherry')];
  assert.equal(M.findByPrefix(items, 'b'), 1);
  assert.equal(M.findByPrefix(items, 'b', 2), 2);
  assert.equal(M.findByPrefix(items, 'a', 1), 0, 'wraps');
  assert.equal(M.findByPrefix(items, 'z'), -1);
  assert.equal(M.newFolderName(['a']), 'New folder');
  assert.equal(M.newFolderName(['New Folder', 'New folder (2)']), 'New folder (3)');
  assert.equal(M.stemLength('photo.final.jpg', false), 11);
  assert.equal(M.stemLength('.bashrc', false), 7);
  assert.equal(M.stemLength('my.folder', true), 9);
});

test('where Open sends an entry: a folder in, media to the viewer, audio to the music player, else its app', async () => {
  const M = await load();
  assert.equal(M.openRoute(entry('Music', { kind: 'folder' })), 'folder');
  assert.equal(M.openRoute(entry('pics', { kind: 'link', target: 'folder' })), 'folder');
  assert.equal(M.openRoute(entry('Photo.JPG')), 'viewer');
  assert.equal(M.openRoute(entry('film.mkv')), 'viewer');
  assert.equal(M.openRoute(entry('song.flac')), 'audio');
  assert.equal(M.openRoute(entry('scan.tiff')), 'system');
  assert.equal(M.openRoute(entry('notes-0.2.0.atmos')), 'package');
  assert.equal(M.openRoute(entry('notes.txt')), 'system');
  assert.equal(M.openRoute(entry('launcher.desktop')), 'system', 'its own checks: never run');
  assert.equal(M.openRoute(entry('gone.jpg', { kind: 'link', target: 'broken' })), 'none');
  assert.equal(M.openRoute(entry('fifo', { kind: 'other' })), 'none');
  assert.equal(M.openRoute(entry('to-photo.jpg', { kind: 'link', target: 'file' })), 'viewer');
});

test('the viewer opens on what was opened, found by key after the folder is listed again; gone, it opens on nothing', async () => {
  const M = await load();
  const listing = () => [entry('notes.txt'), entry('a.jpg'), entry('b.png'), entry('c.mp4'), entry('d.jpg')];
  const before = listing();
  const opened = before[3]; // c.mp4, the third of the set
  const key = M.itemKey(opened);
  assert.deepEqual(M.viewerSet(before, key).start, 2);
  // The folder listed again while its media was asked for (a change it watched, F5): every entry a new object.
  const after = listing();
  assert.equal(after.indexOf(opened), -1, 'by object it would be lost (and the old code opened the first)');
  const found = M.viewerSet(after, key);
  assert.equal(found.start, 2);
  assert.equal(found.set[found.start].name, 'c.mp4');
  assert.deepEqual(found.set.map(item => item.name), ['a.jpg', 'b.png', 'c.mp4', 'd.jpg']);
  // Sorted otherwise meanwhile: still that file.
  const resorted = M.viewerSet([...after].reverse(), key);
  assert.equal(resorted.set[resorted.start].name, 'c.mp4');
  // Renamed or removed meanwhile: null, never index 0.
  assert.equal(M.viewerSet(after.map(item => (item.name === 'c.mp4' ? entry('renamed.mp4') : item)), key), null);
  assert.equal(M.viewerSet(after.filter(item => item.name !== 'c.mp4'), key), null);
  assert.equal(M.viewerSet([], key), null);
  // A search's results: by whole path, so the same name in another folder isn't it.
  const hit = entry('x.jpg', { path: '/home/me/Pictures/x.jpg' });
  const results = [entry('x.jpg', { path: '/home/me/Other/x.jpg' }), { ...hit }];
  assert.equal(M.viewerSet(results, M.itemKey(hit)).start, 1);
  // A name that isn't UTF-8, by its bytes.
  const raw = { bytes: Buffer.from('f\xff.png', 'latin1').toString('base64'), text: 'f�.png' };
  assert.equal(M.viewerSet([entry('a.png'), entry({ ...raw })], M.itemKey(entry(raw))).start, 1);
});

test('the file index\'s status line: its first build, live updates paused, an error; otherwise nothing', async () => {
  const M = await load();
  assert.equal(M.indexLine(null), null);
  assert.equal(M.indexLine({ on: false, state: 'off' }), null);
  assert.match(M.indexLine({ on: true, state: 'scanning', pass: { seen: 1234 } }).text, /^Indexing… 1[,.]?234$/);
  assert.equal(M.indexLine({ on: true, state: 'scanning', stats: { files: 9 }, watch: { mode: 'live' } }), null, 'a later pass is quiet');
  assert.equal(M.indexLine({ on: true, state: 'ready', stats: {}, watch: { mode: 'live' } }), null);
  const paused = M.indexLine({ on: true, state: 'ready', stats: {}, watch: { mode: 'timer', reason: 'too-many-folders' } });
  assert.equal(paused.text, 'Index: live updates paused');
  assert.match(paused.title, /more folders than Atmos may watch/);
  assert.match(M.indexLine({ on: true, state: 'ready', stats: {}, watch: { mode: 'timer', reason: 'no-watches-left' } }).title, /no file watches left/);
  assert.equal(M.indexLine({ on: true, state: 'error' }).text, 'Index stopped');
});

test('a list from the index with rows left out by the main process says how many, never which', async () => {
  const M = await load();
  assert.equal(M.indexListNote({ shown: 412, dropped: 0 }), null);
  assert.equal(M.indexListNote({ shown: 412, dropped: 6 }), '412 shown of 418');
  assert.match(M.indexListNote({ shown: 1200, dropped: 34 }), /^1[,.]?200 shown of 1[,.]?234$/);
});

test('a fast search\'s marks: parts of the name as text, only where the ranges fit it', async () => {
  const M = await load();
  assert.deepEqual(M.highlightParts('report-2026.pdf', [[0, 3], [7, 11]]), [
    { text: 'rep', match: true }, { text: 'ort-', match: false }, { text: '2026', match: true }, { text: '.pdf', match: false },
  ]);
  assert.deepEqual(M.highlightParts('<b>x</b>', [[0, 3]]), [{ text: '<b>', match: true }, { text: 'x</b>', match: false }], 'markup stays text');
  assert.deepEqual(M.highlightParts('abc', [[2, 9]]), [{ text: 'abc', match: false }], 'a range past the name: none marked');
  assert.deepEqual(M.highlightParts('a[U+202E]b', [[0, 1]], 'a‮b'), [{ text: 'a[U+202E]b', match: false }], 'shown otherwise than its text: none marked');
  assert.deepEqual(M.highlightParts('abc', [[1, 2], [0, 1]]), [{ text: 'abc', match: false }], 'out of order: none marked');
});

test('box selection: the rows a box touches, from the numbers alone (rows 30 tall from 4 down)', async () => {
  const M = await load();
  const list = { row: 30, offset: 4, count: 10 };
  assert.deepEqual(M.rowsInBox(10, 70, list), [0, 2], 'row 0 to row 2 (its top at 64)');
  assert.deepEqual(M.rowsInBox(70, 10, list), [0, 2], 'drawn upwards: the same rows');
  assert.deepEqual(M.rowsInBox(64, 64, list), [2, 2], 'a point on a row’s top edge: that row');
  assert.deepEqual(M.rowsInBox(40, 64, list), [1, 1], 'a row touched only at its top edge isn’t in');
  assert.deepEqual(M.rowsInBox(0, 2, list), null, 'above the first row: none');
  assert.deepEqual(M.rowsInBox(0, 5, list), [0, 0]);
  assert.deepEqual(M.rowsInBox(400, 500, list), null, 'below the last row (its foot at 304): none');
  assert.deepEqual(M.rowsInBox(500, 250, list), [8, 9], 'from the space below up into the rows: to the last row');
  assert.deepEqual(M.rowsInBox(-50, 5000, list), [0, 9], 'past both ends: all of them');
  assert.deepEqual(M.rowsInBox(3000004, 3000005, { row: 30, offset: 4, count: 200000 }), [100000, 100000], 'a row far down a long folder (never drawn)');
  assert.equal(M.rowsInBox(10, 70, { ...list, count: 0 }), null, 'an empty folder');
});

test('box selection: a plain box replaces the selection, Ctrl turns over what it touches, Shift adds', async () => {
  const M = await load();
  assert.equal(M.boxMode({}), 'replace');
  assert.equal(M.boxMode({ ctrl: true }), 'toggle');
  assert.equal(M.boxMode({ shift: true }), 'add');
  assert.equal(M.boxMode({ ctrl: true, shift: true }), 'add');
  const base = new Set(['a', 'b']);
  assert.deepEqual([...M.boxSelection(base, ['b', 'c'], 'replace')].sort(), ['b', 'c']);
  assert.deepEqual([...M.boxSelection(base, ['b', 'c'], 'add')].sort(), ['a', 'b', 'c']);
  assert.deepEqual([...M.boxSelection(base, ['b', 'c'], 'toggle')].sort(), ['a', 'c']);
  assert.deepEqual([...M.boxSelection(base, [], 'replace')], [], 'a box over nothing: nothing chosen');
  assert.deepEqual([...M.boxSelection(base, [], 'toggle')].sort(), ['a', 'b'], 'Ctrl, over nothing: as it was');
  assert.deepEqual([...base].sort(), ['a', 'b'], 'the selection held at the start is left as it was');
});

test('a new text file\'s name: not one taken (case aside)', async () => {
  const M = await load();
  assert.equal(M.newFileName([]), 'New file.txt');
  assert.equal(M.newFileName(['new file.TXT', 'New file (2).txt']), 'New file (3).txt');
});

test('Places in your order: one it doesn\'t have yet goes last, above the Trash if that\'s last', async () => {
  const M = await load();
  const rows = ['home', 'downloads', 'a', 'b', 'trash'].map(key => ({ key }));
  const keys = order => M.inOrder(rows, order).map(row => row.key).join(' ');
  assert.equal(keys([]), 'home downloads a b trash', 'nothing moved yet');
  assert.equal(keys(['b', 'home', 'downloads', 'a', 'trash']), 'b home downloads a trash');
  assert.equal(keys(['downloads', 'a', 'home', 'trash']), 'downloads a home b trash', 'b is new');
  assert.equal(keys(['trash', 'gone', 'a', 'home', 'downloads']), 'trash a home downloads b', 'one no longer there passed over');
  assert.equal(M.inOrder([...rows, { ...rows[2] }], ['a', 'home']).length, 6, 'never one lost');
});
