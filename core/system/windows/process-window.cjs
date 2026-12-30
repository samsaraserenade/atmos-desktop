'use strict';
/**
 * The window a process belongs to: its own, or one of a program above it (a
 * helper process, a script in a terminal). `list`: the window list's items.
 */
const fs = require('fs');

function windowOfProcess(list, pid, { read = file => fs.readFileSync(file, 'utf8') } = {}) {
  for (let at = pid, depth = 0; at > 1 && depth < 6; depth += 1) {
    const window = list.find(item => item.pid === at);
    if (window) return window;
    try { at = Number(/^PPid:\s*(\d+)/m.exec(read(`/proc/${at}/status`))?.[1]) || 0; } catch { return null; }
  }
  return null;
}

module.exports = { windowOfProcess };
