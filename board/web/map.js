/* ---------- the map: you, the agents, the factories, tonight, and what happens right now ---------- */
const vMap = $('#v-map');
const vFactory = $('#v-factory');
const fac = $('#fac');
const DOES = {
  codex: 'Writes the code',
  claude: 'Hard problems',
  antigravity: 'Web pages',
  local: 'Checks the proof',
  quick: 'Small jobs',
  deepseek: 'Cheap bulk work',
};
const body = (id, cls = 'mini') => {
  const s = el('span', cls);
  s.innerHTML = blob(id); // fixed text; the shape comes from BODY
  s.title = nameOf(id);
  return s;
};
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
// redraw a part only when what it shows has changed
function part(root, key, sig, build, tag = 'section') {
  let n = root.querySelector(`:scope > [data-k="${key}"]`);
  if (!n) {
    n = el(tag, 'mp-' + key);
    n.dataset.k = key;
    root.append(n);
  }
  const s = JSON.stringify(sig);
  if (n._sig === s) return n;
  n._sig = s;
  n.replaceChildren(...build().filter(Boolean));
  foldable(root, key, n);
  return n;
}
const flag = (n, word, cls) => {
  const s = el('span', 'flag ' + cls);
  s.append(el('i'), `${n} ${word}`);
  return s;
};
const workOf = id => live.tasks.filter(t => t.status === 'running' && (t.phase === 'checking' ? 'local' : t.assignee) === id);

