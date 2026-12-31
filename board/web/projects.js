/* ---------- projects: the list, one project, its files and pictures ---------- */
let projects = [];
let current = null; // the project page that is open: { name, tab, path }
const vProjects = $('#v-projects');
const vProject = $('#v-project');
const projectNamed = name => projects.find(p => p.name === name);
const enc = encodeURIComponent;
const linkTo = (name, tab, path) =>
  '#p/' +
  [name, tab, path]
    .filter(Boolean)
    .map(x => x.split('/').map(enc).join('/'))
    .join('/');
const url = (kind, name, path, w) => `/${kind}?p=${enc(name)}&f=${enc(path)}${w ? '&w=' + w : ''}`;
const get = async (path, args) => {
  const r = await fetch(`/api/${path}?` + new URLSearchParams(args));
  const d = await r.json();
  if (!r.ok) throw Error(d.error);
  return d;
};
const link = (cls, href, ...kids) => {
  const a = el('a', cls);
  a.href = href;
  a.append(...kids);
  return a;
};
const press = (text, fn, cls = 'btn') => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = fn;
  return b;
};
const since_ = t => {
  const d = Date.now() / 1000 - t;
  if (!t) return '';
  if (d < 90) return 'just now';
  if (d < 5400) return `${Math.round(d / 60)} min ago`;
  if (d < 129600) return `${Math.round(d / 3600)} h ago`;
  if (d < 86400 * 45) return `${Math.round(d / 86400)} days ago`;
  return new Date(t * 1000).toLocaleDateString([], { month: 'short', year: 'numeric' });
};
const weight = n =>
  n < 1000
    ? `${n} B`
    : n < 1e6
      ? `${Math.round(n / 1e3)} KB`
      : n < 1e9
        ? `${(n / 1e6).toFixed(1)} MB`
        : `${(n / 1e9).toFixed(1)} GB`;

function picture(name, path, w, alt = '') {
  const i = el('img');
  i.loading = 'lazy';
  i.decoding = 'async';
  i.alt = alt;
  i.src = url('thumb', name, path, w);
  i.onerror = () => i.replaceWith(el('span', 'nopic', path.split('/').pop()));
  return i;
}

/* --- all projects --- */
const tiles = new Map();
let filter = '';

function activity(name) {
  const n = { working: 0, needs: 0, queue: 0 };
  if (live) for (const t of live.tasks) if (t.project === name && colOf(t.status) in n) n[colOf(t.status)]++;
  return n;
}
function tile(p) {
  const pic = el('div', 'pic');
  const a = link('tile', linkTo(p.name), pic, el('b', '', p.name), el('span', 'blurb'), el('small'));
  a.dataset.seat = p.name;
  a._pic = pic;
  return a;
}
function paintTile(a, p) {
  if (a._cover !== (p.cover || '')) {
    a._cover = p.cover || '';
    a._pic.textContent = '';
    a._pic.append(p.cover ? picture(p.name, p.cover, 640) : el('span', 'big', p.name));
  }
  const n = activity(p.name);
  setText(a.querySelector('.blurb'), p.blurb || (p.kind ? `${p.kind} project` : p.path));
  setText(
    a.querySelector('small'),
    [
      n.needs && `${n.needs} needs you`,
      n.working && `${n.working} working`,
      n.queue && `${n.queue} waiting`,
      since_(p.used),
    ]
      .filter(Boolean)
      .join(', '),
  );
  a.classList.toggle('needs', !!n.needs);
}
function paintProjects() {
  if (!vProjects.firstChild) {
    const f = el('input');
    f.id = 'pf';
    f.type = 'text';
    f.placeholder = 'Filter';
    f.setAttribute('aria-label', 'Filter projects');
    f.oninput = () => {
      filter = f.value.toLowerCase();
      paintProjects();
    };
    f.onkeydown = e => {
      const first = [...tiles.values()].find(t => t.isConnected && !t.hidden);
      if (e.key === 'Enter' && first) location.hash = first.hash;
    };
    const again = press('Look again', () => post('/api/look-again').catch(oops));
    again.title = 'Read all project folders again';
    const h = el('div', 'bar');
    h.append(el('h2', '', 'Projects'), f, again);
    vProjects.append(h);
  }
  const now_ = Date.now() / 1000;
  const groups = [
    ['Active now', p => activity(p.name).working + activity(p.name).needs + activity(p.name).queue > 0],
    ['This week', p => now_ - p.used < 7 * 86400],
    ['This month', p => now_ - p.used < 31 * 86400],
    ['Earlier', () => true],
  ];
  const left = new Set(projects);
  for (const [title, test] of groups) {
    let g = vProjects.querySelector(`[data-g="${title}"]`);
    if (!g) {
      g = el('section', 'group');
      g.dataset.g = title;
      g.append(el('h3', '', title), el('div', 'tiles'));
      vProjects.append(g);
    }
    const mine = [...left].filter(test);
    let shown = 0;
    const box_ = g.lastChild;
    mine.forEach((p, i) => {
      left.delete(p);
      let a = tiles.get(p.name);
      if (!a) tiles.set(p.name, (a = tile(p)));
      if (box_.children[i] !== a) box_.insertBefore(a, box_.children[i] || null);
      paintTile(a, p);
      a.hidden = !!filter && !(p.name + ' ' + (p.blurb || '')).toLowerCase().includes(filter);
      if (!a.hidden) shown++;
    });
    while (box_.children.length > mine.length) box_.lastChild.remove();
    g.hidden = !shown;
  }
}

