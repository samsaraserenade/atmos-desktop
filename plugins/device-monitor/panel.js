import atmos from 'atmos-sdk';

const target = `plugin:${atmos.extension.id}`;
const EVERY_MS = 1000;
const HOLD_MS = 700;    // a little longer than Ctrl+Alt+Delete's: a whole row is easier to press by mistake
const SORT_MS = 2900;   // every third reading
const FORCE_MS = 4000;  // asked to end and still here after this: it can be forced

document.head.append(Object.assign(document.createElement('style'), {
  textContent: `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
html, body { height: 100%; }
body { margin: 0; outline: 0; background: transparent; color: rgb(var(--ink-rgb)); font-family: var(--app-font-family); font-size: 12px; }
main { height: 100%; display: flex; flex-direction: column; font-variant-numeric: tabular-nums; }
.processes { flex: 1; min-height: 0; padding-top: 8px; display: flex; flex-direction: column; }
/* The window's floor. Where they don't all fit, the last ones wrap out of sight. */
.pc { flex: none; display: flex; flex-wrap: wrap; justify-content: space-between; column-gap: 16px; height: 29px; margin: 0; padding: 0 28px; overflow: hidden; border-top: 1px solid rgba(var(--ink-rgb), .1); background: rgba(var(--ink-rgb), .03); font-size: 11px; line-height: 28px; white-space: nowrap; user-select: text; }
.pc div { display: flex; gap: 6px; }
.pc dt { color: rgba(var(--ink-rgb), .4); }
.pc .plain dt { display: none; }
.pc dd { margin: 0; color: rgba(var(--ink-rgb), .7); }
.columns, tr { display: grid; grid-template-columns: minmax(0, 1fr) 72px 72px 104px 104px 104px; column-gap: 12px; padding: 0 28px; }
.no-gpu :is([data-sort="gpu"], td:nth-child(3)) { display: none; }
.no-gpu :is(.columns, tr) { grid-template-columns: minmax(0, 1fr) 72px 104px 104px 104px; }
.columns { flex: none; border-bottom: 1px solid rgba(var(--ink-rgb), .1); }
.columns button { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; padding: 8px 0 12px; border: 0; background: none; font: inherit; color: inherit; white-space: nowrap; cursor: pointer; }
.columns span { font-size: 11px; color: rgba(var(--ink-rgb), .5); }
.columns strong { font-size: 16px; font-weight: 650; }
.columns button:not(:hover, [aria-pressed="true"]) strong { opacity: .45; }
.columns strong.hot { color: var(--color-negative); }
.find { display: flex; flex-direction: column; gap: 4px; min-width: 0; padding: 8px 0 12px; }
.find input { width: 100%; padding: 0; border: 0; outline: 0; background: none; font: inherit; font-size: 16px; font-weight: 650; color: inherit; }
.find input::placeholder { color: inherit; opacity: 1; }
.nothing { padding: 14px 28px; color: rgba(var(--ink-rgb), .5); }
.columns button:hover span, .columns [aria-pressed="true"] span { color: rgb(var(--ink-rgb)); }
.columns [aria-pressed="true"] span::after { content: ' \\2193'; }
.columns [aria-pressed="true"].up span::after { content: ' \\2191'; }
.list { flex: 1; min-height: 0; overflow: auto; }
table, tbody { display: block; }
tr { height: 30px; align-items: center; }
td { padding: 0; white-space: nowrap; }
.num { text-align: right; }
tr.gone { opacity: .35; }
tr.gone .end { display: none; }
tr:nth-child(even) { background-color: rgba(var(--ink-rgb), .025); }
tr:hover { background-color: rgba(var(--ink-rgb), .06); }
/* Behind each row, how much of what's picked it uses; over that an app's, held down, fills up, and ends it. */
tr { --red: color-mix(in srgb, var(--color-negative) 30%, transparent); --bar: rgba(var(--ink-rgb), .09); background-image: linear-gradient(var(--red), var(--red)), linear-gradient(var(--bar), var(--bar)); background-repeat: no-repeat; background-size: var(--held, 0%) 100%, var(--share, 0%) 100%; transition: --share .4s ease-out; }
tr.app { user-select: none; touch-action: none; }
/* Only the number picked, and all five for the row under the pointer. */
.list[data-show="cpu"] tr:not(:hover) td.num:not(.cpu), .list[data-show="gpu"] tr:not(:hover) td.num:not(.gpu), .list[data-show="disk"] tr:not(:hover) td.num:not(.disk), .list[data-show="net"] tr:not(:hover) td.num:not(.net), .list[data-show="pss"] tr:not(:hover) td.num:not(.pss) { visibility: hidden; }
td.name { overflow: hidden; text-overflow: ellipsis; }
tr.temporary { cursor: pointer; }
.end { margin-left: 12px; padding: 0; border: 0; outline: 0; background: none; font: inherit; font-size: 11px; color: var(--color-negative); opacity: 0; cursor: inherit; }
tr.app:hover .end, .end:focus-visible, tr.asked .end { opacity: 1; }
tr.asked .name { color: rgba(var(--ink-rgb), .5); }
@property --held { syntax: '<percentage>'; inherits: false; initial-value: 0%; }
@property --share { syntax: '<percentage>'; inherits: false; initial-value: 0%; }
.name small { margin-left: 8px; font-size: 11px; color: rgba(var(--ink-rgb), .45); }
`,
}));

