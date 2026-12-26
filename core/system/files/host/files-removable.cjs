'use strict';
/**
 * Atmos Files' removable drives (docs/ATMOS_FILES.md): USB sticks and memory cards mounted as
 * they're plugged in, and ejected from the sidebar (unmounted, then powered off: safe to pull out).
 *
 * Through udisks2 (udisksctl), as you, never as root: polkit lets whoever sits at the computer mount
 * removable drives, under /run/media/<you>/<label>, where Files lists drives (files-places.cjs). Without
 * udisks2 nothing is mounted (said once in the log) and drives mounted by hand still show.
 *
 * What's mounted: a hot-pluggable partition (or a whole stick with no partitions) with a filesystem
 * Files reads, of 100 MiB or more (a stick's own small boot partition, Ventoy's VTOYEFI, left alone).
 * Found with lsblk; watched through /dev (a device node added or removed), scanned once it settles.
 * A drive you ejected, or one that wouldn't mount, isn't tried again until it's plugged in again.
 *
 * Mounts made or undone anywhere else (a terminal, another app, udisks' own automount) are watched too:
 * findmnt --poll, run as long as Files is on (started again if it ends), Files' windows told each time.
 *
 * What can be mounted from the sidebar (offers()): a partition (or a whole disk) with a filesystem Files
 * reads, not mounted, of 100 MiB or more, not on the disk the system runs from (whatever is mounted at /,
 * /boot, /home… or used as swap, through LUKS and LVM), not an EFI, Windows recovery or BIOS boot partition.
 * A removable one mounts as you; an internal one needs an administrator (polkit asks, and Atmos runs no
 * agent to ask with), said as EACCES with what to type in a Terminal instead.
 *
 * A locked BitLocker partition is offered too (encrypted: 'bitlocker'): choosing it asks for its password
 * or recovery key, which udisksctl reads from a private 0600 key file (never argv), unlocks the volume,
 * then mounts the cleartext device with polkit allowed to ask. An already unlocked cleartext device is
 * offered on its own. BitLocker volumes are never mounted automatically on plug-in (a password is needed).
 */
const path = require('path');
const os = require('os');

const MOUNTABLE = new Set(['vfat', 'exfat', 'ntfs', 'ext2', 'ext3', 'ext4', 'btrfs', 'xfs', 'f2fs', 'iso9660', 'udf', 'hfsplus']);
const MIN_BYTES = 100 * 1024 * 1024;
const LSBLK = '/usr/bin/lsblk';
const UDISKSCTL = '/usr/bin/udisksctl';
const FINDMNT = '/usr/bin/findmnt';
const SETTLE_MS = 800;
const MOUNTS_SETTLE_MS = 250;     // a burst of mount lines (a disk's partitions): one reload
const RESTART_MS = [1000, 5000, 30_000]; // findmnt ended: started again after these (the last kept)
const DEVICE = /^\/dev\/(sd[a-z]+\d*|mmcblk\d+(p\d+)?|nvme\d+n\d+(p\d+)?|vd[a-z]+\d*|dm-\d+|mapper\/[^/\s]+)$/;
const BITLOCKER = /^bitlocker$/i;
const fail = (code, message) => Object.assign(new Error(message), { code });
// Where the system itself lives: never unmounted from Files.
const SYSTEM_MOUNTS = new Set(['/', '/boot', '/boot/efi', '/efi', '/home', '/usr', '/var', '/opt', '/srv', '/nix']);
// Partitions never offered for mounting (GPT type GUIDs): EFI system, Windows recovery, Microsoft reserved, BIOS boot.
const NOT_OFFERED_TYPES = new Set(['c12a7328-f81f-11d2-ba4b-00a0c93ec93b', 'de94bba4-06d1-4d40-a16a-bfd50179d6ac', 'e3c9e316-0b5c-4db8-817d-f92df00215ae', '21686148-6449-6e6f-744e-656564454649']);
const LSBLK_COLUMNS = 'KNAME,PATH,PKNAME,TYPE,SIZE,FSTYPE,LABEL,UUID,HOTPLUG,MOUNTPOINTS,PARTTYPE';

