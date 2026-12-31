/* ---------- the frame: panels that fold and stretch, settings, a card of your own, what waits for you ---------- */
const root = document.documentElement;
const keep_ = (k, v) => (v === '' || v == null ? localStorage.removeItem(k) : (localStorage[k] = v));
const isOn = c => document.body.classList.contains(c);
const icon = d => {
  const s = el('span', 'icon');
  s.innerHTML = `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`; // fixed drawings from this file only
  return s;
};

/* --- a short message on top of everything --- */
const toast_ = $('#toast');
let toastT = 0;
function toast(text, act) {
  toast_.replaceChildren(el('span', '', text));
  if (act) toast_.append(press(act[0], () => (toast_.hidePopover(), act[1]())));
  if (toast_.matches(':popover-open')) toast_.hidePopover(); // again on top, also over a dialog
  toast_.showPopover();
  clearTimeout(toastT);
  toastT = setTimeout(() => toast_.matches(':popover-open') && toast_.hidePopover(), act ? 9000 : 4500);
}

/* --- fold and stretch: menu, side panel, agents, conversation --- */
const PW = 348;
const wide = () => (localStorage.rail ? localStorage.rail === 'wide' : innerWidth >= 1600);
const most_ = () => Math.max(300, Math.min(900, innerWidth - (wide() ? 172 : 60) - 420));
function shape() {
  const off = localStorage.panel === 'off';
  const big = isOn('chat-big');
  document.body.classList.toggle('rail-wide', wide());
  document.body.classList.toggle('panel-off', off);
  document.body.classList.toggle('crew-off', localStorage.crew === 'off');
  document.body.classList.toggle('chat-off', localStorage.chat === 'off');
  root.style.setProperty('--panel', off ? '60px' : `${big ? Math.max(most_(), 560) : clamp(+localStorage.width || PW, 260, most_())}px`);
  const say = (b, open, what) => {
    b.setAttribute('aria-expanded', open);
    b.setAttribute('aria-label', (b.title = `${open ? 'Fold' : 'Open'} ${what}`));
  };
  say($('#rail-fold'), wide(), 'the menu');
  setText($('#rail-fold span'), 'Fold the menu');
  say($('#panel-fold'), !off, 'this panel (Ctrl B)');
  say($('.fold-h'), localStorage.crew !== 'off', 'the list of agents');
  say($('.ico[data-fold=chat]'), localStorage.chat !== 'off', 'the conversation');
  $('#chat-big').setAttribute('aria-pressed', big);
  $('#chat-big').title = big ? 'Normal width' : 'Larger chat';
  for (const a of document.querySelectorAll('#nav > a, #phone-open')) a.title = wide() ? '' : a.lastElementChild.textContent;
  $('#grip').setAttribute('aria-valuenow', parseInt(root.style.getPropertyValue('--panel')));
  measure();
  if (view === 'map') wires(vMap.querySelector('.mp-crew') || el('i'));
}
const flip = (k, v = 'off') => (keep_(k, localStorage[k] === v ? '' : v), shape());
$('#rail-fold').onclick = () => (keep_('rail', wide() ? 'thin' : 'wide'), shape());
$('#panel-fold').onclick = () => (document.body.classList.remove('chat-big'), flip('panel'));
for (const b of document.querySelectorAll('[data-fold]')) b.onclick = () => flip(b.dataset.fold);
$('#chat-big').onclick = () => {
  if (localStorage.chat === 'off') keep_('chat', '');
  document.body.classList.toggle('chat-big');
  shape();
  log.scrollTop = log.scrollHeight;
};
const grip_ = $('#grip');
grip_.onpointerdown = e => {
  if (localStorage.panel === 'off') return flip('panel');
  e.preventDefault();
  grip_.setPointerCapture(e.pointerId);
  document.body.classList.remove('chat-big');
  document.body.classList.add('sizing');
  const from = parseInt(getComputedStyle(root).getPropertyValue('--panel')) - e.clientX;
  grip_.onpointermove = m => {
    const w = from + m.clientX;
    if (w < 170) return;
    keep_('width', Math.round(clamp(w, 260, most_())));
    shape();
  };
};
grip_.onpointerup = grip_.onpointercancel = () => {
  grip_.onpointermove = null;
  document.body.classList.remove('sizing');
};
grip_.ondblclick = () => (keep_('width', ''), document.body.classList.remove('chat-big'), shape());
grip_.onkeydown = e => {
  const d = { ArrowLeft: -24, ArrowRight: 24 }[e.key];
  if (!d) return;
  e.preventDefault();
  keep_('width', clamp((+localStorage.width || PW) + d, 260, most_()));
  shape();
};
addEventListener('resize', shape);

