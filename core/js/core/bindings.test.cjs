// bindings.js: values along the wires (22 Oct) -- types, inputs with values of their own, variables, CSS, and
// what a version 2 save becomes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// Every temporary folder made here, removed once the tests are done.
const temps = [];
test.after(() => { for (const dir of temps) fs.rmSync(dir, { recursive: true, force: true }); });
const tempDir = (...args) => { const dir = fs.mkdtempSync(...args); temps.push(dir); return dir; };

const appDir = path.resolve(__dirname, '..');

/** persist.js and bindings.js in a folder of their own, over `coreState` saved (or nothing). */
async function load(coreState = null) {
  const dir = tempDir(path.join(os.tmpdir(), 'atmos-bindings-test-'));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.mkdirSync(path.join(dir, 'core'));
  fs.copyFileSync(path.join(appDir, 'persist.js'), path.join(dir, 'persist.js'));
  fs.copyFileSync(path.join(appDir, 'core/bindings.js'), path.join(dir, 'core/bindings.js'));
  const saved = new Map(coreState ? [['samsara_v4', JSON.stringify({ coreState })]] : []);
  global.localStorage = { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) };
  global.window = new EventTarget();
  const persist = await import(pathToFileURL(path.join(dir, 'persist.js')).href);
  const graph = await import(pathToFileURL(path.join(dir, 'core/bindings.js')).href);
  persist.load();
  const written = () => { persist.save(); return JSON.parse(saved.get('samsara_v4')).coreState.bindings; };
  return { graph, persist, written };
}

test('types: a number within its input\'s range and step, a colour, a switch, a choice among its options', async () => {
  const { graph } = await load();
  let blur = 4;
  graph.registerTarget('wallpaper', { label: 'Wallpaper', inputs: {
    blur: { type: 'number', min: 0, max: 50, step: 1, unit: 'px', get: () => blur, set: value => { blur = value; } },
    hue: { type: 'number', min: -180, max: 180, step: 0.5, value: 0 },
    accent: { type: 'colour', value: '#ABCDEF' },
    still: { type: 'toggle', value: false },
    fit: { type: 'choice', options: [{ value: 'cover', label: 'Cover' }, { value: 'contain', label: 'Contain' }], value: 'cover' },
  } });
  assert.equal(graph.valueOf('wallpaper', 'blur'), 4, 'its owner\'s own value');
  assert.equal(graph.setOwnValue('wallpaper', 'blur', 77.6), 50, 'into its range');
  assert.equal(blur, 50, 'through its owner\'s set()');
  assert.equal(graph.setOwnValue('wallpaper', 'hue', 12.26), 12.5, 'to its step');
  assert.equal(graph.setOwnValue('wallpaper', 'hue', 'red'), null, 'not a number: refused');
  assert.equal(graph.valueOf('wallpaper', 'hue'), 12.5);
  assert.equal(graph.valueOf('wallpaper', 'accent'), '#abcdef', 'its initial value, lower case');
  assert.equal(graph.setOwnValue('wallpaper', 'accent', 'blue'), null);
  assert.equal(graph.setOwnValue('wallpaper', 'fit', 'stretch'), null, 'not one of its options');
  assert.equal(graph.setOwnValue('wallpaper', 'fit', 'contain'), 'contain');
  assert.equal(graph.setOwnValue('wallpaper', 'still', 1), null, 'a switch is true or false');
  assert.deepEqual(graph.cssOfInput('wallpaper', 'blur', '--wallpaper-blur'), { '--wallpaper-blur': '50px' });
  assert.deepEqual(graph.cssOfInput('wallpaper', 'accent', '--accent'), { '--accent': '#abcdef', '--accent-rgb': '171,205,239' });
  assert.equal(graph.cssName('panel:notes', 'glass'), '--panel-notes-glass');
  assert.throws(() => graph.registerTarget('x', { inputs: { 'Bad Name': { type: 'number' } } }), /not an input name/);
  assert.throws(() => graph.registerType('number', { normalize: v => v }), /already registered/);
});