/* --- one project --- */
let token = 0; // raised with every page change, so a slow answer never lands on the wrong page
async function paintProject(name, tab = '', path = '') {
  const p = projectNamed(name);
  const same = current?.name === name;
  current = { name, tab, path };
  const mine = ++token;
  if (!p) {
    vProject.textContent = '';
    vProject.append(el('p', 'quiet', projects.length ? `There is no project called ${name}` : 'Loading projects'));
    return;
  }
  if (!same || !vProject.querySelector('.hero')) {
    vProject.textContent = '';
    const hero = el('header', 'hero');
    const words_ = el('div');
    const act = el('div', 'acts');
    act.append(
      press('New request', () => fileOn(p.name), 'btn main'),
      press('New factory', () => newFactory(p.name)),
      press('Open folder', () => outside(p.name, '')),
      press('Open in VS Code', () => outside(p.name, '', 'code')),
    );
    words_.append(
      el('h2', '', p.name),
      el('p', '', p.blurb || p.path),
      el('p', 'facts', [p.kind, since_(p.used), p.path].filter(Boolean).join(', ')),
      act,
    );
    const seat_ = el('div', 'cover');
    seat_.dataset.seat = p.name;
    if (p.cover) seat_.append(picture(p.name, p.cover, 1280));
    hero.append(words_, seat_);
    const tabs = el('nav', 'tabs');
    for (const [t, label] of [
      ['', 'Overview'],
      ['shots', 'Screenshots'],
      ['files', 'Files'],
      ['cards', 'Cards'],
    ]) {
      const a = link('', linkTo(p.name, t), label);
      a.dataset.t = t;
      tabs.append(a);
    }
    vProject.append(hero, tabs, el('div', 'page'));
    vProject.scrollTop = 0;
  }
  for (const a of vProject.querySelectorAll('.tabs a'))
    a.setAttribute('aria-current', a.dataset.t === tab ? 'page' : 'false');
  const page = vProject.querySelector('.page');
  const slim = tab === 'files';
  vProject.classList.toggle('slim', slim);
  const still = () => mine === token;
  try {
    await { '': overview, shots, files: filesTab, cards: cardsTab }[tab](p, page, path, still);
  } catch (e) {
    if (still()) {
      page.textContent = '';
      page.append(el('p', 'quiet', `That did not open: ${e.message}`));
    }
  }
  reseat();
}
const outside = (p, path, how) => post('/api/outside', { p, path, how }).catch(oops);

