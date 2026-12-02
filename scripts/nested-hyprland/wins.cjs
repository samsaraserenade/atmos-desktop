// Test apps for the nested Hyprland: plain-coloured Electron windows, each titled. TRY_WINDOWS: [{ title, w, h, colour, moving }].
const { app, BrowserWindow } = require('electron');
const specs = JSON.parse(process.env.TRY_WINDOWS || '[]');
app.whenReady().then(() => {
  for (const spec of specs) {
    const win = new BrowserWindow({ width: spec.w, height: spec.h, title: spec.title, backgroundColor: spec.colour, show: true });
    // moving: a bar going across and back for ever (a window that draws every frame: is it drawn again while zoomed out?).
    const moving = spec.moving ? '<div style="position:fixed;left:0;top:0;width:25%;height:100%;background:white;animation:go 1s linear infinite alternate"></div><style>@keyframes go{to{transform:translateX(300%)}}</style>' : '';
    win.loadURL(`data:text/html,${encodeURIComponent(`<title>${spec.title}</title><body style="margin:0;background:${spec.colour};color:white;font:40px sans-serif;display:grid;place-items:center;height:100vh">${spec.title}${moving}</body>`)}`);
  }
});
app.on('window-all-closed', () => app.quit());