test('a wire\'s value replaces an input\'s own while it\'s there; a choice fits only where its options are', async () => {
  const { graph } = await load();
  graph.registerTarget('wallpaper', { label: 'Wallpaper', inputs: {
    blur: { type: 'number', min: 0, max: 50, value: 3 },
    fit: { type: 'choice', options: [{ value: 'cover' }, { value: 'contain' }], value: 'cover' },
  } });
  const seen = [];
  const stop = graph.watchInput('wallpaper', 'blur', value => seen.push(value));
  const id = graph.addVariable('number', { label: 'Shared blur', value: 80, spec: { min: 0, max: 100 } });
  assert.equal(id, 'number-1');
  assert.equal(graph.portFor(id, 'wallpaper') !== null, true, 'a target: its first input of the type');
  assert.equal(graph.portFor(id, 'wallpaper'), 'wallpaper#blur');
  assert.equal(graph.portFor(id, 'wallpaper#fit') !== null, false, 'a number into a choice: no');
  assert.equal(graph.bind(id, 'wallpaper'), true);
  assert.equal(graph.valueOf('wallpaper', 'blur'), 50, 'the variable\'s 80, as the input takes it');
  assert.equal(graph.isDriven('wallpaper', 'blur'), true);
  graph.setVariable(id, { value: 20 });
  assert.equal(graph.valueOf('wallpaper', 'blur'), 20);
  graph.unbindInput('wallpaper', 'blur');
  assert.equal(graph.valueOf('wallpaper', 'blur'), 3, 'unwired: its own again');
  assert.deepEqual(seen, [50, 20, 3], 'watched as it changed, once each');
  stop();

  const sizes = graph.addVariable('choice', { spec: { options: [{ value: 'small' }, { value: 'large' }] }, value: 'small' });
  const fits = graph.addVariable('choice', { spec: { options: [{ value: 'contain' }, { value: 'tile' }] }, value: 'tile' });
  assert.equal(graph.portFor(sizes, 'wallpaper#fit') !== null, false, 'no option in common');
  assert.equal(graph.portFor(fits, 'wallpaper#fit') !== null, true, 'one in common');
  graph.bind(fits, 'wallpaper#fit');
  assert.equal(graph.valueOf('wallpaper', 'fit'), 'cover', '"tile" isn\'t one of its: its own');
  graph.setVariable(fits, { value: 'contain' });
  assert.equal(graph.valueOf('wallpaper', 'fit'), 'contain');
});

test('a wire\'s level: that far from what the input is unwired to the source\'s value; a base; levels kept through undo', async () => {
  const { graph, written } = await load();
  graph.registerType('glassy', {
    normalize: value => (value && typeof value.opacity === 'number' ? { opacity: Math.round(value.opacity) } : undefined),
    mix: (from, to, t) => ({ opacity: from.opacity + (to.opacity - from.opacity) * t }),
    rest: () => ({ opacity: 100 }),
  });
  graph.registerTarget('sidebar', { inputs: {
    glass: { type: 'glassy' },
    tint: { type: 'colour', base: () => '#000000' },
    blur: { type: 'number', min: 0, max: 60, value: 10 },
    on: { type: 'toggle', value: false },
  } });
  const glass = graph.addVariable('glassy', { value: { opacity: 40 } });
  const red = graph.addVariable('colour', { value: '#ff0000' });
  const blur = graph.addVariable('number', { value: 50, spec: { min: 0, max: 60 } });
  const on = graph.addVariable('toggle', { value: true });
  assert.equal(graph.valueOf('sidebar', 'glass'), null, 'unwired, nothing of its own: none');
  assert.equal(graph.valueOf('sidebar', 'tint'), '#000000', 'unwired: its base');
  for (const [source, ref] of [[glass, 'sidebar#glass'], [red, 'sidebar#tint'], [blur, 'sidebar#blur'], [on, 'sidebar#on']]) graph.bind(source, ref);
  assert.deepEqual(graph.valueOf('sidebar', 'glass'), { opacity: 40 }, 'all of it');
  assert.equal(graph.levelOf('sidebar', 'glass'), 100);
  assert.equal(graph.setLevel(['sidebar#glass', 'sidebar#tint', 'sidebar#blur', 'sidebar#on'], 25), true);
  assert.deepEqual(graph.valueOf('sidebar', 'glass'), { opacity: 85 }, 'a quarter of the way from solid (its type at rest)');
  assert.equal(graph.valueOf('sidebar', 'tint'), '#400000', 'a quarter of the way from its base');
  assert.equal(graph.valueOf('sidebar', 'blur'), 20, 'a quarter of the way from its own 10 to 50');
  assert.equal(graph.valueOf('sidebar', 'on'), true, 'a switch has no level: all or nothing');
  assert.equal(graph.levelOf('sidebar', 'on'), 100);
  assert.equal(graph.setLevel('sidebar#glass', 25), false, 'the same: nothing to change');
  assert.equal(graph.canUndo(), true, 'the wiring is a step…');
  const steps = () => graph.links().length;
  const before = steps();
  graph.setLevel(['sidebar#glass'], 60);
  assert.equal(graph.unbindInput('sidebar', 'tint'), true);
  assert.equal(graph.undo(), true, '…a level isn\'t: undo brings the wire back');
  assert.equal(steps(), before);
  assert.equal(graph.levelOf('sidebar', 'tint'), 25, 'at the level it had');
  assert.equal(graph.levelOf('sidebar', 'glass'), 60, 'and a level set since stays');
  graph.setLinksFrom(glass, ['sidebar']);
  assert.equal(graph.levelOf('sidebar', 'glass'), 60, 'kept as it\'s wired to the same again');
  graph.bind(glass, 'sidebar#glass');
  assert.equal(graph.levelOf('sidebar', 'glass'), 60, 'wired there again: its level kept');
  const saved = written();
  assert.ok(saved.data.links.some(link => link.source === glass && link.level === 60), 'saved with its level');
  assert.ok(saved.data.links.every(link => link.level === undefined || link.level < 100), 'all of it is said by saying nothing');
  // A target that isn't there keeps its links, at their levels.
  const off = graph.registerTarget('panel:notes', { group: 'panels', inputs: { glass: { type: 'glassy' } } });
  graph.bind(glass, 'panel:notes', { level: 50 });
  off();
  assert.deepEqual(graph.linksFrom(glass), ['sidebar#glass', 'panel:notes#glass'], 'gone: its link kept');
  assert.equal(graph.levelOf('panel:notes', 'glass'), 50);
  assert.equal(graph.setLinksFrom(glass, graph.linksFrom(glass)), false, 'listed: kept, nothing to change');
});

