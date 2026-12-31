/* ---------- one card, and what the user does with it: stop, add a bug or a request, carry on ---------- */
const dlg = $('#dlg');
const firstAgent = () => live?.agents.find(a => a.id !== 'dispatcher' && !a.off)?.id || '';
const nameOf = id => LOOK[id]?.[0] || id || 'nobody';

// A button that stops or removes something asks once more, in place.
function twice(b, id, what, done = () => {}) {
  const word = b.textContent;
  const sure = { stop: 'Stop it?', remove: 'Remove it?', merge: 'Merge it now?', accept: 'Accept it?', 'end-loop': 'End it?' }[what];
  let armed = 0;
  const back = () => {
    clearTimeout(armed);
    armed = 0;
    b.classList.remove('sure');
    setText(b, word);
  };
  b.addEventListener('click', async e => {
    e.stopPropagation();
    e.preventDefault();
    if (b.dataset.busy) return;
    if (!armed) {
      b.classList.add('sure');
      setText(b, b.dataset.sure || sure);
      armed = setTimeout(back, 3500);
      return;
    }
    back();
    b.dataset.busy = 1;
    setText(b, { stop: 'Stopping', merge: 'Merging', accept: 'Accepting', 'end-loop': 'Ending' }[what] || 'Removing');
    try {
      done(await post('/api/card', { id: id(), do: what }));
    } catch (x) {
      done(null, x);
      if (!dlg.open) oops(x);
    }
    delete b.dataset.busy;
    setText(b, word);
  });
  return b;
}

// What was typed and not sent stays, also when the window loads a new version of itself.
const drafts = JSON.parse(sessionStorage.drafts || '{}');
const HINT = {
  request: 'What should change?',
  bug: 'What goes wrong? Where do you see it?',
  answer: 'Your answer',
  note: 'What should every agent here know?',
  loop: 'The goal it keeps working on, round after round',
};
const WORD = { request: 'Request', bug: 'Bug', answer: 'Answer', note: 'Note', loop: 'Loop' };
function writer(key, kinds, who, changed_) {
  const w = el('div', 'writer');
  const pick = el('div', 'kinds');
  pick.setAttribute('role', 'group');
  pick.setAttribute('aria-label', 'What it is');
  const t = el('textarea');
  t.rows = 3;
  const sel = el('select');
  sel.setAttribute('aria-label', 'Who does it');
  for (const a of live?.agents || [])
    if (a.id !== 'dispatcher') {
      const o = el('option', '', nameOf(a.id) + (a.off ? ` (${OFF(a.why).toLowerCase()})` : ''));
      o.value = a.id;
      o.disabled = !!a.off;
      sel.append(o);
    }
  sel.value = who;
  sel.onchange = () => (changed_?.(), sel.focus());
  w.kinds = ks => {
    if (!ks.includes(w.kind)) w.kind = ks[0];
    pick.replaceChildren(
      ...ks.map(k => {
        const b = press(WORD[k], () => ((w.kind = k), w.kinds(ks), t.focus()), '');
        b.setAttribute('aria-pressed', k === w.kind);
        return b;
      }),
    );
    t.placeholder = HINT[w.kind];
    t.setAttribute('aria-label', HINT[w.kind]);
    changed_?.();
  };
  t.value = drafts[key] || '';
  t.oninput = () => {
    drafts[key] = t.value;
    sessionStorage.drafts = JSON.stringify(drafts);
    changed_?.();
  };
  w.empty = () => {
    t.value = '';
    t.oninput();
  };
  t.onkeydown = e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      w.querySelector('.btn.main:not(:disabled)')?.click();
    }
  };
  w.box = t;
  w.who = sel;
  w.acts = el('div', 'bar');
  w.said = el('p', 'said');
  w.said.setAttribute('role', 'status');
  w.append(pick, t, w.acts, w.said);
  w.kind = kinds[0];
  // runs one action with the buttons off, and shows its answer or what went wrong
  w.go = async (path, body, then) => {
    for (const b of w.acts.querySelectorAll('button')) b.disabled = true;
    setText(w.said, 'One moment');
    w.said.classList.remove('bad');
    try {
      const d = await post(path, body);
      if (body.text) w.empty();
      setText(w.said, d.say || '');
      then?.(d);
    } catch (x) {
      w.said.classList.add('bad');
      setText(w.said, x.message);
    }
    changed_?.();
  };
  return w;
}

