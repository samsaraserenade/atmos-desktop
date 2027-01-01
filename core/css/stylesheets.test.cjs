// Every stylesheet of Atmos's own is whole: each block closed, nothing left over at the end.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');

const core = path.join(__dirname, '..');
const sheets = fs.readdirSync(core, { recursive: true }).map(String).filter(file => file.endsWith('.css') && !file.includes('node_modules'));

test('every stylesheet ends where a rule does, its blocks closed', () => {
  assert.ok(sheets.length > 5, String(sheets));
  for (const file of sheets) {
    const text = fs.readFileSync(path.join(core, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, '');
    let depth = 0;
    for (const letter of text) {
      if (letter === '{') depth += 1;
      else if (letter === '}') { depth -= 1; assert.ok(depth >= 0, `${file}: a block closed twice`); }
    }
    assert.equal(depth, 0, `${file}: a block left open`);
    assert.match(text.trim(), /^$|[};]$/, `${file}: ends in the middle of a rule`);
  }
});
