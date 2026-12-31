const $ = s => document.querySelector(s),
  room = $('#room'),
  pane = $('#scroll'),
  sky = $('#sky');
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const stored = k => {
  try {
    return localStorage[k] || '';
  } catch {
    return ''; // the board in the phone app keeps nothing
  }
};
document.documentElement.style.colorScheme = stored('theme');
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ---------- who and where ---------- */
// An agent of lanes.json that is not here gets the grey body of the dispatcher. Give it a line in LOOK and in BODY for its own.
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
const COLS = [
  ['queue', 'Waiting'],
  ['working', 'Working'],
  ['checking', 'Checking'],
  ['needs', 'Needs you'],
  ['done', 'Done'],
];
const colOf = s =>
  s === 'running' ? 'working' : s === 'blocked' || s === 'review' ? 'needs' : s === 'done' ? 'done' : 'queue';
// where a card stands on the board: like colOf, and a finished one that the local model is looking at
const stageOf = t => (t.phase === 'checking' && t.status === 'running' ? 'checking' : colOf(t.status));
const PLAIN = {
  triage: 'Not sorted yet',
  todo: 'Waiting on another card',
  scheduled: 'Kept for later',
  ready: 'Ready to start',
  running: 'Working',
  blocked: 'Needs you',
  review: 'Needs a review',
  done: 'Done',
};
// a card that comes back round after round: where it stands, in a few words
const loopLine = t => {
  const l = t.loop;
  if (!l?.on) return '';
  if (t.status === 'running') return `Round ${l.round + 1} of a loop`;
  if (t.status === 'scheduled') return `Loop, ${l.round} done. ` + (l.open ? `Waits for its ${l.open === 1 ? 'card' : l.open + ' cards'}` : l.next > Date.now() / 1000 ? `Next at ${new Date(l.next * 1000).toTimeString().slice(0, 5)}` : 'Next one starts soon');
  return t.status === 'ready' ? `Loop, round ${l.round + 1} is next` : `Loop, round ${l.round + 1}`;
};
// the same in the few words that fit on a card
const loopTag = t => {
  const l = t.loop;
  if (!l?.on) return '';
  if (t.status !== 'scheduled') return `Loop ${l.round + 1}`;
  return l.open ? `Loop, ${l.open} open` : l.next > Date.now() / 1000 ? `Loop, ${clock(l.next)}` : `Loop ${l.round + 1}`;
};
// names of local models, and which are too small for the dispatcher: model_names and too_small in lanes.json
const modelName = id => live?.gpu?.names?.[id] || id;
const colMin = () => (parent === window ? 150 : innerWidth < innerHeight ? 172 : 120); // in the phone app: upright two columns and a bit, sideways all five
let CH = 98; // height of a card; the phone app uses its own
const GAP = 10,
  PADX = 11,
  PADY = 8,
  FW = 48; // width of a folded column
const folded = new Set(stored('folded').split(' ').filter(Boolean)); // columns the user folded, here and in factories
const cols = {};
for (const [id, name] of COLS) {
  const c = el('section', 'col'),
    n = el('div', 'num', '0');
  const f = el('button', 'colfold');
  f.type = 'button';
  f.innerHTML = '<svg viewBox="0 0 24 24"><path d="M14 8l-4 4l4 4"/></svg>';
  f.onclick = () => foldCol(id);
  c.append(el('h2', '', name), n, f);
  $('#cols').append(c);
  cols[id] = { el: c, num: n, fold: f, name, x: 0, w: 0, shown: 0 };
}
const cards = new Map(),
  agents = new Map();
let cw = 200,
  sx = 0,
  sy = 0,
  stx = 0,
  sty = 0,
  epoch = 0,
  mode = 'live',
  live = null,
  vclock = null,
  speed = 1;
const now = () => vclock ?? Date.now() / 1000;
const stillWanted = matchMedia('(prefers-reduced-motion: reduce)');
const calm = () => stored('motion') === 'off'; // motion stays on unless it is switched off in the settings

/* ---------- motion ---------- */
// A flight is one smooth curve that starts with whatever speed the agent already has, so changing course never jerks.
const M = [0, 0, 0, 10, -15, 6],
  V = [0, 1, 0, -6, 8, -3],
  A = [0, 0, 0.5, -1.5, 1.5, -0.5],
  L = [0, 0, 0, 64, -192, 192, -64];
const diff = p => p.slice(1).map((c, i) => c * (i + 1)),
  at = (p, s) => p.reduceRight((r, c) => r * s + c, 0);
const D = p => [p, diff(p), diff(diff(p))],
  [MD, VD, AD, LD] = [M, V, A, L].map(D);
const waits = [];
const wait = s =>
  new Promise(r => {
    waits.push([s, r]);
    wake();
  });
