/* The pages of the phone app. Agents look the same as in the window: LOOK, BODY and blob come from board/web/board.js. */
const LOOK = {
  dispatcher: ['Dispatcher', '#e9e9e6', '#111', 'M-10 6a10 10 0 0 1 20 0zM-13 10.500h26M0-4v-4M-3-8h6'],
  codex: ['Codex', '#0a5cff', '#fff', 'M-9-7l7 7l-7 7M2 8h8'],
  deepseek: [
    'DeepSeek',
    '#8a3ffc',
    '#fff',
    'M0 10c0-7 0-8-2-10c-3-3-8-1-9-7c5-1 9 0 11 4c2-4 6-5 11-4c-1 6-6 4-9 7c-2 2-2 3-2 10',
  ],
  antigravity: ['Antigravity', '#ffb400', '#111', 'M-9 9c3-4 5-19 9-19s6 15 9 19M-5 3h10'],
  claude: ['Claude', '#e0602f', '#fff', 'M0-11v22M-9.500-5.500l19 11M-9.500 5.500l19-11'],
  quick: ['Quick model', '#00a3b4', '#111', 'M2-11l-9 13h7l-2 9l9-13h-7z'],
  local: ['Local model', '#00a05a', '#fff', 'M-7-7h14v14h-14zM-3-7v-4M3-7v-4M-3 7v4M3 7v4M-7-3h-4M-7 3h-4M7-3h4M7 3h4'],
};
// Every agent has its own colour and body; the eyes are the same.
const BODY = {
  dispatcher: 'M0-17a17 17 0 1 0 .01 0z',
  codex: 'M0-17L15-8.500V8.500L0 17L-15 8.500V-8.500z',
  claude: 'M0-18C6-9 16-3 16 5A16 14 0 0 1-16 5C-16-3-6-9 0-18z',
  antigravity: 'M0-15L17 13H-17z',
  local: 'M0-9a9 9 0 1 1 9 9a9 9 0 1 1-9 9a9 9 0 1 1-9-9a9 9 0 1 1 9-9z',
  deepseek: 'M0-18L18 0L0 18L-18 0z',
  quick: 'M-14-14H14V14H-14z',
};
const blob = id => {
  const [, color, ink] = id === 'dispatcher' ? ['', 'var(--ink)', 'var(--bg)'] : LOOK[id] || [id, '#8d8d8a', '#fff'];
  const y = id === 'antigravity' || id === 'claude' ? 3 : 0;
  return `<svg viewBox="-28 -28 56 56"><path d="${BODY[id] || BODY.dispatcher}" fill="${color}" stroke="${color}" stroke-width="7" stroke-linejoin="round"/><path d="M-5.500 ${y - 4}v6M5.500 ${y - 4}v6" stroke="${ink}" stroke-width="4.500" stroke-linecap="round"/></svg>`;
};

