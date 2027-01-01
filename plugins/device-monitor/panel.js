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
.columns, tr, h2 { display: grid; grid-template-columns: minmax(0, 1fr) 76px 76px 108px 108px 122px; }
.no-gpu :is([data-sort="gpu"], td:nth-child(3), h2 .gpu) { display: none; }
.no-gpu :is(.columns, tr, h2) { grid-template-columns: minmax(0, 1fr) 76px 108px 108px 122px; }
.columns { flex: none; border-bottom: 1px solid rgba(var(--ink-rgb), .1); }
.columns button { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; padding: 8px 14px 10px 0; border: 0; background: none; font: inherit; color: inherit; white-space: nowrap; cursor: pointer; }
.columns button:last-child, td:last-child { padding-right: 28px; }
.columns span { font-size: 11px; color: rgba(var(--ink-rgb), .5); }
.columns strong { font-size: 16px; font-weight: 650; }
.columns strong.hot { color: var(--color-negative); }
.find { display: flex; align-items: center; min-width: 0; cursor: text; padding: 8px 14px 10px 28px; }
.find input { width: 100%; padding: 0; border: 0; outline: 0; background: none; font: inherit; font-size: 16px; font-weight: 650; color: inherit; }
.find input::placeholder { color: inherit; opacity: 1; }
.nothing { padding: 14px 28px; color: rgba(var(--ink-rgb), .5); }
.columns button:hover span, .columns [aria-pressed="true"] span { color: rgb(var(--ink-rgb)); }
.columns [aria-pressed="true"] span::after { content: ' \\2193'; }
.columns [aria-pressed="true"].up span::after { content: ' \\2191'; }
.list { flex: 1; min-height: 0; overflow: auto; }
h2 { align-items: baseline; margin: 0; padding: 14px 0 7px 28px; font-size: 13px; font-weight: 600; white-space: nowrap; }
/* A part's own totals, in their columns. */
h2 i { font-style: normal; }
h2 .total { padding-right: 14px; text-align: right; font-size: 12px; font-weight: 500; color: rgba(var(--ink-rgb), .5); }
h2 .total:last-child { padding-right: 28px; }
table, tbody { display: block; }
tr { height: 28px; align-items: stretch; line-height: 28px; }
td { padding: 0; white-space: nowrap; }
/* Each number's own shade: the more of it used, the brighter. */
.num { padding-right: 14px; text-align: right; background: rgba(var(--ink-rgb), calc(.03 + var(--heat, 0) * .25)); transition: --heat .4s ease-out; }
tr.gone { opacity: .35; }
tr.gone .end { display: none; }
tr:nth-child(even) { background-color: rgba(var(--ink-rgb), .025); }
tr:hover { background-color: rgba(var(--ink-rgb), .06); }
/* An app's row, held down, fills up, and ends it. */
tr.app { --red: color-mix(in srgb, var(--color-negative) 30%, transparent); background-image: linear-gradient(var(--red), var(--red)); background-repeat: no-repeat; background-size: var(--held, 0%) 100%; user-select: none; touch-action: none; }
.icon { display: inline-block; width: 16px; height: 16px; margin-right: 10px; vertical-align: -3.5px; background: center / contain no-repeat; }
.icon.mono { background: rgba(var(--ink-rgb), .75); mask: center / contain no-repeat; }
td.name { padding: 0 14px 0 28px; overflow: hidden; text-overflow: ellipsis; }
/* Narrow, the numbers sit closer, so the names stay whole. */
@media (max-width: 760px) {
  .columns, tr, h2 { grid-template-columns: minmax(0, 1fr) 50px 50px 86px 86px 96px; }
  .no-gpu :is(.columns, tr, h2) { grid-template-columns: minmax(0, 1fr) 50px 86px 86px 96px; }
  td.name { padding-right: 4px; }
  .columns strong { font-size: 14px; line-height: 21px; }
  .columns button:not(:last-child), h2 .total:not(:last-child), .num:not(:last-child) { padding-right: 10px; }
}
/* Narrower still, the numbers go before the names do: the disk and the network, then the graphics card. */
@media (max-width: 620px) { h2 i { display: none; } }
@media (max-width: 560px) {
  :is([data-sort="disk"], [data-sort="net"], td.disk, td.net, h2 .disk, h2 .net) { display: none; }
  .columns, tr, h2 { grid-template-columns: minmax(0, 1fr) 50px 50px 96px; }
  .no-gpu :is(.columns, tr, h2) { grid-template-columns: minmax(0, 1fr) 50px 96px; }
}
@media (max-width: 430px) {
  :is([data-sort="gpu"], td.gpu, h2 .gpu) { display: none; }
  :is(.columns, tr, h2), .no-gpu :is(.columns, tr, h2) { grid-template-columns: minmax(0, 1fr) 50px 96px; }
}
tr.temporary { cursor: pointer; }
.end { margin-left: 12px; padding: 0; border: 0; outline: 0; background: none; font: inherit; font-size: 11px; color: var(--color-negative); opacity: 0; cursor: inherit; }
tr.app:hover .end, .end:focus-visible, tr.asked .end { opacity: 1; }
tr.app:not(:hover, :focus-within, .asked) .end { width: 0; margin: 0; overflow: hidden; } /* out of sight, it takes no room from the name */
tr.asked .name { color: rgba(var(--ink-rgb), .5); }
@property --held { syntax: '<percentage>'; inherits: false; initial-value: 0%; }
@property --heat { syntax: '<number>'; inherits: false; initial-value: 0; }
.name small { margin-left: 8px; font-size: 11px; color: rgba(var(--ink-rgb), .45); }
`,
}));

// Each column's total is its heading, and a click on it puts the list in its order; over the names, what to search for.
const COLUMNS = [['cpu', 'CPU'], ['gpu', 'GPU'], ['disk', 'Disk'], ['net', 'Network'], ['pss', 'Memory']];
// Then the list, in three parts: yours, what runs behind them, and the desktop itself.
const PARTS = [['apps', 'Apps'], ['background', 'Background<i> processes</i>'], ['atmos', 'Atmos<i> processes</i>']];
const partOf = group => (group === 'app' || group === 'extension' ? 'apps' : group === 'atmos' ? 'atmos' : 'background');
document.body.innerHTML = `
<main data-atmos-glass="panel">
  <section class="processes">
    <div class="columns" id="columns">
      <label class="find"><input id="find" type="text" aria-label="Search" placeholder="All" spellcheck="false" autocomplete="off"></label>${COLUMNS.map(([key, label]) => `
      <button type="button" data-sort="${key}"><strong id="${key}-big">–</strong><span>${label}</span></button>`).join('')}
    </div>
    <div class="list" id="list">${PARTS.map(([key, label]) => `
      <section id="part-${key}" hidden><h2><span>${label} <span class="count"></span></span>${COLUMNS.map(([name]) => `<span class="total ${name}"></span>`).join('')}</h2><table><tbody></tbody></table></section>`).join('')}<div class="nothing" id="nothing" hidden></div></div>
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
// The brightest is the biggest of its column, but never for less than this: 1% of the processor isn't a lot.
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

