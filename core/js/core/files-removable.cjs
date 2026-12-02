'use strict';
/**
 * Atmos Files' removable drives (docs/ATMOS_FILES.md, "Drives"): USB sticks and memory cards mounted as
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
 */
const MOUNTABLE = new Set(['vfat', 'exfat', 'ntfs', 'ext2', 'ext3', 'ext4', 'btrfs', 'xfs', 'f2fs', 'iso9660', 'udf', 'hfsplus']);
const MIN_BYTES = 100 * 1024 * 1024;
const LSBLK = '/usr/bin/lsblk';
const UDISKSCTL = '/usr/bin/udisksctl';
const SETTLE_MS = 800;
const DEVICE = /^\/dev\/(sd[a-z]+\d*|mmcblk\d+(p\d+)?|nvme\d+n\d+(p\d+)?|vd[a-z]+\d*)$/;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** lsblk's JSON (-J -b -o PATH,PKNAME,TYPE,SIZE,FSTYPE,LABEL,UUID,HOTPLUG,MOUNTPOINTS): its devices, flat. */
function parseLsblk(text) {
  let tree;
  try { tree = JSON.parse(text); } catch { return []; }
  const out = [];
  const walk = list => {
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || typeof item.path !== 'string' || !DEVICE.test(item.path)) continue;
      out.push({
        path: item.path,
        parent: typeof item.pkname === 'string' ? `/dev/${item.pkname}` : null,
        type: item.type,
        size: Number(item.size) || 0,
        fstype: typeof item.fstype === 'string' ? item.fstype : null,
        label: typeof item.label === 'string' ? item.label : null,
        key: typeof item.uuid === 'string' ? `uuid:${item.uuid}` : `path:${item.path}`,
        hotplug: item.hotplug === true || item.hotplug === '1' || item.hotplug === 1,
        mountpoints: (Array.isArray(item.mountpoints) ? item.mountpoints : []).filter(where => typeof where === 'string' && where.startsWith('/')),
      });
      walk(item.children);
    }
  };
  walk(tree?.blockdevices);
  // A whole disk with partitions isn't itself a candidate; one without (a stick formatted whole) is.
  const parents = new Set(out.map(device => device.parent).filter(Boolean));
  return out.map(device => ({ ...device, whole: device.type === 'disk' && !parents.has(device.path) }));
}

/** The devices worth mounting: hot-pluggable, a filesystem Files reads, big enough, a partition (or a whole stick). */
const mountable = devices => devices.filter(device => device.hotplug && (device.type === 'part' || device.whole)
  && MOUNTABLE.has(device.fstype) && device.size >= MIN_BYTES);

/**
 * createRemovable({ execFile, fs, onChange }): start(), stop(), mountPoints() (the mount points of every
 * hot-pluggable device: the sidebar's eject buttons), eject(mountPoint). `onChange()` after a drive came,
 * went, mounted or ejected (Files' windows read their places again).
 */
function createRemovable({ execFile, fs, onChange = () => {}, log = message => console.warn(message) }) {
  const run = (file, args) => new Promise(resolve => {
    execFile(file, args, { timeout: 20_000, env: { PATH: '/usr/bin:/bin', LC_ALL: 'C' } }, (error, stdout, stderr) => resolve({ ok: !error, stdout: String(stdout || ''), stderr: String(stderr || '') }));
  });
  let devices = [];
  const handled = new Set(); // keys tried (mounted, failed, or ejected): not again until the device goes
  let timer = null, watcher = null, scanning = null, again = false, saidNoUdisks = false;

  async function scan() {
    if (scanning) { again = true; return scanning; }
    scanning = (async () => {
      do {
        again = false;
        const listed = await run(LSBLK, ['-J', '-b', '-o', 'PATH,PKNAME,TYPE,SIZE,FSTYPE,LABEL,UUID,HOTPLUG,MOUNTPOINTS']);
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

  return {
    start() {
      if (!fs.existsSync(LSBLK)) return;
      void scan();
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
    stop() { clearTimeout(timer); try { watcher?.close(); } catch { /* gone */ } },
    scan,
    /** The mount points (text) of every hot-pluggable device mounted now. */
    mountPoints: () => new Set(devices.filter(device => device.hotplug).flatMap(device => device.mountpoints)),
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
  };
}

module.exports = { MIN_BYTES, parseLsblk, mountable, createRemovable };
