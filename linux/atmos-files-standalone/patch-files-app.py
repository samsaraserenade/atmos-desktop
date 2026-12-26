#!/usr/bin/env python3
"""Route double-clicked images to the desktop default image viewer (Gwenview), keeping videos in Atmos Viewer."""
import sys
from pathlib import Path

p = Path(sys.argv[1])
text = p.read_text(encoding="utf-8")
old = """    if (route === 'viewer' && await openInViewer(tab, item)) return;
    if (route === 'audio') { await playSong(tab, item); return; }
    await openWithApp(tab, item);"""
new = """    // Images open in the desktop's default image viewer (Gwenview); videos stay in Atmos Viewer.
    if (route === 'viewer' && M.kindOf(item) === 'image') { await openWithApp(tab, item); return; }
    if (route === 'viewer' && await openInViewer(tab, item)) return;
    if (route === 'audio') { await playSong(tab, item); return; }
    await openWithApp(tab, item);"""
if new in text:
    print("files-app.js already patched")
elif old in text:
    p.write_text(text.replace(old, new, 1), encoding="utf-8")
    print("Patched files-app.js")
else:
    raise SystemExit("files-app.js: expected openFile block not found")
