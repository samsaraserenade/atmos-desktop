/**
 * An Atmos package (.atmos) in Files' preview: what it is, what it asks for,
 * and one button. Pressing it is the approval; it runs at once where it can,
 * and nothing asks again. Everything it says of itself is put in as text.
 */
const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text) node.textContent = text; return node; };
const older = (a, b) => { const [x, y] = [a, b].map(v => String(v).split(/[.-]/).map(n => Number(n) || 0)); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); return false; };

/** The look of the package at `path`: an element, filled in once it's read. */
export function openPackage({ api, path }) {
  const look = el('div', 'files-package');
  look.append(el('p', 'files-package-quiet', 'Reading it…'));
  const failed = words => look.replaceChildren(el('p', 'files-package-problem', words));
  const button = (words, press, primary = true) => { const b = el('button', primary ? 'primary' : '', words); b.type = 'button'; b.addEventListener('click', press); return b; };

  async function read() {
    let pkg;
    try { pkg = await api.packageLook(path); } catch { return failed('It couldn’t be read'); }
    if (!pkg?.name) return failed(pkg?.problem || 'It couldn’t be read');
    const head = el('div', 'files-package-head'), names = el('div'), icon = el('span', 'files-package-icon');
    if (pkg.icon) { const image = el('img'); image.alt = ''; image.src = pkg.icon; icon.append(image); }
    names.append(el('h3', '', pkg.name), el('p', 'files-package-quiet', [pkg.version, pkg.publisher].filter(Boolean).join(' · ')));
    head.append(icon, names);
    const actions = el('div', 'files-package-actions'), said = el('p', 'files-package-quiet');
    said.setAttribute('role', 'status');
    const open = ref => button('Open', () => { api.packageOpen(ref).catch(() => {}); }, false);

    if (pkg.problem) said.textContent = pkg.problem;
    else if (pkg.here?.same) { said.textContent = 'Installed'; if (pkg.here.opens) actions.append(open(pkg.here.opens)); }
    else {
      const go = button(!pkg.here ? 'Install' : older(pkg.version, pkg.here.version) ? `Go back to ${pkg.version}` : pkg.version === pkg.here.version ? 'Install again' : 'Update', async () => {
        go.disabled = true; said.textContent = '';
        const done = await api.packageInstall(path, pkg.sha256).catch(() => ({ problem: 'It couldn’t be installed' }));
        if (!done || done.problem) { go.disabled = false; said.textContent = done?.problem || 'It couldn’t be installed'; return; }
        go.remove();
        said.textContent = [done.now ? 'Installed, and running' : 'Installed. It starts when Atmos does.', done.needs?.length ? `It needs ${done.needs.join(' and ')}, which isn’t here.` : ''].filter(Boolean).join(' ');
        if (done.opens) actions.prepend(open(done.opens));
      });
      actions.append(go);
      if (pkg.here && pkg.version !== pkg.here.version) said.textContent = `You have ${pkg.here.version}`;
    }
    actions.append(said);

    // `folded`: only its title until it's clicked.
    const list = (title, lines, folded = false) => { const part = el(folded ? 'details' : 'section'), items = el('ul'); items.append(...lines.map(line => el('li', '', line))); part.append(el(folded ? 'summary' : 'h4', '', title), items); return part; };
    const out = [head];
    if (pkg.about) out.push(el('p', 'files-package-about', pkg.about));
    out.push(actions);
    if (pkg.added?.length) out.push(list('New: it also asks to', pkg.added));
    if (pkg.asks?.join() === 'No special permissions') out.push(el('p', 'files-package-quiet', 'It asks for nothing'));
    else if (pkg.asks?.length) out.push(list(!pkg.here ? 'It asks to' : pkg.here.same ? 'What it may do' : pkg.added?.length ? 'What you already allow' : 'It asks for nothing new', pkg.asks, !!pkg.here));
    out.push(el('p', 'files-package-quiet', pkg.keyChanged ? 'Not signed with the same key as the one before it. If you didn’t expect that, don’t install it.'
      : pkg.signed ? 'Signed by its author' : pkg.here?.same ? 'Not signed' : 'Not signed. Install it only if you know where it came from.'));
    look.replaceChildren(...out);
  }
  void read();
  return look;
}
