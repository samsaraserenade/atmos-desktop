'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const page = () => import(pathToFileURL(path.join(__dirname, 'markdown.js')).href);

test('blocks: headings, code, quotes, rules, and the line each starts on', async () => {
  const { markdownOf, wordsOf } = await page();
  const blocks = markdownOf('# One #\n\nTwo\nlines\n\n```sh\n# not a heading\nls\n```\n> said\n> - a\n\nUnder\n---\n***\n    indented');
  assert.deepEqual(blocks.map(block => [block.type, block.line]), [['heading', 0], ['paragraph', 2], ['code', 5], ['quote', 9], ['heading', 12], ['rule', 14], ['code', 15]]);
  assert.equal(wordsOf(blocks[0].inline), 'One');
  assert.equal(wordsOf(blocks[1].inline), 'Two lines');
  assert.deepEqual([blocks[2].language, blocks[2].text], ['sh', '# not a heading\nls']);
  assert.deepEqual(blocks[3].blocks.map(block => block.type), ['paragraph', 'list']);
  assert.equal(blocks[4].level, 2);
});

test('lists: nested, numbered from anywhere, boxes, code inside an item', async () => {
  const { markdownOf } = await page();
  const [list] = markdownOf('- a\n  - b\n  - c\n\n- d\n  more\n\n  ```js\n  x\n  ```\n- [x] done\n- [ ] not');
  assert.equal(list.items.length, 4);
  assert.deepEqual(list.items[0].blocks.map(block => block.type), ['paragraph', 'list']);
  assert.equal(list.items[0].blocks[1].items.length, 2);
  assert.equal(list.items[1].blocks[1].text, 'x');
  assert.deepEqual(list.items.map(item => item.done), [null, null, true, false]);
  assert.deepEqual(list.items.map(item => item.line), [0, 4, 10, 11]);
  const [numbered, bullets] = markdownOf('3. c\n4. d\n- e');
  assert.deepEqual([numbered.ordered, numbered.start, numbered.items.length, bullets.ordered], [true, 3, 2, false]);
});

test('tables: alignment, bars kept with \\|, short rows filled', async () => {
  const { markdownOf, wordsOf } = await page();
  const [table] = markdownOf('| a | b |\n|:-:|--:|\n| `x \\| y` | 1 |\n| z |');
  assert.deepEqual(table.align, ['center', 'right']);
  assert.deepEqual(table.rows.map(row => row.map(wordsOf)), [['x | y', '1'], ['z', '']]);
});

test('inside a line: marks, code, links, and what only looks like a mark', async () => {
  const { inlineOf, wordsOf } = await page();
  assert.deepEqual(inlineOf('a **b *c*** `**d**` ~~e~~'), ['a ', { type: 'strong', inline: ['b ', { type: 'em', inline: ['c'] }] }, ' ', { type: 'code', text: '**d**' }, ' ', { type: 'strike', inline: ['e'] }]);
  assert.deepEqual(inlineOf('snake_case_name 2 * 3 * 4 \\*x\\* a ** b'), ['snake_case_name 2 * 3 * 4 *x* a ** b']);
  assert.deepEqual(inlineOf('[a](b "t") <https://x.y/z> https://a.b/c.'), [
    { type: 'link', href: 'b', inline: ['a'] }, ' ', { type: 'link', href: 'https://x.y/z', inline: ['https://x.y/z'] }, ' ', { type: 'link', href: 'https://a.b/c', inline: ['https://a.b/c'] }, '.']);
  assert.equal(wordsOf(inlineOf('&lt;b&gt; &amp; &nope; [x]')), '<b> & &nope; [x]');
  assert.deepEqual(inlineOf('one  \ntwo'), ['one', { type: 'break' }, 'two']);
});

test('links named elsewhere, not the ones written inside code', async () => {
  const { markdownOf } = await page();
  const blocks = markdownOf('[Docs][d] and [d]\n\n```\n[d]: no\n```\n\n[d]: https://a.b "T"');
  assert.deepEqual(blocks[0].inline.filter(piece => piece.href).map(piece => piece.href), ['https://a.b', 'https://a.b']);
  assert.equal(blocks[1].text, '[d]: no');
});

test('a page\'s tags: their words and pictures kept, never the tags', async () => {
  const { markdownOf, wordsOf } = await page();
  const blocks = markdownOf('<p align="center">\n  <img alt="Logo" src="docs/a.png" width="9">\n</p>\n\n<!-- hidden\n\nstill -->\n<script>alert(1)</script> b<kbd>x</kbd>');
  assert.deepEqual(blocks[0].inline.filter(piece => piece.type), [{ type: 'image', src: 'docs/a.png', alt: 'Logo', width: '9px' }]);
  assert.equal(blocks.length, 2);
  const sizes = tag => { const { width, height } = markdownOf(tag)[0].inline.find(piece => piece.type === 'image'); return [width, height]; };
  assert.deepEqual(sizes('<img src="a.png" width="100%" height="48px">'), ['100%', '48px']);
  assert.deepEqual(sizes('<img src="a.png" width="9;color:red" height="0">'), [undefined, undefined]);
  const [themed] = markdownOf('<picture>\n<source media="(prefers-color-scheme: dark)" srcset="w.png 2x">\n<img src="b.png">\n</picture> <img src="c.png">');
  assert.deepEqual(themed.inline.filter(piece => piece.type), [{ type: 'image', src: 'b.png', alt: '', dark: 'w.png' }, { type: 'image', src: 'c.png', alt: '' }]);
  assert.equal(wordsOf(blocks[1].inline), 'alert(1) bx');
});

test('names of headings, and where a link goes', async () => {
  const { slugOf, whereTo } = await page();
  const used = new Map();
  assert.deepEqual(['1. Start here', 'Start here', 'Start here', 'What a frame can\'t do'].map(words => slugOf(words, used)), ['1-start-here', 'start-here', 'start-here-1', 'what-a-frame-cant-do']);
  assert.deepEqual(whereTo('docs/A%20b.md#x', '/r/README.md'), { path: '/r/docs/A b.md' });
  assert.deepEqual(whereTo('../c.md', '/r/docs/a.md'), { path: '/r/c.md' });
  assert.deepEqual(whereTo('#x', '/r/a.md'), { anchor: 'x' });
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', '//host/x', 'data:text/html,x', '', '%zz']) assert.equal(whereTo(bad, '/r/a.md'), null);
});

test('nothing awkward hangs it or loses the file', async () => {
  const { markdownOf } = await page();
  const started = Date.now();
  for (const piece of ['*a ', '**a ', '_a', '`', '[', '![', '<a ', '> ', '- ', '[a](', '|a', '&', '<!--', '~~a ', '***']) markdownOf(piece.repeat(4000));
  markdownOf(Array.from({ length: 400 }, (_, i) => `${' '.repeat(i)}- x`).join('\n'));
  assert.ok(Date.now() - started < 4000, `${Date.now() - started} ms`);
});

test('writing is set as a page; notes and docs aren\'t', async () => {
  const { isWriting, markdownOf } = await page();
  const writing = text => isWriting(markdownOf(text));
  assert.equal(writing('# Small Gods\n\nA line.\n\n![x](a.jpg)\n\n---\n\n> *Rise,*  \n> *thou.*\n\n**Name**\u2014words'), true);
  for (const not of ['', '# Only a title', 'words\n\n- a list', 'run `this`', '**run `this`**', 'words\n\n```\ncode\n```', '|a|b|\n|-|-|\n|1|2|', '> - quoted list']) assert.equal(writing(not), false, not);
});