// The face of who speaks: the agent's own badge, or "You".
function face(who) {
  const f = el('span', 'face');
  if (!LOOK[who] && who !== 'checker') {
    f.textContent = who === 'you' ? 'You' : '?';
    return f;
  }
  f.classList.add('body');
  f.innerHTML = blob(who === 'checker' ? 'local' : who); // fixed text; the shape comes from BODY
  return f;
}
function comment(y, p, open) {
  const r = el('article', 'say' + (y.who === 'you' ? ' mine' : ''));
  const top = el('div', 'top');
  const did = y.first ? 'wrote the card' : { completed: 'finished', blocked: 'stopped to ask', passed: 'looked at the proof', failed: 'did not accept it', unsure: 'could not check it' }[y.how] || '';
  top.append(el('b', '', y.who === 'you' ? 'You' : y.who === 'checker' ? 'Checker, local model' : nameOf(y.who)), el('small', '', [did, since_(y.at)].filter(Boolean).join(', ')));
  const text = el('div', 'text');
  if (y.how === 'passed' || y.how === 'failed') top.append(el('em', y.how, y.how === 'passed' ? 'Proved' : 'Sent back'));
  const kind = y.who === 'you' && y.text.match(/^(Request|Bug|Answer|Note): /);
  if (kind) top.append(el('em', kind[1] === 'Bug' ? 'bug' : '', kind[1]));
  if (y.text) text.append(markdown(kind ? y.text.slice(kind[0].length) : y.text, p, ''));
  if (y.ask) text.append(el('p', 'asked', y.ask.replace(/`/g, '')));
  r.append(face(y.who), top, text);
  if (!open && y.text.length > 380) {
    r.classList.add('long');
    r.append(press('Show all', e => (r.classList.remove('long'), e.target.remove()), 'more'));
  }
  return r;
}

// one piece of proof: a picture, a clip or the text of a check
function proofFile(id, n, name) {
  const src = `/proof?f=${id}/${n}/${encodeURIComponent(name)}`;
  if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(name)) {
    const b = press('', () => bigProof(src, name), 'shot');
    const i = el('img');
    i.src = src;
    i.alt = name;
    b.append(i, el('small', '', name));
    return b;
  }
  if (/\.(mp4|webm|mov)$/i.test(name)) {
    const v = el('video');
    v.src = src;
    v.controls = v.muted = true;
    v.preload = 'metadata';
    return v;
  }
  const t = el('pre', 'code', 'Loading');
  t.title = name;
  fetch(src)
    .then(r => r.text())
    .then(x => (t.textContent = x.slice(0, 6000)))
    .catch(() => (t.textContent = name));
  return t;
}
function bigProof(src, name) {
  const i = el('img');
  i.src = src;
  i.alt = name;
  $('#vbar').replaceChildren(el('span', '', name), el('small'), press('Close', shutViewer));
  $('#vbox').replaceChildren(i);
  viewer.showModal();
}
// Now, tonight, or a day and time; on a project also again and again, or kept for later
function whenPick(changed_, more) {
  const w = el('span', 'when');
  const s = el('select');
  s.setAttribute('aria-label', 'When');
  const opts = [['', 'Now'], ['tonight', `Tonight, ${live?.plans?.night.start || ''}`], ['at', 'At a time'], ...(more ? [['later', 'Keep for later']] : [])];
  for (const [v, t] of opts) {
    const o = el('option', '', t);
    o.value = v;
    s.append(o);
  }
  const t = el('input');
  t.type = 'datetime-local';
  t.setAttribute('aria-label', 'Day and time');
  const r = el('select');
  r.setAttribute('aria-label', 'How often');
  for (const [v, x] of [['', 'Once'], ['daily', 'Every day'], ['weekdays', 'On weekdays'], ['weekly', 'Every week']]) {
    const o = el('option', '', x);
    o.value = v;
    r.append(o);
  }
  const paint = () => {
    t.hidden = s.value !== 'at';
    r.hidden = !more || !['tonight', 'at'].includes(s.value);
    if (!t.hidden && !t.value) {
      const d = new Date(Date.now() + 36e5);
      d.setMinutes(0);
      t.value = new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    }
    changed_();
  };
  s.onchange = r.onchange = t.onchange = () => paint();
  w.append(s, t, r);
  t.hidden = r.hidden = true;
  w.get = () =>
    s.value === '' ? null : s.value === 'later' ? { later: true, ok: true } : { when: s.value === 'at' ? t.value : 'tonight', repeat: r.hidden ? '' : r.value, ok: s.value !== 'at' || !!t.value };
  return w;
}

// How long a loop goes on, and how much time lies between two rounds. A time in the card's own words is already filled in.
function loopPick(changed_, text = '', was) {
  const w = el('span', 'when');
  const sel = (label, rows) => {
    const s = el('select');
    s.setAttribute('aria-label', label);
    for (const [v, t] of rows) {
      const o = el('option', '', t);
      o.value = v;
      s.append(o);
    }
    s.onchange = () => paint();
    return s;
  };
  const how = sel('How long', [['', 'Until I stop it'], ['until', 'Until'], ['most', 'For some rounds']]);
  const t = el('input');
  t.type = 'time';
  t.setAttribute('aria-label', 'Stops at');
  const n = el('input');
  n.type = 'number';
  n.min = 1;
  n.max = 500;
  n.value = was?.most || 5;
  n.setAttribute('aria-label', 'Rounds');
  const gap = sel('Between two rounds', [['0', 'Next round at once'], ['15', '15 minutes between rounds'], ['60', '1 hour between rounds'], ['240', '4 hours between rounds']]);
  gap.value = String(was?.pause || 0);
  if (!gap.value) gap.value = '0';
  const m = text.match(/\buntil\s+(\d{1,2})(?::(\d\d))?\s*(am|pm|h)?\b/i);
  t.value = was?.until ? new Date(was.until * 1000).toTimeString().slice(0, 5) : '';
  if (!was && m && (m[2] || m[3]) && +m[1] < 24) {
    const h = m[3]?.toLowerCase() === 'pm' ? (+m[1] % 12) + 12 : m[3]?.toLowerCase() === 'am' ? +m[1] % 12 : +m[1];
    t.value = `${String(h).padStart(2, '0')}:${m[2] || '00'}`;
  }
  how.value = was?.most ? 'most' : t.value ? 'until' : '';
  const paint = () => {
    t.hidden = how.value !== 'until';
    n.hidden = how.value !== 'most';
    changed_?.();
  };
  t.onchange = n.oninput = () => changed_?.();
  w.append(how, t, n, gap);
  t.hidden = how.value !== 'until';
  n.hidden = how.value !== 'most';
  w.get = () => ({ until: how.value === 'until' ? t.value : '', most: how.value === 'most' ? +n.value : 0, pause: +gap.value });
  w.ok = () => (how.value !== 'until' || !!t.value) && (how.value !== 'most' || +n.value > 0);
  return w;
}

// the work view, asking this window's engine
const workHere = first =>
  workView((path, args) => get(path.slice(5), Object.fromEntries(Object.entries(args).filter(([, v]) => v !== ''))), t => markdown(t, { name: '' }, ''), {
    first,
    picture: (q, f) => '/raw?' + new URLSearchParams({ ...q, f }),
  });

async function openCard(c) {
  if (c.t?.coming) return oops(Error('This card is just being added. One moment'));
  const from = c.el.getBoundingClientRect(),
    d = $('#d');
  let x = c.t,
    w,
    clockT;
  const real = mode === 'live';
  const col = () => colOf(x.status);
  const head = el('header', 'top');
  const turn = el('section', 'turn');
  const talk_ = el('div', 'thread');
  const draw = () => {
    const h = el('h2', '', x.title);
    h.id = 'dt';
    const z = press('Close', shut);
    const where = el('div', 'm');
    if (real && projectNamed(x.project)) {
      const v = link('', linkTo(x.project), x.project);
      v.onclick = () => dlg.close();
      where.append(v);
    } else where.append(x.project || 'No project');
    head.replaceChildren(where, h, z);

    // where it stands, and if it is the user's turn: only the question
    const k = col();
    turn.className = 'turn at-' + k;
    const who = nameOf(x.assignee);
    const line_ = el('b');
    const paintLine = () =>
      setText(
        line_,
        k === 'needs'
          ? 'Your turn'
          : k === 'working'
            ? `${x.phase === 'checking' ? 'The local model checks the proof' : who + (x.phase === 'again' ? ' tries again, the checker sent it back' : ' is working')}, ${span(now() - (x.started_at || now()))}` + (x.loop?.on ? `. Round ${x.loop.round + 1}` : '') + (x.next ? '. Then it goes on with what you added' : '')
            : k === 'done'
              ? `${who} finished this${x.completed_at ? ', ' + since_(x.completed_at) : ''}`
              : x.loop?.on
                ? loopLine(x)
              : x.plan
                ? `Starts ${whenWords(x.plan.at).toLowerCase()}`
              : x.status === 'scheduled'
                ? 'Kept for later. It starts when you say so'
                : x.status === 'todo'
                  ? 'Waiting for another card'
                  : `Waiting for ${who} to start`,
      );
    paintLine();
    clearInterval(clockT);
    if (k === 'working') clockT = setInterval(() => (dlg.open && !document.hidden ? paintLine() : dlg.open || clearInterval(clockT)), 1000);
    turn.replaceChildren(line_);
    if (x.loop) {
      const l = x.loop;
      const more = l.on
        ? [l.until ? `Goes on until ${whenWords(l.until).toLowerCase()}` : l.most ? `Goes on for ${plural(l.most, 'round')}` : 'Goes on until you end it', l.cards ? `${plural(l.cards, 'card')} handed out so far` : '']
        : [`The loop is over after ${plural(l.round, 'round')}`, (l.done || '').replace(/\.$/, '')];
      turn.append(el('p', 'loopsays', more.filter(Boolean).join('. ') + '.'));
    }
    if (k === 'needs') turn.append(el('p', '', (x.ask || 'It stopped. The conversation below shows why.').replace(/`/g, '')));
    // the checker sent it back, or is looking at it now
    const picky = x.phase === 'checking' || x.phase === 'again' || (k === 'needs' && /^the checker is not convinced/.test(x.ask || ''));
    if (picky && real) {
      const b = press('Ignore checker and keep going', async () => {
        b.disabled = true;
        try {
          setText(b, (await post('/api/card', { id: c.id, do: 'trust' })).say || 'Done');
          setTimeout(() => load().catch(() => {}), 1500);
        } catch (e) {
          b.disabled = false;
          oops(e);
        }
      }, 'btn trust');
      b.title = 'The work counts as done as it is, and what waits for it starts';
      turn.append(b);
    }
    if (k === 'needs' && x.options?.length && w) {
      const o = el('div', 'options');
      for (const t of x.options)
        o.append(
          press(t, () => {
            w.kind = 'answer';
            w.kinds(w.ks);
            w.box.value = t;
            w.box.oninput();
            w.box.focus();
          }),
        );
      turn.append(o);
    }

    // what the specialist left as proof, last round
    const pr = (x.proofs || []).filter(r => r.files.length).at(-1);
    if (shown_._n !== (pr?.n || 0)) {
      shown_._n = pr?.n || 0;
      shown_.replaceChildren(...(pr ? pr.files.map(f => proofFile(c.id, pr.n, f)) : []));
    }
    // the conversation, newest first; the text the card started with stands at the end, folded
    const list = [...(x.talk || [])].reverse();
    if (!x.talk && x.result) list.push({ who: x.assignee, at: x.completed_at, how: 'completed', text: x.result });
    const p = { name: x.project || '' };
    const first = { who: x.created_by === 'user' ? 'you' : 'dispatcher', at: x.created_at, text: x.body || x.title, first: true };
    const bot = list.findIndex(y => y.who !== 'you' && y.text);
    const at = talk_.scrollTop;
    talk_.replaceChildren(el('h3', '', 'Conversation'), ...list.filter(y => y.text || y.ask).map(y => comment(y, p, list.indexOf(y) === bot)), comment(first, p, false));
    const facts = [x.branch && `Branch ${x.branch}`, x.folder].filter(Boolean).join(', ');
    if (facts) talk_.append(el('p', 'facts', facts));
    talk_.scrollTop = at;
  };
  const acts = () => {
    if (!w?.when) return;
    const s = x.status;
    const has = !!w.box.value.trim();
    const to = w.who.value || x.assignee;
    const send = (more = {}) =>
      w.go('/api/card', { id: c.id, do: 'say', kind: w.kind, text: w.box.value, who: s === 'running' && !more.now ? '' : w.who.value, ...more }, () =>
        w.kind === 'note' || (s === 'running' && !more.now) || s === 'ready' || s === 'todo' ? load() : shut(),
      );
    const out = [];
    const main = (text, on, more) => {
      const b = press(text, () => send(more), 'btn main');
      b.disabled = !on;
      out.push(b);
    };
    const taker = LOOK[to] ? nameOf(to) : 'an agent';
    const at = w.when.get();
    const planned = at && w.kind !== 'note' && s !== 'running';
    const looping = x.loop?.on;
    w.when.hidden = w.kind === 'note' || s === 'running' || looping || !!w.loop;
    if (w.loop) {
      const b = press(looping ? 'Save' : 'Start the loop', () => w.go('/api/card', { id: c.id, do: 'loop', loop: w.loop.get(), text: w.box.value }, () => ((w.loop = null), load())), 'btn main');
      b.disabled = !w.loop.ok();
      w.acts.replaceChildren(w.loop, b, press('Cancel', () => ((w.loop = null), setText(w.said, ''), acts())));
      return;
    }
    if (w.kind === 'note') main('Keep the note', has);
    else if (planned) {
      const b = press('Plan it', () => w.go('/api/card', { id: c.id, do: 'plan', when: at.when, kind: w.kind, text: w.box.value, who: w.who.value }, load), 'btn main');
      b.disabled = !at.ok || (s === 'done' && !has);
      out.push(b);
    }
    else if (s === 'running') {
      main('Do this next', has);
      if (has) out.push(press('Stop, and do this now', () => send({ now: true })));
    } else if (s === 'ready' || s === 'todo') main('Add to the card', has);
    else if (looping && s === 'scheduled') main('Start the next round now', true);
    else if (s === 'scheduled') main(`Start with ${taker}`, true);
    else if (s === 'done') main(`Send to ${taker}`, has);
    else main(has ? `Send to ${taker}` : `Run again with ${taker}`, true);
    if (w.kind !== 'note' && !['ready', 'todo', 'running'].includes(s)) out.unshift(w.who);
    if (!w.when.hidden) out.splice(out.length - 1, 0, w.when);
    out.push(el('i'));
    const end = (word, what) =>
      twice(press(word, () => {}), () => c.id, what, (ok, bad) => {
        w.said.classList.toggle('bad', !!bad);
        setText(w.said, bad ? bad.message : ok.say);
        if (what === 'remove' && ok) shut();
        else load();
      });
    if (!has && w.kind !== 'note') {
      if (looping) out.push(end('End the loop', 'end-loop'));
      const b = press(looping ? 'Change' : 'Loop', () => {
        w.loop = loopPick(() => acts(), `${x.title}\n${x.body || ''}`, looping ? x.loop : null);
        setText(w.said, looping ? '' : `${LOOK[x.assignee] ? nameOf(x.assignee) : 'The agent'} works on this goal round after round. It can put new cards on the board, and the next round starts when they are finished.`);
        w.said.classList.remove('bad');
        w.said.dataset.note = '';
        acts();
      });
      b.title = looping ? 'How long it goes on' : 'Let this card go back to the queue after every round';
      out.push(b);
    }
    if ((s === 'done' || (looping && s === 'scheduled')) && x.merge && !x.merge.done && !has) {
      const b = end(`Merge into ${x.merge.into}`, 'merge');
      b.title = `Bring the branch ${x.merge.branch} into the project. Nothing is pushed`;
      out.push(b);
    }
    if (s === 'blocked' && !has && !/^the checker is not convinced/.test(x.ask || '')) out.push(end('Accept as it is', 'accept'));
    if (s === 'running') out.push(end('Stop', 'stop'));
    else if (s === 'ready' || s === 'todo') out.push(end('Do not start', 'stop'));
    else if (!looping) {
      const b = end('Remove', 'remove');
      if (x.scratch && s !== 'done') b.dataset.sure = 'Remove it and its files?';
      b.title = 'Take this card off the board';
      out.push(b);
    }
    w.acts.replaceChildren(...out);
    const note_ =
      s === 'done' && x.built_on && has && w.kind !== 'note'
        ? `${x.built_on} later ${x.built_on > 1 ? 'cards build' : 'card builds'} on this one and will run again after it.`
        : '';
    if (note_ || w.said.dataset.note) setText(w.said, note_);
    w.said.dataset.note = note_;
  };
  const sort = () => {
    if (w) {
      const ks = col() === 'needs' ? ['answer', 'request', 'bug', 'note'] : ['request', 'bug', 'note'];
      if (w._for !== ks.join()) {
        w._for = ks.join();
        w.ks = ks;
        w.kind = ks[0];
        w.kinds(ks);
      }
    }
    draw();
    if (w && (!w.contains(document.activeElement) || document.activeElement === w.box)) acts();
    work?.of(c.id, x.status === 'running' && x.phase !== 'checking');
  };
  const load = async () => {
    const r = await fetch('/api/card?id=' + encodeURIComponent(c.id));
    if (!r.ok) return;
    x = await r.json();
    sort();
  };
  if (real) {
    w = writer('card ' + c.id, ['request'], x.assignee, () => acts());
    w.when = whenPick(() => acts());
    acts();
  }
  const shown_ = el('section', 'proofs');
  const work = real ? workHere(x.status === 'done' ? 'changes' : 'live') : null;
  const side = el('div', 'side');
  side.append(turn, shown_, ...(w ? [w] : []), talk_);
  dlg.classList.toggle('wide', real);
  d.replaceChildren(head, side, ...(work ? [work] : []));
  sort();
  if (mode !== 'demo') await Promise.race([load().catch(() => {}), new Promise(n => setTimeout(n, 600))]);
  dlg._again = t => {
    if (t && (t.status !== x.status || t.next !== x.next || t.assignee !== x.assignee || (t.phase || '') !== (x.phase || '') || JSON.stringify(t.loop) !== JSON.stringify(x.loop))) load().catch(() => {});
  };
  dlg._id = c.id;
  if (dlg.open) return;
  dlg.showModal();
  work?.go();
  talk_.scrollTop = 0;
  (w ? w.box : head.lastChild).focus({ preventScroll: true });
  const to = dlg.getBoundingClientRect();
  dlg._f = [
    {
      transform: `translate(${from.left + from.width / 2 - to.left - to.width / 2}px,${from.top + from.height / 2 - to.top - to.height / 2}px) scale(${from.width / to.width},${from.height / to.height})`,
      opacity: 0.2,
    },
    { transform: 'none', opacity: 1 },
  ];
  if (!calm()) dlg.animate(dlg._f, { duration: 380, easing: 'cubic-bezier(.2,1.15,.3,1)' });
}
// a card by its number, also one that has left the board
async function openId(id) {
  const c = cards.get(id);
  if (c) return openCard(c);
  const r = await fetch('/api/card?id=' + encodeURIComponent(id));
  if (r.ok) openCard({ id, t: await r.json(), el: $('#stage') });
}
function shut() {
  if (!dlg.open) return;
  if (calm()) return dlg.close();
  dlg.animate([...dlg._f].reverse(), { duration: 220, easing: 'cubic-bezier(.4,0,.8,.4)' }).onfinish = () => dlg.close();
}
dlg.addEventListener('cancel', e => {
  e.preventDefault();
  shut();
});
dlg.onclick = e => {
  if (e.target === dlg) shut();
};

