/* ---------- the frame: moving between views, search, the live connection ---------- */
const VIEWS = { map: $('#v-map'), factory: $('#v-factory'), board: $('#v-board'), projects: vProjects, project: vProject };

function route() {
  if (viewer.open) shutViewer();
  const [a, ...rest] = decodeURIComponent(location.hash.slice(1)).split('/');
  const to = a === 'p' && rest[0] ? 'project' : a === 'f' && rest[0] ? 'factory' : a === 'projects' || a === 'board' ? a : 'map';
  const from = view;
  const parts = location.hash.slice(1).split('/').map(decodeURIComponent);
  const change = () => {
    for (const k in VIEWS) VIEWS[k].classList.toggle('on', k === to);
    document.body.dataset.view = to;
    for (const n of document.querySelectorAll('#nav a'))
      n.setAttribute('aria-current', n.dataset.v === (to === 'factory' ? 'map' : to) ? 'page' : 'false');
    if (to === 'project') {
      const n = $('#nav-project');
      n.hidden = false;
      setText(n.lastElementChild, parts[1]);
      n.title = parts[1];
      n.href = location.hash;
      paintProject(parts[1], parts[2] || '', parts.slice(3).join('/'));
    } else if (to === 'projects') paintProjects();
    else if (to === 'map') paintMap();
    else if (to === 'factory') paintFactory(parts[1]);
    if (from !== to) leave(from, to);
    about();
  };
  // Going into a project, its picture grows from the tile to the top of the page.
  if (from !== to && !calm() && document.startViewTransition && !document.hidden) {
    const name = to === 'project' ? parts[1] : current?.name;
    const pic = () => document.querySelector(`.view.on [data-seat="${CSS.escape(name || '')}"] img`);
    const old = pic();
    if (old) old.style.viewTransitionName = 'pic';
    const vt = document.startViewTransition(() => {
      if (old) old.style.viewTransitionName = '';
      change();
      const now_ = pic();
      if (now_) now_.style.viewTransitionName = 'pic';
    });
    vt.ready.catch(() => {}); // a window that changes its size ends the transition early: the page is there anyway
    vt.finished.catch(() => {}).finally(() => {
      for (const i of document.querySelectorAll('img[style*="view-transition"]')) i.style.viewTransitionName = '';
      reseat();
    });
  } else change();
}
function leave(from, to) {
  for (const ag of agents.values())
    if (ag.on) {
      toView(ag);
      ag.on = null;
    }
  if (from === 'board') {
    for (const c of cards.values()) {
      drop(c);
      c.el.style.visibility = '';
      c.col = c.goal;
      look(c);
    }
    for (const ag of agents.values()) ag.jobs = [];
  }
  view = to;
  if (to === 'board') {
    if (mode === 'live' && live) sync(live.tasks);
    measure();
  }
  for (const ag of agents.values()) drive(ag);
}
for (const v of [vProjects, vProject, VIEWS.map]) v.addEventListener('scroll', reseat, { passive: true });
addEventListener('hashchange', route);

/* --- what the user is looking at, for "fix this" --- */
let quietAbout = '';
function onScreen() {
  if (watching) return `picture ${watching.rows[watching.i].path} in project ${watching.p.name}`;
  if (view !== 'project' || !current) return '';
  return current.tab === 'files' && current.path
    ? `${current.path} in project ${current.name}`
    : `project ${current.name}`;
}
function about() {
  const t = onScreen();
  const show = !!t && t !== quietAbout;
  $('#about').hidden = !show;
  setText(
    $('#about span'),
    'About: ' +
      (watching
        ? watching.rows[watching.i].path.split('/').pop()
        : current?.tab === 'files' && current.path
          ? current.path.split('/').pop()
          : current?.name || ''),
  );
  return show ? t : '';
}
$('#about button').onclick = () => {
  quietAbout = onScreen();
  about();
};

/* --- the dispatcher opens something --- */
function showIt(d) {
  if (viewer.open) shutViewer();
  if (dlg.open) dlg.close();
  if (d.what === 'card') {
    location.hash = '#board';
    setTimeout(() => openId(d.card), 450);
  } else if (d.what === 'board' || d.what === 'projects') location.hash = '#' + d.what;
  else {
    const tab = { project: '', screenshots: 'shots', files: 'files', file: 'files' }[d.what];
    if (d.what === 'file' && /\.(png|jpe?g|webp|gif|bmp)$/i.test(d.path)) {
      location.hash = linkTo(d.project, 'shots');
      setTimeout(() => look_({ name: d.project }, [{ path: d.path, at: 0, size: 0 }], 0), 420);
    } else location.hash = linkTo(d.project, tab, d.path);
  }
}