function fly(ag, target, lift = 1) {
  toView(ag);
  ag.fl?.done(false);
  const [tx, ty] = target(),
    d = Math.hypot(tx - ag.x, ty - ag.y);
  if (calm()) {
    ag.x = tx;
    ag.y = ty;
    ag.vx = ag.vy = ag.ax = ag.ay = 0;
    wake();
    return Promise.resolve(true);
  }
  const T = clamp(0.5 + d / 1500, 0.5, 1.35) / (1 + 0.25 * ag.jobs.length);
  return new Promise(r => {
    ag.fl = {
      t: 0,
      T,
      p: [ag.x, ag.y],
      v: [ag.vx, ag.vy],
      a: [ag.ax, ag.ay],
      target,
      up: clamp(d * 0.2, 14, 130) * lift,
      done(ok) {
        ag.fl = null;
        r(ok);
      },
    };
    ag.el.classList.add('fly');
    ag.el.classList.remove('work');
    wake();
  });
}
function stepFlight(ag, dt) {
  const f = ag.fl;
  f.t = Math.min(f.T, f.t + dt);
  const s = f.t / f.T,
    T = f.T,
    g = f.target();
  const o = [0, 1, 2].map(k =>
    [0, 1].map(
      i =>
        ((g[i] - f.p[i]) * at(MD[k], s) +
          f.v[i] * T * at(VD[k], s) +
          f.a[i] * T * T * at(AD[k], s) -
          (i ? f.up * at(LD[k], s) : 0)) /
        T ** k,
    ),
  );
  ag.x = f.p[0] + o[0][0];
  ag.y = f.p[1] + o[0][1];
  [ag.vx, ag.vy] = o[1];
  [ag.ax, ag.ay] = o[2];
  if (s >= 1) {
    ag.vx = ag.vy = ag.ax = ag.ay = 0;
    ag.sqv = 7;
    f.done(true);
  }
}
const spring = (o, k, v, to, w, z, h) => {
  o[v] += ((to - o[k]) * w * w - 2 * z * w * o[v]) * h;
  o[k] += o[v] * h;
};
function toView(b) {
  if (b.sp === 'view') return;
  b.x += sx - stx;
  b.y += sy - sty;
  b.sp = 'view';
  sky.append(b.el);
}
function toRoom(b) {
  if (b.sp === 'room') return;
  b.x -= sx - stx;
  b.y -= sy - sty;
  b.sp = 'room';
  room.append(b.el);
}
const vx = b => (b.sp === 'view' ? b.x : b.x + sx - stx),
  vy = b => (b.sp === 'view' ? b.y : b.y + sy - sty);
// where an agent sits on a card: its corner, or the middle of a card that is tucked away in a folded column
const gx = c => (c.hid ? cw / 2 : cw - 32),
  gy = c => (c.hid ? CH / 2 : 4);
const grip = c => [vx(c) + gx(c), vy(c) + gy(c)],
  slotGrip = c => [c.tx + sx - stx + gx(c), c.ty + sy - sty + gy(c)];
// Off the board, an agent that is working sits on the picture of its project instead of on its card.
let view = 'board';
const workCard = ag => {
  let r = null;
  for (const c of cards.values())
    if (!c.gone && colOf(c.t.status) === 'working' && (c.t.phase === 'checking' ? 'local' : c.t.assignee) === ag.id && (!r || c.t.started_at > r.t.started_at))
      r = c;
  return r;
};
function seat(ag) {
  if (view === 'board' || mode !== 'live' || watching) return null;
  const c = workCard(ag);
  if (!c) return null;
  const e = document.querySelector(`#stage .view.on [data-seat="${CSS.escape(c.t.project)}"]`);
  if (!e) return null;
  const q = e.getBoundingClientRect();
  if (q.bottom < 130 || q.top > innerHeight - 60 || !q.width) return null;
  let n = 0;
  for (const o of agents.values()) {
    if (o === ag) break;
    if (workCard(o)?.t.project === c.t.project) n++;
  }
  return [q.right - 34 - n * 52, Math.max(q.top + 4, 100)];
}
const home = ag => seat(ag) || [ag.hx, ag.hy];
function reseat() {
  for (const ag of agents.values()) {
    if (ag.on || ag.fl || ag.jobs.length) continue;
    const h = home(ag),
      d = Math.hypot(h[0] - ag.x, h[1] - ag.y);
    if (d < 1) continue;
    if (seat(ag) && d < 400) {
      [ag.x, ag.y] = h;
      wake();
    } else drive(ag);
  }
}

let last = 0,
  on = false;
