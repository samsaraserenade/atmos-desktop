#!/usr/bin/env python3
"""Let AppImage files be opened by their registered handler (e.g. CachyOS Package Installer) instead of being treated as unrunnable programs."""
import sys
from pathlib import Path

p = Path(sys.argv[1])
text = p.read_text(encoding="utf-8")

program_line = "  'application/vnd.appimage', 'application/x-iso9660-appimage', 'application/x-appimage',\n"
if program_line in text:
    text = text.replace(program_line, "", 1)

old_openable = """function openable(type, stat, hierarchy = NO_HIERARCHY) {
  if (!stat || !stat.isFile()) return { open: false, why: 'not-a-file' };
  if (!type) return { open: false, why: 'unknown' };
  const why = neverOpened(type, hierarchy);"""
new_openable = """function openable(type, stat, hierarchy = NO_HIERARCHY) {
  if (!stat || !stat.isFile()) return { open: false, why: 'not-a-file' };
  if (!type) return { open: false, why: 'unknown' };
  // AppImages are packages opened by an installer (CachyOS Package Installer), not scripts run directly here.
  if (type === 'application/vnd.appimage' || type === 'application/x-iso9660-appimage' || type === 'application/x-appimage') return { open: true };
  const why = neverOpened(type, hierarchy);"""

if new_openable not in text:
    if old_openable not in text:
        raise SystemExit("files-open.cjs: openable block not matched")
    text = text.replace(old_openable, new_openable, 1)

p.write_text(text, encoding="utf-8")
print("Patched files-open.cjs")
