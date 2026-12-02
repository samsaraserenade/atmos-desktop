// Its inputs as its frame is told them, without asking (atmos.bindings.onInputs and the custom properties Atmos
// sets): in a panel's own window too, from the start (scripts/e2e/settings-graph.cjs).
import atmos from 'atmos-sdk';

document.body.innerHTML = '<main style="padding:32px"><h2 style="margin:0;font-weight:500">Graph Probe</h2><p id="inputs"></p><p id="accent"></p></main>';
const accent = () => { document.getElementById('accent').textContent = getComputedStyle(document.documentElement).getPropertyValue('--atmos-input-accent').trim(); };
atmos.bindings.onInputs(inputs => { document.getElementById('inputs').textContent = JSON.stringify(inputs); accent(); });
accent();
setInterval(accent, 250);