/** What goes to or from the drive or the network: next to none says nothing. */
function rate(cell, bytes) {
  put(cell, bytes >= 1024 ? formatRate(bytes) : '');
}

function cells(tr, count) {
  return Array.from({ length: count }, () => tr.appendChild(document.createElement('td')));
}

const svg = inner => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`)}`;
const WINDOW = svg('<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 9.5h17"/>');
const GEAR = svg('<path d="M12 3.2l7.6 4.4v8.8L12 20.8l-7.6-4.4V7.6z"/><circle cx="12" cy="12" r="3"/>');
const MARK = new URL('./atmos.png', import.meta.url).href;

/** The picture beside a name: an app's or a plugin's own, once it's read; till then, and for the rest, what kind of thing it is. */
function drawIcon(element, proc) {
  const draw = ({ src, mono }) => {
    element.classList.toggle('mono', mono);
    element.style.maskImage = mono ? `url("${src}")` : '';
    element.style.backgroundImage = mono ? '' : `url("${src}")`;
  };
  const part = partOf(proc.group);
  draw({ src: part === 'apps' ? WINDOW : part === 'atmos' ? MARK : GEAR, mono: true });
  if (part === 'apps') atmos.invoke(target, 'icon', { group: proc.group, name: proc.name, program: proc.program, pid: proc.pid }).then(icon => { if (icon) draw(icon); }, () => {});
}

