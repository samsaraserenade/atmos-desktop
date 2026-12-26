#!/usr/bin/env python3
"""BreezeX-Dark as published, made small: linux/cursors/README.md says why.

  shrink.py <upstream BreezeX-Dark.tar.xz> <out .tar.xz>

Keeps the sizes Atmos offers (24, 32, 40, 48) at every scale, cuts the empty border off each picture (its hotspot
moved with it), and plays the two loading cursors at 50 pictures a second rather than 100, as long as before.
"""
import io, struct, sys, tarfile

SIZES = (24, 32, 40, 48, 64, 80, 96)
IMAGE, KEEP_MS = 0xfffd0002, 20


def pictures(data):
    magic, _, _, count = struct.unpack_from('<4sIII', data)
    assert magic == b'Xcur'
    for n in range(count):
        kind, size, at = struct.unpack_from('<III', data, 16 + 12 * n)
        if kind != IMAGE: continue
        width, height, x, y, delay = struct.unpack_from('<5I', data, at + 16)
        yield size, width, height, x, y, delay, data[at + 36:at + 36 + width * height * 4]


def border(frames):
    """What's drawn on in any of the frames, and the hotspot: left, top, right, bottom."""
    left, top, right, bottom = 10**6, 10**6, 0, 0
    for _, width, height, x, y, _, pixels in frames:
        left, top, right, bottom = min(left, x), min(top, y), max(right, x + 1), max(bottom, y + 1)
        for row in range(height):
            line = pixels[row * width * 4:(row + 1) * width * 4]
            drawn = [at for at in range(width) if any(line[at * 4:at * 4 + 4])]
            if drawn: left, top, right, bottom = min(left, drawn[0]), min(top, row), max(right, drawn[-1] + 1), max(bottom, row + 1)
    return left, top, min(right, frames[0][1]), min(bottom, frames[0][2])


def shrink(data, sizes=SIZES, crop=True, thin=True):
    out = []
    for size in sizes:
        frames = [item for item in pictures(data) if item[0] == size]
        if thin and len(frames) > 1 and frames[0][5] * 2 <= KEEP_MS:
            frames = [(*frame[:5], frame[5] + after[5], frame[6]) for frame, after in zip(frames[::2], frames[1::2])]
        left, top, right, bottom = border(frames) if crop else (0, 0, frames[0][1], frames[0][2])
        for _, width, _, x, y, delay, pixels in frames:
            cut = b''.join(pixels[(row * width + left) * 4:(row * width + right) * 4] for row in range(top, bottom))
            out.append((size, struct.pack('<9I', 36, IMAGE, size, 1, right - left, bottom - top, x - left, y - top, delay) + cut))
    at, toc = 16 + 12 * len(out), b''
    for size, chunk in out:
        toc += struct.pack('<III', IMAGE, size, at)
        at += len(chunk)
    return struct.pack('<4sIII', b'Xcur', 16, 0x10000, len(out)) + toc + b''.join(chunk for _, chunk in out)


if __name__ == '__main__':
    with tarfile.open(sys.argv[1]) as theirs, tarfile.open(sys.argv[2], 'w:xz', preset=9) as ours:
        for member in theirs:
            if not member.isfile(): ours.addfile(member); continue
            data = theirs.extractfile(member).read()
            if data[:4] == b'Xcur': data = shrink(data)
            member.size = len(data)
            ours.addfile(member, io.BytesIO(data))