async function overview(p, page, _, still) {
  const [pics, ch, cs] = await Promise.all([
    get('pictures', { p: p.name }),
    get('changes', { p: p.name }),
    get('cards', { p: p.name }),
  ]);
  const rows = pics.total ? pics.rows : (await get('pictures', { p: p.name, all: 1 })).rows;
  if (!still()) return;
  page.textContent = '';
  const put = el('div', 'two file-on');
  put.append(issueBox(p), notesBox(p, cs.notes));
  page.append(put, workBox(p, cs.rows));
  aimWork();
  if (rows.length) {
    const m = el('div', 'mosaic');
    rows.slice(0, 7).forEach((x, i) => m.append(shot(p, rows, i, i ? 640 : 1280)));
    page.append(m);
  }
  const two = el('div', 'two');
  const a = el('section');
  a.append(el('h3', '', 'Cards'), cardList(p, cs.rows, 8));
  const b = el('section');
  if (ch.commits.length) {
    b.append(el('h3', '', `Changes on ${ch.branch || 'this copy'}`));
    if (ch.open) b.append(el('p', 'quiet', `${ch.open} changed files are not committed yet`));
    for (const w of ch.branches) b.append(el('p', '', `Waiting to be merged: ${w}`));
    for (const c of ch.commits) b.append(line(c.what, since_(+c.at)));
  }
  b.append(el('h3', '', 'Newest files'));
  for (const f of ch.newest) b.append(line(f.path, since_(f.at), linkTo(p.name, 'files', f.path)));
  two.append(a, b);
  page.append(two);
}
const line = (left, right, href) => {
  const e = href ? link('line', href) : el('div', 'line');
  e.append(el('span', '', left), el('small', '', right));
  return e;
};
function cardRow(t) {
  const b = el('button', 'line');
  b.type = 'button';
  b.append(
    el('span', '', t.title),
    el(
      'small',
      '',
      `${PLAIN[t.status] || t.status}, ${LOOK[t.assignee]?.[0] || t.assignee || 'nobody'}, ${since_(t.completed_at || t.created_at)}`,
    ),
  );
  b.classList.add('at-' + colOf(t.status));
  b.onclick = () => openCard(cards.get(t.id) || { id: t.id, t, el: b });
  return b;
}
async function cardsTab(p, page, _, still) {
  const d = await get('cards', { p: p.name });
  if (!still()) return;
  page.textContent = '';
  page.append(cardList(p, d.rows, 60));
}

