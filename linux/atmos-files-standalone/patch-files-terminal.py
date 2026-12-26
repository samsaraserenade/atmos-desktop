#!/usr/bin/env python3
"""Add a 'Open Terminal Here' option to Atmos Files' folder background context menu (opens Konsole or Alacritty in the current folder)."""
import sys
from pathlib import Path

app_root = Path(sys.argv[1])  # resources/app


def patch(path: Path, old: str, new: str, label: str):
    text = path.read_text(encoding="utf-8")
    if new in text:
        return
    if old not in text:
        raise SystemExit(f"{label}: expected block not found in {path}")
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


# 1. icons.js: add a terminal icon to UI
icons = app_root / "core/system/files/icons.js"
icons_text = icons.read_text(encoding="utf-8")
if "terminal: ui(" not in icons_text:
    marker = "  preview: ui('<rect x=\"3.5\" y=\"4.5\" width=\"17\" height=\"15\" rx=\"2\"/><path d=\"M14 4.5v15\"/><path d=\"M16.5 8.5h1.5M16.5 11.5h1.5\"/>'),\n"
    addition = "  terminal: ui('<rect x=\"3\" y=\"4.5\" width=\"18\" height=\"15\" rx=\"2\"/><path d=\"m7 9 3 3-3 3M12.5 15h4.5\"/>'),\n"
    if marker not in icons_text:
        raise SystemExit("icons.js: preview marker not found")
    icons.write_text(icons_text.replace(marker, marker + addition, 1), encoding="utf-8")

# 2. files-app.js: backgroundMenu entry + helper
app = app_root / "core/system/files/files-app.js"
app_text = app.read_text(encoding="utf-8")
if "async function openTerminal(tab)" not in app_text:
    marker = "  function backgroundMenu(event) {\n"
    helper = """  async function openTerminal(tab) {
    if (tab.location.kind !== 'folder') return;
    try { await api.openTerminal(tab.location.path); } catch (error) { notice(M.errorText(error.code)); }
  }
"""
    if marker not in app_text:
        raise SystemExit("files-app.js: backgroundMenu marker not found")
    app_text = app_text.replace(marker, helper + marker, 1)
if "row('Open Terminal Here'" not in app_text:
    marker = "      ...(tab.writable ? [row('New folder', UI.newFolder, () => newFolder(tab)), row('New file', UI.newFile, () => newTextFile(tab))] : []),\n"
    addition = "      row('Open Terminal Here', UI.terminal, () => openTerminal(tab)),\n"
    if marker not in app_text:
        raise SystemExit("files-app.js: backgroundMenu items marker not found")
    app_text = app_text.replace(marker, marker + addition, 1)
app.write_text(app_text, encoding="utf-8")

# 3. preload.js: expose api.openTerminal under window.atmosCore.files
preload = app_root / "core/preload.js"
patch(preload,
      "      open: where => call('files:open', where),\n",
      "      open: where => call('files:open', where),\n      openTerminal: where => call('files:open-terminal', where),\n",
      "preload.js")

# 4. files-main.cjs: register files:open-terminal IPC channel
main = app_root / "core/system/files/host/files-main.cjs"
patch(main,
      "  _filesHandle('files:open', (_owner, where) => _files().open(where));\n",
      "  _filesHandle('files:open', (_owner, where) => _files().open(where));\n  _filesHandle('files:open-terminal', (_owner, where) => _files().openTerminal(where));\n",
      "files-main.cjs")

# 5. files-host.cjs: implement openTerminal(value)
host = app_root / "core/system/files/host/files-host.cjs"
patch(host,
      """    async open(value) {
      await current();
      const { path: asked, real } = await P.resolveRead(fsp, live, value);
      const stat = await fsp.stat(P.fsPath(real));
      if (stat.isDirectory()) return { folder: P.toIpc(asked) };
      if (!opener) throw fail('ENOSYS', 'Opening files isn\\u2019t available');
      return opener.open(real, stat);
    },
""",
      """    async open(value) {
      await current();
      const { path: asked, real } = await P.resolveRead(fsp, live, value);
      const stat = await fsp.stat(P.fsPath(real));
      if (stat.isDirectory()) return { folder: P.toIpc(asked) };
      if (!opener) throw fail('ENOSYS', 'Opening files isn\\u2019t available');
      return opener.open(real, stat);
    },

    /** Opens a terminal in a folder (Konsole or Alacritty): started detached, as an app. { ok }. */
    async openTerminal(value) {
      await current();
      const { real } = await P.resolveRead(fsp, live, value);
      const stat = await fsp.stat(P.fsPath(real));
      if (!stat.isDirectory()) throw fail('ENOTDIR', 'Not a folder');
      const cwd = P.textOf(real) || real;
      const env = { ...(appEnv || { PATH: '/usr/bin:/bin' }) };
      delete env.LC_ALL;
      const terminal = [
        ['/usr/bin/konsole', ['--workdir', cwd]],
        ['/usr/bin/alacritty', ['--working-directory', cwd]],
      ].find(([bin]) => {
        try { fs.accessSync(bin, fs.constants.X_OK); return true; } catch { return false; }
      });
      if (!terminal) throw fail('ENOAPP', 'No terminal found');
      const child = spawn(terminal[0], terminal[1], { cwd, env, detached: true, stdio: 'ignore' });
      child.on('error', () => {});
      child.unref();
      return { ok: true };
    },
""",
      "files-host.cjs")

print("Patched Atmos Files terminal support")