function wake() {
  if (!on) {
    on = true;
    last = 0;
    requestAnimationFrame(frame);
  }
}
function frame(t) {
  let dt = last ? Math.min((t - last) / 1000, 0.05) : 1 / 120;
  last = t;
  dt *= speed;
  let busy = false;
  for (let i = waits.length; i--;) {
    const w = waits[i];
    if ((w[0] -= dt) <= 0) {
      waits.splice(i, 1);
      w[1](true);
    } else busy = true;
  }
  for (const ag of agents.values()) {
    if (ag.fl) {
      stepFlight(ag, dt);
      busy = true;
    } else if (ag.on && ag.sp === 'room') {
      ag.x = ag.on.x + gx(ag.on);
      ag.y = ag.on.y + gy(ag.on);
    }
  }
  const n = Math.max(1, Math.ceil(dt / 0.005)),
    h = dt / n;
  for (const c of cards.values()) {
    if (c.by) {
      const g = c.by;
      c.ox *= Math.exp(-14 * dt);
      c.oy *= Math.exp(-14 * dt);
      c.x = g.x - (cw - 32) + c.ox;
      c.y = g.y - 4 + c.oy;
      c.vx = g.vx;
      c.vy = g.vy;
      if (c.grow && g.fl) c.sT = 0.3 + 0.7 * clamp((g.fl.t / g.fl.T) * 1.5, 0, 1);
      const lean = clamp(g.vx * 0.009 - g.ax * 0.0011, -13, 13);
      for (let i = 0; i < n; i++) {
        spring(c, 'r', 'vr', lean, 13, 0.42, h);
        spring(c, 's', 'vs', c.sT, 16, 0.7, h);
      }
      busy = true;
    } else {
      if (calm()) {
        c.x = c.tx;
        c.y = c.ty;
        c.vx = c.vy = c.r = c.vr = c.vs = 0;
        c.s = c.sT;
        c.o = c.gone ? 0 : 1;
      } else
        for (let i = 0; i < n; i++) {
          spring(c, 'x', 'vx', c.tx, 13, 0.82, h);
          spring(c, 'y', 'vy', c.ty, 13, 0.82, h);
          spring(c, 'r', 'vr', 0, 15, 0.5, h);
          spring(c, 's', 'vs', c.sT, 15, 0.62, h);
        }
      if (
        Math.abs(c.vx) + Math.abs(c.vy) + Math.abs(c.vr) + Math.abs(c.vs) * 50 > 0.6 ||
        Math.abs(c.x - c.tx) + Math.abs(c.y - c.ty) + Math.abs(c.r) + Math.abs(c.s - c.sT) * 50 > 0.15
      )
        busy = true;
      else {
        c.x = c.tx;
        c.y = c.ty;
        c.r = 0;
        c.s = c.sT;
        c.vx = c.vy = c.vr = c.vs = 0;
      }
    }
    const o = c.gone || (c.hid && !c.by) ? 0 : 1;
    if (c.o !== o) {
      c.o += clamp(o - c.o, -dt * 5, dt * 6);
      busy = true;
    }
    if (c.gone && c.o <= 0) {
      c.el.remove();
      cards.delete(c.id);
      continue;
    }
    put(
      c.el,
      `translate3d(${c.x.toFixed(2)}px,${c.y.toFixed(2)}px,0) rotate(${c.r.toFixed(3)}deg) scale(${c.s.toFixed(4)})`,
    );
    if (c.el._o !== c.o) c.el.style.opacity = c.el._o = c.o;
  }
  for (const ag of agents.values()) {
    // agents that ride a card take its position after the card has moved, so the two never drift apart
    if (!ag.fl && ag.on && ag.sp === 'room') {
      ag.x = ag.on.x + gx(ag.on);
      ag.y = ag.on.y + gy(ag.on);
    }
    const lean = clamp(ag.vx * 0.02, -24, 24);
    ag.r += (lean - ag.r) * (1 - Math.exp(-11 * dt));
    for (let i = 0; i < n; i++) spring(ag, 'sq', 'sqv', 0, 20, 0.32, h);
    if (Math.abs(ag.r) + Math.abs(ag.sq) * 40 + Math.abs(ag.sqv) > 0.05) busy = true;
    else ag.r = ag.sq = ag.sqv = 0;
    const v = Math.hypot(ag.vx, ag.vy),
      k = clamp(v / 9500, 0, 0.17),
      q = v > 1 ? Math.atan2(ag.vy, ag.vx) * 57.3 : 0;
    put(
      ag.el,
      `translate3d(${ag.x.toFixed(2)}px,${ag.y.toFixed(2)}px,0) rotate(${(ag.r + q).toFixed(2)}deg) scale(${(1 + k).toFixed(4)},${(1 - k).toFixed(4)}) rotate(${(-q).toFixed(2)}deg) scale(${(1 + ag.sq).toFixed(4)},${(1 - ag.sq).toFixed(4)})`,
    );
    if (ag.fl) ag.tr.push([ag.x, ag.y, 0]);
    for (const p of ag.tr) p[2] += dt;
    while (ag.tr.length && ag.tr[0][2] > AGE + 0.05) ag.tr.shift();
    if (ribbon(ag)) busy = true;
  }
  if (busy || mode !== 'live') requestAnimationFrame(frame);
  else on = false;
}
const put = (e, t) => {
  if (e._t !== t) e.style.transform = e._t = t;
};
// The ribbon is a chain of ready-made strips that are only moved and stretched, so the graphics card redraws nothing.
const SEG = 16,
  AGE = 0.34;
function ribbon(ag) {
  const p = ag.tr,
    n = p.length,
    show = n > 2 && p[0][2] > p[n - 1][2];
  if (show !== ag.ribOn) {
    ag.ribOn = show;
    ag.rib.classList.toggle('on', show);
  }
  if (!show) return n > 0;
  let k = n - 1,
    x0 = p[k][0],
    y0 = p[k][1];
  const t0 = p[k][2];
  for (let i = 0; i < SEG; i++) {
    const age = Math.max(t0, (AGE * (i + 1)) / SEG);
    while (k > 0 && p[k][2] < age) k--;
    const a = p[k],
      b = p[Math.min(k + 1, n - 1)],
      f = a[2] > b[2] ? clamp((age - b[2]) / (a[2] - b[2]), 0, 1) : 1;
    const x = b[0] + (a[0] - b[0]) * f,
      y = b[1] + (a[1] - b[1]) * f,
      dx = x - x0,
      dy = y - y0,
      l = Math.hypot(dx, dy);
    put(
      ag.segs[i],
      `translate3d(${x0.toFixed(2)}px,${y0.toFixed(2)}px,0) rotate(${(Math.atan2(dy, dx) * 57.2958).toFixed(2)}deg) scale(${l < 0.2 ? 0 : ((l + 0.6) / 32).toFixed(4)},${(0.84 * (1 - (i + 0.5) / SEG)).toFixed(3)})`,
    );
    x0 = x;
    y0 = y;
  }
  return true;
}