/* --- pictures --- */
function shot(p, rows, i, w = 640) {
  const x = rows[i];
  const b = el('button', 'shot');
  b.type = 'button';
  b.title = x.path;
  b.append(picture(p.name, x.path, w, x.path.split('/').pop()), el('small', '', since_(x.at)));
  b.onclick = () => look_(p, rows, i, b);
  return b;
}
async function shots(p, page, path, still) {
  let all = path === 'all';
  let d = await get('pictures', { p: p.name, ...(all && { all: 1 }) });
  if (!still()) return;
  page.textContent = '';
  const pick = el('div', 'pick');
  for (const [k, label] of [
    ['', 'Screenshots and renders'],
    ['all', 'Every picture'],
  ]) {
    const a = link('btn', linkTo(p.name, 'shots', k), label);
    a.setAttribute('aria-current', (k === 'all') === all);
    pick.append(a);
  }
  pick.append(el('span', 'quiet', `${d.total}, newest first`));
  const grid = el('div', 'grid');
  const rows = [];
  const add = more => more.forEach(x => (rows.push(x), grid.append(shot(p, rows, rows.length - 1))));
  add(d.rows);
  page.append(pick, grid);
  if (!d.total)
    page.append(el('p', 'quiet', all ? 'This project has no pictures.' : 'No screenshots found. Try every picture.'));
  const end = el('div', 'end');
  page.append(end);
  let busy = false;
  const io = new IntersectionObserver(
    async s => {
      if (!s[0].isIntersecting || busy || rows.length >= d.total) return;
      if (!still()) return io.disconnect();
      busy = true;
      const more = await get('pictures', { p: p.name, from: rows.length, ...(all && { all: 1 }) });
      if (still()) add(more.rows);
      busy = false;
      io.unobserve(end);
      io.observe(end);
    },
    { root: vProject, rootMargin: '900px' },
  );
  io.observe(end);
}
const viewer = $('#viewer');
let watching = null;
function look_(p, rows, i, from) {
  watching = { p, rows, i };
  const x = rows[i];
  const bar = $('#vbar');
  bar.textContent = '';
  bar.append(
    el('span', '', x.path),
    el('small', '', [rows.length > 1 && `${i + 1} of ${rows.length}`, since_(x.at), x.size && weight(x.size)].filter(Boolean).join(', ')),
    press('Show in folder', () => outside(p.name, x.path)),
    press('Close', shutViewer),
  );
  const box_ = $('#vbox');
  const img = el('img');
  img.alt = x.path;
  img.src = url('raw', p.name, x.path);
  img.style.backgroundImage = `url("${url('thumb', p.name, x.path, 640).replace(/"/g, '%22')}")`;
  box_.replaceChildren(img);
  if (!viewer.open) {
    viewer.show();
    viewer.focus();
    const a = from?.getBoundingClientRect();
    if (a && !calm()) {
      const b = box_.getBoundingClientRect();
      box_.animate(
        [
          {
            transform: `translate(${a.left + a.width / 2 - b.left - b.width / 2}px,${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${a.width / b.width})`,
            opacity: 0.3,
          },
          { transform: 'none', opacity: 1 },
        ],
        { duration: 360, easing: 'cubic-bezier(.2,1.05,.3,1)' },
      );
    }
  }
  about();
  reseat();
}
const shutViewer = () => {
  viewer.close();
  watching = null;
  about();
  reseat();
};
const step_ = d => {
  if (!watching) return;
  const { p, rows, i } = watching;
  if (rows[i + d]) look_(p, rows, i + d);
};
viewer.onclick = e => (e.target === viewer || e.target.id === 'vbox') && shutViewer();
addEventListener('keydown', e => {
  if (!watching || ear || document.querySelector('dialog:modal') || e.target.matches('input, textarea')) return;
  if (e.key === 'ArrowRight') step_(1);
  else if (e.key === 'ArrowLeft') step_(-1);
  else if (e.key === 'Escape') shutViewer();
});