test('an input that says where it\'s wired `from` is wired so the first time it\'s seen, and never again', async () => {
  const { graph, written } = await load();
  graph.registerType('glassy', { normalize: value => (value && typeof value.opacity === 'number' ? { opacity: value.opacity } : undefined), mix: (a, b, t) => ({ opacity: a.opacity + (b.opacity - a.opacity) * t }) });
  const glass = graph.addVariable('glassy', { value: { opacity: 40 } });
  const asked = [];
  const from = ({ target, input }) => { asked.push(`${target}#${input}`); return { source: glass, level: 70 }; };
  const off = graph.registerTarget('panel:notes', { group: 'panels', inputs: { glass: { type: 'glassy', from } } });
  assert.deepEqual(graph.linksFrom(glass), ['panel:notes#glass'], 'wired as it\'s seen');
  assert.equal(graph.levelOf('panel:notes', 'glass'), 70);
  graph.unbindInput('panel:notes', 'glass');
  off();
  graph.registerTarget('panel:notes', { group: 'panels', inputs: { glass: { type: 'glassy', from } } });
  assert.deepEqual(graph.linksFrom(glass), [], 'taken out by you: not wired again');
  assert.deepEqual(asked, ['panel:notes#glass'], 'asked once');
  // Held back (appearance.js, making the glasses one first): wired once it's let go.
  const release = graph.holdDefaults();
  graph.registerTarget('panel:files', { group: 'panels', inputs: { glass: { type: 'glassy', from: glass } } });
  assert.deepEqual(graph.linksFrom(glass), [], 'held');
  release();
  assert.deepEqual(graph.linksFrom(glass), ['panel:files#glass'], 'let go: wired, all of it');
  assert.deepEqual(graph.seenPorts('panel:'), ['panel:notes#glass', 'panel:files#glass']);
  const saved = written();
  assert.deepEqual(saved.data.seen, ['panel:notes#glass', 'panel:files#glass'], 'what\'s been seen is saved');
  const again = await load({ bindings: saved });
  again.graph.registerTarget('panel:files', { group: 'panels', inputs: { glass: { type: 'glassy', from: () => { throw new Error('never asked'); } } } });
  assert.equal(again.graph.formerOf('panels#glass'), undefined, 'nothing said of the panels before');
  again.graph.replaceWiring({ former: { 'panels#glass': { source: 'glass', level: 39 } } });
  assert.deepEqual(again.graph.formerOf('panels#glass'), { source: 'glass', level: 39 });
});