const $ = s => document.querySelector(s);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const btn = (text, fn, cls = 'btn') => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = fn;
  return b;
};
const face = (id, cls = 'mini') => {
  const s = el('span', cls);
  s.innerHTML = blob(id); // fixed text from BODY
  return s;
};
const pick = (label, rows, value) => {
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
const nameOf = id => LOOK[id]?.[0] || id || 'nobody';
const now = () => Date.now() / 1000;
const ago = t => {
  const s = now() - t;
  return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`;
};
const when = t => {
  const d = new Date(t * 1000),
    n = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return (n === 0 ? 'today ' : n === 1 ? 'tomorrow ' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric' }) + ' ') + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};
const colOf = t => (t.status === 'running' ? (t.phase === 'checking' ? 'checking' : 'working') : t.status === 'blocked' || t.status === 'review' ? 'needs' : t.status === 'done' ? 'done' : 'queue');

/* ---------- the PC ---------- */
let live = null,
  projects = [],
  calls = 0,
  lineOk = false;
const waiting = new Map();
function call(method, path, body, audio = false) {
  return new Promise((ok, no) => {
    const id = ++calls;
    waiting.set(id, [ok, no]);
    Phone.call(id, method, path, body == null ? null : audio ? body : JSON.stringify(body), audio);
  });
}
function answer(id, ok, d) {
  const w = waiting.get(id);
  waiting.delete(id);
  if (ok) w?.[0](d);
  else w?.[1](Error(d?.error || 'That did not work'));
}
const post = (path, body) => call('POST', path, body);
const get = path => call('GET', path);
let toasting = 0;
function say(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('on');
  clearTimeout(toasting);
  toasting = setTimeout(() => t.classList.remove('on'), 3200);
}
const oops = e => say(e.message);
function line(ok) {
  lineOk = ok;
  clearTimeout(line.t);
  if (ok) $('#line').hidden = true;
  else line.t = setTimeout(() => ($('#line').hidden = lineOk), 2500);
}
function got(kind, d) {
  if (kind === 'chat') return gotChat(d);
  if (kind === 'projects') {
    projects = d;
    return paintProjects();
  }
  if (kind !== 'message') return;
  live = d;
  paintHome();
  feedBoard();
  open_.at(-1)?.fresh?.();
  const n = d.tasks.filter(t => colOf(t) === 'needs').length;
  $('#badge').hidden = !n;
  $('#badge').textContent = n;
}
const typing = on => document.body.classList.toggle('typing', on);
const shown = on => (on ? feedBoard() : frame?.away());
function state() {
  me = JSON.parse(Phone.state());
  if (me.paired && live) paintHome(true);
  if (me.paired) newest();
}
const loopLine = t => {
  const l = t.loop;
  if (!l?.on) return '';
  if (t.status === 'running') return `Round ${l.round + 1} of a loop`;
  if (t.status === 'scheduled') return `Loop, ${l.round} done. ` + (l.open ? `Waits for its ${l.open === 1 ? 'card' : l.open + ' cards'}` : l.next > Date.now() / 1000 ? `Next at ${new Date(l.next * 1000).toTimeString().slice(0, 5)}` : 'Next one starts soon');
  return t.status === 'ready' ? `Loop, round ${l.round + 1} is next` : `Loop, round ${l.round + 1}`;
};
let onPc = 0; // the app version that lies on the PC, asked each time the app is opened and every ten minutes
const newest = () =>
  get('/hello').then(
    d => {
      if (onPc === d.app) return;
      onPc = d.app;
      if (live) paintHome(true);
    },
    () => {},
  );
setInterval(() => me.paired && !document.hidden && newest(), 600000);
let me = {};

/* ---------- moving around ---------- */
let page = 'board';
// the board of the window runs in its own frame; it gets the data only while it is on screen
let frame = null;
function boardReady() {
  frame = $('#p-board iframe').contentWindow;
  feedBoard();
}
if ($('#p-board iframe').contentWindow?.feed) setTimeout(boardReady); // the frame was faster than this file
const onBoard = () => page === 'board' && !open_.length && !document.hidden;
function feedBoard() {
  if (frame && live) frame.feed(live, onBoard());
}
function go(p) {
  if (page === 'board' && p !== 'board') frame?.away();
  page = p;
  for (const s of document.querySelectorAll('.page')) s.classList.toggle('on', s.id === 'p-' + p);
  for (const b of document.querySelectorAll('#nav [data-p]')) b.setAttribute('aria-current', b.dataset.p === p ? 'page' : 'false');
  if (p === 'chat') toEnd();
  if (p === 'board') feedBoard();
}
document.querySelectorAll('#nav [data-p]').forEach(b => (b.onclick = () => go(b.dataset.p)));
$('#new').onclick = () => newThing();
const open_ = [];
function sheet(title, build) {
  const s = el('div', 'sheet');
  const h = el('header');
  const x = btn('', () => back(), 'backb');
  x.setAttribute('aria-label', 'Back');
  x.innerHTML = '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7l7 7"/></svg>';
  const in_ = el('div', 'in'),
    foot = el('footer');
  h.append(x, el('b', '', title));
  s.append(h, in_, foot);
  $('#sheets').append(s);
  const o = { s, in_, foot, h };
  open_.push(o);
  if (!matchMedia('(prefers-reduced-motion:reduce)').matches) s.animate([{ transform: 'translateX(28%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.2,.9,.3,1)' });
  build(o);
  return o;
}
function back() {
  const big = $('.big');
  if (big) return big.remove(), true;
  const o = open_.pop();
  if (o) {
    document.activeElement?.blur();
    setTimeout(feedBoard, 180);
    o.s.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateX(28%)', opacity: 0 }], { duration: 170, easing: 'ease-in' }).onfinish = () => o.s.remove();
    return true;
  }
  if (page !== 'board') return go('board'), true;
  return false;
}
function goTo(card) {
  while (open_.length) open_.pop().s.remove();
  if (card) openCard(card);
  else if (page === 'board' && !live?.tasks.some(t => colOf(t) === 'needs')) go('chat');
}
function twice(text, sure, fn, cls) {
  let armed = 0;
  const b = btn(text, () => {
    if (!armed) {
      b.textContent = sure;
      b.classList.add('sure');
      armed = setTimeout(() => ((armed = 0), (b.textContent = text), b.classList.remove('sure')), 3500);
      return;
    }
    clearTimeout(armed);
    b.disabled = true;
    fn().catch(e => (oops(e), (b.disabled = false), (armed = 0), (b.textContent = text), b.classList.remove('sure')));
  }, cls);
  return b;
}

/* ---------- home ---------- */
const row = (icon, title, under, right, fn, cls = '') => {
  const b = btn('', fn, 'row ' + cls);
  const t = el('span');
  t.append(el('b', '', title), el('small', '', under));
  b.append(icon, t);
  if (right) b.append(right);
  return b;
};
function paintHome(force) {
  if (!live) return;
  const T = live.tasks,
    P = live.plans;
  const sig = JSON.stringify([T, P, live.stats, live.agents, me]);
  if (!force && paintHome.sig === sig) return;
  paintHome.sig = sig;
  const h = $('#p-home'),
    top = h.scrollTop,
    side = h.querySelector('.crew')?.scrollLeft || 0;
  const of = k => T.filter(t => colOf(t) === k);
  const out = [];
  const head = el('div', 'head');
  const d = el('div');
  d.append(el('h1', '', 'Front Desk'), el('small', '', me.pc ? `Connected to ${me.pc}` : ''));
  const set = btn('', settings, 'round');
  set.setAttribute('aria-label', 'Settings');
  set.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4"/></svg>';
  head.append(d, set);
  out.push(head);
  if (!me.notes) out.push(row(face('dispatcher'), 'Notifications are off', 'Turn them on so I can reach you', el('em', 'hot', 'Turn on'), () => Phone.askNotes(), 'hot'));
  else if (!me.battery) out.push(row(face('dispatcher'), 'Android may put me to sleep', 'Allow me to stay connected', el('em', 'hot', 'Allow'), () => Phone.askBattery(), 'hot'));
  if (onPc > me.version) out.push(row(face('dispatcher'), 'A newer app is ready', 'It comes from your PC', el('em', 'ok', 'Update'), () => (say('Getting it'), Phone.update())));
  const crew = el('div', 'crew');
  for (const a of live.agents) {
    if (a.id === 'dispatcher') continue;
    const t = T.find(t => t.status === 'running' && (t.phase === 'checking' ? 'local' : t.assignee) === a.id);
    const b = btn('', () => t && openCard(t.id), t ? 'on' : a.off ? 'off' : '');
    b.append(face(a.id, 'blob'), el('b', '', nameOf(a.id)), el('small', '', t ? (t.phase === 'checking' ? 'Checking' : 'Working') : a.off ? 'Off' : a.why ? 'Waiting' : 'Free'));
    crew.append(b);
  }
  out.push(crew);
  const part = (name, rows) => rows.length && out.push(el('h3', '', name), ...rows);
  part('Your turn', of('needs').map(t => row(face(t.assignee), (t.ask || 'It stopped. Open it to see why').replace(/`/g, ''), [t.project, t.title].filter(Boolean).join(': '), null, () => openCard(t.id), 'hot')));
  part('Right now', [...of('working'), ...of('checking')].map(t => row(face(t.phase === 'checking' ? 'local' : t.assignee), t.title, t.phase === 'checking' ? 'Checking the proof' : t.doing?.at(-1) || t.project || 'Starting', null, () => openCard(t.id))));
  const planned = new Map(P.plans.filter(p => p.card).map(p => [p.card, p]));
  part('Waiting', of('queue').map(t => row(face(t.assignee), t.title, t.loop?.on ? loopLine(t) : planned.has(t.id) ? `Starts ${when(planned.get(t.id).at)}` : t.project || '', null, () => openCard(t.id))));
  part('Factories', P.factories.filter(f => f.on || f.cards.some(c => T.some(t => t.id === c && colOf(t) !== 'done'))).map(f => {
    const n = k => f.cards.filter(c => (T.find(t => t.id === c) ? colOf(T.find(t => t.id === c)) : 'done') === k).length;
    return row(face(f.jobs[0]?.who || 'dispatcher'), f.name, `${f.project}: ${n('done')} of ${f.cards.length} done`, n('needs') ? el('em', 'hot', 'Needs you') : n('working') + n('checking') ? el('em', 'ok', 'Working') : null, () => openFactory(f.id));
  }));
  part('Planned', P.plans.filter(p => !p.card).map(p => row(face(p.who || 'dispatcher'), p.title || P.factories.find(f => f.id === p.factory)?.name || 'A job', `${when(p.at)}${{ daily: ', every day', weekdays: ', on weekdays', weekly: ', every week' }[p.repeat] || ''}`, null, () => sheet('Planned', o => {
    o.in_.append(el('h2', '', p.title || 'Factory round'), el('p', 'quiet', `Starts ${when(p.at)}`));
    o.foot.append(twice('Take it off', 'Take it off?', () => post('/api/plan', { drop: p.id }).then(d => (say(d.say || 'Done'), back()))));
  }))));
  const done = of('done').sort((a, b) => b.completed_at - a.completed_at).slice(0, 8);
  part('Finished', done.map(t => {
    let pic = null;
    if (t.shown) {
      pic = el('img');
      pic.src = `/proof?f=${t.id}/${t.shown}`;
      pic.alt = '';
    } else if (t.proof) pic = el('em', 'ok', 'Proved');
    return row(face(t.assignee), t.title, `${t.project ? t.project + ', ' : ''}${ago(t.completed_at)}`, pic, () => openCard(t.id));
  }));
  if (!T.length) out.push(el('p', 'quiet', 'Nothing is going on. Tell the dispatcher what you need.'));
  h.replaceChildren(...out);
  h.scrollTop = top;
  crew.scrollLeft = side;
}

