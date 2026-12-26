'use strict';
// The wallpaper: its adjustments from the launcher and `atmos wallpaper`, and one taking over from another.
//   node scripts/e2e/wallpaper-change.cjs [out]
const path = require('node:path');
const fs = require('node:fs');
const { _electron: electron } = require('playwright-core');
const { isolatedEnv, atmosWindow } = require('./isolate.cjs');
const root = path.resolve(__dirname, '..', '..');
const out = process.argv[2] || path.join(root, 'dist', 'e2e-wallpaper-change');
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name, ok, seen) => { if (!ok) failed += 1; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ` ${JSON.stringify(seen)}`}`); };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const { env, home } = isolatedEnv('atmos-wallpaper-');
  const noBundled = path.join(home, 'no-bundled');
  fs.mkdirSync(noBundled);
  const app = await electron.launch({ executablePath: require('electron'), args: [root, `--extensions-root=${noBundled}`, '--no-sandbox', '--disable-gpu'], cwd: root, env, colorScheme: 'no-override' });
  try {
    const page = await atmosWindow(app);
    await page.waitForFunction(() => window.__atmosBootComplete === true, null, { timeout: 45000 });
    await page.setViewportSize({ width: 1500, height: 1200 }).catch(() => {});
    page.on('pageerror', error => check('no error on the page', false, error.stack));
    // A wallpaper of 40 megapixels, and what's drawn frame by frame as it takes over from the last.
    const seen = await page.evaluate(async () => {
      const look = () => document.querySelector('.wallpaper-image').style;
      const ask = amount => { const detail = { action: 'adjust', input: 'hue', amount, said: null }; window.dispatchEvent(new CustomEvent('atmos:wallpaper', { detail })); return detail.now; };
      const { setWallpaper } = await import('/system/wallpaper/engine.js');
      const made = async (colour, w, h) => { const c = new OffscreenCanvas(w, h); const x = c.getContext('2d'); x.fillStyle = colour; x.fillRect(0, 0, w, h); for (let n = 0; n < 4000; n++) { x.fillStyle = `hsl(${colour === '#ff0000' ? 0 : 120} 100% ${45 + n % 10}%)`; x.fillRect(Math.random() * w, Math.random() * h, 90, 90); } return new File([await c.convertToBlob({ type: 'image/png' })], 'w.png', { type: 'image/png' }); };
      const red = await made('#ff0000', 1200, 800), green = await made('#00ff00', 8000, 5000), small = await made('#ff0000', 1200, 800);
      const now = ask('120'); const filter = look().filter; const back = ask('0');
      await setWallpaper(red); const first = look().backgroundImage;
      const setting = setWallpaper(green); let kept = 0; let frames = 0; let done = false; void setting.then(() => { done = true; });
      while (!done) { await new Promise(requestAnimationFrame); frames += 1; if (!done && look().backgroundImage === first) kept += 1; }
      const second = look().backgroundImage;
      const late = setWallpaper(green); await setWallpaper(small); const last = look().backgroundImage; await late;
      return { now, filter, back, changed: second !== first, frames, kept, lastWins: look().backgroundImage === last && last !== second };
    });
    check('wallpaper hue 120: said, and drawn', seen.now === 'Hue is now 120°' && /hue-rotate\(120deg\)/.test(seen.filter), seen);
    check('a large wallpaper: the last one stays until it can be drawn', seen.changed && seen.kept > 0 && seen.kept >= seen.frames - 2, seen);
    check('two set at once: the last one is the one that shows', seen.lastWins, seen);
    console.log(JSON.stringify(seen));
  } finally { await app.close().catch(() => {}); }
  process.exit(failed ? 1 : 0);
})().catch(error => { console.error('FAIL', error); process.exit(1); });
