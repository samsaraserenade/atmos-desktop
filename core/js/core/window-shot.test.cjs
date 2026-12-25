'use strict';
// How big Alt+Tab's pictures are (js/shell/window-shot.js tileSizes).
const test = require('node:test');
const assert = require('node:assert/strict');

const MAX = { width: 3008, height: 1664 };
const across = sizes => sizes.reduce((sum, { width }) => sum + width + 24, 26);

test('Alt+Tab\'s pictures: from the screen\'s size, each its window\'s shape; smaller to stay in one row, then rows that fit', async () => {
  const { tileSizes } = await import('../shell/window-shot.js');
  const three = tileSizes([{ aspect: .5 }, { aspect: .42 }, { aspect: .91 }], MAX);
  assert.deepEqual(three, [{ width: 183, height: 366, aspect: .5 }, { width: 154, height: 366, aspect: .42 }, { width: 333, height: 366, aspect: .91 }]);
  const six = tileSizes(Array(6).fill({ aspect: 16 / 9 }), MAX);
  assert.ok(six[0].height < 366 && six[0].height >= 240 && across(six) <= MAX.width);
  const thirty = tileSizes(Array(30).fill({ aspect: 16 / 9 }), MAX);
  const perRow = Math.floor((MAX.width - 26) / (thirty[0].width + 24));
  assert.ok(Math.ceil(30 / perRow) * (thirty[0].height + 51) + 26 <= MAX.height, 'rows, all on the screen');
  assert.deepEqual(tileSizes([{ aspect: .1 }, {}], MAX).map(({ width }) => width), [104, 586], 'room for a name; no shape known: 16:10');
  assert.ok(tileSizes([{ aspect: 8 }], { width: 1216, height: 656 })[0].width <= 1216 - 50, 'never wider than the window can be');
});
