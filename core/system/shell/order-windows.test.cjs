'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { planSettled, parseWindows, createOrder } = require('./order-windows.cjs');

const DESK = { area: { x: 0, y: 0, width: 3072, height: 1674 }, gap: 32, step: 64, fine: 4 };
const win = (n, x, y, width, height, more = {}) => ({ address: `0xa${n}`, x, y, width, height, playing: false, ...more });
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
function sound(plan, desk) {
  const shown = plan.places.slice(0, plan.places.length - plan.aside);
  for (const place of shown) {
    assert.ok(place.x >= 32 && place.y >= 32 && place.x + place.width <= 3072 - 32 && place.y + place.height <= 1674 - 32, `on the screen: ${JSON.stringify(place)}`);
    assert.ok([place.x, place.y, place.width, place.height].every(Number.isInteger));
  }
  for (const place of plan.places.slice(shown.length)) assert.ok(place.x >= 3072, 'beside the screen');
  plan.places.forEach((a, i) => plan.places.slice(i + 1).forEach(b => assert.ok(!overlap(a, b), `${a.address} over ${b.address}`)));
  assert.deepEqual(plan.places.map(p => p.address).sort(), desk.windows.map(w => w.address).sort(), 'every window once');
}
// The same mess every run.
function random(seed) { let value = seed; return (low, high) => { value = (value * 48271) % 2147483647; return Math.round(low + (high - low) * value / 2147483647); }; }

test('any mess of one to eight windows: none over another, all on the screen or beside it, and ordered once is ordered', () => {
  for (let seed = 1; seed <= 24; seed += 1) {
    const r = random(seed * 7919), count = 1 + (seed % 8);
    const windows = Array.from({ length: count }, (_, n) => win(n, r(-800, 3000), r(-300, 1500), r(300, 3000), r(200, 1640)));
    const desk = { ...DESK, windows }, plan = planSettled(desk);
    sound(plan, desk);
    const again = planSettled({ ...desk, windows: windows.map(w => ({ ...w, ...plan.places.find(p => p.address === w.address) })) });
    assert.ok(again.settled, `seed ${seed}: ordered again, nothing moves`);
  }
});

test('a window\u2019s shape says what it wants: the wide one stays wide, the narrow one narrow, each on its side', () => {
  const desk = { ...DESK, windows: [win(1, 900, 200, 1900, 1200), win(2, 100, 100, 900, 1300)] };
  const [wide, narrow] = planSettled(desk).places;
  assert.ok(wide.width > narrow.width * 1.7 && narrow.x < wide.x);
  assert.equal(narrow.y, wide.y);
  assert.equal(wide.x - narrow.x - narrow.width, 32, 'one gap between');
});

test('two alike on a wide screen: side by side, not stacked', () => {
  const [one, two] = planSettled({ ...DESK, windows: [win(1, 300, 200, 1400, 900), win(2, 800, 400, 1100, 700)] }).places;
  assert.equal(one.y, two.y);
});

test('a browser with two smaller ones has a side to itself, not a strip under them', () => {
  const at = ([address, x, y, width, height]) => ({ address, x, y, width, height, playing: false });
  const windows = [['monitor', 1805, 301, 974, 1190], ['terminal', 1165, 1, 622, 800], ['browser', 9, 721, 1826, 954]].map(at);
  const { places } = planSettled({ area: { x: 0, y: 0, width: 3072, height: 1674 }, gap: 16, step: 32, fine: 16, windows });
  const browser = places.find(place => place.address === 'browser');
  assert.ok(browser.height > 1600 && browser.width >= 1826, JSON.stringify(browser));
});

test('three take the screen\u2019s full height', () => {
  const { places } = planSettled({ ...DESK, windows: [win(1, 100, 100, 1000, 900), win(2, 700, 200, 900, 900), win(3, 1500, 100, 1000, 950)] });
  assert.equal(Math.max(...places.map(p => p.y + p.height)) - Math.min(...places.map(p => p.y)), 1608);
});

test('all stay on the screen while there\u2019s room to use them, however large they were; on a small one, one waits beside', () => {
  const large = [win(1, 0, 0, 864, 1676), win(2, 864, 0, 2208, 1676), win(3, 864, 0, 2208, 1676)];
  const plan = planSettled({ ...DESK, windows: large });
  assert.equal(plan.aside, 0);
  sound(plan, { windows: large });
  assert.equal(planSettled({ ...DESK, windows: [1, 2, 3, 4, 5].map(n => win(n, 0, 0, 3072, 1674)) }).aside, 0);
  assert.equal(planSettled({ ...DESK, area: { x: 0, y: 0, width: 1366, height: 714 }, windows: [1, 2, 3].map(n => win(n, 0, 0, 1366, 714)) }).aside, 1);
});

