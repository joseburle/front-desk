/* ---------- the work of an agent: what it thinks, says and runs, what it changed, and the files ----------
   One view for a card and for a project, in the window and in the phone app (phone/build.py copies this file).
   workView(ask, md): ask(path, args) gets JSON from the engine, md(text) turns a text into an element. */
function workView(ask, md, { every = 1000, first = 'live', picture } = {}) {
  const box = el('section', 'work');
  const bar = el('nav', 'wk-tabs');
  const body_ = el('div', 'wk-body');
  box.append(bar, body_);
  const panes = {};
  const tabs = {};
  let q = {}, // { c } a card, { p } a project, or both: the steps come from the card, the files from the project
    running = false,
    tab = '',
    timer = 0,
    busy = false,
    last = 0; // when changes were read
  const where = () => (q.p ? { p: q.p } : { c: q.c });
  const button = (text, fn, cls = '') => {
    const b = el('button', cls, text);
    b.type = 'button';
    b.onclick = fn;
    return b;
  };
  for (const [k, label] of [['live', 'Live'], ['changes', 'Changes'], ['files', 'Files']]) {
    tabs[k] = button(label, () => box.show(k));
    bar.append(tabs[k]);
    panes[k] = el('div', 'wk-pane wk-' + k);
    body_.append(panes[k]);
  }
  const dot = el('i', 'wk-dot');
  tabs.live.prepend(dot);

  /* --- live --- */
  const list = el('div', 'wk-steps');
  const foot = el('p', 'wk-now');
  panes.live.append(list, foot);
  let seen = 0,
    run = null,
    rows = new Map(),
    stick = true;
  panes.live.onscroll = () => (stick = panes.live.scrollHeight - panes.live.scrollTop - panes.live.clientHeight < 60);
  const fold = (e, lines) => {
    // long text shows its first lines; a click shows the rest
    e.classList.add('wk-fold');
    e.style.setProperty('--n', lines);
    e.onclick = () => String(getSelection()) || e.classList.toggle('open');
    return e;
  };
  const code = (cls, text, lines) => {
    const p = el('pre', cls, text);
    return text.split('\n').length > lines || text.length > lines * 110 ? fold(p, lines) : p;
  };
  const colored = text => {
    const p = el('pre', 'wk-diff');
    for (const l of text.split('\n')) p.append(el('span', l.startsWith('@@') ? 'at' : l[0] === '+' ? 'add' : l[0] === '-' ? 'del' : '', l || ' '));
    return p;
  };
  const step = r => {
    const e = el('div', `wk-step k-${r.kind}${r.busy ? ' busy' : ''}${r.bad ? ' bad' : ''}`);
    if (r.kind === 'think') e.append(el('small', '', 'Thinking'), el('p', '', r.text));
    else if (r.kind === 'say') e.append(md(r.text));
    else if (r.kind === 'run') {
      if (r.title) e.append(el('small', '', r.title));
      e.append(code('cmd', r.text, 8));
      if (r.out) e.append(code('out', r.out, 9));
    } else if (r.kind === 'edit') {
      e.append(el('small', '', 'Changes ' + r.title));
      if (r.text) {
        const d = colored(r.text);
        e.append(r.text.split('\n').length > 14 ? fold(d, 14) : d);
      }
      if (r.bad && r.out) e.append(code('out', r.out, 6));
    } else {
      e.append(el('small', '', (r.kind === 'read' ? 'Reads ' : '') + r.title));
      if (r.kind !== 'read' && r.out) e.append(code('out', r.out, 5));
    }
    e.title = new Date(r.at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return e;
  };
  let newest = null;
  const words = () => {
    let t = '';
    if (!rows.size) t = running ? 'Starting' : q.c ? 'Nothing recorded for this card yet' : 'No agent has worked here yet';
    else if (running) {
      const s = Math.max(0, Math.round(Date.now() / 1000 - newest.at));
      const n = s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
      t = newest.busy ? `${{ run: 'The command runs', edit: 'Writing the file', read: 'Reading' }[newest.kind] || 'Working'}, ${n}` : `Thinking or writing, ${n}`;
    }
    if (foot.textContent !== t) foot.textContent = t;
    foot.classList.toggle('on', running);
    dot.hidden = !running;
  };
  async function live_() {
    if (!q.c) return words();
    const asked = q.c;
    const d = await ask('/api/steps', { c: asked, after: seen });
    if (asked !== q.c) return;
    if (run !== null && run !== d.run) {
      seen = 0;
      run = d.run;
      rows.clear();
      list.replaceChildren();
      return live_();
    }
    run = d.run;
    seen = d.v;
    for (const r of d.steps) {
      const e = step(r),
        old = rows.get(r.i);
      if (old) old.replaceWith(e);
      else list.append(e);
      rows.set(r.i, e);
      if (!newest || r.i >= newest.i || !old) newest = r;
    }
    while (list.children.length > 500) list.firstChild.remove();
    words();
    if (d.steps.length && stick) panes.live.scrollTop = 1e7;
  }

  /* --- changes --- */
  let changed = new Set(),
    sig = '',
    open = '';
  async function changes_() {
    last = Date.now();
    const d = await ask('/api/changed', where());
    changed = new Set([...d.loose, ...d.repos.flatMap(r => r.files.map(f => (r.repo ? r.repo + '/' : '') + f.path))]);
    const n = changed.size;
    tabs.changes.textContent = n ? `Changes ${n}` : 'Changes';
    const s = JSON.stringify([d, open]);
    if (s === sig) return;
    sig = s;
    const pane = panes.changes,
      top = pane.scrollTop,
      out = [];
    for (const r of d.repos) {
      const h = el('div', 'wk-repo');
      h.append(el('b', '', r.name), el('span', '', r.branch || 'no branch'));
      if (r.remote) h.append(el('small', '', r.remote.replace(/^https?:\/\/|\.git$/g, '')));
      out.push(h);
      for (const c of r.commits.slice(0, q.p ? 5 : 30)) {
        const l = el('p', 'wk-commit');
        l.append(el('code', '', c.id), el('span', '', c.what));
        out.push(l);
      }
      for (const f of r.files) {
        const id = r.repo + '|' + f.path;
        const b = button('', () => ((open = open === id ? '' : id), changes_().catch(bad)), 'wk-file');
        b.append(el('em', f.how, { A: 'new', D: 'gone', R: 'moved' }[f.how] || ''), el('span', '', f.path));
        if (f.plus) b.append(el('small', 'add', '+' + f.plus));
        if (f.minus) b.append(el('small', 'del', '-' + f.minus));
        out.push(b);
        if (open === id) {
          b.setAttribute('aria-expanded', 'true');
          const p = el('div', 'wk-open', 'Loading');
          out.push(p);
          ask('/api/diff', { ...where(), r: r.repo, f: f.path })
            .then(x => p.replaceChildren(colored(x.diff)))
            .catch(e => (p.textContent = e.message));
        }
      }
      if (!r.files.length) out.push(el('p', 'wk-none', 'No open changes'));
    }
    for (const f of d.loose) {
      const b = button('', () => (box.show('files'), read(f)), 'wk-file');
      b.append(el('em', '', ''), el('span', '', f));
      out.push(b);
    }
    if (!out.length) out.push(el('p', 'wk-none', q.p ? 'This project has no git repository' : 'Nothing changed yet'));
    pane.replaceChildren(...out);
    pane.scrollTop = top;
  }

  /* --- files --- */
  const tree = el('div', 'wk-tree');
  const view_ = el('div', 'wk-view');
  panes.files.append(tree, view_);
  let planted = false;
  async function plant(into, path) {
    into.replaceChildren(el('p', 'wk-none', 'Loading'));
    const d = await ask('/api/folder', { ...where(), f: path });
    into.replaceChildren(
      ...d.rows
        .filter(r => r.name !== '.git')
        .map(r => {
          const full = (path ? path + '/' : '') + r.name;
          const touched = r.dir ? [...changed].some(c => c.startsWith(full + '/')) : changed.has(full);
          const b = button('', null, (r.dir ? 'dir' : 'file') + (r.dim ? ' dim' : '') + (touched ? ' touched' : ''));
          b.append(el('span', '', r.name));
          if (!r.dir) {
            b.onclick = () => {
              tree.querySelector('[aria-current]')?.removeAttribute('aria-current');
              b.setAttribute('aria-current', 'true');
              read(full);
            };
            return b;
          }
          const w = el('div', 'wk-dir'),
            kids = el('div', 'wk-kids');
          kids.hidden = true;
          b.setAttribute('aria-expanded', 'false');
          b.onclick = () => {
            kids.hidden = !kids.hidden;
            b.setAttribute('aria-expanded', String(!kids.hidden));
            if (!kids.hidden && !kids.firstChild) plant(kids, full).catch(e => (kids.textContent = e.message));
          };
          w.append(b, kids);
          return w;
        }),
    );
    if (!d.rows.length) into.append(el('p', 'wk-none', 'Empty'));
  }
  async function read(path) {
    const h = el('div', 'wk-name');
    h.append(button('Back', () => panes.files.classList.remove('reading'), 'wk-back'), el('b', '', path));
    let b;
    panes.files.classList.add('reading');
    view_.replaceChildren(h, el('p', 'wk-none', 'Loading'));
    const mine = (view_._p = path);
    try {
      if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(path) && picture) {
        b = el('img');
        b.src = picture(where(), path);
        b.alt = path;
      } else {
        const d = await ask('/api/text', { ...where(), f: path });
        b = d.binary ? el('p', 'wk-none', 'This file is not text') : el('pre', 'wk-code', d.text);
      }
    } catch (e) {
      b = el('p', 'wk-none', e.message);
    }
    if (view_._p === mine) view_.replaceChildren(h, b);
  }

  /* --- one clock for all three --- */
  const bad = e => tab !== 'live' && panes[tab].replaceChildren(el('p', 'wk-none', e.message));
  async function tick() {
    clearTimeout(timer);
    if (!box.isConnected) return;
    if (!document.hidden && !busy) {
      busy = true;
      try {
        if (tab === 'live') await live_();
        if (Date.now() - last > (running ? (tab === 'changes' ? 4000 : 15000) : 60000)) await changes_();
      } catch (e) {
        last = Date.now();
        if (tab === 'live' && !rows.size) foot.textContent = e.message;
        else if (tab === 'changes' && !sig) bad(e);
      }
      busy = false;
      if (tab === 'files' && !planted) {
        planted = true;
        plant(tree, '').catch(e => (tree.textContent = e.message));
      }
    }
    clearTimeout(timer);
    if (running || document.hidden || busy) timer = setTimeout(tick, every);
  }
  box.show = k => {
    tab = k;
    for (const x in tabs) {
      tabs[x].setAttribute('aria-pressed', String(x === k));
      panes[x].hidden = x !== k;
    }
    if (k === 'live' && stick) requestAnimationFrame(() => (panes.live.scrollTop = 1e7));
    tick();
  };
  // what to show: a card and whether it runs now, and a project if the files are the project's
  box.of = (c, on, p = '') => {
    const other = c !== q.c || p !== (q.p || '');
    const ended = running && !on;
    if (other) {
      q = { c, p };
      seen = 0;
      run = newest = null;
      rows.clear();
      list.replaceChildren();
      stick = true;
      if (!p || !planted) {
        planted = false;
        sig = open = '';
        last = 0;
      }
    }
    if (ended) last = 0;
    if (!other && on === running) return;
    running = on;
    if (ended) for (const e of list.querySelectorAll('.busy')) e.classList.remove('busy');
    words();
    tick();
  };
  box.go = tick;
  box.show(first);
  return box;
}
