### Files #12 — selection totals, 2026-12-29

Base: `0e52b2d`. `env -u NO_COLOR TERM=xterm-256color LC_ALL=C.UTF-8 npm run test:all`
exited 0: all six suites passed (two core tests skipped).

Headless Electron, isolated profile, indexing off: select Blue, then Ctrl+A.
Blue contains 123 B in a nested folder, Green contains 234 B, Empty is
empty, and plain.txt is 99 B. Observed:

```
Single folder: preview 123 B
Mixed: footer "4 of 4 items selected · 456 B", preview "456 B"
Size cells: Blue "", Empty "", Green "", plain.txt "99 B"
```

Regression tests: `core/system/files/files-model.test.cjs` (reuse, partial
totals and selection changes), `core/system/files/host/files-host.test.cjs`
(unreadable subtree).