function paintMap() {
  if (!live) return;
  const T = live.tasks,
    P = live.plans,
    S = live.stats || { days: [], proved: 0 };
  const needs = T.filter(t => colOf(t.status) === 'needs');
  const run = T.filter(t => t.status === 'running');
  const week = S.days.reduce((a, b) => a + b, 0);

  part(vMap, 'top', [week, S, needs.length], () => {
    const stat = (n, w, c) => {
      const d = el('div', 'stat ' + (c || ''));
      d.append(el('b', '', n), el('span', '', w));
      return d;
    };
    const you = el('button', 'you');
    you.type = 'button';
    you.onclick = () => (needs.length === 1 ? openId(needs[0].id) : (location.hash = '#board'));
    you.append(el('span', 'youface', 'You'), el('b', '', 'You set the goal'), el('small', '', 'and have the last word'));
    you.append(needs.length ? flag(needs.length, needs.length > 1 ? 'wait for you' : 'waits for you', 'hot') : flag('', 'Nothing waits for you', 'ok'));
    const bars = el('div', 'bars');
    const max = Math.max(1, ...S.days);
    S.days.forEach((n, i) => {
      const b = el('div', i === 6 ? 'today' : '');
      const f = el('i');
      f.style.height = `${Math.max(3, (n / max) * 62)}px`;
      b.append(el('small', '', n || ''), f, el('small', '', new Date((S.from + i * 86400 + 7200) * 1000).toLocaleDateString([], { weekday: 'short' })));
      bars.append(b);
    });
    bars.setAttribute('aria-label', 'Cards finished per day');
    const l = el('div', 'stats');
    l.append(stat(week, 'finished in 7 days', 'hot'), stat(S.proved, 'with checked proof'));
    return [l, you, bars];
  });

  const A = live.agents.filter(a => a.id !== 'dispatcher');
  const crew = part(vMap, 'crew', A.map(a => [a.id, a.off, a.why, workOf(a.id).map(t => [t.id, t.title, t.doing?.at(-1), t.phase])]), () =>
    A.map(a => {
      const w = workOf(a.id);
      const t = w[0];
      const e = el('button', 'lead' + (t ? ' on' : '') + (a.off ? ' off' : ''));
      e.type = 'button';
      if (t) e.onclick = () => openId(t.id);
      else e.disabled = true;
      const h = el('div', 'h');
      h.append(body(a.id, 'blob'), el('b', '', nameOf(a.id)), el('small', '', a.about || DOES[a.id] || ''));
      e.append(h, el('p', '', t ? t.title : a.off ? OFF(a.why) : a.why ? 'Waits for the graphics card' : 'Free'));
      e.append(el('small', 'do', t ? (t.phase === 'checking' ? 'Looking at the proof' : t.doing?.at(-1) || 'Starting') : ''));
      if (t && !calm()) e.append(el('i', 'dot'));
      return e;
    }),
  );
  wires(crew);

  part(vMap, 'needs', needs.map(t => [t.id, t.ask, t.title]), () =>
    needs.length
      ? [
          el('h3', '', 'Your turn'),
          ...needs.map(t => {
            const b = el('button', 'askrow');
            b.type = 'button';
            b.onclick = () => openId(t.id);
            const x = el('span');
            x.append(el('b', '', (t.ask || 'It stopped. Open it to see why').replace(/`/g, '')), el('small', '', [t.project, t.title].filter(Boolean).join(', ')));
            b.append(body(t.assignee || 'dispatcher'), x, el('em', '', 'Answer'));
            return b;
          }),
        ]
      : [],
  );

  part(vMap, 'fac', [P.factories.map(f => [f.id, f.on, f.said, f.rounds, f.cards.map(stateOf), nextOf(f)]), P.night, P.last, P.plans, T.map(t => t.id + t.status).join()], () => {
    const g = el('div', 'tilesx');
    for (const f of [...P.factories].reverse()) g.append(factoryTile(f));
    const n = press('', () => newFactory(), 'fnew');
    n.append(el('i', '', '+'), el('b', '', 'New factory'), el('small', '', 'What should it do?'));
    g.append(n);
    return [el('h3', '', 'Factories'), g, nightBox(P)];
  });

  const shots_ = T.filter(t => t.status === 'done' && t.shown).sort((a, b) => b.completed_at - a.completed_at);
  part(vMap, 'live', [run.map(t => [t.id, t.doing, t.phase]), shots_.map(t => t.shown)], () => {
    const g = el('div', 'screens');
    for (const t of run) g.append(screenOf(t));
    for (const t of shots_.slice(0, Math.max(0, 4 - run.length))) g.append(screenOf(t));
    return g.children.length ? [el('h3', '', run.length ? 'Right now' : 'Last proof'), g] : [];
  });

  const busy = new Set(T.filter(t => colOf(t.status) !== 'done').map(t => t.project));
  const pr = [...projects].sort((a, b) => busy.has(b.name) - busy.has(a.name) || b.used - a.used).slice(0, 5);
  part(vMap, 'proj', pr.map(p => [p.name, p.cover, activity(p.name)]), () => [
    el('h3', '', 'Projects'),
    ...pr.map(p => {
      const n = activity(p.name);
      const a = link('proj', linkTo(p.name));
      a.dataset.seat = p.name;
      const c = el('span', 'pcov');
      if (p.cover) c.append(picture(p.name, p.cover, 320));
      const x = el('span');
      x.append(el('b', '', p.name), el('small', '', n.needs ? `${n.needs} need you` : n.working ? `${n.working} working` : since_(p.used)));
      a.append(c, x);
      return a;
    }),
  ]);
}
// the lines from you to the agents, and how far a dot has to run on them
function wires(crew) {
  if (view !== 'map' || !crew.children.length) return;
  const r = crew.getBoundingClientRect();
  if (!r.width || crew._w === r.width) return dots(crew);
  crew._w = r.width;
  const m = [...crew.children].filter(e => e.offsetTop === crew.children[0].offsetTop).map(e => e.offsetLeft + e.offsetWidth / 2);
  crew.style.setProperty('--a', m[0] + 'px');
  crew.style.setProperty('--b', crew.clientWidth - m.at(-1) + 'px');
  dots(crew);
}
function dots(crew) {
  const mid = crew.clientWidth / 2;
  for (const d of crew.querySelectorAll('.dot')) {
    const e = d.parentNode;
    if (e.offsetTop !== crew.children[0].offsetTop) d.remove();
    else d.style.setProperty('--dx', mid - (e.offsetLeft + e.offsetWidth / 2) + 'px');
  }
}
addEventListener('resize', () => view === 'map' && wires(vMap.querySelector('.mp-crew')));

const stateOf = id => {
  const t = live.tasks.find(t => t.id === id);
  return t ? stageOf(t) : 'done';
};
const nextOf = f => live.plans.plans.find(p => p.factory === f.id);
const tally = f => {
  const n = { queue: 0, working: 0, checking: 0, needs: 0, done: 0 };
  for (const c of f.cards) n[stateOf(c)]++;
  return n;
};
function factoryTile(f) {
  const n = tally(f),
    x = nextOf(f);
  const a = link('ftile' + (n.working + n.checking ? ' on' : ''), '#f/' + f.id);
  const who = el('div', 'who_');
  for (const j of f.jobs) who.append(body(j.who));
  const s = el('div', 'flags');
  if (n.working + n.checking) s.append(flag(n.working + n.checking, 'working', 'ok'));
  if (n.needs) s.append(flag(n.needs, n.needs > 1 ? 'need you' : 'needs you', 'hot'));
  if (n.queue) s.append(flag(n.queue, 'waiting', ''));
  if (!s.children.length) s.append(flag('', x ? `Starts ${whenWords(x.at).toLowerCase()}` : !f.cards.length ? 'Starting' : f.on ? 'Finished' : 'Stopped', x ? 'moon' : ''));
  a.append(el('b', '', f.name), el('small', '', f.project), who, s, el('p', '', `${n.done} done${f.repeat ? `, round ${f.rounds}` : ''}`));
  return a;
}
function screenOf(t) {
  const b = el('button', 'screen');
  b.type = 'button';
  b.onclick = () => openId(t.id);
  const w = el('div', 'win');
  const bar = el('div', 'bar_');
  bar.append(el('i'), el('i'), el('i'), el('span', '', t.project || 'No project'));
  w.append(bar);
  if (t.status === 'done') {
    const i = el('img');
    i.src = `/proof?f=${t.id}/${t.shown}`;
    i.alt = '';
    w.append(i);
  } else {
    const p = el('div', 'term');
    for (const l of (t.phase === 'checking' ? ['Looking at the proof'] : t.doing || []).slice(-6)) p.append(el('p', '', l));
    if (!p.children.length) p.append(el('p', '', 'Starting'));
    w.append(p);
  }
  const c = el('div', 'cap');
  c.append(body(t.phase === 'checking' ? 'local' : t.assignee || 'dispatcher'), el('b', '', t.title));
  b.append(w, c);
  return b;
}

/* --- the night shift --- */
function nightBox(P) {
  const s = el('div', 'night');
  const h = el('div', 'nh');
  const a = el('input'),
    b = el('input');
  const save = () => post('/api/plan', { start: a.value, end: b.value }).catch(oops);
  for (const [i, v, l] of [
    [a, P.night.start, 'Night shift starts at'],
    [b, P.night.end, 'Night shift ends at'],
  ]) {
    i.type = 'time';
    i.value = v;
    i.setAttribute('aria-label', l);
    i.onchange = save;
  }
  const words_ = el('span');
  words_.append(el('b', '', 'Night shift'), el('small', '', P.night.now ? 'On now' : 'Starts what you plan for tonight. The PC has to stay on'));
  h.append(words_, a, 'to', b);
  s.append(h);
  const row = (left, right, go, drop) => {
    const r = el('div', 'line');
    const t = go ? press(left, go, 'plain') : el('span', '', left);
    r.append(t, el('small', '', right));
    if (drop) r.append(press('Remove', drop, 'more'));
    return r;
  };
  const title = p => p.title || (p.card && live.tasks.find(t => t.id === p.card)?.title) || P.factories.find(f => f.id === p.factory)?.name || 'A card';
  const often = { daily: ', every day', weekdays: ', on weekdays', weekly: ', every week' };
  for (const p of P.plans)
    s.append(
      row(
        title(p),
        whenWords(p.at) + (often[p.repeat] || ''),
        p.card ? () => openId(p.card) : p.factory ? () => (location.hash = '#f/' + p.factory) : null,
        () => post('/api/plan', { drop: p.id }).catch(oops),
      ),
    );
  if (!P.plans.length) s.append(el('p', 'quiet', 'Nothing is planned. Open a card or a project and choose Tonight.'));
  if (P.last?.cards.length) {
    const st = P.last.cards.map(id => [id, live.tasks.find(t => t.id === id)]);
    const n = k => st.filter(([, t]) => (t ? stageOf(t) : 'done') === k).length;
    s.append(el('h4', '', `Last night: ${n('done')} done, ${n('needs')} for you${n('working') + n('checking') ? `, ${n('working') + n('checking')} still working` : ''}`));
    for (const [id, t] of st) if (t) s.append(row(t.title, t.status === 'done' ? (t.proof ? 'Done, proved' : 'Done, not proved') : PLAIN[t.status], () => openId(id)));
  }
  return s;
}

/* --- one factory --- */
let facId = '';
const STAGES = [
  ['queue', 'Planned'],
  ['working', 'Building'],
  ['checking', 'Proving'],
  ['needs', 'Needs you'],
  ['done', 'Done'],
];
const facCards = new Map(); // id -> element, so a card glides from one column to the next
function paintFactory(id) {
  if (id && id !== facId) {
    facId = id;
    facCards.clear();
    vFactory.replaceChildren();
  }
  const f = live?.plans.factories.find(f => f.id === facId);
  if (!f) {
    if (live) vFactory.replaceChildren(el('p', 'quiet nofac', 'No such factory'));
    return;
  }
  vFactory.querySelector('.nofac')?.remove();
  const n = tally(f),
    x = nextOf(f);
  part(vFactory, 'bar', [f.name, f.on, n, x], () => {
    const on = n.queue + n.working + n.checking > 0 || x || !f.cards.length;
    const go = (d, b) => post('/api/factory', { do: d, id: f.id }).catch(oops).finally(() => (b.disabled = false));
    const stop_ = press('Stop the factory', () => ((stop_.disabled = true), go('stop', stop_)));
    const again = press('Start again', () => newFactory(f.project, f));
    const del = press('Remove', () => ((del.disabled = true), go('remove', del).then(() => (location.hash = '#map'))));
    const s = el('div', 'flags');
    if (n.working + n.checking) s.append(flag(n.working + n.checking, 'working', 'ok'));
    if (n.needs) s.append(flag(n.needs, n.needs > 1 ? 'need you' : 'needs you', 'hot'));
    if (x) s.append(flag('', `Next round ${whenWords(x.at).toLowerCase()}`, 'moon'));
    return [link('btn', '#map', 'Map'), sideButton(), el('h2', '', f.name), el('small', '', `${f.project}, ${plural(f.jobs.length, 'job')}`), el('i', 'gap'), s, press('New card', () => newCard(live.plans.factories.find(f => f.id === facId)), 'btn main'), ...(on ? [stop_] : [again, del])];
  });
  const main = part(vFactory, 'main', [f.id], () => [el('aside', 'side'), el('div', 'lanes')], 'div');
  part(main.children[0], 'side', [f.goal, f.checks, f.limits, f.said, live.agents.map(a => workOf(a.id).filter(t => f.cards.includes(t.id)).map(t => t.id + t.phase))], () => {
    const list = (h, a) => (a.length ? [el('h4', '', h), ...a.map(t => el('p', 'tick', t))] : []);
    const here = [...new Set([...f.jobs.map(j => j.who), 'local'])].map(w => {
      const t = workOf(w).find(t => f.cards.includes(t.id));
      const r = el('div', 'here');
      const s = el('span');
      s.append(el('b', '', nameOf(w)), el('small', '', t ? (t.phase === 'checking' ? 'Checking the proof' : t.title) : w === 'local' ? 'Checks what is finished' : 'Free'));
      r.append(body(w), s);
      return r;
    });
    return [el('h4', '', 'Goal'), el('p', 'goal', f.goal), press('Change goal and rules', () => changeRules(f), 'more'), ...list('Every job must pass', f.checks), ...list('Limits', f.limits), el('h4', '', 'Working here'), ...here, f.said && el('p', 'quiet', f.said)];
  });
  const lanes_ = main.children[1];
  if (!lanes_.children.length)
    for (const [k, name] of STAGES) {
      const c = el('section', 'fcol fc-' + k);
      const h = el('h3', '', name);
      h.append(el('small'), foldButton('f-' + k, name, () => foldLanes(lanes_)));
      c.append(h);
      if (k === 'queue') c.append(press('New card', () => newCard(live.plans.factories.find(f => f.id === facId)), 'btn fadd'));
      c.append(el('div'));
      lanes_.append(c);
    }
  foldLanes(lanes_);
  const was = new Map([...facCards].map(([i, e]) => [i, e.getBoundingClientRect()]));
  const rows = f.cards.map(i => live.tasks.find(t => t.id === i) || { id: i, gone: true }).filter(t => !t.gone);
  // on their way to the board, and wishes the local model splits
  for (const t of live.tasks) if (t.factory === f.id && !f.cards.includes(t.id)) rows.push(t);
  for (const x of live.splits || [])
    if (x.factory === f.id)
      rows.push({ id: x.id, title: x.title, assignee: 'local', status: x.state === 'wait' ? 'scheduled' : 'blocked', split: x, ask: x.state === 'ready' ? `Split into ${plural(x.jobs.length, 'card')}. Look at them and add them` : x.said });
  if (!f.cards.length && f.on && !f.rounds) f.jobs.forEach((j, i) => rows.push({ id: 'job' + i, title: j.title, assignee: j.who, status: 'scheduled', plan: true }));
  else for (const [i, e] of facCards) if (i.startsWith('job')) (e.remove(), facCards.delete(i));
  for (const [i, e] of facCards) if (!rows.some(t => t.id === i)) (e.remove(), facCards.delete(i));
  STAGES.forEach(([k], i) => {
    const mine = rows.filter(t => stageOf(t) === k);
    const col = lanes_.children[i];
    setText(col.querySelector('small'), String(mine.length));
    col.classList.toggle('lit', k === 'needs' && mine.length > 0);
    for (const t of mine) {
      let e = facCards.get(t.id);
      if (!e && t.was && (e = facCards.get(t.was))) (facCards.delete(t.was), facCards.set(t.id, e));
      if (!e) {
        e = el('div', 'fcard');
        const head = press('', () => openFac(f.id, e._t), '');
        head.append(el('b', '', t.title));
        const w = el('span', 'w');
        const out = sureOut(() => post('/api/factory', e._t.split ? { do: 'drop-split', split: e._t.id } : { do: 'take-out', id: facId, what: e._t.plan ? e._t.title : e._t.id }));
        w.append(body(t.assignee), el('small', '', nameOf(t.assignee)), out);
        e.append(head, w, el('p'));
        facCards.set(t.id, e);
      }
      e._t = t;
      setText(e.lastChild, t.coming ? 'Being added' : t.split && k === 'queue' ? 'The local model splits this when it is free' : k === 'needs' ? (t.ask || '').replace(/`/g, '') : k === 'working' ? t.doing?.at(-1) || 'Starting' : k === 'checking' ? 'Looking at the proof' : k === 'done' ? (t.proof ? 'Done, with proof' : 'Done, not proved') : loopLine(t) || (t.status === 'todo' ? 'Waits for another job' : ''));
      e.querySelector('.more').hidden = t.coming || t.loop?.on || (k !== 'queue' && !t.split);
      e.classList.toggle('proved', k === 'done' && !!t.proof);
      if (e.parentNode !== col.lastChild) col.lastChild.append(e);
    }
  });
  if (!calm())
    for (const [i, r] of was) {
      const e = facCards.get(i),
        q = e?.isConnected && e.getBoundingClientRect();
      if (q && r.width && Math.hypot(r.left - q.left, r.top - q.top) > 4)
        e.animate([{ transform: `translate(${r.left - q.left}px,${r.top - q.top}px) rotate(2deg)`, zIndex: 5 }, { transform: 'none', zIndex: 5 }], { duration: 620, easing: 'cubic-bezier(.3,.9,.3,1)' });
    }
  const shown = [...rows.filter(t => t.status === 'running'), ...rows.filter(t => t.shown && t.status === 'done').reverse()].slice(0, 4);
  part(vFactory, 'live', shown.map(t => [t.id, t.doing, t.phase, t.shown]), () => {
    const g = el('div', 'screens');
    g.append(...shown.map(screenOf));
    return shown.length ? [el('h3', '', 'What they do'), g] : [];
  });
}

function openFac(id, t) {
  const f = live.plans.factories.find(f => f.id === id);
  if (t.plan || t.coming) return;
  if (!t.split) return openId(t.id);
  if (t.split.state === 'ready') return severalCards(f, JSON.parse(JSON.stringify(t.split.jobs)), t.id);
  if (t.split.state === 'failed') newCard(f, t.split.text);
}
/* --- a new card in a factory, take one out, other rules --- */
function sureOut(fn) {
  let t = 0;
  const b = press('Remove', async e => {
    e.stopPropagation();
    if (!t) {
      setText(b, 'Remove it?');
      t = setTimeout(() => ((t = 0), setText(b, 'Remove')), 3500);
      return;
    }
    clearTimeout(t);
    t = 0;
    setText(b, 'Removing');
    b.disabled = true;
    await fn().catch(oops);
    b.disabled = false;
    setText(b, 'Remove');
  }, 'more');
  return b;
}
function facDialog(title, ...kids) {
  const said = el('p', 'said');
  said.setAttribute('role', 'status');
  const foot = el('div', 'ffoot');
  const b = el('div', 'fbox');
  b.append(el('h2', '', title), ...kids, said, foot);
  fac.replaceChildren(b);
  if (!fac.open) fac.showModal();
  const go = async (words, body, then) => {
    said.classList.remove('bad');
    setText(said, words);
    for (const x of foot.querySelectorAll('button')) x.disabled = true;
    try {
      const d = await post('/api/factory', body);
      if (fac.contains(b)) then(d);
    } catch (e) {
      said.classList.add('bad');
      setText(said, e.message);
    }
    for (const x of foot.querySelectorAll('button')) x.disabled = false;
  };
  return { said, foot, go, box: b };
}
const choose = (label, rows, value) => {
  const s = el('select');
  s.setAttribute('aria-label', label);
  for (const [v, t] of rows) {
    const o = el('option', '', t);
    o.value = v;
    s.append(o);
  }
  if (value != null) s.value = value;
  return s;
};
const freeAgents = () => live.agents.filter(a => a.id !== 'dispatcher' && !a.off).map(a => [a.id, nameOf(a.id)]);
function newCard(f, words) {
  const mine = f.cards.map(i => live.tasks.find(t => t.id === i)).filter(Boolean);
  const key = 'card ' + f.id;
  const d = words ? { title: words.split('\n')[0].slice(0, 80), text: words.split('\n').slice(1).join('\n').trim() } : JSON.parse(drafts[key] || '{}');
  let kind = d.kind || 'request';
  if (!mine.length && kind === 'review') kind = 'request';
  const kinds = el('div', 'kinds');
  kinds.setAttribute('role', 'group');
  kinds.setAttribute('aria-label', 'What it is');
  const field = (name, input) => {
    const l = el('label', 'frule');
    l.append(el('span', '', name), input);
    return l;
  };
  const title = el('input');
  title.type = 'text';
  title.maxLength = 80;
  title.value = d.title || '';
  const text = el('textarea');
  text.rows = 6;
  text.value = d.text || '';
  const goal = el('textarea');
  goal.rows = 2;
  goal.placeholder = 'Optional';
  goal.value = d.goal || '';
  const who = choose('Agent', freeAgents(), d.who || f.jobs[0]?.who);
  const start = choose('Start', [['', 'When the agent is free'], ...mine.map(c => [c.id, 'After: ' + c.title])], '');
  const look = choose('What to review', [['', 'All work so far'], ...mine.map(c => [c.id, c.title])], '');
  const row = el('div', 'fpair');
  const starts = field('Start', start),
    looks = field('What to review', look);
  const loop = loopPick(() => paint(), `${d.title || ''}\n${d.text || ''}`),
    loops_ = field('How long', loop);
  loops_.append(el('p', 'quiet', 'The agent works on the goal round after round and can put new cards here: requests, bugs and reviews. Its card goes back to the queue after every round, and the next one starts when those cards are finished.'));
  row.append(field('Agent', who), starts, looks);
  const ready = field('Done when', goal);
  const D = facDialog('New card', kinds, field('Title', title), field('Description', text), ready, row, loops_);
  D.box.querySelector('h2').append(el('small', '', f.name));
  const done = () => {
    delete drafts[key];
    sessionStorage.drafts = JSON.stringify(drafts);
    fac.close();
  };
  const whole = () => [title.value.trim(), text.value.trim(), kind !== 'review' && goal.value.trim() && 'Done when:\n' + goal.value.trim()].filter(Boolean).join('\n\n');
  const add = press('Add card', () =>
    D.go('Adding', { do: 'add', id: f.id, jobs: [{ title: title.value.trim(), text: whole(), kind, who: who.value, ...(kind === 'loop' ? { loop: loop.get() } : kind === 'review' ? look.value && { look: [look.value] } : start.value && { after: start.value }) }] }, done).then(paint),
  'btn main');
  const cut = press('Split into several cards', () => D.go('Adding', { do: 'split', id: f.id, text: whole() }, done).then(paint));
  cut.title = 'The local model does this when it is free. You see the cards before they are added';
  const paint = () => {
    kinds.replaceChildren(
      ...[['request', 'Request'], ['bug', 'Bug'], ...(mine.length ? [['review', 'Review']] : []), ['loop', 'Loop']].map(([k, n]) => {
        const b = press(n, () => ((kind = k), keep(), title.focus()), '');
        b.setAttribute('aria-pressed', k === kind);
        return b;
      }),
    );
    text.placeholder = { request: 'What should change or be added?', bug: 'What goes wrong, where, and how to see it', review: 'What should the review look at?', loop: 'The goal it keeps working on. For example: study the market, plan new features and open a card for each' }[kind];
    ready.hidden = kind === 'review';
    starts.hidden = kind === 'review' || kind === 'loop';
    loops_.hidden = kind !== 'loop';
    looks.hidden = kind !== 'review';
    cut.hidden = kind !== 'request';
    add.disabled = !title.value.trim() || (kind === 'loop' && !loop.ok());
    setText(add, kind === 'loop' ? 'Start the loop' : 'Add card');
    cut.disabled = !whole();
  };
  const keep = () => {
    drafts[key] = JSON.stringify({ kind, title: title.value, text: text.value, goal: goal.value, who: who.value });
    sessionStorage.drafts = JSON.stringify(drafts);
    paint();
  };
  title.oninput = text.oninput = goal.oninput = who.onchange = keep;
  D.box.onkeydown = e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.target === title)) {
      e.preventDefault();
      add.click();
    }
  };
  D.foot.append(cut, el('i', 'gap'), press('Close', () => fac.close()), add);
  paint();
  title.focus();
}
function severalCards(f, jobs, split) {
  const rows = el('div', 'fplan');
  const J = facDialog(`${plural(jobs.length, 'new card')} for ${f.name}`, rows);
  const all = press('Add them', () => J.go('Adding', { do: 'add', id: f.id, jobs, split }, () => fac.close()), 'btn main');
  const draw = () => {
    rows.replaceChildren(
      ...jobs.map(j => {
        const r = el('div', 'job wide');
        const w = el('div');
        const a = el('input'),
          b = el('textarea');
        a.type = 'text';
        a.value = j.title;
        a.setAttribute('aria-label', 'Title');
        a.oninput = () => (j.title = a.value);
        b.value = j.text;
        b.setAttribute('aria-label', 'Description');
        b.oninput = () => (j.text = b.value);
        w.append(a, b);
        const s = choose('Agent', freeAgents(), j.who);
        s.onchange = () => ((j.who = s.value), draw());
        r.append(body(j.who, 'blob'), w, s, press('Remove', () => ((jobs = jobs.filter(x => x !== j)), draw()), 'more'));
        return r;
      }),
    );
    all.disabled = !jobs.length;
  };
  J.foot.append(el('i', 'gap'), press('Close', () => fac.close()), all);
  draw();
}
function changeRules(f) {
  const area = (name, v, rows) => {
    const l = el('label', 'frule');
    const t = el('textarea');
    t.rows = rows;
    t.value = v;
    l.append(el('span', '', name), t);
    return l;
  };
  const lines = l => l.lastChild.value.split('\n').map(x => x.trim()).filter(Boolean);
  const g = area('Goal', f.goal, 2),
    c = area('Every job must pass, one per line', f.checks.join('\n'), 4),
    m = area('Limits, one per line', f.limits.join('\n'), 4);
  const D = facDialog('Goal and rules', g, c, m);
  setText(D.said, 'This counts for jobs that have not started yet, and for later rounds.');
  D.foot.append(el('i', 'gap'), press('Close', () => fac.close()), press('Save', () => D.go('Saving', { do: 'rules', id: f.id, goal: g.lastChild.value, checks: lines(c), limits: lines(m) }, () => fac.close()), 'btn main'));
}

