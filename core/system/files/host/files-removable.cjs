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
 */
const MOUNTABLE = new Set(['vfat', 'exfat', 'ntfs', 'ext2', 'ext3', 'ext4', 'btrfs', 'xfs', 'f2fs', 'iso9660', 'udf', 'hfsplus']);
const MIN_BYTES = 100 * 1024 * 1024;
const LSBLK = '/usr/bin/lsblk';
const UDISKSCTL = '/usr/bin/udisksctl';
const FINDMNT = '/usr/bin/findmnt';
const SETPRIV = '/usr/bin/setpriv'; // (util-linux, as findmnt is) ends findmnt with Atmos, even one killed
const SETTLE_MS = 800;
const MOUNTS_SETTLE_MS = 250;     // a burst of mount lines (a disk's partitions): one reload
const RESTART_MS = [1000, 5000, 30_000]; // findmnt ended: started again after these (the last kept)
const DEVICE = /^\/dev\/(sd[a-z]+\d*|mmcblk\d+(p\d+)?|nvme\d+n\d+(p\d+)?|vd[a-z]+\d*)$/;
const fail = (code, message) => Object.assign(new Error(message), { code });
// Where the system itself lives: never unmounted from Files.
const SYSTEM_MOUNTS = new Set(['/', '/boot', '/boot/efi', '/efi', '/home', '/usr', '/var', '/opt', '/srv', '/nix']);
// Partitions never offered for mounting (GPT type GUIDs): EFI system, Windows recovery, Microsoft reserved, BIOS boot.
const NOT_OFFERED_TYPES = new Set(['c12a7328-f81f-11d2-ba4b-00a0c93ec93b', 'de94bba4-06d1-4d40-a16a-bfd50179d6ac', 'e3c9e316-0b5c-4db8-817d-f92df00215ae', '21686148-6449-6e6f-744e-656564454649']);
const LSBLK_COLUMNS = 'KNAME,PATH,PKNAME,TYPE,SIZE,FSTYPE,LABEL,UUID,HOTPLUG,RM,TRAN,MOUNTPOINTS,PARTTYPE';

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
    out.push({
      path: item.path,
      parent: pkname ? `/dev/${pkname}` : null,
      type: item.type,
      size: Number(item.size) || 0,
      fstype: typeof item.fstype === 'string' ? item.fstype : null,
      label: typeof item.label === 'string' ? item.label : null,
      key: typeof item.uuid === 'string' ? `uuid:${item.uuid}` : `path:${item.path}`,
      // Some USB ports don't say they're hot-pluggable; the stick in one still is.
      hotplug: [item.hotplug, item.rm].some(value => value === true || value === '1' || value === 1) || item.tran === 'usb',
      parttype: typeof item.parttype === 'string' ? item.parttype.toLowerCase() : null,
      system: !!kname && systemDisks.has(diskOf(kname)),
      mountpoints: mountsOf(item).filter(where => where.startsWith('/')),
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
 * What the sidebar offers to mount: not mounted, a filesystem Files reads (never swap, LUKS, LVM), 100 MiB or
 * more, a partition (or a disk formatted whole), not on the system's own disk, not an EFI / recovery / reserved
 * partition. Removable or internal: [{ device, label, size, fsType, removable }].
 */
const offerable = devices => devices.filter(device => !device.mountpoints.length && !device.system && (device.type === 'part' || device.whole)
  && MOUNTABLE.has(device.fstype) && device.size >= MIN_BYTES && !NOT_OFFERED_TYPES.has(device.parttype))
  .map(device => ({ device: device.path, label: device.label, size: device.size, fsType: device.fstype, removable: device.hotplug }));

/**
 * createRemovable({ execFile, spawn, fs, onChange }): start(), stop(), mountPoints() (the mount points of every
 * hot-pluggable device: the sidebar's eject buttons), offers() (what the sidebar offers to mount), mount(device),
 * eject(mountPoint), unmount(mountPoint). `onChange()` after a drive came, went, mounted or ejected, here or
 * anywhere else (Files' windows read their places again).
 */
function createRemovable({ execFile, spawn = null, fs, onChange: told = () => {}, log = message => console.warn(message) }) {
  let changes = 0;
  const onChange = () => { changes++; told(); };
  const run = (file, args, timeout = 20_000) => new Promise(resolve => {
    execFile(file, args, { timeout, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } }, (error, stdout, stderr) => resolve({ ok: !error, stdout: String(stdout || ''), stderr: String(stderr || '') }));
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
      child = spawn(SETPRIV, ['--pdeathsig', 'TERM', FINDMNT, '--poll', '--noheadings', '--output', 'ACTION,TARGET'], { stdio: ['ignore', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } });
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
          if (!/^(sd|mmcblk|nvme|vd)/.test(String(name || ''))) return;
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
     * (text). Throws EINVAL (not one offered), EACCES (an internal disk: needs an administrator), ENOTSUP
     * (no udisks2), EFAIL (udisks said why).
     */
    async mount(device) {
      await scan();
      const found = offerable(devices).find(each => each.device === device);
      if (!found) throw fail('EINVAL', 'Not a drive to mount');
      if (!fs.existsSync(UDISKSCTL)) throw fail('ENOTSUP', 'udisks2 isn\'t installed');
      const entry = devices.find(each => each.path === device);
      if (entry) handled.add(entry.key); // mounted by you: not mounted again by the scan if you unmount it
      const done = await run(UDISKSCTL, ['mount', '--no-user-interaction', '-b', device]);
      await scan();
      onChange();
      if (!done.ok) throw fail(/NotAuthorized|not authorized/i.test(done.stderr) ? 'EACCES' : 'EFAIL', done.stderr.trim());
      const at = devices.find(each => each.path === device)?.mountpoints[0]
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
        const done = await run(UDISKSCTL, ['unmount', '--no-user-interaction', '-b', part.path], 0); // as long as it's still writing
        if (!done.ok) { await scan(); onChange(); throw fail(/busy/i.test(done.stderr) ? 'EBUSY' : 'EFAIL', done.stderr.trim()); }
      }
      // Off, so it can be pulled out (a card reader that can't power off: unmounted is still safe).
      await run(UDISKSCTL, ['power-off', '--no-user-interaction', '-b', disk], 0);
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
      const done = await run(UDISKSCTL, ['unmount', '--no-user-interaction', '-b', device.path], 0);
      await scan();
      onChange();
      if (!done.ok) throw fail(/busy/i.test(done.stderr) ? 'EBUSY' : /NotAuthorized|not authorized/i.test(done.stderr) ? 'EACCES' : 'EFAIL', done.stderr.trim());
      return { ok: true };
    },
  };
}

module.exports = { MIN_BYTES, parseLsblk, mountable, offerable, createRemovable };