/* ---------- agents ---------- */
function agent(id) {
  if (agents.has(id)) return agents.get(id);
  const [name, color] = LOOK[id] || [id, '#8d8d8a', '#fff', null];
  const e = el('div', 'ag'),
    w = el('div', 'wob'),
    face = el('div', 'face');
  for (const s of 'lr') {
    const g = el('div', 'wing ' + s);
    g.innerHTML = `<svg viewBox="0 0 26 30"><path transform="${s === 'r' ? 'translate(26) scale(-1 1)' : ''}" d="M25 21C24 6 12-2 3 2c-4 2-3 7 0 9c-3 1-2 6 2 7c-1 3 2 6 6 6c5 1 10 0 14-3z"/></svg>`;
    w.append(g);
  }
  face.innerHTML = blob(id);
  w.append(face);
  e.append(w);
  const rib = el('div', 'trail'),
    segs = [];
  for (let i = 0; i < SEG; i++) {
    const g = el('i');
    g.style.background = `color-mix(in srgb,${color} ${Math.round(62 * (1 - i / SEG) + 4)}%,var(--card))`;
    rib.append(g);
    segs.push(g);
  }
  sky.prepend(rib);
  sky.append(e);
  const row = el('div', 'row'),
    perch = el('div', 'perch'),
    tx = el('div'),
    st = el('span', '', 'Idle');
  tx.append(el('b', '', name), st);
  row.append(perch, tx);
  row.title = name;
  id === 'dispatcher' ? $('#head').prepend(row) : $('#crew').append(row);
  const ag = {
    id,
    name,
    rib,
    segs,
    ribOn: false,
    el: e,
    row,
    perch,
    st,
    sp: 'view',
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    ax: 0,
    ay: 0,
    r: 0,
    sq: 0,
    sqv: 0,
    tr: [],
    jobs: [],
    on: null,
    busy: false,
    fl: null,
    why: '',
    hx: 0,
    hy: 0,
    new: true,
  };
  agents.set(id, ag);
  measure();
  return ag;
}
const restCard = ag => {
  if (view !== 'board') return null;
  let r = null;
  for (const c of cards.values())
    if (!c.gone && (c.col === 'checking' ? ag.id === 'local' : c.col === 'working' && c.t.assignee === ag.id) && (!r || c.t.started_at > r.t.started_at)) r = c;
  return r;
};
async function drive(ag) {
  if (ag.busy) {
    if (ag.resting) ag.fl?.done(false);
    return;
  }
  ag.busy = true;
  const ep = epoch,
    stop = () => ep !== epoch;
  for (;;) {
    const j = ag.jobs.shift();
    if (j) {
      await perform(ag, j, stop);
      if (stop()) return;
      continue;
    }
    const c = restCard(ag);
    const h = home(ag);
    if (c ? ag.on === c : !ag.on && Math.hypot(ag.x - h[0], ag.y - h[1]) < 1) break;
    ag.on = null;
    ag.resting = true;
    const ok = await fly(ag, () => (c && !c.gone ? grip(c) : home(ag)));
    if (stop()) return;
    ag.resting = false;
    if (ok && !ag.jobs.length) {
      settle(ag, c && !c.gone ? c : null);
    }
  }
  ag.busy = false;
  words();
}
function settle(ag, c) {
  ag.on = c;
  ag.el.classList.remove('fly');
  ag.el.classList.toggle('work', !!c || !!seat(ag));
  if (c) toRoom(ag);
  wake();
}
async function perform(ag, j, stop) {
  const c = j.card;
  if (c.gone) return;
  if (j.deliver) {
    // the dispatcher brings a new card from its desk
    if (Math.hypot(ag.x - ag.hx, ag.y - ag.hy) > 300 && !ag.jobs.length) {
      await fly(ag, () => home(ag));
      if (stop() || c.gone) return;
    }
    c.col = j.to;
    c.el.style.visibility = '';
    c.sp = 'room';
    toView(c);
    c.s = 0.05;
    c.sT = 0.3;
    c.grow = true;
  } else {
    while (!c.col || c.by) {
      await wait(0.06);
      if (stop() || c.gone) return;
    } // someone else is still bringing it
    if (c.col === j.to) return;
    if (ag.on !== c) {
      ag.on = null;
      await fly(ag, () => grip(c));
      if (stop() || c.gone || c.by || c.col === j.to) return;
    }
    c.col = j.to;
    c.sT = 1.03;
  }
  ag.on = null;
  toView(ag);
  toView(c);
  c.by = ag;
  c.ox = j.deliver ? 0 : c.x - (ag.x - cw + 32);
  c.oy = j.deliver ? 0 : c.y - (ag.y - 4);
  sky.append(ag.el);
  c.el.classList.add('up');
  look(c, true);
  layout();
  ag.sqv = -5;
  await fly(ag, () => slotGrip(c), 0.8);
  if (stop()) return;
  drop(c);
  look(c);
  counts();
  if (c.gone) return;
  if (j.to === 'working') {
    settle(ag, c);
    words();
  } else {
    if (j.to === 'needs') buzz(c);
    await wait(ag.jobs.length ? 0.08 : 0.3);
  }
}
function drop(c) {
  if (!c.by) return;
  c.by = null;
  c.grow = false;
  c.sT = c.hid ? 0.3 : 1;
  toRoom(c);
  c.vx = c.vy = 0;
  c.vs = -1.6;
  c.el.classList.remove('up');
}
const buzz = c =>
  calm() ||
  c.el.animate(
    [0, -7, 6, -5, 3, 0].map(x => ({ translate: x + 'px' })),
    { duration: 420, easing: 'ease-out' },
  );
function give(id, job) {
  const ag = agent(id);
  if (ag.jobs.length > 5 || document.hidden || view !== 'board') {
    job.card.el.style.visibility = '';
    job.card.col = job.to;
    look(job.card);
    layout();
    drive(ag);
    return;
  }
  ag.jobs.push(job);
  drive(ag);
}