/* --- start a factory --- */
function newFactory(project, from) {
  let plan = null,
    mine = 0;
  const box_ = el('div', 'fbox');
  const head = el('h2', '', 'What should this factory do?');
  const f = el('form', 'fask');
  const t = el('textarea');
  t.rows = 1;
  t.placeholder = 'Make the menu faster and fix what looks broken';
  t.setAttribute('aria-label', 'Goal');
  t.value = from?.goal || sessionStorage.goal || '';
  t.oninput = () => (sessionStorage.goal = t.value);
  const go = el('button', 'round');
  go.setAttribute('aria-label', 'Make the plan');
  go.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6l6 6"/></svg>';
  f.append(t, go);
  const p = el('select');
  p.setAttribute('aria-label', 'Project');
  for (const x of projects) {
    const o = el('option', '', x.name);
    o.value = x.name;
    p.append(o);
  }
  p.value = project || current?.name || live?.tasks.at(-1)?.project || projects[0]?.name;
  if (!p.value && projects[0]) p.value = projects[0].name;
  const row = el('div', 'frow');
  row.append('In', p, el('span', 'quiet', 'The local model writes the plan. Nothing starts before you say so.'));
  const out = el('div', 'fplan');
  const said = el('p', 'said');
  said.setAttribute('role', 'status');
  const foot = el('div', 'ffoot');
  const shut_ = press('Close', () => fac.close());
  foot.append(shut_);
  box_.append(head, f, row, out, said, foot);
  fac.replaceChildren(box_);
  t.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      f.requestSubmit();
    }
  };
  const tileOf = (name, wide, ...kids) => {
    const d = el('section', wide ? 'wide' : '');
    d.append(el('h4', '', name), ...kids);
    return d;
  };
  const lines = (key, name) => {
    const a = el('textarea');
    a.value = plan[key].join('\n');
    a.setAttribute('aria-label', name);
    a.oninput = () => (plan[key] = a.value.split('\n').map(x => x.trim()).filter(Boolean));
    return tileOf(name, false, a);
  };
  const draw = () => {
    setText(head, 'Your factory is ready');
    const goal = el('textarea');
    goal.value = plan.goal;
    goal.setAttribute('aria-label', 'Goal');
    goal.oninput = () => (plan.goal = goal.value);
    const jobs = plan.jobs.map((j, i) => {
      const r = el('div', 'job');
      const face_ = body(j.who, 'blob');
      const w = el('div');
      const a = el('input');
      a.type = 'text';
      a.value = j.title;
      a.setAttribute('aria-label', `Job ${i + 1}`);
      a.oninput = () => (j.title = a.value);
      const d = el('textarea');
      d.value = j.text;
      d.setAttribute('aria-label', `What job ${i + 1} is`);
      d.oninput = () => (j.text = d.value);
      w.append(a, d);
      const s = el('select');
      s.setAttribute('aria-label', 'Who does it');
      for (const g of live.agents)
        if (g.id !== 'dispatcher' && !g.off) {
          const o = el('option', '', nameOf(g.id));
          o.value = g.id;
          s.append(o);
        }
      s.value = j.who;
      s.onchange = () => ((j.who = s.value), (face_.innerHTML = blob(j.who)));
      const x = press('Remove', () => ((plan.jobs = plan.jobs.filter(y => y !== j)), draw()), 'more');
      r.append(face_, w, s, x);
      return r;
    });
    const when = whenPick(() => paint(), true);
    when.querySelector('option[value=later]').remove();
    const start = press('Start the factory', async () => {
      start.disabled = true;
      setText(said, 'Starting');
      const at = when.get();
      try {
        const d = await post('/api/factory', { do: 'start', p: p.value, goal: t.value, plan, when: at?.when || 'now', repeat: at?.repeat || '' });
        delete sessionStorage.goal;
        fac.close();
        location.hash = '#f/' + d.factory;
      } catch (e) {
        said.classList.add('bad');
        setText(said, e.message);
        start.disabled = false;
      }
    }, 'btn main');
    const paint = () => {
      const at = when.get();
      setText(start, at ? 'Plan the factory' : 'Start the factory');
      start.disabled = !plan.jobs.length || (at && !at.ok);
      setText(said, at?.repeat ? 'After the first round, the local model plans new jobs from what came out. It never uses Claude unless your goal names it.' : '');
      said.classList.remove('bad');
    };
    const flow = el('div', 'flow');
    for (const [k, w] of STAGES) flow.append(el('span', k === 'needs' ? 'hot' : '', w));
    out.replaceChildren(tileOf('Goal', false, goal), tileOf('Way of a job', false, flow), lines('checks', 'Every job must pass'), lines('limits', 'Limits'), tileOf(plural(plan.jobs.length, 'job') + ', side by side', true, ...jobs));
    if (!calm()) [...out.children].forEach((e, i) => e.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 90, fill: 'backwards', easing: 'ease-out' }));
    foot.replaceChildren(when, el('i', 'gap'), shut_, start);
    paint();
  };
  f.onsubmit = async e => {
    e.preventDefault();
    if (!t.value.trim() || go.disabled) return;
    const my = ++mine;
    go.disabled = true;
    said.classList.remove('bad');
    setText(head, 'Building your factory');
    out.replaceChildren(...['Goal', 'Way of a job', 'Checks', 'Limits'].map(n => tileOf(n, false, el('div', 'wait'))));
    setText(said, 'The local model reads the project and writes the plan. This takes about half a minute.');
    try {
      const d = await post('/api/factory', { do: 'draft', p: p.value, goal: t.value });
      if (my !== mine || !fac.open) return;
      plan = d;
      setText(said, '');
      draw();
    } catch (x) {
      setText(head, 'What should this factory do?');
      out.replaceChildren();
      said.classList.add('bad');
      setText(said, x.message);
    }
    go.disabled = false;
  };
  fac.showModal();
  t.focus();
  if (from) {
    plan = JSON.parse(JSON.stringify({ name: from.name, goal: from.goal, jobs: from.jobs, checks: from.checks, limits: from.limits }));
    draw();
  }
}
fac.onclick = e => e.target === fac && fac.close();