// Each column's total is its heading, and a click on it puts the list in its order; over the names, what to search for.
const COLUMNS = [['cpu', 'CPU'], ['gpu', 'GPU'], ['disk', 'Disk'], ['net', 'Network'], ['pss', 'Memory']];
document.body.innerHTML = `
<main data-atmos-glass="panel">
  <section class="processes">
    <div class="columns" id="columns">
      <label class="find"><span>Search</span><input id="find" type="text" placeholder="All" spellcheck="false" autocomplete="off"></label>${COLUMNS.map(([key, label]) => `
      <button type="button" data-sort="${key}"><span>${label}</span><strong id="${key}-big">–</strong></button>`).join('')}
    </div>
    <div class="list" id="list"><table><tbody id="proc-body"></tbody></table><div class="nothing" id="nothing" hidden></div></div>
  </section>
  <dl class="pc" id="pc" aria-label="This PC"></dl>
</main>`;

const $ = id => document.getElementById(id);
/** 1 GB is 1024 MB, as Files and Settings say it. */
function formatBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(0)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KB`;
  return `${Math.round(value)} B`;
}

function formatRate(bytes) {
  return `${formatBytes(bytes)}/s`;
}

function say(id, big, hot = false) {
  $(`${id}-big`).textContent = big;
  $(`${id}-big`).classList.toggle('hot', hot);
}

const HOT = 90;
let procSort = { key: 'pss', dir: 'desc' };

const rows = new Map();      // a row's id → { tr, pid, name, count, memory, end }
const TEMPORARY = 'temporary';
const WHOSE = { atmos: 'Atmos', extension: 'Plugin', [TEMPORARY]: '/tmp' }; // said beside a name; an app's is its own
const asked = new Map();     // an app asked to end → { at, said }
let over = false;            // the pointer on the list: nothing in it moves about
let sortedAt = 0;            // when it was last put in order
// The longest bar is the biggest of them, but never for less than this: 1% of the processor isn't a full one.
const FULL = { cpu: 10, gpu: 10, disk: 1024 ** 2, net: 1024 ** 2, pss: 100 * 1024 ** 2 };
let searched = false;        // what's searched for has just changed: the list is made again, pointer or not

/** What's typed in the search box, found in a row's name or whose it is ("atmos": all of Atmos's; "plugin": every plugin). */
const sought = () => $('find').value.trim().toLowerCase();
const found = (proc, words) => `${proc.name} ${WHOSE[proc.group] || ''}`.toLowerCase().includes(words);
/** Every row: the processes, and the files kept in memory until you restart, which no app has. */
const everything = ({ processes, temporary }) => (temporary ? [...processes, { id: TEMPORARY, name: 'Temporary files', group: TEMPORARY, count: 1, cpu: 0, gpu: 0, disk: 0, net: 0, pss: temporary }] : [...processes]);

const put = (element, text) => { if (element.textContent !== text) element.textContent = text; };

/** A share of the processor or the card: none at all says nothing. */
function share(cell, percent) {
  put(cell, percent < 0.5 ? '' : `${Math.round(percent)}%`);
}

function cells(tr, count) {
  return Array.from({ length: count }, () => tr.appendChild(document.createElement('td')));
}

/** One row's elements; an app's with its End. */
function makeRow(proc) {
  const tr = document.createElement('tr');
  const [name, cpu, gpu, disk, net, memory] = cells(tr, 6);
  name.className = 'name'; for (const [cell, key] of [[cpu, 'cpu'], [gpu, 'gpu'], [disk, 'disk'], [net, 'net'], [memory, 'pss']]) cell.className = `num ${key}`;
  const label = name.appendChild(document.createElement('span'));
  const count = name.appendChild(document.createElement('small'));
  const amount = memory.appendChild(document.createElement('span'));
  let end = null;
  if (proc.id === TEMPORARY) {
    tr.className = TEMPORARY;
    tr.addEventListener('click', () => { void atmos.invoke(target, 'open-temporary').catch(() => {}); });
  }
  if (proc.group === 'app') {
    tr.className = 'app';
    end = name.appendChild(document.createElement('button'));
    end.className = 'end';
    end.type = 'button';
    holdToEnd(tr, end, proc.id);
  }
  return { tr, cpu, gpu, disk, net, label, count, amount, end };
}

/** Its row held anywhere for HOLD_MS (or its button, by the keyboard), an app ends; let go before, nothing. */
function holdToEnd(tr, button, id) {
  let filling = null;
  const start = () => {
    if (filling || button.disabled) return;
    filling = tr.animate({ '--held': ['0%', '100%'] }, { duration: HOLD_MS });
    filling.onfinish = () => { filling = null; void end(id); };
  };
  const stop = () => { filling?.cancel(); filling = null; };
  tr.addEventListener('pointerdown', event => { if (event.button === 0) start(); });
  for (const name of ['pointerup', 'pointerleave', 'pointercancel']) tr.addEventListener(name, stop);
  button.addEventListener('blur', stop);
  button.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); if (!event.repeat) start(); } });
  button.addEventListener('keyup', stop);
}

async function end(id) {
  const force = asked.has(id);
  asked.set(id, { at: Date.now(), force, why: '' });
  sayEnd(id);
  const answer = await atmos.invoke(target, 'end', id, force).catch(error => ({ ok: false, why: error.message }));
  if (!answer.ok) asked.set(id, { at: Date.now() - FORCE_MS, force, why: answer.why });
  sayEnd(id);
}

function sayEnd(id) {
  const row = rows.get(id);
  if (!row?.end) return;
  const state = asked.get(id);
  const waiting = !!state && Date.now() - state.at < FORCE_MS;
  row.tr.classList.toggle('asked', !!state);
  row.end.disabled = waiting;
  put(row.end, waiting ? 'Ending\u2026' : state ? 'Hold to force' : 'Hold to end');
  row.why = state?.why || '';
}

function renderProcesses(snapshot) {
  const body = $('proc-body');
  for (const button of document.querySelectorAll('[data-sort]')) {
    button.setAttribute('aria-pressed', String(button.dataset.sort === procSort.key));
    button.classList.toggle('up', procSort.dir === 'asc');
  }
  const all = everything(snapshot), words = sought();
  const list = all.filter(proc => found(proc, words));
  $('nothing').hidden = list.length > 0;
  put($('nothing'), list.length ? '' : `Nothing called \u201c${$('find').value.trim()}\u201d is running`);
  const dir = procSort.dir === 'asc' ? 1 : -1;
  list.sort((a, b) => (a[procSort.key] - b[procSort.key]) * dir || b.pss - a.pss);
  // The pointer on the list: no row moves, or you'd end the one that slid under it. What's gone keeps its place, faint,
  // and what's new comes last, until it leaves. Otherwise in order again every SORT_MS.
  const here = new Set(list.map(proc => proc.id)), running = new Set(all.map(proc => proc.id));
  const still = over && !searched;
  searched = false;
  for (const [id, row] of rows) {
    if (here.has(id)) continue;
    if (!running.has(id)) asked.delete(id);
    if (still) { row.tr.classList.add('gone'); if (row.end) row.end.disabled = true; } else { row.tr.remove(); rows.delete(id); }
  }
  const sorts = !still && Date.now() - sortedAt >= SORT_MS;
  if (sorts) sortedAt = Date.now();
  const most = Math.max(FULL[procSort.key], ...list.map(proc => proc[procSort.key]));
  $('list').dataset.show = procSort.key;
  const drawn = list.map(proc => {
    if (!rows.has(proc.id)) rows.set(proc.id, makeRow(proc));
    const row = rows.get(proc.id);
    row.tr.classList.remove('gone');
    row.tr.style.setProperty('--share', `${(proc[procSort.key] / most * 100).toFixed(1)}%`);
    put(row.label, proc.name);
    share(row.cpu, proc.cpu); share(row.gpu, proc.gpu);
    put(row.disk, proc.disk >= 1024 ? formatRate(proc.disk) : '');
    put(row.net, proc.net >= 1024 ? formatRate(proc.net) : '');
    put(row.amount, formatBytes(proc.pss));
    sayEnd(proc.id);
    put(row.count, row.why || [proc.name === WHOSE[proc.group] ? '' : WHOSE[proc.group], proc.count > 1 ? `\u00d7${proc.count}` : ''].filter(Boolean).join(' '));
    return row.tr;
  });
  const standing = sorts ? [] : [...body.children], stood = new Set(standing);
  const order = sorts ? drawn : [...standing, ...drawn.filter(tr => !stood.has(tr))];
  // Moved only where it isn't already: a row under the pointer keeps its hover and its hold.
  order.forEach((tr, index) => { if (body.children[index] !== tr) body.insertBefore(tr, body.children[index] || null); });
}

function render(snapshot) {
  if (!snapshot) return;
  // Searching, the totals are of what's found.
  const words = sought(), rows = words ? everything(snapshot).filter(proc => found(proc, words)) : null;
  const sum = what => rows.reduce((total, proc) => total + proc[what], 0);
  const { memory, disk } = snapshot, net = rows ? { rate: sum('net') } : snapshot.net;
  const cpu = rows ? { percent: sum('cpu') } : snapshot.cpu, gpu = snapshot.gpu && rows ? { utilPercent: sum('gpu') } : snapshot.gpu;
  say('cpu', `${Math.round(cpu.percent)}%`, cpu.percent >= HOT);
  // Only NVIDIA's says (nvidia-smi).
  document.querySelector('main').classList.toggle('no-gpu', !gpu);
  if (gpu) say('gpu', `${Math.round(gpu.utilPercent)}%`);
  say('disk', formatRate(rows ? sum('disk') : disk.readRate + disk.writeRate));
  say('net', formatRate(net.rate));
  say('pss', formatBytes(rows ? sum('pss') : memory.used), !rows && memory.percent >= HOT);
  renderProcesses(snapshot);
  const list = $('list');
  $('columns').style.paddingRight = `${28 + list.offsetWidth - list.clientWidth}px`; // in line with the list's, whose scrollbar takes some room
}

document.querySelectorAll('[data-sort]').forEach(header => {
  header.addEventListener('click', () => {
    const key = header.dataset.sort;
    procSort = procSort.key === key ? { key, dir: procSort.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' };
    sortedAt = 0;
    if (last) renderProcesses(last);
  });
});

const search = () => { searched = true; sortedAt = 0; if (last) render(last); };
$('find').addEventListener('input', search);
// Typing anywhere searches, from the moment it opens (the page takes the keyboard), as Ctrl+F does; Esc clears it.
document.body.tabIndex = -1;
document.body.focus({ preventScroll: true });
document.addEventListener('keydown', event => {
  const typed = event.key.length === 1 && event.key !== ' ' && !event.altKey && !event.metaKey;
  if (typed && (event.ctrlKey ? event.key.toLowerCase() === 'f' : event.target !== $('find'))) {
    event.preventDefault();
    $('find').focus();
    if (event.ctrlKey) $('find').select(); else { $('find').value += event.key; search(); }
  } else if (event.key === 'Escape' && $('find').value) { event.preventDefault(); $('find').value = ''; search(); }
});

$('list').addEventListener('pointerenter', () => { over = true; });
$('list').addEventListener('pointerleave', () => { over = false; if (last) renderProcesses(last); });

// This PC, under the list: what's in it.
// What's fitted, not what's left after the system's share: 30.5 GB reported is 32 GB.
const MEMORY_SIZES = [2, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024];
const fitted = bytes => { const size = bytes / 1024 ** 3; return `${MEMORY_SIZES.find(item => item >= size * 0.97) ?? Math.round(size)} GB`; };
const driveSize = bytes => (bytes >= 1024 ** 4 ? `${(bytes / 1024 ** 4).toFixed(1)} TB` : `${Math.round(bytes / 1024 ** 3)} GB`);
const onFor = seconds => { const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60); return days ? `${days} d ${hours} h` : hours ? `${hours} h ${minutes} min` : `${minutes} min`; };
const PLAIN = new Set(['Processor', 'Graphics', 'System']); // what it is says it all
async function showPc() {
  let rows;
  try {
    const pc = await atmos.invoke(target, 'about');
    rows = [
      ['Processor', pc.cpu],
      ['Graphics', pc.gpus.join(', ')],
      ['Memory', pc.memory && fitted(pc.memory)],
      ...pc.drives.map(drive => [drive.target === '/' ? 'Storage' : drive.label, `${driveSize(drive.free)} of ${driveSize(drive.size)} free`]),
      ['Atmos', pc.atmos], ['System', pc.system], ['Kernel', pc.kernel], ['On for', pc.uptime && onFor(pc.uptime)],
    ];
  } catch (error) { rows = [['Nothing could be read', error?.message || 'The reader stopped']]; }
  $('pc').replaceChildren(...rows.filter(([, value]) => value).map(([label, value]) => {
    const row = document.createElement('div');
    row.classList.toggle('plain', PLAIN.has(label));
    row.append(Object.assign(document.createElement('dt'), { textContent: label }), Object.assign(document.createElement('dd'), { textContent: value }));
    return row;
  }));
}
void showPc();
atmos.lifecycle.setInterval(() => { if (!document.hidden) void showPc(); }, 60000);

atmos.lifecycle.onCleanup(atmos.surface.trackGlass());

// Read while the window is here to show it, and never otherwise.
let last = null, reading = false;
async function read() {
  if (reading || document.hidden) return;
  reading = true;
  try {
    last = await atmos.invoke(target, 'snapshot');
    render(last);
  } catch (error) {
    if (!last) $('list').textContent = error?.message || 'Nothing could be read';
  } finally { reading = false; }
}
atmos.lifecycle.setInterval(read, EVERY_MS);
void read();
