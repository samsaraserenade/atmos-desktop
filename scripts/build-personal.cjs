'use strict';
/**
 * `npm run build:personal`: an AppImage with every extension in this
 * checkout, for your own everyday Atmos. `npm run build` stays the release
 * build (only what release.json lists).
 *
 * Same app as the release (sharing ~/.config/atmos), so either replaces the
 * other; only the file name differs: dist/Atmos-Personal-<version>.AppImage.
 */
const { spawnSync } = require('child_process');
const path = require('path');

const cli = require.resolve('electron-builder/cli.js');
// --linux is still accepted (older callers passed it); it is the only target now.
const rest = process.argv.slice(2).filter(arg => arg !== '--linux');
const args = [cli, '--linux', 'AppImage', '--x64', '-c.appImage.artifactName=Atmos-Personal-${version}.${ext}', ...rest];
const result = spawnSync(process.execPath, args, {
  cwd: path.join(__dirname, '..'),
  stdio: 'inherit',
  env: { ...process.env, ATMOS_BUILD_ALL: '1' },
});
process.exit(result.status ?? 1);