test('variables: made from a setting (its kind of value, wired), copied, removed and brought back by undo', async () => {
  const { graph, written } = await load();
  graph.registerTarget('appearance', { label: 'Appearance', inputs: {
    blur: { type: 'number', label: 'Blur', min: 0, max: 60, unit: 'px', value: 30 },
    theme: { type: 'choice', label: 'Theme', options: () => [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }], value: 'dark' },
  } });
  const blur = graph.addVariable(null, { from: 'appearance#blur' });
  const made = graph.getVariable(blur);
  assert.equal(made.type, 'number');
  assert.deepEqual(made.spec, { min: 0, max: 60, step: 1, unit: 'px' }, 'the setting\'s range');
  assert.equal(made.value, 30, 'its value now');
  assert.equal(made.label, 'Appearance blur');
  assert.deepEqual(graph.linksFrom(blur), ['appearance#blur'], 'wired to it');
  const theme = graph.addVariable(null, { from: 'appearance#theme' });
  assert.deepEqual(graph.getVariable(theme).spec.options.map(option => option.value), ['dark', 'light'], 'a choice keeps its options as they were');
  const copy = graph.addVariable(null, { from: blur });
  assert.equal(graph.getVariable(copy).label, 'Appearance blur (copy)');
  assert.deepEqual(graph.linksFrom(copy), [], 'a copy is on nothing');
  assert.equal(graph.addVariable('shadow'), null, 'nothing to set: not a variable');
  assert.equal(graph.addVariable('nonsense'), null);

  graph.setVariable(blur, { value: 12 });
  assert.equal(graph.valueOf('appearance', 'blur'), 12);
  assert.equal(graph.removeVariable(blur), true);
  assert.equal(graph.valueOf('appearance', 'blur'), 30, 'gone: the setting\'s own');
  assert.equal(graph.undo(), true);
  assert.equal(graph.getVariable(blur).value, 12, 'back, as it was');
  assert.deepEqual(graph.linksFrom(blur), ['appearance#blur'], 'and wired');
  assert.equal(graph.valueOf('appearance', 'blur'), 12);
  graph.setVariable(blur, { value: 5 });
  assert.equal(graph.undo(), true, 'undo its making again…');
  assert.equal(graph.redo(), true);
  assert.equal(graph.getVariable(blur).value, 5, 'a value is never a step: the latest kept through undo and redo');

  const saved = written();
  assert.equal(saved.version, 4);
  assert.ok(saved.data.variables.some(variable => variable.id === blur && variable.value === 5), 'saved');
  assert.ok(saved.data.links.some(link => link.source === blur && link.target === 'appearance' && link.input === 'blur'));
  assert.equal(JSON.stringify(saved.data.variables).includes('function'), false, 'no function kept');
});

test('an input\'s own value kept here when its owner keeps none: saved, read back', async () => {
  const first = await load();
  first.graph.registerTarget('plugin:clock', { group: 'extensions', inputs: { accent: { type: 'colour', value: '#ffffff' } } });
  first.graph.setOwnValue('plugin:clock', 'accent', '#112233');
  const saved = first.written();
  assert.deepEqual(saved.data.values, { 'plugin:clock#accent': '#112233' });
  const second = await load({ bindings: saved });
  second.graph.registerTarget('plugin:clock', { group: 'extensions', inputs: { accent: { type: 'colour', value: '#ffffff' } } });
  assert.equal(second.graph.valueOf('plugin:clock', 'accent'), '#112233');
});

