'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = name => import(pathToFileURL(path.join(__dirname, '.', name)).href);

async function read(name, text) {
  const { languageOf, lexLine, outlineOf } = await load('code.js');
  const { linksOf, connectionsOf } = await load('code-links.js');
  const lines = text.split('\n'), language = languageOf(name, text), opens = [[]];
  lines.forEach((line, i) => { opens.push(lexLine(language, line, opens[i]).open); });
  const entries = outlineOf(language, lines, opens);
  const links = linksOf(language, lines, opens, entries);
  const said = links.map(link => `${link.by < 0 ? '-' : entries[link.by].name}>${entries[link.entry].name}@${link.line + 1}`);
  const around = pick => { const { users, used, marks } = connectionsOf(entries, links, entries.findIndex(entry => entry.name === pick)); return { users: [...users].map(i => entries[i].name), used: [...used].map(i => entries[i].name), marks: marks.length }; };
  return { said, around, entries, links, lines };
}

test('JavaScript: calls and handed-on functions, by the innermost function there', async () => {
  const { said, around } = await read('a.js', [
    'function load() { return open(); }',      // 1
    'const open = () => 1;',                   // 2
    'function start() {',                      // 3
    '  const again = () => load();',           // 4
    '  list.map(load); again();',              // 5
    '}',
    'start();',                                // 7
  ].join('\n'));
  assert.deepEqual(said, ['load>open@1', 'again>load@4', 'start>load@5', 'start>again@5', '->start@7']);
  assert.deepEqual(around('load'), { users: ['again', 'start'], used: ['open'], marks: 3 });
  assert.deepEqual(around('start'), { users: [], used: ['load', 'again'], marks: 4 });
});

test('not a use: comments, strings, another object\'s, a key, a parameter or variable of the name', async () => {
  const { said } = await read('a.js', [
    'function save() {}',
    'function a() { // save()',
    "  const s = 'save()' + `save ${save()}`;", // 3: only the one in ${}
    '  store.save(); store?.save();',
    '  return { save: 1, x: [...save] };',       // 5: the spread one
    '}',
    'function b(save, n = 1) {',
    '  save();',
    '}',
    'function c() {',
    '  const save = 2;',
    '  return () => save;',
    '}',
    'const d = on ? save : null;',               // 14
  ].join('\n'));
  assert.deepEqual(said, ['a>save@3', 'a>save@5', '->save@14']);
});

test('methods: through this and self, or the class\'s name; never bare', async () => {
  const js = await read('a.js', 'class Store {\n  open() {\n    this.read(); read(); other.read();\n  }\n  read() {\n  }\n}\nfunction go() {\n  Store.read();\n  return new Store();\n}');
  assert.deepEqual(js.said, ['open>read@3', 'go>Store@9', 'go>read@9', 'go>Store@10']);
  assert.deepEqual(js.around('Store'), { users: ['go'], used: [], marks: 3 });
  const python = await read('a.py', 'class A:\n    def b(self):\n        self.c()\n        c()\n\n    def c(self):\n        run(c=1)\n\ndef run():\n    A().b()');
  assert.deepEqual(python.said, ['b>c@3', 'c>run@7', 'run>A@10']);
});

test('a nested function is known only where it can be; the nearest of two of a name', async () => {
  const { said } = await read('a.js', 'function a() {\n  function go() {\n  }\n  go();\n}\nfunction b() {\n  go();\n}\nfunction go() {\n}');
  const { entries, links } = await read('a.js', 'function a() {\n  function go() {\n  }\n  go();\n}\nfunction b() {\n  go();\n}\nfunction go() {\n}');
  assert.deepEqual(said, ['a>go@4', 'b>go@7']);
  assert.deepEqual(links.map(link => entries[link.entry].line), [1, 8]);
});

test('C++, shell, Lua; none in CSS or JSON', async () => {
  assert.deepEqual((await read('a.cpp', 'void CA::run()\n{\n    stop();\n    this->stop();\n    other.stop();\n    helper();\n}\nvoid CA::stop()\n{\n}\nstatic void helper()\n{\n    stop();\n}')).said, ['CA::run>CA::stop@3', 'CA::run>CA::stop@4', 'CA::run>helper@6']);
  assert.deepEqual((await read('a.sh', 'build() {\n  echo build\n}\nmain() {\n  build && x=$(build)\n  say build # build\n}\nmain "$@"')).said, ['main>build@5', 'main>build@5', '->main@8']);
  assert.deepEqual((await read('a.lua', 'function M.open()\nend\nlocal function go()\n  M.open()\n  N.open()\n  open()\nend')).said, ['go>M.open@4']);
  assert.deepEqual((await read('a.css', '@media (x) {\n}\n')).said, []);
  assert.deepEqual((await read('a.json', '{\n  "a": 1,\n  "b": "a"\n}')).said, []);
});

test('a section: what\'s outside it only', async () => {
  const { around } = await read('a.js', '// ── One ──\nfunction a() { b(); c(); }\nfunction b() {}\n// ── Two ──\nfunction c() {}\nfunction d() { a(); }');
  assert.deepEqual(around('One'), { users: ['d'], used: ['c'], marks: 2 });
});

test('Atmos\'s own main.js: quickly, and each use is that name in the text', async () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', 'main.js'), 'utf8');
  const from = process.hrtime.bigint();
  const { links, entries, lines } = await read('main.js', text);
  assert.ok(Number(process.hrtime.bigint() - from) / 1e6 < 3000);
  assert.ok(links.length > 100, String(links.length));
  for (const link of links) assert.equal(lines[link.line].slice(link.from, link.to), entries[link.entry].name);
});