/* --- search --- */
const finder = $('#finder');
const q = $('#q');
const hits = $('#hits');
const COMMANDS = [
  ['Map', () => (location.hash = '#map')],
  ['New factory', () => newFactory()],
  ['Board', () => (location.hash = '#board')],
  ['Projects', () => (location.hash = '#projects')],
  ['New card', () => makeCard()],
  ['Settings', () => openSettings()],
  ['New chat', () => $('#new').click()],
  ['Talk to the dispatcher', () => listen(false)],
  ['Replay the day', () => ((location.hash = '#board'), go('replay'))],
  ['Demo', () => ((location.hash = '#board'), go('demo'))],
];
let picked = 0;
let asked = 0;
function openFinder() {
  if (finder.open) return;
  finder.showModal();
  q.select();
  seek();
}
async function seek() {
  const t = q.value.trim();
  const mine = ++asked;
  const cmd = COMMANDS.filter(([n]) => n.toLowerCase().includes(t.toLowerCase())).map(([n, run]) => ({
    text: n,
    small: 'Go',
    run,
  }));
  let found = [];
  if (t) {
    try {
      found = (await get('find', { q: t })).hits;
    } catch {}
    if (mine !== asked) return;
  } else found = projects.slice(0, 8).map(p => ({ type: 'project', project: p.name }));
  const cs = t
    ? [...cards.values()]
        .filter(c => c.t.title.toLowerCase().includes(t.toLowerCase()))
        .slice(0, 5)
        .map(c => ({ text: c.t.title, small: 'Card', run: () => openCard(c) }))
    : [];
  const rows = [
    ...found
      .filter(h => h.type === 'project')
      .map(h => ({ text: h.project, small: 'Project', run: () => (location.hash = linkTo(h.project)) })),
    ...(t ? cmd : []),
    ...cs,
    ...found
      .filter(h => h.type === 'file')
      .map(h => ({
        text: h.path.split('/').pop(),
        small: `${h.project} / ${h.path}`,
        pic: h.kind === 'picture' && h,
        run: () => showIt({ what: 'file', project: h.project, path: h.path }),
      })),
    ...(t ? [] : cmd),
  ].slice(0, 40);
  hits.replaceChildren(
    ...rows.map((r, i) => {
      const b = el('button', 'hit');
      b.type = 'button';
      b.setAttribute('role', 'option');
      if (r.pic) b.append(picture(r.pic.project, r.pic.path, 320));
      b.append(el('span', '', r.text), el('small', '', r.small));
      b.onclick = () => {
        finder.close();
        r.run();
      };
      b.onpointermove = () => pick_(i);
      return b;
    }),
  );
  if (!rows.length) hits.append(el('p', 'quiet', 'Nothing found'));
  pick_(0);
}
function pick_(i) {
  const n = hits.querySelectorAll('.hit');
  if (!n.length) return;
  picked = clamp(i, 0, n.length - 1);
  n.forEach((b, k) => b.setAttribute('aria-selected', k === picked));
}
q.oninput = seek;
finder.onkeydown = e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    pick_(picked + (e.key === 'ArrowDown' ? 1 : -1));
    hits.querySelectorAll('.hit')[picked]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    hits.querySelectorAll('.hit')[picked]?.click();
  }
};
finder.onclick = e => e.target === finder && finder.close();
$('#find-open').onclick = openFinder;
addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openFinder();
  }
});

/* --- the live connection --- */
let es;
let stale = false;
let built = 0;
function newVersion() {
  if (ear || $('#settings').open || $('#make').open || dlg.open || finder.open || fac.open || document.activeElement?.closest('.writer')) return setTimeout(newVersion, 1500);
  sessionStorage.box = box.value;
  location.reload();
}
function connect() {
  es = new EventSource('/api/stream');
  es.onmessage = e => {
    const was = live;
    live = JSON.parse(e.data);
    if (!built) built = live.build;
    else if (built !== live.build) {
      built = live.build;
      setTimeout(newVersion, 600);
    }
    if (talk.busy) steps();
    paintUpdates();
    if (was?.full !== live.full) paintAccess();
    for (const a of live.agents) {
      const ag = agent(a.id);
      ag.why = a.why;
      ag.off = a.off;
    }
    if (mode === 'live') {
      sync(live.tasks, !was || document.hidden || stale);
      stale = false;
    }
    if (view === 'projects') paintProjects();
    if (view === 'map') paintMap();
    if (phoneBox.open) paintPhone();
    if (view === 'factory') paintFactory();
    if (view !== 'board') reseat();
    cardsMoved();
  };
  es.addEventListener('chat', e => hearChat(JSON.parse(e.data)));
  es.addEventListener('show', e => showIt(JSON.parse(e.data)));
  es.addEventListener('projects', e => {
    const first = !projects.length;
    projects = JSON.parse(e.data);
    if (view === 'projects') paintProjects();
    if (view === 'map') paintMap();
    if (phoneBox.open) paintPhone();
    if (first && view === 'project') route();
    if (first) reseat();
  });
  es.onerror = () => {
    live = null;
    stale = true;
    words();
  };
}
// what the agents may do on this PC. Only the user changes it, here
function paintAccess(asking) {
  const box = $('#access'); // in the settings, so only there while they are open
  if (!box) return;
  const set = full => post('/api/access', { full }).catch(oops);
  box.hidden = false;
  box.classList.toggle('asking', !!asking);
  if (live.full) box.replaceChildren(el('span', '', 'Agents have full access'), press('Limit again', () => set(false)));
  else if (asking)
    box.replaceChildren(
      el('p', '', 'Every agent, cloud ones too, and the dispatcher can then run any command and change or delete any file on this PC without asking you.'),
      press('Turn it on', () => set(true), 'btn main'),
      press('Cancel', () => paintAccess()),
    );
  else box.replaceChildren(el('span', '', 'Agents have limited access'), press('Give full access', () => paintAccess(true)));
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  last = 0;
  if (mode === 'live' && live) {
    epoch++;
    for (const c of cards.values()) {
      drop(c);
      c.el.style.visibility = '';
      c.col = c.goal;
      look(c);
    }
    for (const ag of agents.values()) ag.busy = ag.resting = false;
    sync(live.tasks, true);
  }
  wake();
});

window.board = {
  cards,
  agents,
  go,
  wait,
  get mode() {
    return mode;
  },
  get awake() {
    return on;
  },
  get view() {
    return view;
  },
};
agent('dispatcher');
measure();
box.value = sessionStorage.box || '';
delete sessionStorage.box;
ready();
connect();
route();
if (location.search === '?demo') go('demo');
