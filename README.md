# Device Monitor

A system monitor for [Atmos](https://github.com/samsaraserenade/atmos-desktop).
It started as [Sifr-Dev's Device Monitor](https://github.com/Sifr-Dev/atmos-device-monitor), whose history it keeps.

It shows CPU, memory, GPU, network,
disk and processes in a glass panel, a compact taskbar popup and a taskbar slot. Atmos's own processes are shown by name.
The reading is done by `main.cjs`, in a process of its own, so it never holds Atmos up.

## Files

| File | |
|---|---|
| `extension.json` | Manifest: panel, settings, boot, taskbar slot with popup, launcher commands |
| `main.cjs` | Collector, in its own process, for /proc, smaps_rollup and nvidia-smi |
| `boot.js` | Poller, taskbar slot writer and launcher command handlers |
| `panel.js` | The window: five readings with their graphs, and the processes in three parts |
| `popup.js` | Compact taskbar popup with live bars and top processes |
| `settings.js` | Poll interval, taskbar metric mode and GPU polling toggle |
| `tests/` | Node test runner tests for the parsers, boot poller and taskbar slot |

## Tests and packaging

```sh
npm test
npm run pack
```

`npm run pack` writes the package to `dist/`; keep any signing key outside this folder.