/**
 * lsblk's JSON (-J -b -o ${LSBLK_COLUMNS}, a tree or flat, as util-linux prints it): its devices, flat. Each
 * marked `system` when its disk is the one the system runs from: something on it (a LUKS or LVM device
 * inside it too) mounted at /, /boot, /home… or used as swap.
 */
function parseLsblk(text) {
  let tree;
  try { tree = JSON.parse(text); } catch { return []; }
  const raw = [];
  const walk = (list, parentKname) => {
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || typeof item !== 'object') continue;
      const kname = typeof item.kname === 'string' ? item.kname : typeof item.path === 'string' ? item.path.replace(/^\/dev\//, '') : null;
      raw.push({ item, kname, pkname: typeof item.pkname === 'string' ? item.pkname : parentKname });
      walk(item.children, kname);
    }
  };
  walk(tree?.blockdevices, null);
  // Each device's whole disk (the top of its chain of parents), by kernel name.
  const parentOf = new Map(raw.filter(each => each.kname).map(each => [each.kname, each.pkname]));
  const diskOf = kname => {
    let at = kname;
    for (let steps = 0; steps < 16 && parentOf.get(at); steps++) at = parentOf.get(at);
    return at;
  };
  const mountsOf = item => (Array.isArray(item.mountpoints) ? item.mountpoints : []).filter(where => typeof where === 'string');
  const systemDisks = new Set(raw.filter(each => each.kname && mountsOf(each.item).some(where => SYSTEM_MOUNTS.has(where) || where === '[SWAP]')).map(each => diskOf(each.kname)));
  const out = [];
  for (const { item, kname, pkname } of raw) {
    if (typeof item.path !== 'string' || !DEVICE.test(item.path)) continue;
    const uuid = typeof item.uuid === 'string' ? item.uuid : null;
    out.push({
      path: item.path,
      parent: pkname ? `/dev/${pkname}` : null,
      type: item.type,
      size: Number(item.size) || 0,
      fstype: typeof item.fstype === 'string' ? item.fstype : null,
      label: typeof item.label === 'string' ? item.label : null,
      uuid,
      key: uuid ? `uuid:${uuid}` : `path:${item.path}`,
      hotplug: item.hotplug === true || item.hotplug === '1' || item.hotplug === 1,
      parttype: typeof item.parttype === 'string' ? item.parttype.toLowerCase() : null,
      system: !!kname && systemDisks.has(diskOf(kname)),
      mountpoints: mountsOf(item).filter(where => where.startsWith('/')),
      crypt: item.type === 'crypt',
    });
  }
  // A whole disk with partitions isn't itself a candidate; one without (a stick formatted whole) is.
  const parents = new Set(out.map(device => device.parent).filter(Boolean));
  return out.map(device => ({ ...device, whole: device.type === 'disk' && !parents.has(device.path) }));
}

/** The devices worth mounting: hot-pluggable, a filesystem Files reads, big enough, a partition (or a whole stick). */
const mountable = devices => devices.filter(device => device.hotplug && (device.type === 'part' || device.whole)
  && MOUNTABLE.has(device.fstype) && device.size >= MIN_BYTES);

/**
 * What the sidebar offers to mount: not mounted, 100 MiB or more, not on the system's own disk, not an
 * EFI / recovery / reserved partition. A filesystem Files reads: a partition or a disk formatted whole
 * (removable or internal), or a cleartext device already unlocked (type crypt). A BitLocker volume still
 * locked is offered too ({ encrypted: 'bitlocker' }), and unlocked when chosen with its password; once its
 * cleartext device is mapped only that device is offered. [{ device, label, size, fsType, removable, encrypted }].
 */
const offerable = devices => {
  const out = [];
  for (const device of devices) {
    if (device.mountpoints.length || device.system || device.size < MIN_BYTES) continue;
    if (device.type === 'crypt') {
      if (MOUNTABLE.has(device.fstype)) out.push({ device: device.path, label: device.label || device.uuid || null, size: device.size, fsType: device.fstype, removable: device.hotplug, encrypted: null, cleartext: true });
      continue;
    }
    if (!(device.type === 'part' || device.whole) || NOT_OFFERED_TYPES.has(device.parttype)) continue;
    if (BITLOCKER.test(String(device.fstype || ''))) {
      if (devices.some(other => other.type === 'crypt' && other.parent === device.path)) continue;
      out.push({ device: device.path, label: device.label, size: device.size, fsType: device.fstype, removable: device.hotplug, encrypted: 'bitlocker' });
      continue;
    }
    if (MOUNTABLE.has(device.fstype)) out.push({ device: device.path, label: device.label, size: device.size, fsType: device.fstype, removable: device.hotplug, encrypted: null });
  }
  return out;
};

