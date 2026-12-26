# Atmos Monitor

A btop-style system monitor for [Atmos](https://github.com/samsaraserenade/atmos-desktop).
It runs a small pure Node collector in `main.cjs` and shows CPU, memory, GPU, network,
disk and processes in a glass panel, a compact taskbar popup and a taskbar slot.

## Files

| File | |
|---|---|
| `extension.json` | Manifest: panel, settings, boot, taskbar slot with popup, launcher commands |
| `main.cjs` | Main-process collector for /proc, smaps_rollup and nvidia-smi |
| `boot.js` | Poller, taskbar slot writer and launcher command handlers |
| `panel.js` | Dashboard with per-core bars, sparklines and a sortable process table |
| `popup.js` | Compact taskbar popup with live bars and top processes |
| `settings.js` | Poll interval, taskbar metric mode and GPU polling toggle |
| `tests/` | Node test runner tests for the parsers, boot poller and taskbar slot |

## Tests and packaging

```sh
npm test
npm run pack
```

`npm run pack` writes the package to `dist/`; keep any signing key outside this folder.
