# Device Monitor

How busy your PC is, and what's using it: the processor, memory, graphics card (NVIDIA's) and disk, and every
app, which you can end. It comes with Atmos.

It started as [Sifr-Dev's Device Monitor](https://github.com/Sifr-Dev/atmos-device-monitor), and its history is here with it.

- `panel.js`: the window. It asks for a reading every second while it's open.
- `main.cjs`: starts the reader when the window asks, and ends it once the window has closed.
- `about.cjs`: what the PC is, for the page called This PC.
- `reader.cjs`: reads `/proc` and `nvidia-smi` on a thread of its own, sorts the processes, and ends an app.

Its tests: `node --test plugins/device-monitor/tests/*.test.mjs`