/**
 * createRemovable({ execFile, spawn, fs, onChange }): start(), stop(), mountPoints() (the mount points of every
 * hot-pluggable device: the sidebar's eject buttons), offers() (what the sidebar offers to mount), mount(device),
 * eject(mountPoint), unmount(mountPoint). `onChange()` after a drive came, went, mounted or ejected, here or
 * anywhere else (Files' windows read their places again).
 */
function createRemovable({ execFile, spawn = null, fs, onChange: told = () => {}, log = message => console.warn(message) }) {
  let changes = 0;
  const onChange = () => { changes++; told(); };
  const run = (file, args, { interactive = false, timeout = 20_000 } = {}) => new Promise(resolve => {
    const env = interactive ? { ...process.env, PATH: '/usr/bin:/bin', LC_ALL: 'C' } : { PATH: '/usr/bin:/bin', LC_ALL: 'C' };
    execFile(file, args, { timeout, env }, (error, stdout, stderr) => resolve({ ok: !error, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
  let devices = [];
  const handled = new Set(); // keys tried (mounted, failed, or ejected): not again until the device goes
  let timer = null, watcher = null, scanning = null, again = false, saidNoUdisks = false;
  let started = false, mountWatch = null, mountTimer = null, restartTimer = null, restarts = 0;

  async function scan() {
    if (scanning) { again = true; return scanning; }
    scanning = (async () => {
      do {
        again = false;
        const listed = await run(LSBLK, ['-J', '-b', '-o', LSBLK_COLUMNS]);
        if (!listed.ok) return;
        const before = JSON.stringify(devices.map(device => [device.path, device.mountpoints]));
        devices = parseLsblk(listed.stdout);
        const present = new Set(devices.map(device => device.key));
        for (const key of [...handled]) if (!present.has(key)) handled.delete(key);
        let changed = before !== JSON.stringify(devices.map(device => [device.path, device.mountpoints]));
        for (const device of mountable(devices)) {
          if (device.mountpoints.length || handled.has(device.key)) continue;
          handled.add(device.key);
          if (!fs.existsSync(UDISKSCTL)) {
            if (!saidNoUdisks) { saidNoUdisks = true; log('[files] a USB drive is plugged in, but udisks2 isn\'t installed: it isn\'t mounted (pacman -S udisks2)'); }
            continue;
          }
          const mounted = await run(UDISKSCTL, ['mount', '--no-user-interaction', '-b', device.path]);
          if (!mounted.ok) log(`[files] ${device.path} didn't mount: ${mounted.stderr.trim().slice(0, 160)}`);
          changed = true;
          again = true; // its mount point, read again
        }
        if (changed) onChange();
      } while (again);
    })().finally(() => { scanning = null; });
    return scanning;
  }

  const unauthorized = text => /NotAuthorized|not authorized|Authentication is required|dismissed|denied|No authentication agent/i.test(String(text || ''));
  const cleartextOf = device => devices.find(each => each.type === 'crypt' && each.parent === device)?.path ?? null;
  // A locked BitLocker volume unlocked through udisks: the password (or recovery key) is written to a 0600
  // file in a 0700 directory udisksctl reads and removes at once, never a command argument. Returns the
  // cleartext device (/dev/dm-N). Throws EACCES (authorization declined) or EAUTH (password not accepted).
  async function unlockBitLocker(device, password) {
    let dir = null, keyFile = null;
    try {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atmos-bitlk-'));
      keyFile = path.join(dir, 'key');
      fs.writeFileSync(keyFile, password, { mode: 0o600 });
      const done = await run(UDISKSCTL, ['unlock', '--key-file', keyFile, '-b', device], { interactive: true, timeout: 120_000 });
      const said = done.stderr.trim();
      if (done.ok) {
        const out = done.stdout.trim();
        const fromOut = /(\/dev\/(?:dm-\d+|mapper\/\S+))/.exec(out)?.[1]?.replace(/[.,;]+$/, '') ?? null;
        await scan();
        const target = cleartextOf(device) || fromOut;
        if (!target) throw fail('EFAIL', 'Unlocked, but the cleartext device is not known');
        return target;
      }
      if (unauthorized(said)) throw fail('EACCES', said);
      await scan();
      const opened = /already/i.test(said) ? cleartextOf(device) : null;
      if (opened) return opened;
      throw fail('EAUTH', said || 'The password was not accepted');
    } finally {
      try { if (keyFile) fs.unlinkSync(keyFile); if (dir) fs.rmdirSync(dir); } catch { /* gone */ }
    }
  }

  // A mount or unmount anywhere (findmnt --poll prints a line for each): lsblk read again, Files told once.
  function mountsChanged() {
    clearTimeout(mountTimer);
    mountTimer = setTimeout(async () => {
      const before = changes;
      await scan();
      if (changes === before) onChange();
    }, MOUNTS_SETTLE_MS);
    mountTimer.unref?.();
  }
  function watchMounts() {
    if (!started || !spawn || mountWatch) return;
    if (!fs.existsSync(FINDMNT)) { log('[files] findmnt isn\'t there: mounts made elsewhere show when Files is opened again'); return; }
    let child;
    try {
      child = spawn(FINDMNT, ['--poll', '--noheadings', '--output', 'ACTION,TARGET'], { stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
    } catch (error) { log(`[files] findmnt didn't start: ${error.message}`); return; }
    mountWatch = child;
    const began = Date.now();
    child.stdout?.on('data', () => mountsChanged());
    child.on('error', () => {});
    child.once('exit', () => {
      if (mountWatch === child) mountWatch = null;
      if (!started) return;
      // Ended (killed, crashed): started again, sooner if it had been running a while.
      if (Date.now() - began > 60_000) restarts = 0;
      const wait = RESTART_MS[Math.min(restarts++, RESTART_MS.length - 1)];
      restartTimer = setTimeout(() => { restartTimer = null; watchMounts(); mountsChanged(); }, wait);
      restartTimer.unref?.();
    });
  }

  return {
    /** Watching for drives and mounts (again: nothing more). */
    start() {
      if (started || !fs.existsSync(LSBLK)) return;
      started = true;
      void scan();
      watchMounts();
      try {
        watcher = fs.watch('/dev', { persistent: false }, (_type, name) => {
          if (!/^(sd|mmcblk|nvme|vd|dm|mapper)/.test(String(name || ''))) return;
          clearTimeout(timer);
          timer = setTimeout(() => { void scan(); }, SETTLE_MS);
          timer.unref?.();
        });
        watcher.on('error', () => {});
      } catch { /* no watching: what was there at the start */ }
    },
    stop() {
      started = false;
      clearTimeout(timer); clearTimeout(mountTimer); clearTimeout(restartTimer);
      try { watcher?.close(); } catch { /* gone */ }
      watcher = null;
      const child = mountWatch;
      mountWatch = null;
      try { child?.kill(); } catch { /* gone */ }
    },
    get running() { return started; },
    scan,
    /** The mount points (text) of every hot-pluggable device mounted now. */
    mountPoints: () => new Set(devices.filter(device => device.hotplug).flatMap(device => device.mountpoints)),
    /** What the sidebar offers to mount (offerable), as of the last scan. */
    offers: () => offerable(devices),
    /**
     * `device` (one offers() lists now, by lsblk read again) mounted through udisks, as you: its mount point
     * (text). A locked BitLocker volume is unlocked first with `password` (its password or recovery key) and
     * its cleartext device mounted (interactive: polkit may ask an administrator). Throws EINVAL (not one
     * offered), EACCES (an administrator declined / an internal disk needs one), EAUTH (the password wasn't
     * accepted), ENOTSUP (no udisks2), EFAIL (udisks said why).
     */
    async mount(device, password = null) {
      await scan();
      const found = offerable(devices).find(each => each.device === device);
      if (!found) throw fail('EINVAL', 'Not a drive to mount');
      if (!fs.existsSync(UDISKSCTL)) throw fail('ENOTSUP', 'udisks2 isn\'t installed');
      let target = device;
      let interactive = false;
      if (found.encrypted === 'bitlocker') {
        if (typeof password !== 'string' || !password.length) throw fail('EINVAL', 'A password is needed to unlock this drive');
        target = await unlockBitLocker(device, password);
        interactive = true;
      } else if (found.cleartext) interactive = true;
      const entry = devices.find(each => each.path === target) || devices.find(each => each.path === device);
      if (entry) handled.add(entry.key); // mounted by you: not mounted again by the scan if you unmount it
      const done = await run(UDISKSCTL, ['mount', ...(interactive ? [] : ['--no-user-interaction']), '-b', target], interactive ? { interactive: true, timeout: 120_000 } : {});
      await scan();
      onChange();
      if (!done.ok) throw fail(unauthorized(done.stderr) ? 'EACCES' : 'EFAIL', done.stderr.trim());
      const at = devices.find(each => each.path === target)?.mountpoints[0]
        ?? /^Mounted \S+ at (\/.*?)\.?$/m.exec(done.stdout)?.[1];
      if (!at) throw fail('EFAIL', 'Mounted, but where isn\'t known');
      return { path: at };
    },
    /**
     * The removable drive mounted at `mountPoint` ejected: every partition of its disk unmounted, then
     * the disk powered off (it can be pulled out). Throws EINVAL (not a removable drive), EBUSY (still
     * in use: a file open on it), ENOTSUP (no udisks2).
     */
    async eject(mountPoint) {
      await scan();
      const device = devices.find(each => each.hotplug && each.mountpoints.includes(mountPoint));
      if (!device) throw fail('EINVAL', 'Not a removable drive');
      if (!fs.existsSync(UDISKSCTL)) throw fail('ENOTSUP', 'udisks2 isn\'t installed');
      const disk = device.parent || device.path;
      const parts = devices.filter(each => (each.parent || each.path) === disk);
      for (const part of parts) {
        handled.add(part.key);
        if (!part.mountpoints.length) continue;
        const done = await run(UDISKSCTL, ['unmount', '--no-user-interaction', '-b', part.path]);
        if (!done.ok) { await scan(); onChange(); throw fail(/busy/i.test(done.stderr) ? 'EBUSY' : 'EFAIL', done.stderr.trim()); }
      }
      // Off, so it can be pulled out (a card reader that can't power off: unmounted is still safe).
      await run(UDISKSCTL, ['power-off', '--no-user-interaction', '-b', disk]);
      await scan();
      onChange();
      return { ok: true };
    },
    /**
     * The drive mounted at `mountPoint` unmounted (a USB stick stays powered; the Windows partition, a second
     * disk). Through udisks as you, never as root: one Atmos or you mounted through udisks comes off; one
     * mounted by root (sudo mount, fstab) is refused by polkit, as EACCES. Never the system's own mounts.
     * Throws EINVAL (not a drive's mount), EBUSY (in use), EACCES (needs an administrator), ENOTSUP (no udisks2).
     */
    async unmount(mountPoint) {
      if (SYSTEM_MOUNTS.has(mountPoint)) throw fail('EINVAL', 'A system mount');
      await scan();
      const device = devices.find(each => each.mountpoints.includes(mountPoint));
      if (!device) throw fail('EINVAL', 'Not a drive');
      if (!fs.existsSync(UDISKSCTL)) throw fail('ENOTSUP', 'udisks2 isn\'t installed');
      handled.add(device.key); // a stick unmounted by hand isn't mounted again until it's plugged in again
      const done = await run(UDISKSCTL, ['unmount', '--no-user-interaction', '-b', device.path]);
      await scan();
      onChange();
      if (!done.ok) throw fail(/busy/i.test(done.stderr) ? 'EBUSY' : /NotAuthorized|not authorized/i.test(done.stderr) ? 'EACCES' : 'EFAIL', done.stderr.trim());
      return { ok: true };
    },
  };
}

module.exports = { MIN_BYTES, parseLsblk, mountable, offerable, createRemovable };
