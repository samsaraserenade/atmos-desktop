'use strict';
/**
 * fs as the disk has it, for everything Files reads and changes. Electron's own fs shows an .asar file as a folder on
 * another drive: a folder with an Electron app in it couldn't be deleted for good.
 * Plain Node (the tests) has only the one.
 */
module.exports = process.versions.electron ? require('original-fs') : require('fs');