/* --- sections of a page fold at their title; the choice is kept --- */
function foldable(root_, key, n) {
  const h = n.querySelector(':scope > h3');
  if (!h) return;
  const id = 's-' + root_.id + key;
  const paint = () => {
    n.classList.toggle('shut', folded.has(id));
    h.setAttribute('aria-expanded', !folded.has(id));
  };
  h.setAttribute('role', 'button');
  h.tabIndex = 0;
  const go_ = () => {
    folded.has(id) ? folded.delete(id) : folded.add(id);
    localStorage.folded = [...folded].join(' ');
    paint();
    reseat();
  };
  h.onclick = go_;
  h.onkeydown = e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), e.stopPropagation(), go_());
  paint();
}
function foldButton(id, name, after) {
  const b = el('button', 'colfold');
  b.type = 'button';
  b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M14 8l-4 4l4 4"/></svg>';
  b.dataset.id = id;
  b.dataset.name = name;
  b.onclick = () => {
    folded.has(id) ? folded.delete(id) : folded.add(id);
    localStorage.folded = [...folded].join(' ');
    after();
  };
  return b;
}
// the columns of a factory
function foldLanes(lanes_) {
  const w = [];
  for (const c of lanes_.children) {
    const b = c.querySelector('.colfold'),
      f = folded.has(b.dataset.id);
    c.classList.toggle('folded', f);
    b.setAttribute('aria-expanded', !f);
    b.setAttribute('aria-label', (b.title = `${f ? 'Open' : 'Fold'} ${b.dataset.name}`));
    w.push(f ? '46px' : 'minmax(0, 1fr)');
  }
  const t = w.join(' ');
  if (lanes_.style.gridTemplateColumns !== t) lanes_.style.gridTemplateColumns = t;
}
function sideButton() {
  const b = press('', () => {
    folded.has('f-side') ? folded.delete('f-side') : folded.add('f-side');
    localStorage.folded = [...folded].join(' ');
    paint();
  }, 'ico');
  const paint = () => {
    const f = folded.has('f-side');
    vFactory.classList.toggle('side-off', f);
    b.setAttribute('aria-expanded', !f);
    b.setAttribute('aria-label', (b.title = f ? 'Show goal and rules' : 'Hide goal and rules'));
  };
  b.append(icon('M4 5h16v14H4zM9.500 5v14'));
  paint();
  return b;
}
$('#cols-open').onclick = () => {
  for (const [k] of COLS) folded.delete(k);
  localStorage.folded = [...folded].join(' ');
  measure(true);
  paintShell();
};

