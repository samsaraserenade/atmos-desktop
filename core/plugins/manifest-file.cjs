'use strict';
/**
 * Where a plugin says what it is: plugin.json, or extension.json as it was called before Atmos 2.0.30. Both are read,
 * for good; a package carries both for now (pack.cjs), the same bytes, so an older Atmos can install it too.
 */
const fs = require('node:fs');
const path = require('node:path');

const MANIFEST_FILES = Object.freeze(['plugin.json', 'extension.json']);

/** The manifest in the folder `dir`: its path, there or not (then plugin.json's). */
function manifestFile(dir) {
  const files = MANIFEST_FILES.map(name => path.join(dir, name));
  return files.find(file => fs.existsSync(file)) || files[0];
}

module.exports = { MANIFEST_FILES, manifestFile };
