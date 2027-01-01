# Device Monitor

How busy your PC is, and what's using it: the processor, memory, graphics card (NVIDIA's), disk and network, and every
app, which you can end. It comes with Atmos.

It started as [Sifr-Dev's Device Monitor](https://github.com/Sifr-Dev/atmos-device-monitor), and its history is here with it.

- `panel.js`: the window. It asks for a reading every second while it's open.
- `main.cjs`: starts the reader when the window asks, and ends it once the window has closed.
- `about.cjs`: what the PC is, for the line along the bottom.
- `icons.cjs`: the picture beside an app's or a plugin's name.
- `reader.cjs`: reads `/proc`, `nvidia-smi` and `ss` on a thread of its own, sorts the processes, and ends an app.

Per app, the network is its TCP connections: Linux doesn't count what UDP carries (calls, most games, some video), so the
total can be more than the list adds up to.

Its tests: `node --test plugins/device-monitor/tests/*.test.mjs`