/* --- what stands in the bars --- */
const waits_ = $('#waits');
function paintShell() {
  if (!live) return;
  const T = live.tasks,
    needs = T.filter(t => colOf(t.status) === 'needs'),
    run = T.filter(t => t.status === 'running').length;
  const w = $('#wait-open');
  w.classList.toggle('hot', !!needs.length);
  setText(w.lastElementChild, needs.length ? `${needs.length} wait${needs.length > 1 ? '' : 's'} for you` : 'Nothing waits for you');
  const sig = JSON.stringify(needs.map(t => [t.id, t.ask, t.title]));
  if (waits_._sig !== sig) {
    waits_._sig = sig;
    waits_.replaceChildren(
      ...(needs.length
        ? needs.map(t => {
            const b = press('', () => (waits_.hidePopover(), openId(t.id)), 'askrow');
            const x = el('span');
            x.append(el('b', '', (t.ask || 'It stopped. Open it to see why').replace(/`/g, '')), el('small', '', [t.project, t.title].filter(Boolean).join(', ')));
            b.append(body(t.assignee || 'dispatcher'), x, el('em', '', 'Answer'));
            return b;
          })
        : [el('p', 'quiet', 'Nothing waits for you. Cards that need an answer show up here.')]),
    );
  }
  setText($('#crew-n'), run ? `${run} working` : 'none working');
  setText($('#bsum'), mode === 'live' ? `${T.length} card${T.length === 1 ? '' : 's'}, ${T.filter(t => colOf(t.status) === 'done').length} done` : '');
  $('#cols-open').hidden = !COLS.some(([k]) => folded.has(k));
  setText($('#f-access'), live.full ? 'Agents have full access' : 'Agents have limited access');
  const g = live.gpu;
  setText($('#f-model'), !g ? 'No model switcher' : g.paused ? 'Graphics card reserved for a heavy job' : g.switching ? 'Loading a local model' : g.loaded ? `Loaded: ${modelName(g.loaded)}` : 'No local model loaded');
  if (settings_.open) paintSettings();
}
$('#f-access').onclick = () => openSettings('agents');
$('#f-model').onclick = () => openSettings('agents');
es.addEventListener('message', paintShell);
new MutationObserver(paintShell).observe($('#cols'), { attributes: true, attributeFilter: ['class'], subtree: true });

/* --- a card of your own, without the dispatcher --- */
const make = $('#make');
const FORM = {
  request: ['What should change or be added?', 'Add card'],
  bug: ['What goes wrong, where, and how to see it', 'Add bug'],
  loop: ['The goal it keeps working on. For example: study the market, plan new features and open a card for each', 'Start the loop'],
};
function makeCard(name) {
  if (!live || !projects.length) return toast('The projects are still loading. Try again in a moment');
  const d = JSON.parse(drafts.make || '{}');
  let kind = FORM[d.kind] ? d.kind : 'request';
  const field = (label, ...input) => {
    const l = el(input[0].matches('span') ? 'div' : 'label', 'frule');
    l.append(el('span', '', label), ...input);
    return l;
  };
  const area = (rows, v, hint_ = '') => {
    const t = el('textarea');
    t.rows = rows;
    t.value = v || '';
    t.placeholder = hint_;
    return t;
  };
  const used = [...projects].sort((a, b) => b.used - a.used);
  const last_ = [...live.tasks].sort((a, b) => b.created_at - a.created_at).find(t => projectNamed(t.project))?.project;
  const proj = choose('Project', used.map(p => [p.name, p.name]), [name, view === 'project' && current?.name, d.project, last_].find(n => n && projectNamed(n)) || used[0].name);
  const who = choose('Agent', freeAgents(), '');
  who.value = d.who || firstAgent();
  if (!who.value) who.selectedIndex = 0;
  const title = el('input');
  title.type = 'text';
  title.maxLength = 80;
  title.value = d.title || '';
  const text = area(6, d.text),
    goal = area(2, d.goal, 'Optional'),
    when = whenPick(() => paint?.(), true),
    loop = loopPick(() => paint?.(), `${d.title || ''}\n${d.text || ''}`);
  const kinds = el('div', 'kinds');
  kinds.setAttribute('role', 'group');
  kinds.setAttribute('aria-label', 'What it is');
  const said = el('p', 'said');
  said.setAttribute('role', 'status');
  const whens = field('Start', when),
    loops_ = field('How long', loop);
  loops_.append(el('p', 'quiet', 'After every round the card goes back to the waiting queue. A round can put its own cards on the board, and the next one starts when those are finished.'));
  const add = press('Add card', async () => {
    add.disabled = true;
    said.classList.remove('bad');
    setText(said, 'Adding');
    const at_ = when.get();
    try {
      await post('/api/issue', {
        p: proj.value,
        kind,
        who: who.value,
        text: [title.value.trim(), text.value.trim(), goal.value.trim() && 'Done when:\n' + goal.value.trim()].filter(Boolean).join('\n\n'),
        ...(kind === 'loop' ? { loop: loop.get() } : at_ || {}),
      });
      delete drafts.make;
      sessionStorage.drafts = JSON.stringify(drafts);
      make.close();
      toast(kind === 'loop' ? 'The loop is on its way to the board' : at_?.later ? 'Kept for later, under Waiting' : at_ ? 'Planned' : 'Added. It starts when its agent is free', view === 'board' ? null : ['Show the board', () => (location.hash = '#board')]);
    } catch (e) {
      said.classList.add('bad');
      setText(said, e.message);
    }
    paint();
  }, 'btn main');
  var paint = () => {
    if (!add) return;
    kinds.replaceChildren(
      ...[['request', 'Request'], ['bug', 'Bug'], ['loop', 'Loop']].map(([k, n]) => {
        const b = press(n, () => ((kind = k), save(), title.focus()), '');
        b.setAttribute('aria-pressed', k === kind);
        return b;
      }),
    );
    text.placeholder = FORM[kind][0];
    whens.hidden = kind === 'loop';
    loops_.hidden = kind !== 'loop';
    const at_ = when.get();
    add.disabled = !title.value.trim() || (kind === 'loop' ? !loop.ok() : at_ && !at_.ok);
    setText(add, kind !== 'loop' && at_ ? (at_.later ? 'Keep it' : 'Plan it') : FORM[kind][1]);
  };
  const save = () => {
    drafts.make = JSON.stringify({ kind, project: proj.value, who: who.value, title: title.value, text: text.value, goal: goal.value });
    sessionStorage.drafts = JSON.stringify(drafts);
    paint();
  };
  title.oninput = text.oninput = goal.oninput = who.onchange = proj.onchange = save;
  const pair = el('div', 'fpair'),
    foot = el('div', 'ffoot'),
    b = el('div', 'fbox');
  pair.append(field('Project', proj), field('Agent', who));
  foot.append(el('small', 'quiet', 'Ctrl Enter adds it'), el('i', 'gap'), press('Close', () => make.close()), add);
  b.append(el('h2', '', 'New card'), kinds, pair, field('Title', title), field('Description', text), field('Done when', goal), whens, loops_, said, foot);
  b.onkeydown = e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || e.target === title)) {
      e.preventDefault();
      add.click();
    }
  };
  make.replaceChildren(b);
  paint();
  if (!make.open) make.showModal();
  title.focus();
}
make.onclick = e => e.target === make && make.close();
for (const b of document.querySelectorAll('[data-new]')) b.onclick = () => makeCard();

/* --- settings --- */
const settings_ = $('#settings');
let tab_ = 'look';
const TABS = [
  ['look', 'Look', 'M12 4a8 8 0 1 0 0 16zM12 4a8 8 0 0 1 0 16'],
  ['voice', 'Voice', 'M12 4a2.500 2.500 0 0 1 2.500 2.500v5a2.500 2.500 0 0 1-5 0v-5A2.500 2.500 0 0 1 12 4zM6.500 11.500a5.500 5.500 0 0 0 11 0M12 17v3'],
  ['agents', 'Agents', 'M6 9h12v9H6zM12 9V5M9.500 13v1M14.500 13v1'],
  ['work', 'Work and night', 'M19 14.500A7.500 7.500 0 1 1 10 5a6 6 0 0 0 9 9.500z'],
  ['phone', 'Phone', 'M7 3h10v18H7zM11 18h2'],
  ['keys', 'Keyboard', 'M3 7h18v10H3zM7 14h10M7 10.500h.01M12 10.500h.01M17 10.500h.01'],
];
function openSettings(t) {
  if (t) tab_ = t;
  settings_._sig = '';
  paintSettings();
  if (!settings_.open) settings_.showModal();
}
settings_.onclick = e => e.target === settings_ && settings_.close();
settings_.onclose = () => testMic(false);
$('#settings-open').onclick = () => openSettings();

const row_ = (title, text, ...right) => {
  const r = el('div', 'set'),
    l = el('div');
  l.append(el('b', '', title));
  if (text) l.append(el('small', '', text));
  r.append(l, ...right);
  return r;
};
const pickOne = (label, rows, value, go_) => {
  const g = el('div', 'seg');
  g.setAttribute('role', 'group');
  g.setAttribute('aria-label', label);
  for (const [v, t] of rows) {
    const b = press(t, () => {
      go_(v);
      for (const x of g.children) x.setAttribute('aria-pressed', x === b);
    }, '');
    b.setAttribute('aria-pressed', v === value);
    g.append(b);
  }
  return g;
};
const toggle = (label, on_, go_) => {
  const b = press('', () => (b.setAttribute('aria-checked', b.getAttribute('aria-checked') !== 'true'), go_(b.getAttribute('aria-checked') === 'true')), 'switch');
  b.setAttribute('role', 'switch');
  b.setAttribute('aria-checked', !!on_);
  b.setAttribute('aria-label', label);
  b.append(el('i'));
  return b;
};
const PAGES = {
  look: () => [
    row_('Colours', 'System follows Windows', pickOne('Colours', [['', 'System'], ['light', 'Light'], ['dark', 'Dark']], stored('theme'), v => (keep_('theme', v), (root.style.colorScheme = v)))),
    row_('Moving agents', 'Off: cards and agents jump to their place without flying', toggle('Moving agents', !calm(), on_ => keep_('motion', on_ ? '' : 'off'))),
    row_('First page', 'What you see when the window opens', pickOne('First page', [['', 'Map'], ['board', 'Board'], ['projects', 'Projects']], stored('first'), v => keep_('first', v))),
    row_('Size of everything', 'Ctrl and + makes it larger, Ctrl and - smaller, Ctrl and 0 normal again'),
    row_('Panels and columns', 'Opens everything you folded and brings back the normal widths', press('Reset', () => {
      for (const k of ['rail', 'panel', 'crew', 'chat', 'width', 'folded']) keep_(k, '');
      folded.clear();
      document.body.classList.remove('chat-big');
      shape();
      for (const k of [vMap, vFactory]) for (const n of k.querySelectorAll('.shut')) n.classList.remove('shut');
      vFactory.classList.remove('side-off');
      for (const l of vFactory.querySelectorAll('.lanes')) foldLanes(l);
      paintShell();
    })),
  ],
  voice: () => {
    const state_ = el('div', 'micstate'),
      sel = choose('Microphone', [['', 'The one Windows uses']], ''),
      bar_ = el('div', 'level');
    bar_.append(el('i'));
    const test = press('Test it', () => testMic(!testing, bar_, test));
    micState().then(async s => {
      state_.replaceChildren(...micWords(s));
      state_.classList.toggle('bad', s === 'denied');
      if (s !== 'granted') return;
      for (const d of await navigator.mediaDevices.enumerateDevices())
        if (d.kind === 'audioinput' && !['default', 'communications'].includes(d.deviceId)) {
          const o = el('option', '', d.label || 'Microphone');
          o.value = d.deviceId;
          sel.append(o);
        }
      sel.value = stored('mic');
      if (!sel.value) sel.value = '';
    });
    sel.onchange = () => keep_('mic', sel.value);
    return [
      state_,
      row_('Microphone', 'The names show up once Edge allows it', sel),
      row_('Test', 'Talk: the bar should move. Nothing is recorded', bar_, test),
      row_('After you stop talking', 'Read first puts your words in the box, so you can correct them', pickOne('After you stop talking', [['', 'Send at once'], ['read', 'Read first']], stored('voice'), v => keep_('voice', v))),
      row_('How to talk', 'Click the microphone and talk, or hold it down. Holding the space bar works too. Esc cancels'),
      row_('Spoken answers', 'Off. The dispatcher always answers in writing'),
    ];
  },
  agents: () => {
    const box_ = el('div');
    box_.id = 'access';
    const list = live.agents
      .filter(a => a.id !== 'dispatcher')
      .map(a => {
        const t = toggle(nameOf(a.id), !a.off, on_ => post('/api/agent', { id: a.id, on: on_ }).then(() => toast(on_ ? `${nameOf(a.id)} is on` : `${nameOf(a.id)} gets no new cards. What it does now goes on`)).catch(e => (toast(e.message), (settings_._sig = ''), paintSettings())));
        const signIn = a.off && OFF(a.why) !== 'Switched off';
        if (signIn) t.disabled = true;
        const r = row_(nameOf(a.id), a.off ? (signIn ? a.why : 'Switched off, gets no cards') : a.why || a.about || DOES[a.id] || 'Ready', t);
        r.prepend(body(a.id));
        r.classList.add('who');
        return r;
      });
    setTimeout(() => box_.isConnected && paintAccess());
    return [el('h4', '', 'What they may do on this PC'), box_, el('h4', '', 'Who gets cards'), ...list];
  },
  work: () => {
    const a = el('input'),
      b = el('input');
    const save = () => post('/api/plan', { start: a.value, end: b.value }).catch(e => toast(e.message));
    for (const [i, v, l] of [[a, live.plans.night.start, 'Night shift starts at'], [b, live.plans.night.end, 'Night shift ends at']]) {
      i.type = 'time';
      i.value = v;
      i.setAttribute('aria-label', l);
      i.onchange = save;
    }
    const hours = el('span', 'hours');
    hours.append(a, 'to', b);
    return [
      row_('Start new cards', 'Off: running cards finish, and nothing new begins until you switch it on. Plans and loops wait too', toggle('Start new cards', !live.paused, on_ => post('/api/pause', { on: !on_ }).catch(e => toast(e.message)))),
      row_('Night shift', 'When cards you plan for tonight may run. The PC has to stay on', hours),
      row_('Connection', live.hermes === false ? 'Hermes is closed, so no cards will start. Open Hermes' : 'Hermes is open, cards can start'),
    ];
  },
  phone: () => {
    const n = live.phone?.phones || [];
    return [row_('Front Desk on your phone', n.length ? n.map(p => `${p.name}, last here ${since_(p.seen)}`).join('. ') : 'Not connected yet', press(n.length ? 'Manage' : 'Connect a phone', () => (settings_.close(), $('#phone-open').click())))];
  },
  keys: () =>
    [['New card', 'N'], ['Search', 'Ctrl K'], ['Settings', 'Ctrl ,'], ['Fold the agents and chat', 'Ctrl B'], ['Talk to the dispatcher', 'Hold Space'], ['Map, Board, Projects', 'Alt 1, Alt 2, Alt 3'], ['Send what you wrote on a card', 'Ctrl Enter'], ['Close what is open', 'Esc']].map(([t, k]) => row_(t, '', el('kbd', '', k))),
};
function paintSettings() {
  if (!live) return;
  const sig = JSON.stringify([tab_, live.full, live.paused, live.plans.night, live.hermes, live.phone, live.agents]);
  if (settings_._sig === sig || testing) return;
  settings_._sig = sig;
  const nav = el('nav'),
    page = el('div', 'page_');
  nav.append(el('h2', '', 'Settings'));
  for (const [k, n, d] of TABS) {
    const b = press('', () => (testMic(false), openSettings(k)), '');
    b.append(icon(d), el('span', '', n));
    b.setAttribute('aria-current', k === tab_ ? 'page' : 'false');
    nav.append(b);
  }
  const x = press('Close', () => settings_.close());
  const top_ = el('div', 'stop_');
  top_.append(el('h2', '', TABS.find(t => t[0] === tab_)[1]), x);
  page.append(top_, ...PAGES[tab_]());
  settings_.replaceChildren(nav, page);
}

/* --- the microphone: is it allowed, how to allow it, does it hear you --- */
async function micState() {
  try {
    const p = await navigator.permissions.query({ name: 'microphone' });
    p.onchange = () => {
      if (p.state === 'granted') {
        hint = '';
        steps();
        toast('The microphone works now');
      }
      settings_._sig = '';
      if (settings_.open) paintSettings();
    };
    return p.state;
  } catch {
    return 'prompt';
  }
}
const micPage = () => 'edge://settings/content/siteDetails?site=' + encodeURIComponent(location.origin);
function micWords(s) {
  if (s === 'granted') return [el('b', '', 'The microphone is allowed')];
  if (s !== 'denied') return [el('b', '', 'Edge has not asked yet'), el('p', '', 'Press Test it and choose Allow when Edge asks.')];
  const ol = el('ol'),
    li = (...k) => {
      const l = el('li');
      l.append(...k);
      ol.append(l);
    };
  const copy = press('Copy the address', async () => {
    await navigator.clipboard.writeText(micPage());
    setText(copy, 'Copied');
    setTimeout(() => setText(copy, 'Copy the address'), 2500);
  }, 'btn main');
  li('Copy the address of the setting. ', copy);
  li('Open a normal Edge window, paste it in the address bar at the top and press Enter.');
  li('Next to Microphone, change Block to Allow. This page notices it by itself.');
  return [el('b', '', 'Edge blocks the microphone for this window'), el('p', '', 'Edge remembers a No from earlier and does not ask again. Edge lets only you change that:'), ol];
}
let testing = null;
async function testMic(on_, bar_, b) {
  if (!on_) {
    testing?.();
    return;
  }
  let st;
  try {
    st = await navigator.mediaDevices.getUserMedia({ audio: stored('mic') ? { deviceId: { ideal: stored('mic') } } : true });
  } catch {
    settings_._sig = '';
    return paintSettings();
  }
  const ac = new AudioContext(),
    an = ac.createAnalyser(),
    buf = new Float32Array(1024);
  an.fftSize = 1024;
  ac.createMediaStreamSource(st).connect(an);
  setText(b, 'Stop');
  let go_ = true;
  testing = () => {
    go_ = false;
    testing = null;
    st.getTracks().forEach(t => t.stop());
    ac.close();
    bar_.firstChild.style.transform = 'scaleX(0)';
    setText(b, 'Test it');
  };
  setTimeout(() => go_ && testing?.(), 20000);
  const look__ = () => {
    if (!go_) return;
    an.getFloatTimeDomainData(buf);
    bar_.firstChild.style.transform = `scaleX(${Math.min(1, Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length) * 9).toFixed(3)})`;
    requestAnimationFrame(look__);
  };
  look__();
}

// speech recognition takes a while to start, so it starts with the window when the microphone is allowed
micState().then(s => s === 'granted' && post('/api/listen').catch(() => {}));

/* --- keys --- */
addEventListener('keydown', e => {
  const c = e.ctrlKey || e.metaKey;
  if (c && e.key === ',') (e.preventDefault(), openSettings());
  else if (c && !e.shiftKey && e.key.toLowerCase() === 'b') (e.preventDefault(), $('#panel-fold').click());
  else if (e.altKey && '123'.includes(e.key)) (e.preventDefault(), (location.hash = ['#map', '#board', '#projects'][e.key - 1]));
  else if (e.key.toLowerCase() === 'n' && !c && !e.altKey && !document.querySelector('dialog:modal') && !document.activeElement?.closest('input, textarea, select, [contenteditable]')) (e.preventDefault(), makeCard());
});

if (!location.hash && stored('first')) location.hash = '#' + stored('first');
shape();
