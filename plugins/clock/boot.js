// The taskbar's clock. A copy of this folder with your own words in tick() is a clock of your own.
import atmos from 'atmos-sdk';

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const date = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

let shown = '';
// Looked at every second, said when it changes: right within a second of waking from sleep.
function tick() {
  const now = new Date(), slot = { text: time.format(now), sub: day.format(now), title: date.format(now) };
  const said = JSON.stringify(slot);
  if (said === shown) return;
  shown = said;
  atmos.taskbar.set(slot).catch(() => { shown = ''; });
}
tick();
setInterval(tick, 1000);
