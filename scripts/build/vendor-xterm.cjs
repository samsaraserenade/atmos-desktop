#!/usr/bin/env node
/**
 * Copies xterm.js (the terminal panel's, core/system/terminal/terminal-panel.js)
 * from node_modules into core/system/terminal/xterm, which the Atmos page loads from
 * (atmos-app:// serves core/ only). Run after updating @xterm/xterm or
 * @xterm/addon-fit: `npm run vendor:xterm`. terminal-vendor.test.cjs fails
 * while the copy and the installed version differ.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, 'core', 'system', 'terminal', 'xterm');

/** [from (in node_modules), to (in core/system/terminal/xterm)] */
const FILES = Object.freeze([
  ['@xterm/xterm/lib/xterm.mjs', 'xterm.mjs'],
  ['@xterm/xterm/css/xterm.css', 'xterm.css'],
  ['@xterm/xterm/LICENSE', 'LICENSE'],
  ['@xterm/addon-fit/lib/addon-fit.mjs', 'addon-fit.mjs'],
]);

function vendorXterm() {
  fs.mkdirSync(OUT, { recursive: true });
  for (const [from, to] of FILES) {
    // The source map comment points at a file that isn't copied.
    const text = fs.readFileSync(path.join(ROOT, 'node_modules', from), 'utf8').replace(/\n\/\/# sourceMappingURL=\S+\s*$/, '\n');
    fs.writeFileSync(path.join(OUT, to), text);
  }
  const version = name => require(path.join(ROOT, 'node_modules', name, 'package.json')).version;
  fs.writeFileSync(path.join(OUT, 'VERSION'), `@xterm/xterm ${version('@xterm/xterm')}\n@xterm/addon-fit ${version('@xterm/addon-fit')}\n`);
}

module.exports = { FILES, OUT };
if (require.main === module) {
  vendorXterm();
  console.log(`xterm.js copied to ${path.relative(ROOT, OUT)}`);
}
