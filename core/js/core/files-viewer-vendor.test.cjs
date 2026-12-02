'use strict';
// Atmos Files' viewer loads the Fullscreen Viewer from core/vendor (the Atmos
// page loads only Core's own files): the copy must be the service's, as it is.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const repo = path.join(__dirname, '..', '..', '..');
// The service is an extension of its own (28 Oct: the shell is released alone): compared where it's here.
const withService = fs.existsSync(path.join(repo, 'services', 'fullscreen-viewer', 'index.js')) ? {} : { skip: 'the Fullscreen Viewer service isn\u2019t here' };

test('the vendored Fullscreen Viewer is services/fullscreen-viewer/index.js, unchanged', withService, () => {
  assert.equal(
    fs.readFileSync(path.join(repo, 'core', 'vendor', 'fullscreen-viewer', 'index.js'), 'utf8'),
    fs.readFileSync(path.join(repo, 'services', 'fullscreen-viewer', 'index.js'), 'utf8'),
    'copy services/fullscreen-viewer/index.js to core/vendor/fullscreen-viewer/index.js',
  );
});
