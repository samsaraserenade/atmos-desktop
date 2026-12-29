'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const page = () => import(pathToFileURL(path.join(__dirname, 'code.js')).href);
/** Each line's pieces as "kind:text", and what was open as each began. */
async function read(name, text) {
  const { languageOf, lexLine, outlineOf } = await page();
  const language = languageOf(name, text), lines = text.split('\n'), opens = [], pieces = [];
  let open = [];
  for (const line of lines) {
    opens.push(open);
    const answer = lexLine(language, line, open);
    pieces.push(answer.tokens.map(([from, to, kind]) => `${kind}:${line.slice(from, to)}`));
    open = answer.open;
  }
  return { pieces, open, outline: outlineOf(language, lines, opens), lines };
}

test('the language: by name, by first line, none for text or a packed file', async () => {
  const { languageOf } = await page();
  assert.equal(languageOf('a.cjs'), languageOf('b.TS'));
  assert.ok(languageOf('PKGBUILD'));
  assert.ok(languageOf('run', '#!/usr/bin/env python3\n'));
  assert.equal(languageOf('notes.txt', 'hello'), null);
  assert.equal(languageOf('x.constructor'), null);
  assert.equal(languageOf('a.min.js', 'x'.repeat(6000)), null);
});

test('JavaScript: a regex is not a division; template strings hold code, over lines', async () => {
  const { pieces, open } = await read('a.js', "const a = /['\"/]/g; // it's\nx = a / b / c;\ny = `one ${f({ a: 1 })} 'two\nthree` + 'z';\nreturn /`/;");
  assert.deepEqual(pieces[0], ['keyword:const', "string:/['\"/]/g", "comment:// it's"]);
  assert.deepEqual(pieces[1], []);
  assert.deepEqual(pieces[2], ['string:`', 'string:one ', 'call:f', 'number:1', "string: 'two"]);
  assert.deepEqual(pieces[3], ['string:three`', "string:'z'"]);
  assert.deepEqual(pieces[4], ['keyword:return', 'string:/`/']);
  assert.deepEqual(open, []);
});

test('comments and strings over lines: C++, Python, CSS, shell', async () => {
  assert.deepEqual((await read('a.cpp', '/* if\nint */ int x = 0x1F;')).pieces, [['comment:/* if'], ['comment:int */', 'keyword:int', 'number:0x1F']]);
  assert.deepEqual((await read('a.py', 's = """a\ndef b"""\ndef c(): pass')).pieces, [['string:"""a'], ['string:def b"""'], ['keyword:def', 'call:c', 'keyword:pass']]);
  assert.deepEqual((await read('a.css', 'a:hover { color:#fff; }')).pieces, [['call:color', 'number:#fff']]);
  assert.deepEqual((await read('a.sh', 'echo "${#a}" $b#c # d')).pieces, [['string:"${#a}"', 'number:$b', 'comment:# d']]);
});

test('the outline: sections, functions within functions, where each ends; none from strings', async () => {
  const text = ['// ── One ──', 'function a(', '  b,', ') {', '  const c = () => {', '    if (b) {', '    }', '  };', '}', 'const s = `', 'function no() {', '`;', '// ── Two ──', 'class D {', '  go(x) {', '  }', '}'].join('\n');
  const { outline } = await read('a.js', text);
  assert.deepEqual(outline.map(e => [e.kind, e.name, e.line, e.end, e.depth]), [
    ['section', 'One', 0, 11, 0], ['function', 'a', 1, 8, 0], ['function', 'c', 4, 7, 1],
    ['section', 'Two', 12, 16, 0], ['class', 'D', 13, 16, 0], ['function', 'go', 14, 15, 1],
  ]);
  const python = await read('a.py', 'class A:\n    def b(self):\n        pass\n\n    def c(self):\n        pass\nx = 1');
  assert.deepEqual(python.outline.map(e => [e.name, e.line, e.end, e.depth]), [['A', 0, 5, 0], ['b', 1, 2, 1], ['c', 4, 5, 1]]);
  const cpp = await read('a.cpp', 'void CA::run(int a)\n{\n    foo();\n}\nfoo();');
  assert.deepEqual(cpp.outline.map(e => [e.name, e.line, e.end]), [['CA::run', 0, 3]]);
  const markdown = await read('a.md', '# T\n## A\n```\n# no\n```\n## B');
  assert.deepEqual(markdown.outline.map(e => [e.name, e.line, e.end]), [['T', 0, 5], ['A', 1, 4], ['B', 5, 5]]);
});

test('a section is a ruled title, not a comment that starts with a flag', async () => {
  const { outline } = await read('a.js', '// --seed-packages=<dir> stands in\n// -- Real one\n/* == Another == */\n// ─────────');
  assert.deepEqual(outline.map(e => e.name), ['Real one', 'Another']);
});