test('a version 2 save: its links name their inputs, the glasses still Appearance\'s to bring (no variables yet)', async () => {
  const { graph } = await load({ bindings: { version: 2, data: { links: [
    { source: 'backdrop-shadow', target: 'taskbar' }, { source: 'glass-interface', target: 'sidebar' },
    { source: 'glass-panel-notes', target: 'panel:notes' }, { source: 'odd', target: 'sidebar' },
  ] } } });
  assert.deepEqual(graph.links(), [
    { source: 'backdrop-shadow', target: 'taskbar', input: 'shadow' }, { source: 'glass-interface', target: 'sidebar', input: 'glass' },
    { source: 'glass-panel-notes', target: 'panel:notes', input: 'glass' },
  ], 'a source of neither kind: no input to name, dropped');
  assert.deepEqual(graph.listVariables(), []);
  graph.adoptVariables([{ id: 'glass-interface', type: 'glass', label: 'Interface glass', value: { opacity: 88 } }, { id: 'Bad id', type: 'glass' }]);
  assert.deepEqual(graph.listVariables().map(variable => variable.id), ['glass-interface']);
  assert.equal(graph.canUndo(), false, 'adopted, not a step');
});

test('nothing saved: Atmos\'s one glass, its opacity 0 (28 Oct); the taskbar and menus 50 see-through (2 Dec: 50, 12 before), Settings 10 (90)', async () => {
  const { graph } = await load();
  assert.deepEqual(graph.listVariables().map(variable => [variable.id, variable.stored]), [['glass', { opacity: 0, blur: 16 }]]);
  assert.deepEqual(graph.targetsOf('glass'), ['taskbar', 'menus', 'settings']);
  assert.deepEqual(graph.links().filter(link => link.source === 'glass').map(link => link.level ?? 100), [50, 50, 10]);
  assert.deepEqual(graph.linksFrom('backdrop-shadow'), []);
});

test('ids: an extension\'s outputs and inputs; at most 32 variables', async () => {
  const { graph } = await load();
  graph.registerTarget('plugin:clock', { inputs: { face: { type: 'colour' } } });
  graph.registerSource('plugin:clock/hour', { type: 'number', spec: { min: 0, max: 23 }, value: () => 30 });
  assert.equal(graph.sourceValue('plugin:clock/hour'), 23, 'its own range');
  assert.throws(() => graph.registerSource('plugin:clock', { type: 'number' }), /not a source id/);
  assert.throws(() => graph.registerTarget('plugin:Clock', { inputs: [] }), /not a target id/);
  for (let i = 0; i < 40; i++) graph.addVariable('toggle');
  assert.equal(graph.listVariables().length, 32);
});

test('a watcher that changes a value in turn is told again after, never inside, the round', async () => {
  const { graph } = await load();
  graph.registerTarget('a', { inputs: { n: { type: 'number', value: 1 } } });
  graph.registerTarget('b', { inputs: { n: { type: 'number', value: 1 } } });
  const order = [];
  graph.watchInput('a', 'n', value => { order.push(`a=${value}`); graph.setOwnValue('b', 'n', value * 2); });
  graph.watchInput('b', 'n', value => order.push(`b=${value}`));
  graph.setOwnValue('a', 'n', 5);
  assert.deepEqual(order, ['a=5', 'b=10']);
});

test('a variable\'s id is never one a removed one had (a theme keeps a glass\'s look by its id), saved or not', async () => {
  const first = await load();
  const a = first.graph.addVariable('number');
  const b = first.graph.addVariable('number');
  first.graph.removeVariable(b);
  assert.equal(first.graph.addVariable('number'), 'number-3', 'not number-2 again');
  first.graph.undo();
  assert.equal(first.graph.addVariable('number'), 'number-4', 'one undone isn\'t given again either');
  const saved = first.written();
  assert.equal(saved.data.made.number, 4);
  const second = await load({ bindings: saved });
  assert.equal(second.graph.addVariable('number'), 'number-5');
  // Saved before there was a count: counted from the ids there are.
  const third = await load({ bindings: { version: 3, data: { links: [], variables: [{ id: 'number-7', type: 'number', label: 'Seven', value: 1 }] } } });
  assert.equal(third.graph.addVariable('number'), 'number-8');
  assert.ok(a);
});

test('what an output gave is kept, and saved with the rest', async () => {
  const { graph, written } = await load();
  graph.registerSource('plugin:meter/level', { type: 'number', value: () => graph.keptValue('plugin:meter/level') ?? 0 });
  for (let i = 0; i < 50; i++) graph.keepValue('plugin:meter/level', i);
  assert.equal(graph.keptValue('plugin:meter/level'), 49);
  assert.equal(graph.sourceValue('plugin:meter/level'), 49);
  assert.equal(written().data.kept['plugin:meter/level'], 49, 'in what\'s saved next');
});