/* --- files --- */
async function filesTab(p, page, path, still) {
  let folder = path;
  let file = '';
  let rows;
  try {
    rows = (await get('folder', { p: p.name, f: folder })).rows;
  } catch (e) {
    if (!path) throw e;
    file = path;
    folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    rows = (await get('folder', { p: p.name, f: folder })).rows;
  }
  if (!still()) return;
  let split = page.querySelector('.split');
  if (!split) {
    split = el('div', 'split');
    split.append(el('div', 'list'), el('div', 'show'));
    page.replaceChildren(split);
  }
  const [list, show] = split.children;
  const crumbs = el('div', 'crumbs');
  crumbs.append(link('', linkTo(p.name, 'files'), p.name));
  folder
    .split('/')
    .filter(Boolean)
    .forEach((c, i, all) => crumbs.append(' / ', link('', linkTo(p.name, 'files', all.slice(0, i + 1).join('/')), c)));
  const keep = list.dataset.f === folder ? list.scrollTop : 0;
  list.dataset.f = folder;
  list.replaceChildren(
    crumbs,
    ...rows.map(r => {
      const full = (folder ? folder + '/' : '') + r.name;
      const a = line(r.name, r.dir ? '' : weight(r.size), linkTo(p.name, 'files', full));
      a.classList.add(r.kind);
      if (r.dim) a.classList.add('dim');
      if (full === file) a.setAttribute('aria-current', 'page');
      return a;
    }),
  );
  if (!rows.length) list.append(el('p', 'quiet', 'This folder is empty'));
  list.scrollTop = keep;
  if (!file) {
    const readme = rows.find(r => /^readme\.(md|txt)$/i.test(r.name));
    if (!readme) return void show.replaceChildren(el('p', 'quiet', 'Pick a file to look at it here'));
    file = (folder ? folder + '/' : '') + readme.name;
  }
  await showFile(p, file, show, still);
}
async function showFile(p, path, show, still) {
  const ext = path.split('.').pop().toLowerCase();
  const bar = el('div', 'filebar');
  bar.append(
    el('b', '', path.split('/').pop()),
    press('Show in folder', () => outside(p.name, path)),
    press('Open in VS Code', () => outside(p.name, path, 'code')),
  );
  let body;
  if (/^(png|jpe?g|webp|gif|bmp|svg|ico|avif)$/.test(ext)) {
    body = el('img', 'pictured');
    body.src = url('raw', p.name, path);
    body.alt = path;
  } else if (/^(mp4|webm|mov|mkv)$/.test(ext)) {
    body = el('video', 'pictured');
    body.controls = true;
    body.src = url('raw', p.name, path);
  } else if (/^(wav|mp3|ogg|flac|m4a)$/.test(ext)) {
    body = el('audio');
    body.controls = true;
    body.src = url('raw', p.name, path);
  } else if (ext === 'pdf') {
    body = el('iframe', 'pictured');
    body.src = url('raw', p.name, path);
    body.title = path;
  } else {
    const d = await get('text', { p: p.name, f: path });
    if (!still()) return;
    if (d.binary) body = el('p', 'quiet', `This file is not text (${weight(d.size)}).`);
    else if (ext === 'md') body = markdown(d.text, p, path);
    else body = el('pre', 'code', d.text);
    if (d.cut) bar.append(el('small', 'quiet', `Showing the start of ${weight(d.size)}`));
  }
  show.replaceChildren(bar, body);
  show.scrollTop = 0;
  about();
}
function markdown(text, p, path) {
  const out = el('div', 'md');
  const base = path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '';
  const inline = (n, t) => {
    for (const m of t.matchAll(
      /!\[([^\]]*)\]\(([^)\s]+)[^)]*\)|\[([^\]]+)\]\(([^)\s]+)[^)]*\)|\*\*(.+?)\*\*|`([^`]+)`|([^![*`]+|[![*`])/g,
    )) {
      if (m[2]) {
        if (!/^\w+:/.test(m[2])) n.append(picture(p.name, decodeURI(base + m[2].replace(/^\.\//, '')), 1280, m[1]));
      } else if (m[3]) {
        const web = /^https?:/.test(m[4]);
        const a = link(
          '',
          web
            ? m[4]
            : /^#|^\w+:/.test(m[4])
              ? '#' + location.hash.slice(1)
              : linkTo(p.name, 'files', base + m[4].replace(/^\.\//, '').split('#')[0]),
          m[3],
        );
        if (web) ((a.target = '_blank'), (a.rel = 'noreferrer'));
        n.append(a);
      } else n.append(m[5] ? el('b', '', m[5]) : m[6] ? el('code', '', m[6]) : m[7]);
    }
    return n;
  };
  const parts = text
    .replace(/\r/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .split(/^```.*$/m);
  parts.forEach((part, i) => {
    if (i % 2) return out.append(el('pre', 'code', part.replace(/^\n|\n$/g, '')));
    for (const b of part.replace(/<\/?[a-z][^>]*>/gi, '').split(/\n\s*\n/)) {
      const rows = b.split('\n').filter(x => x.trim());
      let para = null;
      for (const r of rows) {
        const h = r.match(/^(#{1,4})\s+(.*)/);
        const li = r.match(/^(\s*)(?:[-*+]|\d+\.)\s+(.*)/);
        if (h) (out.append(inline(el('h' + Math.min(6, h[1].length + 2)), h[2])), (para = null));
        else if (li) {
          para = inline(el('p', 'li'), li[2]);
          para.style.marginLeft = `${1.1 + li[1].length * 0.5}em`;
          out.append(para);
        } else if (/^\|/.test(r)) {
          if (!/^\|[\s:|-]+$/.test(r)) {
            const row = el('div', 'tr');
            for (const c of r.replace(/^\||\|\s*$/g, '').split('|')) row.append(inline(el('span'), c.trim()));
            out.append(row);
          }
          para = null;
        } else if (para) (para.append(' '), inline(para, r.trim()));
        else out.append((para = inline(el('p'), r)));
      }
    }
  });
  return out;
}