test('one that takes no less than it has is given that', () => {
  const windows = [win(1, 0, 0, 1500, 1000), win(2, 200, 0, 1500, 1000), win(3, 400, 0, 1500, 1000)];
  const plan = planSettled({ ...DESK, windows }, new Map([['0xa2', { width: 1480, height: 980 }]]));
  sound(plan, { windows });
  const place = plan.places.find(p => p.address === '0xa2');
  assert.ok(place.width >= 1480 && place.height >= 980);
});

test('hyprland.lua\u2019s line read; anything else is nothing', () => {
  const desk = parseWindows('error: atmos-order 0 0 3072 1674 32 64 4;0xa1 -10 20 800 600 1;0xa2 0 0 1 2 0');
  assert.deepEqual(desk.windows[0], { address: '0xa1', x: -10, y: 20, width: 800, height: 600, playing: true });
  assert.equal(desk.windows.length, 2);
  for (const other of ['ok', '', 'atmos-order none', 'atmos-order zoomed', undefined]) assert.equal(parseWindows(other), null);
});

test('an app that took more than it was given: ordered once more round it, and undo still goes back to the start', async () => {
  const windows = new Map([['0xa1', [0, 0, 1700, 900]], ['0xa2', [200, 100, 1700, 900]], ['0xa3', [400, 200, 1700, 900]]]), goes = [];
  const order = createOrder({ wait: async () => {}, hyprEval: async lua => {
    if (lua.includes('atmosOrder.windows')) return ['atmos-order 0 0 3072 1674 32 64 4', ...[...windows].map(([address, rect]) => `${address} ${rect.join(' ')} 0`)].join(';');
    goes.push(lua);
    for (const [, address, ...rect] of lua.matchAll(/'(0x\w+)', (-?\d+), (-?\d+), (\d+), (\d+)/g)) windows.set(address, rect.map(Number).map((value, side) => (address === '0xa1' && side === 2 ? Math.max(value, 1660) : value)));
    return 'ok';
  } });
  assert.equal((await order.order()).ok, true);
  const all = [...windows].map(([address, [x, y, width, height]]) => ({ address, x, y, width, height }));
  sound({ places: all, aside: 0 }, { windows: all });
  assert.equal(goes.length, 2);
  assert.match(goes[1], /, true\) end$/);
});

test('order, then undo: what Hyprland is told, and what\u2019s said', async () => {
  const told = [], line = 'atmos-order 0 0 3072 1674 32 64 4;0xa1 0 0 1500 900 0;0xa2 200 100 1500 900 0';
  let zoomed = true;
  const order = createOrder({ wait: async () => {}, hyprEval: async lua => {
    told.push(lua);
    if (lua.includes('atmosOrder.windows')) { if (zoomed) { zoomed = false; return 'atmos-order zoomed'; } return line; }
    return lua.includes('undo') ? 'atmos-order back' : 'ok';
  } });
  const [first, second] = await Promise.all([order.order(), order.order()]);
  assert.deepEqual([first.ok, second.ok], [true, false], 'one at a time');
  const goes = told.filter(lua => lua.includes('atmosOrder.go'));
  assert.match(goes[0], /\{ '0xa1', \d+, \d+, \d+, \d+ \}.*, false\) end$/);
  assert.equal((await order.undo()).text, 'Windows back where they were.');
  // Super+S: ordered, and once they are, back.
  let rects = { '0xa1': [0, 0, 1500, 900], '0xa2': [200, 100, 1500, 900] };
  const said = [];
  const key = createOrder({ wait: async () => {}, hyprEval: async lua => {
    if (lua.includes('atmosOrder.windows')) return ['atmos-order 0 0 3072 1674 32 64 4', ...Object.entries(rects).map(([address, rect]) => `${address} ${rect.join(' ')} 0`)].join(';');
    if (lua.includes('undo')) { said.push('undo'); return 'atmos-order back'; }
    if (lua.includes('atmosOrder.keep(')) { said.push('keep'); return 'ok'; }
    said.push('go');
    for (const [, address, ...rect] of lua.matchAll(/'(0x\w+)', (\d+), (\d+), (\d+), (\d+)/g)) rects[address] = rect.map(Number);
    return 'ok';
  } });
  await key.toggle();
  await key.toggle();
  assert.deepEqual(said, ['go', 'keep', 'undo']);
  const old = createOrder({ wait: async () => {}, hyprEval: async () => 'ok' });
  assert.match((await old.order()).text, /next time you log in/, 'an older hyprland.lua still running');
  assert.equal((await old.undo()).ok, false);
});
