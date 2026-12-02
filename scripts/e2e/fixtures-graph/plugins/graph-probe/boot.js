// What its inputs are, as Atmos tells them (atmos.bindings, SDK 1.13), and its output set on request: for
// scripts/e2e/settings-graph.cjs, which reads window.__probe in this frame.
import atmos from 'atmos-sdk';

const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const probe = window.__probe = { inputs: await atmos.bindings.inputs(), changes: 0, vars: {} };
const read = () => { probe.vars = { accent: css('--atmos-input-accent'), speed: css('--atmos-input-speed'), background: css('--atmos-input-background-opacity'), backgroundBlur: css('--atmos-input-background-blur') }; };
read();
atmos.bindings.onInputs((inputs, changed) => {
  probe.inputs = inputs;
  probe.changes += 1;
  probe.changed = changed;
  read();
});
window.__probeSet = value => atmos.bindings.set('level', value).then(() => 'set', error => `${error.name}: ${error.message}`);
