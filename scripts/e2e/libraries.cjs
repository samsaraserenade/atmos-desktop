// Libraries end to end: a service that is only functions, imported into another extension's sandboxed frame.
// Usage: node scripts/e2e/libraries.cjs [outDir]   (see scripts/e2e/README.md)
const { _electron: electron } = require('playwright-core');
const fs = require('fs'), path = require('path');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const { verdict, none } = require('./verdict.cjs');

const repo = path.resolve(__dirname, '../..');
const { extensionsRoot } = require('./isolate.cjs');
const out = path.resolve(process.argv[2] || path.join(repo, '.tmp', 'e2e', 'libraries'));
const ELECTRON = process.env.ELECTRON_PATH || require('electron');
fs.mkdirSync(out, { recursive: true });
const { home, env, installRoot } = isolatedEnv('atmos-libraries-');

// The library: approved by hand like any other, and a plugin that imports it into its frame.
const write = (dir, files) => { for (const [name, text] of Object.entries(files)) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), typeof text === 'string' ? text : JSON.stringify(text)); } };
write(path.join(installRoot, 'services', 'measures'), {
  'extension.json': { apiVersion: 3, displayName: 'Measures', version: '1.0.0', permissions: {}, library: true },
  'convert.js': "import { FACTOR } from './factor.js';\nexport const toInches = cm => cm / FACTOR;\n",
  'factor.js': 'export const FACTOR = 2.54;\n',
});
write(path.join(installRoot, 'plugins', 'library-probe'), {
  'extension.json': { apiVersion: 3, displayName: 'Library Probe', permissions: { invokes: ['service:measures'] }, contributes: { panel: { label: 'Library Probe' } } },
  'panel.js': `
import atmos from 'atmos-sdk';
const results = window.__results = {};
try { results.inches = (await import(await atmos.library('service:measures', 'convert.js'))).toInches(25.4); } catch (error) { results.error = error.message; }
try { await import(await atmos.library('service:location', 'main.cjs')); results.undeclared = 'read'; } catch (error) { results.undeclared = error.name; }
results.done = true;
`,
});

async function launch() {
  const app = await electron.launch({ executablePath: ELECTRON, args: [repo, `--extensions-root=${extensionsRoot()}`, '--no-sandbox', '--disable-gpu'], cwd: repo, env });
  const logs = []; app.process().stdout.on('data', d => logs.push(String(d))); app.process().stderr.on('data', d => logs.push(String(d)));
  const page = await atmosWindow(app);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', res => { if (res.status() >= 400) errors.push(`HTTP ${res.status()} ${res.url()}`); });
  page.on('console', m => { if (['error', 'warning'].includes(m.type()) && !/TUNNEL|rate fetch|save\(\) called before|Electron Security Warning|VPS unavailable/.test(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
  await page.setViewportSize({ width: 1280, height: 800 }).catch(() => {});
  await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 30000 });
  return { app, page, logs, errors };
}
const frameFor = (page, ext, surface) => page.frames().find(f => f.url().includes(`ext=${encodeURIComponent(ext)}`) && f.url().includes(`surface=${surface}`));

(async () => {
  const r = { home };

  // 1. Approve the probe.
  let s = await launch();
  await s.page.evaluate(async () => {
    const all = [...await window.atmosCore.listPlugins(), ...await window.atmosCore.listServices()];
    for (const [kind, id] of [['service', 'measures'], ['plugin', 'library-probe']]) await window.atmosCore.approveExtension(kind, id, all.find(p => p.id === id).fingerprint);
    const persist = await import('atmos-core/shared/persist.js');
    persist.flushPendingSave();
  });
  await s.app.close();

  // 2. Libraries in the Atmos page.
  s = await launch();
  await s.page.waitForTimeout(1500);
  r.panels = await s.page.evaluate(async () => (await import('atmos-core/desktop/panel-registry.js')).listPanelPlugins().map(p => p.id));

  // 3. The library inside a sandboxed frame.
  await s.page.evaluate(async () => (await import('atmos-core/desktop/panel-registry.js')).activatePanelPlugin('library-probe'));
  let panel;
  for (let i = 0; i < 50 && !(panel = frameFor(s.page, 'plugin:library-probe', 'panel')); i++) await s.page.waitForTimeout(100);
  await panel?.waitForFunction(() => window.__results?.done === true, null, { timeout: 15000 }).catch(() => {});
  r.probe = await panel?.evaluate(() => window.__results).catch(e => e.message) ?? 'no panel frame';
  r.errors = s.errors;
  await s.app.close();

  console.log(JSON.stringify(r, null, 1));
  verdict({
    "a library's functions work in a sandboxed frame, its own imports too": r.probe?.done === true && Math.abs(r.probe.inches - 10) < 1e-9,
    'one it never named is refused': r.probe?.undeclared !== 'read',
    'no errors': none(r.errors),
  });
})().catch(e => { console.error(e); process.exit(1); });
