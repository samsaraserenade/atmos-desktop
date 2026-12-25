'use strict';
/**
 * linux/programs/atmos-control weather: run for real, with a temporary HOME and a
 * stand-in curl on PATH (it logs what it was asked and answers as told), so
 * nothing leaves the machine and nothing of yours is read or written.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const SCRIPT = path.join(__dirname, '..', '..', '..', 'linux', 'programs', 'atmos-control');
const REAL_LOG = path.join(os.homedir(), '.local', 'state', 'atmos', 'session.log');
// The live session writes this log while the tests run: what was added since must hold nothing of theirs.
const sizeOf = file => { try { return fs.statSync(file).size; } catch { return null; } };
const realLogBefore = sizeOf(REAL_LOG);
const addedToRealLog = () => {
  if (realLogBefore === null) return sizeOf(REAL_LOG) === null ? '' : fs.readFileSync(REAL_LOG, 'utf8');
  const fd = fs.openSync(REAL_LOG, 'r');
  try {
    const length = Math.max(0, fs.fstatSync(fd).size - realLogBefore);
    const buffer = Buffer.alloc(length);
    fs.readSync(fd, buffer, 0, length, realLogBefore);
    return buffer.toString('utf8');
  } finally { fs.closeSync(fd); }
};

const FAKE_CURL = `#!/bin/bash
{ printf 'args %s\\n' "$*"
  printf 'session %s\\n' "$(cut -d' ' -f6 /proc/$$/stat)"
  printf 'stdin %s\\n' "$(readlink /proc/$$/fd/0)"; } >> "$HOME/curl.log"
sleep "\${FAKE_CURL_SLEEP:-0}"
[ "\${FAKE_CURL:-ok}" = offline ] && exit 6
echo '{"latitude":51.5,"current_units":{"temperature_2m":"°C","weather_code":"wmo code"},"current":{"time":"2026-10-09T18:45","interval":900,"temperature_2m":'"\${FAKE_CURL_TEMP:-11.6}"',"weather_code":'"\${FAKE_CURL_CODE:-61}"'}}'
`;

function setup(location = { mode: 'manual', lat: 51.50735, lon: -0.12776, label: 'Somewhere "lat":9' }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-weather-'));
  const home = path.join(root, 'home');
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, 'curl'), FAKE_CURL, { mode: 0o755 });
  const env = {
    HOME: home, PATH: `${bin}:/usr/bin:/bin`,
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'), XDG_RUNTIME_DIR: path.join(root, 'run'),
  };
  const t = {
    root, home, env,
    cache: path.join(home, '.cache', 'atmos', 'weather'),
    lock: path.join(home, '.cache', 'atmos', 'weather.lock'),
    curlLog: path.join(home, 'curl.log'),
    setLocation(value) {
      const file = path.join(env.XDG_CONFIG_HOME, 'atmos', 'extension-state', 'service-location.json');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (typeof value === 'string') fs.writeFileSync(file, value);
      else fs.writeFileSync(file, JSON.stringify({ format: 1, kind: 'service', id: 'location', data: { location: value, tookEarlier: true } }));
    },
    run(extra = {}) {
      const started = Date.now();
      const r = spawnSync('bash', [SCRIPT, 'weather'], { env: { ...env, ...extra }, encoding: 'utf8', timeout: 10000 });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr, ms: Date.now() - started };
    },
    curls: () => { try { return fs.readFileSync(t.curlLog, 'utf8').split('\n').filter(line => line.startsWith('args ')); } catch { return []; } },
    // The cache as the script writes it: the time, the place's key, the line.
    writeCache(ageSeconds, line, key = t.key()) {
      fs.mkdirSync(path.dirname(t.cache), { recursive: true, mode: 0o700 });
      fs.writeFileSync(t.cache, `${Math.floor(Date.now() / 1000) - ageSeconds}\t${key}\t${line}\n`);
    },
    key() {
      return spawnSync('bash', ['-c', "printf '%s,%s' 51.51 -0.13 | sha256sum | cut -c1-16"], { encoding: 'utf8' }).stdout.trim();
    },
    // The detached fetch, finished: no lock, nothing still asking.
    async settled(ms = 5000) {
      const until = Date.now() + ms;
      await new Promise(resolve => setTimeout(resolve, 150));
      while (Date.now() < until && fs.existsSync(t.lock)) await new Promise(resolve => setTimeout(resolve, 50));
      assert.ok(!fs.existsSync(t.lock), 'the lock is let go');
    },
    done: () => fs.rmSync(root, { recursive: true, force: true }),
  };
  if (location !== undefined) t.setLocation(location);
  return t;
}

test('fetched when nothing is kept: one line, in °C, asked with only the rounded coordinates', async () => {
  const t = setup();
  try {
    const r = t.run();
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'light rain, 12°C\n');
    assert.equal(r.stderr, '');
    await t.settled();
    assert.deepEqual(t.curls(), ['args -q -fsS --proto =https --max-time 10 --max-filesize 65536 -H User-Agent: -H Accept: https://api.open-meteo.com/v1/forecast?latitude=51.51&longitude=-0.13&current=temperature_2m,weather_code']);
    assert.doesNotMatch(fs.readFileSync(t.curlLog, 'utf8'), /Somewhere|51\.507|0\.127/, 'no label, no full precision');
    const kept = fs.readFileSync(t.cache, 'utf8');
    assert.match(kept, /^\d+\t[0-9a-f]{16}\tlight rain, 12°C\n$/);
    assert.doesNotMatch(kept, /51\.|0\.13|current|latitude/, 'neither the place nor the answer is kept');
    assert.equal(fs.statSync(t.cache).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(t.cache)).mode & 0o777, 0o700);
    assert.equal(fs.existsSync(path.join(t.env.XDG_STATE_HOME, 'atmos', 'session.log')), false, 'nothing logged');
  } finally { t.done(); }
});

test('the background fetch is detached: a session of its own, stdin from /dev/null', async () => {
  const t = setup();
  try {
    t.run();
    await t.settled();
    const log = fs.readFileSync(t.curlLog, 'utf8');
    const ownSession = fs.readFileSync('/proc/self/stat', 'utf8').split(') ')[1].split(' ')[3];
    assert.notEqual(log.match(/^session (\d+)$/m)[1], ownSession);
    assert.match(log, /^stdin \/dev\/null$/m);
  } finally { t.done(); }
});

test('a cached value under 30 minutes old is printed as it is, with nothing asked', () => {
  const t = setup();
  try {
    t.writeCache(60, 'overcast, 9°C');
    const r = t.run();
    assert.equal(r.status, 0);
    assert.equal(r.stdout, 'overcast, 9°C\n');
    assert.deepEqual(t.curls(), []);
  } finally { t.done(); }
});

test('a stale value is printed at once while the fetch goes on in the background', async () => {
  const t = setup();
  try {
    t.writeCache(3600, 'overcast, 9°C');
    const r = t.run({ FAKE_CURL_SLEEP: '2', FAKE_CURL_TEMP: '14.2', FAKE_CURL_CODE: '0' });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, 'overcast, 9°C\n');
    assert.ok(r.ms < 1000, `answered in ${r.ms} ms, not waiting for the fetch`);
    await t.settled();
    assert.match(fs.readFileSync(t.cache, 'utf8'), /\tclear sky, 14°C\n$/);
    assert.equal(t.curls().length, 1);
  } finally { t.done(); }
});

test('older than 6 hours, or from another place, it is not shown; offline then means nothing', async () => {
  for (const [age, key] of [[7 * 3600, undefined], [60, '0123456789abcdef']]) {
    const t = setup();
    try {
      t.writeCache(age, 'overcast, 9°C', key);
      const r = t.run({ FAKE_CURL: 'offline' });
      assert.equal(r.status, 1);
      assert.equal(r.stdout, '');
      assert.equal(r.stderr, '');
      await t.settled();
      assert.equal(t.curls().length, 1, 'asked again');
    } finally { t.done(); }
  }
});

test('offline with nothing kept: nothing printed, exit 1 within about a second, the lock let go', async () => {
  const t = setup();
  try {
    const r = t.run({ FAKE_CURL: 'offline' });
    assert.deepEqual([r.status, r.stdout, r.stderr], [1, '', '']);
    assert.ok(r.ms < 1600, `${r.ms} ms`);
    await t.settled();
    assert.equal(fs.existsSync(t.cache), false);
  } finally { t.done(); }
});

test('a slow answer is waited for a second at most, and kept for the next time', async () => {
  const t = setup();
  try {
    const r = t.run({ FAKE_CURL_SLEEP: '2' });
    assert.deepEqual([r.status, r.stdout], [1, '']);
    assert.ok(r.ms < 1600, `${r.ms} ms`);
    await t.settled();
    assert.equal(t.run().stdout, 'light rain, 12°C\n');
  } finally { t.done(); }
});

test('no location: nothing printed, exit 1, nothing asked', async () => {
  for (const location of ['no file', null, '', '{"format":1,"data":{"tookEarlier":true}}']) {
    const t = setup(null);
    try {
      if (location === 'no file') fs.rmSync(path.join(t.env.XDG_CONFIG_HOME, 'atmos'), { recursive: true });
      else if (typeof location === 'string') t.setLocation(location);
      const r = t.run();
      assert.deepEqual([r.status, r.stdout, r.stderr], [1, '', ''], String(location));
      await new Promise(resolve => setTimeout(resolve, 200));
      assert.deepEqual(t.curls(), []);
      assert.equal(fs.existsSync(t.lock), false);
    } finally { t.done(); }
  }
});

test('lat and lon must be plain numbers in range, or nothing is asked', async () => {
  const raw = (lat, lon) => `{"format":1,"data":{"location":{"mode":"manual","lat":${lat},"lon":${lon},"label":"x"}}}`;
  const bad = [
    ['1e5', '0'], ['"51.5"', '0'], ['51.5.1', '0'], ['51.5', '0;id'], ['51.5', '$(id)'], ['51.5', '0&x=1'],
    ['.5', '0'], ['5.', '0'], ['+5', '0'], ['--5', '0'], ['95', '0'], ['51', '181'], ['51', '-1000'], ['null', '0'],
  ];
  for (const [lat, lon] of bad) {
    const t = setup(null);
    try {
      t.setLocation(raw(lat, lon));
      const r = t.run();
      assert.deepEqual([r.status, r.stdout, r.stderr], [1, '', ''], `${lat}, ${lon}`);
      await new Promise(resolve => setTimeout(resolve, 150));
      assert.deepEqual(t.curls(), [], `${lat}, ${lon}: nothing asked`);
    } finally { t.done(); }
  }
  // Two places in one file: which one is meant isn't clear, so neither.
  const t = setup(null);
  try {
    t.setLocation('{"data":{"location":{"lat":1,"lon":2},"other":{"lat":3,"lon":4}}}');
    assert.equal(t.run().status, 1);
  } finally { t.done(); }
  for (const [lat, lon, asked] of [['-33.8688', '151.2093', 'latitude=-33.87&longitude=151.21'], ['0', '-180', 'latitude=0.00&longitude=-180.00'], ['90', '0.004', 'latitude=90.00&longitude=0.00']]) {
    const ok = setup(null);
    try {
      ok.setLocation(raw(lat, lon));
      assert.equal(ok.run().status, 0, `${lat}, ${lon}`);
      await ok.settled();
      assert.ok(ok.curls()[0].includes(`?${asked}&`), ok.curls()[0]);
    } finally { ok.done(); }
  }
});

test('one fetch at a time: a fresh lock is respected, a minute-old one is not', async () => {
  const t = setup();
  try {
    t.writeCache(3600, 'overcast, 9°C');
    fs.mkdirSync(t.lock);
    assert.equal(t.run().stdout, 'overcast, 9°C\n');
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.deepEqual(t.curls(), [], 'another terminal is fetching');
    assert.ok(fs.existsSync(t.lock), 'and its lock is left alone');

    const old = new Date(Date.now() - 120 * 1000);
    fs.utimesSync(t.lock, old, old);
    assert.equal(t.run().stdout, 'overcast, 9°C\n');
    await t.settled();
    assert.equal(t.curls().length, 1, 'a stale lock is taken over');
    assert.match(fs.readFileSync(t.cache, 'utf8'), /\tlight rain, 12°C\n$/);
  } finally { t.done(); }
});

test('several terminals at once, nothing kept: one fetch, and each prints it', async () => {
  const t = setup();
  try {
    const runs = Array.from({ length: 6 }, () => new Promise(resolve => {
      const child = spawn('bash', [SCRIPT, 'weather'], { env: { ...t.env, FAKE_CURL_SLEEP: '0.3' } });
      let out = '';
      child.stdout.on('data', chunk => { out += chunk; });
      child.on('close', status => resolve({ status, out }));
    }));
    const results = await Promise.all(runs);
    await t.settled();
    assert.equal(t.curls().length, 1);
    for (const r of results) assert.deepEqual(r, { status: 0, out: 'light rain, 12°C\n' });
  } finally { t.done(); }
});

test('nothing of these tests reaches the real session.log', () => {
  assert.doesNotMatch(addedToRealLog(), /light rain|overcast|clear sky|api\.open-meteo|atmos-weather-|curl/i);
});
