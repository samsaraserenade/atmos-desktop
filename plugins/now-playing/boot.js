import atmos from 'atmos-sdk';
import { slotFor } from './slot.js';

let players = [], state = {}, timer = null;
function show() {
  clearTimeout(timer);
  const next = slotFor(players, state);
  state = next.state;
  void atmos.taskbar.set(next.slot);
  if (next.again !== null) timer = setTimeout(show, next.again + 50);
}
atmos.nowPlaying.onChange(list => { players = list; show(); });
// A click: paused, or on again.
atmos.taskbar.onClick(() => { if (players[0]) void atmos.nowPlaying.control(players[0].id, 'toggle'); });