test('HTML: tags, attributes, values, comments; the code in a script and a style as its own; a template left alone', async () => {
  const page = await read('a.html', ['<!DOCTYPE html>', '<div id="a"', '  class=\'b', 'c\' hidden data-n=3>x &amp; y < z</div>', '<!-- <b>', 'not --><b>', '<script type="importmap">', '{ "imports": 1 }', '</script>', '<style>', 'a { color: #fff; }', '</style><script>', 'const s = `</b>', '${go()}`; // <p>', 'function go() {', '}', '</script>', '<script type="text/template">', 'if (a) <i>', '</script>'].join('\n'));
  assert.deepEqual(page.pieces, [
    ['keyword:<!DOCTYPE', 'call:html'], ['keyword:<div', 'call:id', 'string:"a"'], ['call:class', "string:'b"],
    ["string:c'", 'call:hidden', 'call:data-n', 'string:3', 'number:&amp;', 'keyword:</div'],
    ['comment:<!-- <b>'], ['comment:not -->', 'keyword:<b'],
    ['keyword:<script', 'call:type', 'string:"importmap"'], ['call:"imports"', 'number:1'], ['keyword:</script'],
    ['keyword:<style'], ['call:color', 'number:#fff'], ['keyword:</style', 'keyword:<script'],
    ['keyword:const', 'string:`', 'string:</b>'], ['string:${', 'call:go', 'string:`', 'comment:// <p>'].filter(piece => piece !== 'string:${'),
    ['keyword:function', 'call:go'], [], ['keyword:</script'],
    ['keyword:<script', 'call:type', 'string:"text/template"'], [], ['keyword:</script'],
  ]);
  assert.deepEqual(page.open, []);
  assert.deepEqual(page.outline.map(e => [e.name, e.line, e.end]), [['div #a', 1, 3], ['script', 6, 8], ['style', 9, 11], ['go', 14, 15], ['script', 17, 19]]);
  const plain = await read('b.htm', '<body>\n<div id="x"><!-- <div> <body> -->\n<div>\n</div>\n</div>\n</body>');
  assert.deepEqual(plain.outline.map(e => [e.name, e.line, e.end, e.depth]), [['body', 0, 5, 0], ['div #x', 1, 4, 1]], 'by its closing tag, not how far in it stands');
  assert.deepEqual((await read('a.svg', '<?xml version="1.0"?><g fill="red"/>')).pieces, [['keyword:<?xml', 'call:version', 'string:"1.0"', 'keyword:<g', 'call:fill', 'string:"red"']]);
});

test("Atmos's own files: read to the end with nothing left open, pieces in order, quickly", async () => {
  const core = path.join(__dirname, '..', '..');
  for (const name of ['main.js', 'preload.js', 'system/files/files-app.js', 'system/files/code.js', 'js/core/settings-menu.js', 'system/files/files.css', 'js/sdk/atmos-sdk.js', 'index.html', 'background.html', 'panel.html']) {
    const text = fs.readFileSync(path.join(core, name), 'utf8');
    const { languageOf, lexLine } = await page();
    const language = languageOf(name, text);
    const from = process.hrtime.bigint();
    let open = [];
    text.split('\n').forEach((line, i) => {
      const answer = lexLine(language, line, open);
      let at = 0;
      for (const [start, end] of answer.tokens) { assert.ok(start >= at && end > start && end <= line.length, `${name}:${i + 1}`); at = end; }
      open = answer.open;
    });
    assert.deepEqual(open, [], `${name} left something open`);
    assert.ok(Number(process.hrtime.bigint() - from) / 1e6 < 3000, name);
  }
  const { outline } = await read('main.js', fs.readFileSync(path.join(core, 'main.js'), 'utf8'));
  assert.ok(outline.filter(e => e.kind === 'section').length > 20);
  // Its functions, with those of the parts moved out of it on 29 Dec.
  let functions = outline.filter(e => e.kind === 'function').length;
  for (const name of ['apps/apps-main.cjs', 'snip/snip-main.cjs', 'snip/recording-main.cjs', 'shell/notifications-main.cjs']) {
    const found = (await read(name, fs.readFileSync(path.join(core, 'system', name), 'utf8'))).outline.filter(e => e.kind === 'function').length;
    assert.ok(found > 0, name);
    functions += found;
  }
  assert.ok(functions > 100, String(functions));
});

test("Files' scrollbars are Atmos's: scrollbar-width would bring back Chromium's grey ones (none hides them, which is fine)", () => {
  const css = fs.readFileSync(path.join(__dirname, 'files.css'), 'utf8');
  assert.doesNotMatch(css, /scrollbar-width:\s*(?!none)|scrollbar-color/);
});

test('settings files: [sections] to the next one, blocks to their brace, keys with more under them', async () => {
  const shape = async (name, text) => (await read(name, text)).outline.map(({ name, line, end, depth }) => [name, line, end, depth]);
  assert.deepEqual(await shape('a.ini', '; top\n[One]\na = 1\nb = [x]\n\n# about two\n[two.b] ; yes\nc = 1\n[empty]'), [['One', 1, 3, 0], ['two.b', 6, 7, 0], ['empty', 8, 8, 0]]);
  assert.deepEqual(await shape('hyprlock.conf', 'general {\n    hide = true\n}\n\nlabel {\n    shadow {\n        x = 1\n    }\n    y = {}\n}\n# gone {\nz = 1'), [['general', 0, 2, 0], ['label', 4, 9, 0], ['shadow', 5, 7, 1]]);
  assert.deepEqual(await shape('ci.yml', 'name: Tests\non: push\njobs:\n  core:\n    steps:\n      - run: x\n  sdk:\n    if: y'), [['jobs', 2, 7, 0], ['core', 3, 5, 1], ['sdk', 6, 7, 1]]);
  assert.deepEqual(await shape('a.toml', 'x = [\n["a", "b"],\n]\n[[bin]]\nname = "a"'), [['bin', 3, 4, 0]]);
});