/* ---------- on a project: file a bug or a request, keep notes, see its cards ---------- */
let wantFile = false; // "New request" was clicked: put the cursor in the box when the page is there
function fileOn(name) {
  const t = document.querySelector('.file-on textarea');
  if (t && current?.name === name) return t.focus();
  wantFile = true;
  location.hash = linkTo(name);
}
function issueBox(p) {
  const s = el('section');
  const last_ = [...(live?.tasks || [])].reverse().find(t => t.project === p.name && t.assignee)?.assignee;
  const acts = () => {
    const has = !!w.box.value.trim();
    if (!w.when) return;
    if (w.kind === 'loop') {
      w.loop ||= loopPick(() => acts());
      const a = press('Start the loop', () => w.go('/api/issue', { p: p.name, kind: 'loop', text: w.box.value, who: w.who.value, loop: w.loop.get() }), 'btn main');
      a.disabled = !has || !w.loop.ok();
      return w.acts.replaceChildren(w.who, w.loop, a);
    }
    const at = w.when.get();
    const a = press(!at ? 'Start now' : at.later ? 'Keep it' : 'Plan it', () => w.go('/api/issue', { p: p.name, kind: w.kind, text: w.box.value, who: w.who.value, ...at }), 'btn main');
    a.disabled = !has || (at && !at.ok);
    w.acts.replaceChildren(w.who, w.when, a);
  };
  const w = writer('project ' + p.name, ['request'], last_ || firstAgent(), () => acts());
  w.when = whenPick(() => acts(), true);
  w.kinds(['request', 'bug', 'loop']);
  if (!w.who.value) w.who.value = firstAgent();
  s.append(el('h3', '', 'New card'), w);
  if (wantFile) setTimeout(() => w.box.focus({ preventScroll: true }), 60);
  wantFile = false;
  return s;
}
function notesBox(p, list) {
  const s = el('section');
  const rows = el('div', 'notes');
  const w = writer('note ' + p.name, ['note'], '', () => acts());
  const again = async () => paint((await get('cards', { p: p.name })).notes);
  const acts = () => {
    const a = press('Keep the note', () => w.go('/api/issue', { p: p.name, kind: 'note', text: w.box.value }, again));
    a.disabled = !w.box.value.trim();
    w.acts.replaceChildren(a);
  };
  const paint = list => {
    rows.replaceChildren(
      ...list.map(n => {
        const r = el('div', 'line');
        r.append(
          el('span', '', n.text),
          press('Remove', () => post('/api/drop-note', { p: p.name, id: n.id }).then(again).catch(oops), 'more'),
        );
        return r;
      }),
    );
  };
  paint(list);
  w.box.rows = list.length ? 1 : 3;
  acts();
  w.box.placeholder = 'Something every agent must know, like an address or a rule';
  w.box.setAttribute('aria-label', 'Note for every agent on this project');
  w.firstChild.remove();
  s.append(el('h3', '', 'Notes for every agent'), rows, w);
  return s;
}
// the same view on a project: the card that runs there now, or the last one, with the files of the project
let projectWork = null;
function workBox(p, rows) {
  const s = el('section', 'work-here');
  const h = el('div', 'work-h');
  const w = workHere(rows.some(t => t.status === 'running') ? 'live' : 'changes');
  s.append(h, w);
  projectWork = { p, s, h, w, rows, pick: '', sig: '' };
  return s;
}
function aimWork() {
  const o = projectWork;
  if (!o?.s.isConnected) return;
  const mine = (live?.tasks || []).filter(t => t.project === o.p.name && t.started_at);
  const on = mine.filter(t => t.status === 'running');
  const last_ = [...(mine.length ? mine : o.rows.filter(t => t.started_at))].sort((a, b) => b.started_at - a.started_at)[0];
  const list = on.length ? on : last_ ? [last_] : [];
  const t = list.find(t => t.id === o.pick) || list[0];
  const sig = JSON.stringify([t?.id, list.map(x => [x.id, x.status, x.title])]);
  if (sig !== o.sig) {
    o.sig = sig;
    o.h.replaceChildren(el('h3', '', on.length ? 'Right now' : t ? 'Last work here' : 'The work here'));
    for (const x of list) {
      const b = press('', () => (on.length > 1 && x !== t ? ((o.pick = x.id), aimWork()) : openId(x.id)), 'plain');
      b.append(body(x.assignee || 'dispatcher'), el('span', '', x.title));
      if (x !== t) b.classList.add('off');
      o.h.append(b);
    }
  }
  o.w.of(t?.id, !!t && t.status === 'running' && t.phase !== 'checking', o.p.name);
}
const RANK = { needs: 0, working: 1, queue: 2, done: 3 };
let listed = null; // the list of cards on the open project page
function cardList(p, rows, most) {
  const box_ = el('div', 'cardlist');
  const paint = rows => {
    const s = [...rows].sort((a, b) => RANK[colOf(a.status)] - RANK[colOf(b.status)]);
    box_.replaceChildren(...s.slice(0, most).map(cardRow));
    if (!rows.length) box_.append(el('p', 'quiet', 'No cards yet'));
  };
  paint(rows);
  listed = { p, box_, paint, sig: null };
  return box_;
}
const sigOf = p =>
  (live?.tasks || [])
    .filter(t => t.project === p.name)
    .map(t => t.id + t.status + t.assignee)
    .join();
function cardsMoved() {
  if (view === 'project') aimWork();
  if (dlg.open && dlg._id) dlg._again?.(live.tasks.find(t => t.id === dlg._id));
  if (view !== 'project' || !listed?.box_.isConnected) return;
  const now_ = sigOf(listed.p),
    l = listed;
  if (l.sig !== null && l.sig !== now_)
    get('cards', { p: l.p.name })
      .then(d => l.paint(d.rows))
      .catch(() => {});
  l.sig = now_;
}