/** One row's elements; an app's with its End. */
function makeRow(proc) {
  const tr = document.createElement('tr');
  const [name, cpu, gpu, disk, net, memory] = cells(tr, 6);
  name.className = 'name'; for (const [cell, key] of [[cpu, 'cpu'], [gpu, 'gpu'], [disk, 'disk'], [net, 'net'], [memory, 'pss']]) cell.className = `num ${key}`;
  const icon = name.appendChild(document.createElement('i'));
  icon.className = 'icon';
  drawIcon(icon, proc);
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
  return { tr, group: proc.group, part: partOf(proc.group), cpu, gpu, disk, net, pss: memory, label, count, amount, end };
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
  const most = Object.fromEntries(COLUMNS.map(([key]) => [key, Math.max(FULL[key], ...list.map(proc => proc[key]))]));
  const drawn = list.map(proc => {
    // A plugin just opened is Atmos's until Atmos has named it: then a row of its own.
    if (rows.has(proc.id) && rows.get(proc.id).group !== proc.group) { rows.get(proc.id).tr.remove(); rows.delete(proc.id); }
    if (!rows.has(proc.id)) rows.set(proc.id, makeRow(proc));
    const row = rows.get(proc.id);
    row.tr.classList.remove('gone');
    for (const [key] of COLUMNS) row[key].style.setProperty('--heat', Math.sqrt(proc[key] / most[key]).toFixed(2)); // its root: small ones still tell apart
    put(row.label, proc.name);
    share(row.cpu, proc.cpu); share(row.gpu, proc.gpu);
    rate(row.disk, proc.disk); rate(row.net, proc.net);
    put(row.amount, formatBytes(proc.pss));
    sayEnd(proc.id);
    put(row.count, row.why || [proc.id === TEMPORARY ? WHOSE[TEMPORARY] : '', proc.count > 1 ? `(${proc.count})` : ''].filter(Boolean).join(' '));
    return row;
  });
  for (const [part] of PARTS) {
    const section = $(`part-${part}`), body = section.querySelector('tbody'), mine = drawn.filter(row => row.part === part).map(row => row.tr);
    const standing = sorts ? [] : [...body.children], stood = new Set(standing);
    const order = sorts ? mine : [...standing, ...mine.filter(tr => !stood.has(tr))];
    // Moved only where it isn't already: a row under the pointer keeps its hover and its hold.
    order.forEach((tr, index) => { if (body.children[index] !== tr) body.insertBefore(tr, body.children[index] || null); });
    section.hidden = !order.length;
    put(section.querySelector('.count'), `(${mine.length})`);
    const total = key => list.reduce((sum, proc) => sum + (partOf(proc.group) === part ? proc[key] : 0), 0);
    const cell = key => section.querySelector(`.total.${key}`);
    for (const key of ['cpu', 'gpu']) share(cell(key), total(key));
    for (const key of ['disk', 'net']) rate(cell(key), total(key));
    put(cell('pss'), formatBytes(total('pss')));
  }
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
  $('columns').style.paddingRight = `${list.offsetWidth - list.clientWidth}px`; // in line with the list's, whose scrollbar takes some room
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
    if (!last) { $('nothing').hidden = false; put($('nothing'), error?.message || 'Nothing could be read'); }
  } finally { reading = false; }
}
atmos.lifecycle.setInterval(read, EVERY_MS);
void read();
