/* The board on the phone: the app feeds it, a finger moves it, and it follows the agents when nobody touches it. */
/* Upright, the five stages stand below each other over the whole width: what needs you first, finished ones last. Sideways they are columns,
   like in the window. A tap on a title folds that stage; a stage without cards is only its title. */
const tall = () => innerHeight > innerWidth;
const ORDER = ['needs', 'working', 'checking', 'queue', 'done'];
const TOP = 42,
  SIDE = 10;
const all = new Set(); // stages of which every card is shown
const columnLayout = layout;
let upright = null;
for (const k in cols) {
  const o = cols[k];
  o.more = el('button', 'allb');
  o.more.type = 'button';
  o.more.onclick = e => {
    e.stopPropagation();
    all.has(k) ? all.delete(k) : all.add(k);
    layout();
  };
  o.el.append(o.more);
  o.el.addEventListener('click', () => upright && foldCol(k));
}
foldCol = k => {
  folded.has(k) ? folded.delete(k) : folded.add(k);
  try {
    localStorage.folded = [...folded].join(' ');
  } catch {}
  measure(true);
};
function turn() {
  if (upright === tall()) return;
  upright = tall();
  CH = upright ? 92 : 98;
  document.body.classList.toggle('tall', upright);
  for (const [k] of upright ? [...COLS].reverse() : COLS) {
    const e = cols[k].el;
    if (upright) room.prepend(e);
    else {
      e.removeAttribute('style');
      $('#cols').append(e);
    }
  }
  if (upright) pane.scrollLeft = 0;
}
layout = snap => {
  turn();
  if (!upright) return columnLayout(snap);
  const W = pane.clientWidth;
  cw = W - 2 * SIDE - 2 * PADX;
  room.style.width = W + 'px';
  const by = { queue: [], working: [], checking: [], needs: [], done: [] };
  for (const c of cards.values()) if (c.col && !c.gone) by[c.col].push(c);
  for (const k of ['queue', 'needs']) by[k].sort((a, b) => a.t.created_at - b.t.created_at);
  for (const k of ['working', 'checking']) by[k].sort((a, b) => a.t.started_at - b.t.started_at);
  by.done.sort((a, b) => (b.t.completed_at || 0) - (a.t.completed_at || 0));
  let y = 4;
  for (const k of ORDER) {
    const o = cols[k],
      n = by[k].length,
      most = all.has(k) ? n : k === 'done' ? 4 : 8,
      show = folded.has(k) ? 0 : Math.min(n, most);
    o.y = y;
    o.w = 0;
    const more = !folded.has(k) && n > (k === 'done' ? 4 : 8);
    const h = TOP + (show ? show * (CH + GAP) + 2 : 0) + (more ? 36 : 0);
    o.el.style.cssText = `width:${W - 2 * SIDE}px;height:${h}px;transform:translate(${SIDE}px,${y}px)`;
    o.el.classList.toggle('folded', folded.has(k));
    o.el.classList.toggle('none', !n);
    o.more.hidden = !more;
    if (more) setText(o.more, all.has(k) ? 'Show fewer' : `Show all ${n}`);
    by[k].forEach((c, i) => {
      const hid = i >= show;
      if (hid !== !!c.hid) {
        c.hid = hid;
        c.el.classList.toggle('hid', hid);
        c.el.inert = hid;
        if (!c.by) c.sT = hid ? 0.3 : 1;
      }
      const w = cw + 'px';
      if (c.el.style.width !== w) c.el.style.width = w;
      c.tx = SIDE + PADX;
      c.ty = hid ? y + TOP / 2 - CH / 2 : y + TOP + i * (CH + GAP);
      if (snap && !c.by) {
        c.x = c.tx;
        c.y = c.ty;
        c.vx = c.vy = 0;
        c.s = c.sT;
        if (hid) c.o = 0;
      }
    });
    y += h + 8;
  }
  room.style.height = y + 10 + 'px';
  counts();
  wake();
};
$('#gear').onclick = () => parent.settings();
let touched = 0;
let fresh = true;
for (const k of ['touchstart', 'touchmove', 'wheel']) pane.addEventListener(k, () => (touched = Date.now()), { passive: true });
const colAt = k => clamp(cols[k].x - (pane.clientWidth - cw - 2 * PADX) / 2, 0, room.offsetWidth - pane.clientWidth);
const follow = k => {
  if (tall()) {
    const y = cols[k].y - pane.scrollTop;
    if (Date.now() - touched > 6000 && (y < 0 || y > pane.clientHeight - 90)) pane.scrollTo({ top: Math.max(0, cols[k].y - 8), behavior: calm() ? 'auto' : 'smooth' });
    return;
  }
  if (room.offsetWidth - pane.clientWidth < 8 || Date.now() - touched < 6000) return;
  pane.scrollTo({ left: colAt(k), top: 0, behavior: calm() ? 'auto' : 'smooth' });
};
const giveIt = give;
give = (id, job) => {
  giveIt(id, job);
  setTimeout(() => follow(job.to), job.deliver ? 0 : 450);
};
window.feed = (d, on) => {
  live = d;
  view = on ? 'board' : 'away';
  for (const a of d.agents) {
    const ag = agent(a.id);
    ag.why = a.why;
    ag.off = a.off;
    ag.row.onclick = () => {
      const c = workCard(ag);
      c ? openCard(c) : parent.say(`${ag.name}: ${ag.st.textContent}`);
    };
  }
  if (!on) return void (fresh = true);
  measure();
  const first = fresh;
  sync(d.tasks, fresh);
  fresh = false;
  if (first && tall()) pane.scrollTop = 0;
  else if (first) {
    const n = k => d.tasks.some(t => stageOf(t) === k);
    pane.scrollLeft = colAt(n('needs') ? 'needs' : n('checking') ? 'checking' : 'working');
  }
};
window.off = () => {
  live = null;
  words();
};
window.away = () => {
  view = 'away';
  fresh = true;
  reset();
};
new ResizeObserver(() => measure()).observe(document.querySelector('#strip'));
parent.boardReady?.();
