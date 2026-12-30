'use strict';
// Order Windows in hyprland.lua (atmosOrder), in the model of Hyprland (scripts/e2e/hypr-model.lua): the windows read,
// glided where they're told, and put back as they were, maximised ones maximised. Needs lua.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { lua: hyprLua } = require('../../core/system/windows/hypr.cjs');
const { parseWindows, planSettled } = require('../../core/system/shell/order-windows.cjs');

const MODEL = path.join(__dirname, '..', '..', 'scripts', 'e2e', 'hypr-model.lua');
const CONFIG = path.join(__dirname, '..', 'hyprland.lua');
const options = { skip: spawnSync('lua', ['-v']).status !== 0 && 'no lua' };
function run(lines) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-order-'));
  const env = { ...process.env, HOME: home, XDG_STATE_HOME: path.join(home, 'state'), XDG_CONFIG_HOME: path.join(home, 'config') };
  const result = spawnSync('lua', [MODEL, CONFIG], { input: `${lines.join('\n')}\n`, encoding: 'utf8', env });
  fs.rmSync(home, { recursive: true, force: true });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split('\n');
}
const rect = answer => { const { at, size } = JSON.parse(answer); return [...at, ...size]; };
const SETUP = [
  'map 0xd1 100 0 0 3072 1728 1 1 atmos ATMOS',
  `eval ${hyprLua.registerAtmos('0xd1', 'desktop')}`,
  `eval ${hyprLua.workArea({ x: 0, y: 0, width: 3072, height: 1674 })}`,
  'map 0xa1 200 100 100 800 600 1 1 kitty Terminal',
  'map 0xa2 201 300 300 1500 900 1 1 firefox Web',
  'map 0xa3 202 300 300 400 300 1 2 kitty Other',
  'tick',
];
// Every timer run until there are none, each after the last.
const GLIDE = 'eval if not RUN then RUN = {} rawset(hl, "timer", function(fn) table.insert(RUN, fn) return {} end) end';
const SETTLE = 'eval local n = 0 while #RUN > 0 and n < 500 do n = n + 1 table.remove(RUN, 1)() end';

test('read, glided there, and back: a maximised one maximised again, another workspace\u2019s left be', options, () => {
  const max = `eval ${hyprLua.maximiseWindow('0xa1')}`;
  const read = run([...SETUP, max, `eval ${hyprLua.orderRead()}`]).at(-1);
  const desk = parseWindows(read);
  assert.deepEqual(desk.windows.map(w => w.address).sort(), ['0xa1', '0xa2'], read);
  const wide = desk.windows.find(w => w.address === '0xa1');
  assert.deepEqual([wide.width, wide.height], [800, 600], 'it wants the shape it had before it was maximised');
  const { places } = planSettled(desk);
  const answers = run([...SETUP, max, 'window 0xa1', GLIDE, `eval ${hyprLua.orderGo(places)}`, SETTLE, 'window 0xa1', 'window 0xa2', 'window 0xa3',
    `eval error(tostring(atmosMax.max["0xa1"]), 0)`, `eval ${hyprLua.orderUndo()}`, SETTLE, 'window 0xa1', 'window 0xa2', `eval error(tostring(atmosMax.max["0xa1"].width), 0)`, `eval ${hyprLua.orderUndo()}`]);
  const [was, , , , one, two, other, max1, back, , oneBack, twoBack, max2, none] = answers.slice(-14);
  for (const [answer, address] of [[one, '0xa1'], [two, '0xa2']]) {
    const place = places.find(p => p.address === address);
    assert.deepEqual(rect(answer), [place.x, place.y, place.width, place.height], address);
  }
  assert.deepEqual(rect(other), [300, 300, 400, 300]);
  assert.match(max1, /nil/);
  assert.match(back, /atmos-order back/);
  assert.deepEqual(rect(oneBack), rect(was));
  assert.deepEqual(rect(twoBack), [300, 300, 1500, 900]);
  assert.match(max2, /800/, 'maximised, as it was, and where it goes back to');
  assert.match(none, /atmos-order none/);
});

test('only checked addresses and whole numbers go in', () => {
  const place = { address: '0xa1', x: 1, y: 2, width: 3, height: 4 };
  assert.equal(hyprLua.orderGo([place], { again: true }), "if atmosOrder then atmosOrder.go({ { '0xa1', 1, 2, 3, 4 } }, true) end");
  for (const bad of [{ address: "0xa1' }) os.exit(" }, { x: 1.5 }, { width: 0 }, { height: 'os.exit()' }]) assert.throws(() => hyprLua.orderGo([{ ...place, ...bad }]));
});

test('a window dragged to the taskbar ends where an ordered one does, whatever whole pixels ask (125 %: 1658 is on none)', options, () => {
  for (const [scale, fine] of [[1, 1], [1.25, 4], [1.5, 2]]) for (const height of [1674, 1386, 1026]) {
    const desk = { area: { x: 0, y: 0, width: 3072, height }, gap: 16, step: 32, fine, windows: [{ address: '0xa1', x: 16, y: 16, width: 3000, height, playing: false }] };
    const [place] = planSettled(desk).places;
    const answer = run([...SETUP, `eval error(string.format("%d", select(2, atmosGrid.gaps(0, ${height - 10}, 0, ${height}, 32, ${fine}))), 0)`]).at(-1);
    assert.equal(Number(/(\d+)\s*$/.exec(answer)?.[1]), Math.floor((height - 16) / fine) * fine, `${scale}: ${answer}`);
    assert.ok(place.y + place.height <= height - 16, `${scale}: ordered, never past the gap`);
  }
});