/* ---------- a card ---------- */
function rich(node, text) {
  for (const [, b, c, t] of text.replace(/^#+ /gm, '').replace(/^(\s*)[*-] /gm, '$1• ').matchAll(/\*\*(.+?)\*\*|`([^`\n]+)`|([^*`]+|[*`])/g)) node.append(b ? el('b', '', b) : c ? el('code', '', c) : t);
  return node;
}
function bigPic(src) {
  const b = el('div', 'big'),
    i = el('img');
  i.src = src;
  b.append(i);
  b.onclick = () => b.remove();
  document.body.append(b);
}
// the work view, with the conversation (or the cards) as its first tab
function withWork(o, name) {
  const talk = el('div');
  const w = workView((path, args) => get(path + '?' + new URLSearchParams(Object.entries(args).filter(([, v]) => v !== '' && v != null))), t => rich(el('div', 't'), t), {
    every: 1500,
    picture: (q, f) => (q.p ? '/thumb?' + new URLSearchParams({ ...q, f, w: 1280 }) : '/thumb?' + new URLSearchParams({ c: q.c, f, w: 1280 })),
  });
  const bar = w.querySelector('.wk-tabs'),
    show = w.show;
  const first = btn(name, () => turn_(''), '');
  bar.prepend(first);
  const turn_ = k => {
    talk.hidden = !!k;
    o.s.classList.toggle('working', !!k);
    if (k) show(k);
    else for (const b of bar.children) b.setAttribute('aria-pressed', 'false');
    first.setAttribute('aria-pressed', String(!k));
  };
  w.show = turn_;
  o.in_.replaceChildren(w, talk);
  turn_('');
  return { w, talk, turn_ };
}
function openCard(id) {
  if (id.startsWith('new-')) return say('This card is just being added. One moment');
  let x = null,
    sig = '',
    v = null;
  sheet('Card', o => {
    const box = el('textarea');
    box.rows = 1;
    box.setAttribute('aria-label', 'Your message to this card');
    const send = btn('Send', () => act({ do: 'say', kind: colOf(x) === 'needs' ? 'answer' : kind.value, text: box.value, who: '' }, send), 'btn main');
    const kind = pick('What it is', [['request', 'Request'], ['bug', 'Bug'], ['note', 'Note']]);
    const acts = el('div', 'acts');
    box.oninput = () => (send.disabled = !box.value.trim());
    const act = async (d, b) => {
      if (b) b.disabled = true;
      try {
        const r = await post('/api/card', { id, ...d });
        Phone.tick();
        say(r.say || 'Done');
        box.value = '';
        await load();
      } catch (e) {
        oops(e);
        if (b) b.disabled = false;
      }
    };
    const paint = () => {
      const c = colOf(x),
        in_ = o.in_,
        top = in_.scrollTop;
      o.h.querySelector('b').textContent = x.project || 'Card';
      const out = [el('h2', '', x.title)];
      const t = el('div', 'turn' + (c === 'needs' ? ' hot' : ''));
      const who = nameOf(x.assignee);
      t.append(el('b', '', { needs: 'Your turn', working: `${who} is working`, checking: 'The local model checks the proof', queue: x.loop?.on ? loopLine(x) : x.plan ? `Starts ${when(x.plan.at)}` : `Waiting for ${who}`, done: `${who} finished this, ${ago(x.completed_at || now())}` }[c]));
      if (c === 'needs') {
        t.append(rich(el('p'), x.ask || 'It stopped. Read the last message below.'));
        if (x.options?.length) {
          const g = el('div', 'opts');
          for (const a of x.options) {
            const b = btn(a, () => act({ do: 'say', kind: 'answer', text: a, who: '' }, b));
            g.append(b);
          }
          t.append(g);
        }
      }
      out.push(t);
      const pr = (x.proofs || []).filter(p => p.files.length).at(-1);
      if (pr) {
        const g = el('div', 'shots');
        for (const f of pr.files) {
          const src = `/proof?f=${id}/${pr.n}/${encodeURIComponent(f)}`;
          if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(f)) {
            const i = el('img');
            i.src = src;
            i.alt = f;
            i.onclick = () => bigPic(src);
            g.append(i);
          } else if (/\.(mp4|webm|mov)$/i.test(f)) {
            const v = el('video');
            v.src = src;
            v.controls = v.muted = true;
            g.append(v);
          } else {
            const p = el('pre', '', f);
            fetch(src).then(r => r.text()).then(s => (p.textContent = s.slice(0, 5000)));
            g.append(p);
          }
        }
        out.push(g);
      }
      out.push(el('h3', '', 'Conversation'));
      const talk = [...x.talk].reverse().filter(y => y.text || y.ask);
      talk.push({ who: x.created_by === 'user' ? 'you' : 'dispatcher', at: x.created_at, text: x.body || x.title });
      talk.forEach((y, i) => {
        const s = el('div', 'say');
        const h = el('div');
        h.append(el('b', '', y.who === 'you' ? 'You ' : y.who === 'checker' ? 'Checker ' : nameOf(y.who) + ' '), el('small', '', ago(y.at)));
        if (y.how === 'passed' || y.how === 'failed') h.append(el('em', y.how, y.how === 'passed' ? 'Proved' : 'Sent back'));
        const b = rich(el('div', 't'), [y.ask, y.text].filter(Boolean).join('\n\n'));
        s.append(y.who === 'you' ? el('span', 'me', 'You') : face(y.who === 'checker' ? 'local' : y.who), h, b);
        if (i && b.textContent.length > 420) {
          b.classList.add('long');
          const m = btn('Show all', () => (b.classList.remove('long'), m.remove()), 'more');
          s.append(el('span'), m);
        }
        out.push(s);
      });
      v ||= withWork(o, 'Card');
      v.talk.replaceChildren(...out);
      if (!sig && c === 'working') v.turn_('live');
      v.w.of(id, c === 'working');
      in_.scrollTop = top;
      box.placeholder = { needs: 'Your answer', working: 'What should it do next?', done: 'What should change?' }[c] || 'Add something';
      const a = [];
      if (c !== 'needs') a.push(kind);
      if (c === 'needs' && x.status === 'blocked') a.push(twice('Accept as it is', 'Accept it?', () => act({ do: 'accept' })));
      if (c === 'needs') a.push(btn('Run again', e => act({ do: 'say', kind: 'request', text: '', who: '' }, e.target)));
      if (c === 'done' && x.merge && !x.merge.done) a.push(twice(`Merge into ${x.merge.into}`, 'Merge it now?', () => act({ do: 'merge' })));
      if (x.phase === 'checking' || x.phase === 'again' || (c === 'needs' && /^the checker is not convinced/.test(x.ask || ''))) a.push(btn('Ignore checker and keep going', e => act({ do: 'trust' }, e.target)));
      if (x.loop?.on) a.push(twice('End the loop', 'End it?', () => act({ do: 'end-loop' })));
      if (c === 'working' || c === 'checking') a.push(twice('Stop', 'Stop it?', () => act({ do: 'stop' })));
      if (c === 'queue') a.push(twice('Do not start', 'Sure?', () => act({ do: 'stop' })));
      a.push(send);
      send.disabled = !box.value.trim();
      acts.replaceChildren(...a);
    };
    const load = async () => {
      x = await get('/api/card?id=' + encodeURIComponent(id));
      paint();
    };
    o.in_.append(el('p', 'quiet', 'Opening'));
    o.foot.append(box, acts);
    load().catch(e => o.in_.replaceChildren(el('p', 'quiet', e.message)));
    o.fresh = () => {
      const t = live.tasks.find(t => t.id === id);
      const s = JSON.stringify([t?.status, t?.phase, t?.proof]);
      if (sig && s !== sig && !document.activeElement?.closest('.opts')) load().catch(() => {});
      sig = s;
    };
  });
}
function newCard(f, cs) {
  sheet('New card', o => {
    let kind = 'request';
    const seg = el('div', 'seg');
    const field = (name, input) => {
      const l = el('label', 'f');
      l.append(el('small', '', name), input);
      return l;
    };
    const title = el('input');
    title.type = 'text';
    title.maxLength = 80;
    const t = el('textarea');
    t.rows = 5;
    const goal = el('textarea');
    goal.rows = 2;
    goal.placeholder = 'Optional';
    const who = pick('Agent', live.agents.filter(a => a.id !== 'dispatcher' && !a.off).map(a => [a.id, nameOf(a.id)]), f.jobs[0]?.who);
    const start = pick('Start', [['', 'When the agent is free'], ...cs.map(c => [c.id, 'After: ' + c.title])]);
    const look = pick('What to review', [['', 'All work so far'], ...cs.map(c => [c.id, c.title])]);
    const ready = field('Done when', goal),
      starts = field('Start', start),
      looks = field('What to review', look);
    const send = btn('Add card', async () => {
      send.disabled = true;
      const text = [title.value.trim(), t.value.trim(), kind !== 'review' && goal.value.trim() && 'Done when:\n' + goal.value.trim()].filter(Boolean).join('\n\n');
      try {
        const d = await post('/api/factory', { do: 'add', id: f.id, jobs: [{ title: title.value.trim(), text, kind, who: who.value, ...(kind === 'review' ? look.value && { look: [look.value] } : start.value && { after: start.value }) }] });
        Phone.tick();
        say(d.say);
        back();
      } catch (e) {
        oops(e);
        send.disabled = false;
      }
    }, 'btn main');
    const paint = () => {
      seg.replaceChildren(...[['request', 'Request'], ['bug', 'Bug'], ...(cs.length ? [['review', 'Review']] : [])].map(([k, n]) => {
        const b = btn(n, () => ((kind = k), paint()), '');
        b.setAttribute('aria-pressed', k === kind);
        return b;
      }));
      t.placeholder = { request: 'What should change or be added?', bug: 'What goes wrong, where, and how to see it', review: 'What should the review look at?' }[kind];
      ready.hidden = starts.hidden = kind === 'review';
      looks.hidden = kind !== 'review';
      send.disabled = !title.value.trim();
    };
    title.oninput = paint;
    paint();
    o.in_.append(el('p', 'quiet', f.name), seg, field('Title', title), field('Description', t), ready, field('Agent', who), starts, looks);
    o.foot.append(send);
  });
}
function openFactory(id) {
  sheet('Factory', o => {
    o.fresh = () => {
      const f = live.plans.factories.find(f => f.id === id);
      if (!f) return back();
      const sig = JSON.stringify([f, live.tasks.filter(t => f.cards.includes(t.id) || t.factory === id).map(t => [t.id, t.status, t.phase])]);
      if (o.sig === sig) return;
      o.sig = sig;
      const next = live.plans.plans.find(p => p.factory === id);
      const cs = live.tasks.filter(t => f.cards.includes(t.id) || t.factory === id);
      o.in_.replaceChildren(el('h2', '', f.name), el('p', '', f.goal), el('p', 'quiet', [f.project, next && `next round ${when(next.at)}`].filter(Boolean).join(', ')), el('h3', '', 'Jobs'),
        ...(cs.length ? cs.flatMap(t => [row(face(t.assignee), t.title, { needs: 'Needs you', working: 'Working', checking: 'Checking the proof', queue: 'Waiting', done: 'Done' }[colOf(t)], null, () => openCard(t.id), colOf(t) === 'needs' ? 'hot' : ''), ...(colOf(t) === 'queue' && !t.coming ? [Object.assign(twice('Take it out', 'Sure? Tap again', () => post('/api/factory', { do: 'take-out', id, what: t.id }).then(d => (Phone.tick(), say(d.say))).catch(oops)), { className: 'more out' })] : [])]) : f.jobs.map(j => row(face(j.who), j.title, 'Planned', null, () => {}))));
      const on = next || cs.some(t => !['done', 'needs'].includes(colOf(t)));
      o.foot.replaceChildren(btn('New card', () => newCard(f, cs.filter(t => !t.coming)), 'btn main'), twice(on ? 'Stop the factory' : 'Remove', 'Sure?', () => post('/api/factory', { do: on ? 'stop' : 'remove', id }).then(d => (say(d.say || 'Done'), on || back()))));
    };
    o.fresh();
  });
}

/* ---------- something new: a request, a bug, a factory ---------- */
function newThing(project = '', text = '') {
  if (!projects.length) return say('Your projects are not here yet');
  sheet('New card', o => {
    let kind = 'request',
      plan = null;
    const field = (name, ...input) => {
      const l = el(input.length > 1 ? 'div' : 'label', 'f');
      l.append(el('small', '', name), ...input);
      return l;
    };
    const title = el('input');
    title.type = 'text';
    title.maxLength = 80;
    const goal = el('textarea');
    goal.rows = 2;
    goal.placeholder = 'Optional';
    const long = pick('How long', [['', 'Until I stop it'], ['until', 'Until a time'], ['3', '3 rounds'], ['5', '5 rounds'], ['10', '10 rounds']]);
    const till = el('input');
    till.type = 'time';
    till.setAttribute('aria-label', 'Stops at');
    const gap = pick('Between two rounds', [['0', 'Next round at once'], ['15', '15 minutes between rounds'], ['60', '1 hour between rounds'], ['240', '4 hours between rounds']]);
    const seg = el('div', 'seg');
    const p = pick('Project', projects.map(x => [x.name, x.name]), project || projects[0].name);
    const t = el('textarea');
    t.rows = 4;
    t.value = text;
    t.setAttribute('aria-label', 'What you want');
    const who = pick('Who does it', live.agents.filter(a => a.id !== 'dispatcher' && !a.off).map(a => [a.id, nameOf(a.id)]), live.agents.find(a => a.id !== 'dispatcher' && !a.off)?.id);
    const w = pick('When', []);
    const at = el('input');
    at.type = 'datetime-local';
    const rep = pick('How often', [['', 'Once'], ['daily', 'Every day'], ['weekdays', 'On weekdays'], ['weekly', 'Every week']]);
    const out = el('div');
    const main = btn('Start now', () => run(), 'btn main');
    const paint = () => {
      seg.replaceChildren(...[['request', 'Request'], ['bug', 'Bug'], ['loop', 'Loop'], ['factory', 'Factory']].map(([k, n]) => {
        const b = btn(n, () => ((kind = k), (plan = null), out.replaceChildren(), paint()), '');
        b.setAttribute('aria-pressed', k === kind);
        return b;
      }));
      const old = w.value;
      w.replaceChildren(...[['', 'Now'], ['tonight', `Tonight, ${live.plans.night.start}`], ['at', 'At a time'], ...(kind === 'factory' ? [] : [['later', 'Keep for later']])].map(([v, n]) => {
        const e = el('option', '', n);
        e.value = v;
        return e;
      }));
      w.value = [...w.options].some(e => e.value === old) ? old : '';
      F.who.hidden = F.title.hidden = F.goal.hidden = kind === 'factory';
      F.loop.hidden = kind !== 'loop';
      till.hidden = long.value !== 'until';
      at.hidden = w.value !== 'at';
      if (!at.hidden && !at.value) {
        const d = new Date(Date.now() + 36e5);
        at.value = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
      }
      rep.hidden = !['tonight', 'at'].includes(w.value);
      F.when.hidden = kind === 'loop' || (kind === 'factory' && !plan);
      t.placeholder = { request: 'What should change?', bug: 'What goes wrong? Where do you see it?', loop: 'The goal it keeps working on, round after round', factory: 'What should be true at the end?' }[kind];
      main.textContent = kind === 'loop' ? 'Start the loop' : kind === 'factory' && !plan ? 'Make the plan' : w.value === 'later' ? 'Keep it' : w.value ? 'Plan it' : kind === 'factory' ? 'Start the factory' : 'Add card';
      check();
    };
    const check = () => (main.disabled = !(kind === 'factory' ? t : title).value.trim() || (kind === 'loop' && long.value === 'until' && !till.value));
    t.oninput = title.oninput = till.oninput = () => check();
    w.onchange = long.onchange = () => paint();
    const run = async () => {
      main.disabled = true;
      const whole = [title.value.trim(), t.value.trim(), goal.value.trim() && 'Done when:\n' + goal.value.trim()].filter(Boolean).join('\n\n');
      const time = kind === 'loop' ? { loop: { until: long.value === 'until' ? till.value : '', most: +long.value || 0, pause: +gap.value } } : w.value === 'later' ? { later: true } : w.value ? { when: w.value === 'at' ? at.value : 'tonight', repeat: rep.value } : {};
      try {
        if (kind === 'factory' && !plan) {
          out.replaceChildren(el('p', 'quiet', 'The local model reads the project and writes the plan. About half a minute.'));
          plan = await post('/api/factory', { do: 'draft', p: p.value, goal: t.value });
          drawPlan();
          return paint();
        }
        const d = await post(kind === 'factory' ? '/api/factory' : '/api/issue', kind === 'factory' ? { do: 'start', p: p.value, goal: t.value, plan, when: 'now', ...time } : { p: p.value, kind, text: whole, who: who.value, ...time });
        Phone.tick();
        say(d.say || 'On its way');
        back();
        go('board');
      } catch (e) {
        oops(e);
        if (!plan) out.replaceChildren();
        main.disabled = false;
      }
    };
    const drawPlan = () => {
      const j = plan.jobs.map(x => {
        const e = el('div', 'job');
        const a = el('div', 'acts');
        const s = pick('Who does it', live.agents.filter(a => a.id !== 'dispatcher' && !a.off).map(a => [a.id, nameOf(a.id)]), x.who);
        s.onchange = () => (x.who = s.value);
        a.append(s, btn('Leave out', () => ((plan.jobs = plan.jobs.filter(y => y !== x)), plan.jobs.length ? drawPlan() : ((plan = null), out.replaceChildren(), paint()))));
        e.append(el('b', '', x.title), el('p', 'quiet', x.text), a);
        return e;
      });
      out.replaceChildren(el('h2', '', plan.name), el('p', '', plan.goal), el('h3', '', 'Every job must pass'), ...plan.checks.map(c => el('p', 'quiet', c)), el('h3', '', 'Limits'), ...plan.limits.map(c => el('p', 'quiet', c)), el('h3', '', 'Jobs, side by side'), ...j);
    };
    const F = { project: field('Project', p), title: field('Title', title), text: field('Description', t), goal: field('Done when', goal), who: field('Agent', who), when: field('Start', w, at, rep), loop: field('How long', long, till, gap) };
    o.in_.append(seg, ...Object.values(F), out);
    o.foot.append(main);
    paint();
  });
}
const shared = text => {
  const wait = () => (projects.length ? newThing('', text) : setTimeout(wait, 300));
  wait();
};

/* ---------- projects ---------- */
function paintProjects() {
  const s = $('#p-projects');
  const sig = JSON.stringify(projects.map(p => [p.name, p.cover]));
  if (s._sig === sig) return;
  s._sig = sig;
  const g = el('div', 'tiles');
  for (const p of projects.slice(0, 60)) {
    const b = btn('', () => openProject(p), 'tile');
    const c = el('div');
    if (p.cover) c.style.backgroundImage = `url("/thumb?p=${encodeURIComponent(p.name)}&f=${encodeURIComponent(p.cover)}&w=640")`;
    b.append(c, el('b', '', p.name), el('small', '', p.used ? ago(p.used) : ''));
    g.append(b);
  }
  const h = el('div', 'head');
  h.append(el('h1', '', 'Projects'));
  s.replaceChildren(h, g);
}
function openProject(p) {
  sheet(p.name, async o => {
    const q = 'p=' + encodeURIComponent(p.name);
    o.in_.append(el('h2', '', p.name), el('p', 'quiet', 'Opening'));
    o.foot.append(btn('New request', () => newThing(p.name), 'btn main'));
    try {
      const [c, pics] = await Promise.all([get('/api/cards?' + q), get('/api/pictures?' + q)]);
      const g = el('div', 'shots');
      for (const x of pics.rows.slice(0, 12)) {
        const i = el('img');
        i.loading = 'lazy';
        const src = w => `/thumb?${q}&f=${encodeURIComponent(x.path)}&w=${w}`;
        i.src = src(640);
        i.alt = x.path;
        i.onclick = () => bigPic(src(1280));
        g.append(i);
      }
      const v = withWork(o, 'Project');
      const runs = c.rows.filter(t => t.started_at).sort((a, b) => (b.status === 'running') - (a.status === 'running') || b.started_at - a.started_at)[0];
      v.w.of(runs?.id, runs?.status === 'running', p.name);
      v.talk.replaceChildren(el('h2', '', p.name), ...(pics.rows.length ? [g] : []), el('h3', '', 'Cards'), ...(c.rows.length ? c.rows.slice(0, 25).map(t => row(face(t.assignee), t.title, `${{ needs: 'Needs you', working: 'Working', checking: 'Checking', queue: 'Waiting', done: 'Done' }[colOf(t)]}, ${ago(t.completed_at || t.created_at)}`, null, () => openCard(t.id), colOf(t) === 'needs' ? 'hot' : '')) : [el('p', 'quiet', 'No cards yet')]));
    } catch (e) {
      o.in_.replaceChildren(el('p', 'quiet', e.message));
    }
  });
}

/* ---------- the dispatcher ---------- */
let talk = { msgs: [], busy: false };
const log = $('#log'),
  box = $('#box'),
  sendB = $('#send');
const toEnd = () => (log.scrollTop = 1e7);
const UP = '<svg viewBox="0 0 24 24"><path d="M12 19V5M6 11l6-6l6 6"/></svg>';
function gotChat(d) {
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 90;
  talk = { ...d, msgs: talk.msgs.slice(0, d.from).concat(d.msgs) };
  while (log.children.length > d.from) log.lastChild.remove();
  for (const m of d.msgs) {
    let e;
    if (m.who === 'card') {
      const hot = m.status === 'blocked';
      e = btn('', () => openCard(m.card), 'm link' + (hot ? ' hot' : ''));
      e.append(el('b', '', `${nameOf((m.agent || '').toLowerCase())} ${hot ? 'needs you' : 'finished'}: ${m.title}`), m.text || '');
    } else if (m.who === 'update') {
      e = el('div', 'm link');
      e.append(el('b', '', 'The window on your PC changed'), m.text);
    } else e = rich(el('div', 'm ' + m.who), m.text || '');
    log.append(e);
  }
  for (const w of d.waiting || []) {
    const e = el('div', 'm you queued', w.text);
    e.append(btn('Waits for its turn. Remove', () => post('/api/unsay', { id: w.id }).then(() => Phone.tick()).catch(oops), 'more'));
    log.append(e);
  }
  if (d.ask) {
    const g = el('div', 'opts');
    for (const a of d.ask.options) g.append(btn(a.name, () => post('/api/answer', { id: a.id }).catch(oops)));
    const q = el('div', 'm');
    q.append(rich(el('div'), d.ask.text), g);
    log.append(q);
  }
  $('#step').textContent = d.busy ? d.step || 'Answering' : 'On your PC, private';
  ready();
  if (near) toEnd();
}
const ready = () => {
  const stops = talk.busy && !box.value.trim();
  if (sendB._stops !== stops) sendB.innerHTML = (sendB._stops = stops) ? '<svg viewBox="0 0 24 24"><path d="M8 8h8v8H8z" fill="currentColor"/></svg>' : UP;
  sendB.setAttribute('aria-label', stops ? 'Stop' : 'Send');
  sendB.disabled = !talk.busy && !box.value.trim();
};
box.oninput = ready;
async function tell(text) {
  box.value = '';
  ready();
  try {
    await post('/api/say', { text, screen: 'the phone app' });
    Phone.tick();
  } catch (e) {
    oops(e);
    box.value = text;
    ready();
  }
  toEnd();
}
$('#talk').onsubmit = e => {
  e.preventDefault();
  if (box.value.trim()) tell(box.value.trim());
  else if (talk.busy) post('/api/stop', {}).catch(oops);
};
$('#fresh').onclick = () => post('/api/new', {}).catch(oops);
$('#desk').innerHTML = blob('dispatcher');
let rec = null;
$('#mic').onclick = async () => {
  if (rec) return rec.stop();
  let s;
  try {
    s = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return say('Allow the microphone in the Android settings of this app');
  }
  post('/api/listen', {}).catch(() => {});
  const bits = [];
  rec = new MediaRecorder(s);
  $('#mic').classList.add('on');
  $('#step').textContent = 'Listening. Tap again when you are done';
  Phone.tick();
  rec.ondataavailable = e => bits.push(e.data);
  rec.onstop = async () => {
    rec = null;
    s.getTracks().forEach(t => t.stop());
    $('#mic').classList.remove('on');
    $('#step').textContent = 'Writing down what you said';
    try {
      const r = new FileReader();
      await new Promise(ok => ((r.onload = ok), r.readAsDataURL(new Blob(bits))));
      const d = await call('POST', '/api/voice', r.result.split(',')[1], true);
      $('#step').textContent = 'On your PC, private';
      if (!d.text) say('I could not make out any words');
      else if (box.value.trim()) ((box.value = `${box.value} ${d.text}`.trim()), ready());
      else tell(d.text);
    } catch (e) {
      $('#step').textContent = '';
      oops(e);
    }
  };
  rec.start();
  setTimeout(() => rec?.state === 'recording' && rec.stop(), 120000);
};

/* ---------- settings and the first start ---------- */
function settings() {
  sheet('Settings', o => {
    const P = live.plans.night;
    const a = el('input'),
      b = el('input');
    a.type = b.type = 'time';
    a.value = P.start;
    b.value = P.end;
    a.setAttribute('aria-label', 'Night shift starts');
    b.setAttribute('aria-label', 'Night shift ends');
    a.onchange = b.onchange = () => post('/api/plan', { start: a.value, end: b.value }).then(d => say(d.say || 'Saved')).catch(oops);
    const n = el('div', 'acts');
    n.append(a, b);
    for (const i of [a, b]) i.style.flex = '1';
    const flip = (name, under, on, fn) => {
      const b = btn('', async () => {
        const v = b.getAttribute('aria-checked') !== 'true';
        b.setAttribute('aria-checked', v);
        try {
          await fn(v);
          Phone.tick();
        } catch (e) {
          b.setAttribute('aria-checked', !v);
          oops(e);
        }
      }, 'row flip');
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-checked', !!on);
      const t = el('span');
      t.append(el('b', '', name), el('small', '', under));
      b.append(t, el('i'));
      return b;
    };
    o.in_.append(el('h3', '', 'Work'), flip('Start new cards', 'Off: running cards finish, nothing new begins', !live.paused, v => post('/api/pause', { on: !v })), el('h3', '', 'Who gets cards'),
      ...live.agents.filter(a => a.id !== 'dispatcher').map(a => {
        const r = flip(nameOf(a.id), a.off ? a.why || 'Off' : a.why || 'Ready', !a.off, v => post('/api/agent', { id: a.id, on: v }));
        r.prepend(face(a.id));
        r.disabled = !!a.off && !/^switched off/i.test(a.why || '');
        return r;
      }),
      el('h3', '', 'Night shift, from and to'), n, el('p', 'quiet', 'At night, news arrives without a sound.'), el('h3', '', 'This phone'),
      row(face('dispatcher'), 'Notifications', me.notes ? 'On. Choose sounds for each kind in Android' : 'Off', null, () => Phone.askNotes()),
      row(face('dispatcher'), 'Stay connected', me.battery ? 'Allowed' : 'Android may put me to sleep', null, () => (me.battery ? say('Already allowed') : Phone.askBattery())),
      row(face('dispatcher'), 'Away from home', me.away ? 'Works through Tailscale' : 'Needs Tailscale switched on, on the PC and on this phone', null, () => {}));
    o.foot.append(twice('Disconnect this phone', 'Disconnect?', async () => Phone.forget()));
  });
}
function welcome(title, text, more) {
  const w = $('#welcome');
  w.hidden = false;
  $('#app').hidden = true;
  w.replaceChildren(face('dispatcher', 'blob'), el('h1', '', title), el('p', 'quiet', text), ...(more ? [el('i'), more] : []));
}
function unpaired() {
  while (open_.length) open_.pop().s.remove();
  live = null;
  paintHome.sig = '';
  welcome('Front Desk', 'On your PC, open Front Desk and press Phone on the left. Scan the code with the camera, then press Connect this phone.');
}
const pairing = () => me.paired || welcome('Connecting', 'Talking to your PC');
const pairFailed = m => (me = JSON.parse(Phone.state())).paired ? say(m) : welcome('That did not work', m);
function paired() {
  state();
  $('#welcome').hidden = true;
  $('#app').hidden = false;
  go('home');
  $('#p-home').replaceChildren(el('p', 'quiet', 'Loading your board'));
  Phone.live();
  Phone.tick();
  if (!me.notes) Phone.askNotes();
}
me = JSON.parse(Phone.state());
if (me.paired) {
  newest();
  $('#app').hidden = false;
  $('#p-home').append(el('p', 'quiet', 'Connecting to your PC'));
  ready();
} else unpaired();
Phone.ready();