/* ---------- cards ---------- */
const span = s => {
  s = Math.max(0, Math.round(s));
  const m = Math.floor(s / 60);
  return m < 60
    ? `${m}:${String(s % 60).padStart(2, '0')}`
    : m < 1440
      ? `${Math.floor(m / 60)} h ${m % 60} min`
      : `${Math.floor(m / 1440)} d`;
};
const clock = t => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function card(t) {
  const e = el('button', 'card');
  e.type = 'button';
  const p = { who: el('div', 'who'), ttl: el('div', 'ttl'), q: el('div', 'q'), do: el('div', 'do'), pic: el('div', 'proofpic'), ft: el('div', 'ft'), a: el('span'), b: el('span'), x: el('span', 'halt', 'Stop') };
  p.ft.append(p.a, p.b, p.x);
  e.append(p.who, p.ttl, p.q, p.do, p.ft, p.pic);
  e.insertAdjacentHTML('beforeend', '<svg class="mark" viewBox="0 0 24 24"><path d="M4 13l6 6L20 6"/></svg>');
  e.style.width = cw + 'px';
  room.append(e);
  const c = {
    id: t.id,
    t,
    el: e,
    p,
    sp: 'room',
    col: null,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    r: 0,
    vr: 0,
    s: 1,
    vs: 0,
    sT: 1,
    o: 0,
    tx: 0,
    ty: 0,
    by: null,
    ox: 0,
    oy: 0,
  };
  e.onclick = () => openCard(c);
  twice(p.x, () => c.t.id, 'stop');
  cards.set(t.id, c);
  return c;
}
const planOf = id => live?.plans?.plans.find(p => p.card === id);
const whenWords = t => {
  const d = new Date(t * 1000);
  const n = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  return (n === 0 ? 'Today ' : n === 1 ? 'Tomorrow ' : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + ' ') + clock(t);
};
const setText = (n, s) => {
  if (n.textContent !== s) n.textContent = s;
};
function look(c, moving) {
  const t = c.t;
  setText(c.p.who, t.project || 'No project');
  setText(c.p.ttl, t.title || 'Untitled');
  const a = t.assignee && (LOOK[t.assignee]?.[0] || t.assignee);
  setText(c.p.a, a || 'Not assigned');
  setText(c.p.q, ((c.col === 'needs' && t.ask) || '').replace(/`/g, ''));
  c.el.classList.toggle('asks', c.col === 'needs' && !!t.ask);
  c.p.x.hidden = !['working', 'checking'].includes(c.col) || mode !== 'live';
  const doing = c.col === 'checking' ? 'The local model looks at the proof' : c.col === 'working' ? t.doing?.at(-1) || '' : '';
  setText(c.p.do, doing);
  c.el.classList.toggle('busy', !!doing);
  const pic = c.col === 'done' && t.shown ? `/proof?f=${t.id}/${t.shown}` : '';
  if (c.pic !== pic) {
    c.pic = pic;
    c.p.pic.style.backgroundImage = pic ? `url("${pic}")` : '';
    c.el.classList.toggle('shown', !!pic);
  }
  c.el.classList.toggle('proved', c.col === 'done' && t.proof === true);
  if (!moving) c.el.classList.toggle('done', c.col === 'done');
  else if (c.col !== 'done') c.el.classList.remove('done');
  tick(c);
}
function tick(c) {
  const t = c.t;
  setText(
    c.p.b,
    c.col === 'working' || c.col === 'checking'
      ? span(now() - (t.started_at || now()))
      : c.col === 'done'
        ? t.completed_at
          ? clock(t.completed_at)
          : ''
        : c.col === 'needs'
          ? 'Your turn'
          : loopTag(t)
            ? loopTag(t)
          : planOf(t.id)
            ? whenWords(planOf(t.id).at)
            : t.status === 'ready' || t.status === 'running'
            ? clock(t.created_at)
            : PLAIN[t.status] || t.status,
  );
}
function layout(snap) {
  const by = { queue: [], working: [], checking: [], needs: [], done: [] };
  for (const c of cards.values()) if (c.col && !c.gone) by[c.col].push(c);
  by.queue.sort((a, b) => a.t.created_at - b.t.created_at);
  by.working.sort((a, b) => a.t.started_at - b.t.started_at);
  by.checking.sort((a, b) => a.t.started_at - b.t.started_at);
  by.needs.sort((a, b) => a.t.created_at - b.t.created_at);
  by.done.sort((a, b) => (b.t.completed_at || 0) - (a.t.completed_at || 0));
  let most = 0;
  for (const k in by) {
    const hid = folded.has(k);
    if (!hid) most = Math.max(most, by[k].length);
    by[k].forEach((c, i) => {
      if (hid !== !!c.hid) {
        c.hid = hid;
        c.el.classList.toggle('hid', hid);
        c.el.inert = hid;
        if (!c.by) c.sT = hid ? 0.3 : 1;
      }
      c.tx = hid ? cols[k].x + (cols[k].w - cw) / 2 : cols[k].x + PADX;
      c.ty = hid ? 14 - CH / 2 + Math.min(i, 8) * 46 : PADY + i * (CH + GAP);
      if (snap && !c.by) {
        c.x = c.tx;
        c.y = c.ty;
        c.vx = c.vy = 0;
        c.s = c.sT;
        c.o = hid ? 0 : c.o;
      }
    });
  }
  room.style.height = Math.max(PADY + most * (CH + GAP) + 20, 0) + 'px';
  counts();
  wake();
}
function counts() {
  const n = { queue: 0, working: 0, checking: 0, needs: 0, done: 0 };
  for (const c of cards.values()) if (c.col && !c.gone && !c.by) n[c.col]++;
  for (const k in n) {
    const c = cols[k];
    if (c.shown !== n[k]) {
      const up = n[k] > c.shown;
      c.shown = n[k];
      c.num.textContent = n[k];
      if (!calm())
        c.num.animate(
          [
            { transform: `translateY(${up ? 14 : -14}px) scale(${up ? 1.18 : 0.86})`, opacity: 0.3 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 420, easing: 'cubic-bezier(.2,1.5,.4,1)' },
        );
    }
  }
  cols.needs.el.classList.toggle('lit', n.needs > 0);
  $('#empty').classList.toggle('on', !!(mode === 'live' && live && !cards.size));
  document.title = (mode === 'live' && n.needs ? `(${n.needs}) ` : '') + 'Front Desk';
}
function remove(c) {
  if (c.gone) return;
  const ag = c.by;
  drop(c);
  c.gone = true;
  c.sT = 0.7;
  c.ty += 30;
  for (const a of agents.values())
    if (a.on === c) {
      a.x = c.x + cw - 32;
      a.y = c.y + 4;
      a.on = null;
      drive(a);
    }
  if (ag) ag.fl?.done(false);
  wake();
}

/* ---------- from data to movement ---------- */
function sync(list, first) {
  const seen = new Set();
  for (const t of list) {
    seen.add(t.id);
    const to = stageOf(t);
    let c = cards.get(t.id);
    if (!c && t.was && (c = cards.get(t.was))) {
      // it was on its way and now has its real number: the same card, not a new one
      cards.delete(t.was);
      c.id = t.id;
      cards.set(t.id, c);
    }
    if (c?.gone) {
      c.el.remove();
      cards.delete(t.id);
      c = null;
    }
    if (!c) {
      c = card(t);
      c.goal = to;
      if (!first && !calm() && t.created_by === 'dispatcher') {
        c.el.style.visibility = 'hidden';
        c.o = 1;
        look(c);
        give('dispatcher', { card: c, to, deliver: true });
      } else {
        c.col = to;
        look(c);
        layout();
        c.x = c.tx;
        c.y = c.ty + (first ? 0 : -40);
        c.s = first ? 1 : 0.6;
        c.o = first ? 1 : 0;
        if (to === 'working' && !first) drive(agent(t.assignee || 'someone'));
      }
      continue;
    }
    const old = c.t;
    c.t = t;
    if (c.goal !== to) {
      const from = c.goal;
      c.goal = to;
      const mover = from === 'checking' ? 'local' : t.assignee; // the checker takes its card on, the others their own
      const flown = mover && [to, from].some(k => k === 'working' || k === 'checking');
      if (to === 'checking') wait(3).then(() => drive(agent('local')));
      if (!c.col) for (const j of agent('dispatcher').jobs) if (j.card === c) j.then = true;
      if (flown && !first) give(mover, { card: c, to });
      else if (c.by || !c.col) wait(0.4).then(() => later(c, to));
      else {
        c.col = to;
        look(c);
        layout();
        for (const a of agents.values()) if (a.on === c && to !== 'working') drive(a);
      }
    } else if (!c.by) {
      look(c);
      if (old.completed_at !== t.completed_at) layout();
    }
  }
  for (const c of [...cards.values()]) if (!seen.has(c.id)) remove(c);
  layout(first);
  if (first) for (const ag of agents.values()) place(ag);
  words();
}
function later(c, to) {
  if (c.gone || c.goal !== to || c.col === to) return;
  if (c.by || !c.col) return void wait(0.3).then(() => later(c, to));
  c.col = to;
  look(c);
  layout();
}
function place(ag) {
  // put an agent straight where it belongs, without a flight
  ag.fl?.done(false);
  ag.jobs = [];
  ag.vx = ag.vy = ag.ax = ag.ay = 0;
  ag.tr = [];
  const c = restCard(ag);
  toView(ag);
  [ag.x, ag.y] = c ? grip(c) : home(ag);
  settle(ag, c);
  ag.busy = false;
}
function reset() {
  epoch++;
  waits.length = 0;
  for (const c of cards.values()) c.el.remove();
  cards.clear();
  for (const ag of agents.values()) {
    if (ag.sp === 'room') {
      toView(ag);
    }
    ag.on = null;
    ag.jobs = [];
    ag.busy = ag.resting = false;
    ag.fl?.done(false);
    ag.el.classList.remove('work');
    drive(ag);
  }
  layout();
}

/* ---------- words ---------- */
const OFF = why => (/^switched off/i.test(why || '') ? 'Switched off' : (why || 'not ready')[0].toUpperCase() + (why || 'not ready').slice(1));
function words() {
  let work = 0;
  for (const ag of agents.values()) {
    const c = mode === 'live' ? workCard(ag) : restCard(ag);
    if (c) work++;
    const off = mode === 'live' && ag.off;
    ag.el.classList.toggle('off', !!off && !c);
    setText(
      ag.st,
      c
        ? `${span(now() - (c.t.started_at || now()))} on ${c.t.title}`
        : ag.id === 'dispatcher'
          ? ear
            ? 'Listening'
            : talk.busy
              ? 'Working on it'
              : ag.jobs.length || (ag.busy && !ag.resting)
                ? 'Handing out cards'
                : mode !== 'live' || !live?.gpu?.follows
                  ? 'Ready'
                  : !live.gpu.loaded || live.gpu.small.includes(live.gpu.loaded)
                    ? 'Its model loads when you write'
                    : `${modelName(live.gpu.loaded)}, on this PC`
          : mode === 'live' && ag.why
            ? ag.off
              ? OFF(ag.why)
              : ag.why.includes('may be in use')
                ? 'Waiting for the graphics card'
                : ag.why
            : 'Idle',
    );
  }
  const s = $('#say'),
    n = cols.needs.shown;
  s.textContent = '';
  if (mode === 'demo') s.textContent = 'Pretend cards. Nothing real is running.';
  else if (mode === 'replay') s.textContent = !vclock
      ? 'Nothing to replay yet'
      : over
        ? 'End of the replay. Pick a day to watch again.'
        : `Replaying, ${clock(vclock)}`;
  else if (!live) s.textContent = 'Reconnecting';
  else if (live.missing) s.append(el('b', '', 'Hermes has no board yet. See Install in the README'));
  else if (live.hermes === false) s.append(el('b', '', 'Hermes is closed, so no cards will start'));
  else if (live.paused) s.append(el('b', '', 'Paused. No new cards will start'));
  else {
    s.append(work ? `${work} working` : 'Nobody is working');
    if (n) s.append(', ', el('b', '', `${n} need${n > 1 ? '' : 's'} you`));
  }
}
setInterval(() => {
  if (document.hidden) return;
  for (const c of cards.values()) if (c.col === 'working' || c.col === 'checking') tick(c);
  words();
}, 1000);

/* ---------- size and scroll ---------- */
function foldCol(k) {
  folded.has(k) ? folded.delete(k) : folded.add(k);
  localStorage.folded = [...folded].join(' ');
  if (view === 'board') measure(true);
}
pane.addEventListener('click', e => {
  if (e.target !== pane && e.target !== room) return;
  const x = e.clientX - sx + stx;
  for (const k in cols) if (folded.has(k) && x >= cols[k].x && x < cols[k].x + cols[k].w) foldCol(k);
});
function measure(glide) {
  if (view === 'board') {
    const r = pane.getBoundingClientRect();
    sx = r.left;
    sy = r.top;
    const small = COLS.filter(([k]) => folded.has(k)).length,
      open = COLS.length - small;
    const inner = Math.max(pane.clientWidth, open * colMin() + small * FW),
      c = open ? (inner - small * FW) / open : 200;
    $('#cols').style.width = inner + 'px';
    room.style.width = inner + 'px';
    cw = c - 2 * PADX;
    let x = 0;
    for (const [k, name] of COLS) {
      const o = cols[k],
        f = folded.has(k);
      o.x = x;
      x += o.w = f ? FW : c;
      o.el.classList.toggle('folded', f);
      o.fold.setAttribute('aria-expanded', !f);
      o.fold.setAttribute('aria-label', o.fold.title = `${f ? 'Open' : 'Fold'} ${name}`);
    }
    $('#cols').style.gridTemplateColumns = COLS.map(([k]) => cols[k].w + 'px').join(' ');
    for (const k of cards.values()) k.el.style.width = cw + 'px';
  }
  for (const ag of agents.values()) {
    const p = ag.perch.getBoundingClientRect(),
      hx = p.left + p.width / 2,
      hy = p.top + p.height / 2;
    if (ag.new || (!ag.on && !ag.fl && !ag.busy)) {
      ag.x = hx;
      ag.y = hy;
      ag.new = false;
    }
    ag.hx = hx;
    ag.hy = hy;
  }
  if (view === 'board') layout(glide !== true);
  else reseat();
}
pane.addEventListener(
  'scroll',
  () => {
    stx = pane.scrollLeft;
    sty = pane.scrollTop;
    $('#cols').style.transform = `translateX(${-stx}px)`;
    wake();
  },
  { passive: true },
);
const ro = new ResizeObserver(() => measure());
ro.observe(pane);

/* ---------- live, replay, demo ---------- */
let over = false; // the replay has reached its end
async function go(m, day) {
  mode = m;
  over = false;
  vclock = null;
  for (const b of document.querySelectorAll('#modes button')) b.setAttribute('aria-pressed', b.dataset.m === m);
  $('#speed').hidden = m === 'live';
  $('#day').hidden = m !== 'replay';
  speed = m === 'live' ? 1 : +$('#speed').value;
  reset();
  const ep = epoch;
  words();
  if (m === 'live') {
    if (live) sync(live.tasks, true);
    return;
  }
  for (const id of Object.keys(LOOK)) agent(id);
  if (m === 'demo') return demo(ep);
  replay(ep, day);
}
const settled = async (id, ep) => {
  while (ep === epoch && (agents.get(id)?.jobs.length || (agents.get(id)?.busy && !agents.get(id).resting)))
    await wait(0.1);
};
const NEXT = {
  claimed: 'running',
  spawned: 'running',
  completed: 'done',
  blocked: 'blocked',
  unblocked: 'ready',
  promoted: 'ready',
  reclaimed: 'ready',
  scheduled: 'scheduled',
};
async function replay(ep, day) {
  const end = Date.now() / 1000 + 60;
  let h;
  try {
    h = await (await fetch(`/api/history?from=${end - 14 * 86400}&to=${end}`)).json();
  } catch {
    h = { events: [], tasks: [] };
  }
  if (ep !== epoch) return;
  const key = t => new Date(t * 1000).toDateString(),
    days = [...new Set(h.events.map(e => key(e.at)))].reverse(),
    pick = days.includes(day) ? day : days[0],
    sel = $('#day');
  sel.textContent = '';
  for (const d of days) {
    const o = el(
      'option',
      '',
      d === key(end)
        ? 'Today'
        : new Date(d).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' }),
    );
    o.value = d;
    sel.append(o);
  }
  sel.value = pick;
  sel.hidden = !days.length;
  const info = new Map(h.tasks.map(t => [t.id, t])),
    now_ = new Map();
  for (const e of h.events) if (key(e.at) !== pick) step(now_, info, e);
  for (const e of h.events)
    if (key(e.at) === pick) {
      break;
    }
  now_.clear();
  for (const e of h.events) {
    if (key(e.at) === pick) break;
    step(now_, info, e);
  }
  for (const [k, t] of now_) if (t.status === 'done') now_.delete(k);
  vclock = h.events.find(e => key(e.at) === pick)?.at ?? null;
  sync([...now_.values()], true);
  await wait(0.6);
  for (const e of h.events) {
    if (key(e.at) !== pick) continue;
    const who = now_.get(e.task)?.assignee;
    if (who) await settled(who, ep);
    if (!cards.get(e.task)?.col) await settled('dispatcher', ep);
    if (ep !== epoch) return;
    vclock = e.at;
    if (step(now_, info, e)) {
      sync([...now_.values()]);
      await wait(0.4);
      if (ep !== epoch) return;
    }
  }
  await wait(1);
  if (ep !== epoch) return;
  over = true;
  words();
}
function step(m, info, e) {
  if (e.kind === 'archived') return m.delete(e.task);
  const t = { ...(m.get(e.task) || { ...info.get(e.task), status: 'ready', completed_at: null, started_at: null }) };
  if (!t.id) return false;
  const was = t.status,
    had = m.has(e.task);
  if (e.kind === 'created') t.status = e.data.status || 'ready';
  else if (e.kind === 'status') t.status = e.data.status || t.status;
  else t.status = NEXT[e.kind] || t.status;
  if (e.data.assignee) t.assignee = e.data.assignee;
  if (t.status === 'running' && was !== 'running') t.started_at = e.at;
  t.completed_at = t.status === 'done' ? e.at : null;
  m.set(e.task, t);
  return !had || t.status !== was;
}
const JOBS = [
  ['Bug: menu closes when the pointer leaves it', 'Web shop'],
  ['Request: dark theme for the settings page', 'Phone app'],
  ['Job: back up the photo library', 'Home server'],
  ['Bug: enemies walk through the north gate', 'Game'],
  ['Write release notes for version 2', 'Phone app'],
  ['Request: search by date in the archive', 'Web shop'],
  ['Job: rename 400 texture files', 'Game'],
  ['Bug: invoice total is off by one cent', 'Web shop'],
  ['Explain why the build takes nine minutes', 'Game'],
  ['Request: resize handles on the map window', 'Game'],
  ['Job: check every link on the help pages', 'Web shop'],
  ['Bug: login code arrives twice', 'Phone app'],
  ['Tidy up the import screen', 'Home server'],
  ['Request: export the report as a table', 'Home server'],
];
async function demo(ep) {
  const t = [],
    who = ['codex', 'claude', 'local', 'antigravity', 'deepseek'],
    go_ = () => ep === epoch,
    base = Date.now() / 1000;
  let n = 0,
    sim = base;
  vclock = sim;
  const start = performance.now;
  const add = (st, a, by = 'dispatcher') => {
    const [title, project] = JOBS[n % JOBS.length];
    const c = {
      id: 'demo' + n++,
      title,
      project,
      status: st,
      assignee: a,
      created_by: by,
      created_at: sim + n / 1000,
      started_at: st === 'running' ? sim - 70 - n * 31 : null,
      completed_at: st === 'done' ? sim - n * 400 : null,
      body: 'A pretend card, so you can see how the board moves.',
      result: '',
      reason: 'Which of the two versions do you want to keep?',
    };
    t.push(c);
    return c;
  };
  add('done', 'codex');
  add('done', 'claude');
  add('running', 'codex');
  add('running', 'antigravity');
  add('ready', 'local');
  add('ready', 'claude');
  add('blocked', 'deepseek');
  sync([...t], true);
  const due = new Map();
  t.filter(c => c.status === 'running').forEach((c, i) => due.set(c.id, sim + 3 + i * 2.5));
  let nextNew = sim + 1.2,
    un = sim + 9;
  while (go_()) {
    await wait(0.25);
    if (!go_()) return;
    sim += 0.25;
    vclock = sim;
    let ch = false;
    const set = (c, p) => {
      t[t.indexOf(c)] = { ...c, ...p };
      ch = true;
    };
    for (const c of [...t]) {
      const ag = agent(c.assignee);
      if (c.status === 'running' && sim > due.get(c.id) && ag.on?.id === c.id) {
        due.delete(c.id);
        Math.random() < 0.2 ? set(c, { status: 'blocked' }) : set(c, { status: 'done', completed_at: sim });
      } else if (
        c.status === 'ready' &&
        sim - c.created_at > 1.6 &&
        cards.get(c.id)?.col === 'queue' &&
        !cards.get(c.id).by &&
        !ag.jobs.length &&
        (!ag.busy || ag.resting) &&
        !t.some(o => o.status === 'running' && o.assignee === c.assignee)
      ) {
        due.set(c.id, sim + 4 + Math.random() * 7);
        set(c, { status: 'running', started_at: sim });
      }
    }
    if (sim > un) {
      un = sim + 7;
      const b = t.find(c => c.status === 'blocked');
      if (b && !cards.get(b.id)?.by) set(b, { status: 'ready', created_at: sim });
    }
    if (sim > nextNew && t.filter(c => c.status === 'ready').length < 4) {
      nextNew = sim + 1.4 + Math.random() * 2.6;
      const used = new Set(t.map(c => c.title));
      for (let i = 0; i < JOBS.length && used.has(JOBS[n % JOBS.length][0]); i++) n++;
      add('ready', who[Math.floor(Math.random() * who.length)]);
      ch = true;
    }
    const done = t.filter(c => c.status === 'done');
    if (done.length > 5 && !ch) {
      t.splice(t.indexOf(done.reduce((a, b) => (a.completed_at < b.completed_at ? a : b))), 1);
      ch = true;
    }
    if (ch) sync([...t]);
  }
}
for (const b of document.querySelectorAll('#modes button')) b.onclick = () => go(b.dataset.m);
$('#trydemo').onclick = () => go('demo');
$('#day').onchange = e => go('replay', e.target.value);
$('#speed').onchange = e => {
  speed = +e.target.value;
};
