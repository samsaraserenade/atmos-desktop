'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('./sum.js');

test('a sum\'s answer, in the usual order', async () => {
  const { workOut } = await load();
  for (const [text, value] of [['2+2', 4], ['2+3*4', 14], ['(2+3)*4', 20], ['10-4-3', 3], ['100/10/2', 5], ['2^3^2', 512], ['2**3', 8], ['-2^2', -4], ['2*-3', -6],
    ['2^-1', 0.5], ['.5*4', 2], ['62,000/2', 31000], ['3 x 4', 12], ['3×4÷2', 6], ['5−2', 3], ['(1+2', 3], ['2(', null], ['240*2+', 480]]) assert.equal(workOut(text), value, text);
});
test('percents: of a number, on and off it', async () => {
  const { sumAnswer } = await load();
  for (const [text, copy] of [['240*20%', '48'], ['1840-5%', '1748'], ['100+5%', '105'], ['50%*50%', '0.25'], ['100+5%*2', '100.1']]) assert.equal(sumAnswer(text).copy, copy, text);
});
test('shown with its thousands, copied without; no stray digits', async () => {
  const { sumAnswer } = await load();
  assert.deepEqual(sumAnswer('0.1+0.2'), { copy: '0.3', shown: '0.3' });
  assert.deepEqual(sumAnswer('62000*20.5'), { copy: '1271000', shown: '1,271,000' });
  assert.deepEqual(sumAnswer('0-1234.5678'), { copy: '-1234.5678', shown: '-1,234.5678' });
  assert.equal(sumAnswer('62000/58400').copy, '1.06164383562');
  assert.equal(sumAnswer('0*-1').copy, '0');
  assert.equal(sumAnswer('9^99').shown, sumAnswer('9^99').copy);
});
test('a comma for the point, and every figure of a big whole number', async () => {
  const { sumAnswer } = await import('./sum.js');
  assert.equal(sumAnswer('3,5*2').copy, '7');
  assert.equal(sumAnswer('62,000/2').copy, '31000');
  assert.equal(sumAnswer('123456789*1000001').copy, '123456912456789');
});

test('not a sum: nothing', async () => {
  const { workOut } = await load();
  for (const text of ['', '5', '-5', '5%', '240*', 'files', '/', 'rev/switch', '2+a', '1/0', '0/0', '2 3', '2+*3', ')2+2', '1.2.3+1', 'x2', '7zip', '1password', 'alert(1)', '9'.repeat(300), null, 4]) assert.equal(workOut(text), null, String(text));
});
