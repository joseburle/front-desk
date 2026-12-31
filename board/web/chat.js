/* ---------- the conversation ---------- */
const
  log = $('#log'),
  box = $('#box'),
  mic = $('#mic'),
  sendB = $('#send'),
  queue_ = el('div', 'q-list'),
  ARROW = sendB.innerHTML,
  SQUARE = '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="1.500" fill="currentColor"/></svg>';
let talk = { busy: false },
  rnd = 0,
  lines = [],
  hint = '',
  since = 0,
  ear = null,
  heard = 0, // when this recording, or the writing down of it, began
  typing = false;
const post = async (path, body) => {
  const r = await fetch(path, {
    method: 'POST',
    headers: {
      'X-Front-Desk': '1',
      'Content-Type': body instanceof Blob ? 'application/octet-stream' : 'application/json',
    },
    body: body instanceof Blob ? body : JSON.stringify(body || {}),
  });
  const d = await r.json();
  if (!r.ok) throw Error(d.error);
  return d;
};
function rich(node, text) {
  // bold and code only; everything else stays plain text
  node.textContent = '';
  for (const [, b, c, t] of text
    .replace(/^#+ /gm, '')
    .replace(/^(\s*)[*-] /gm, '$1• ')
    .matchAll(/\*\*(.+?)\*\*|`([^`\n]+)`|([^*`]+|[*`])/g))
    node.append(b ? el('b', '', b) : c ? el('code', '', c) : t);
}
// A change to this window: what it is, where it stands, and one button. Redrawn whenever the list of changes moves.
function paintUpdate(e, m) {
  const u = live?.updates?.find(x => x.card === m.card);
  const state = JSON.stringify(u || null);
  if (e._state === state) return;
  e._state = state;
  e.textContent = '';
  const text = !u
    ? 'A change to this window'
    : u.busy ||
      { on: 'This window has something new', undone: 'Taken back', waiting: 'Ready, waiting for your yes' }[u.state];
  e.append(el('b', '', text), el('span', '', m.text));
  if (!u) return;
  if (u.problem) e.append(el('span', 'problem', u.problem));
  else if (u.state === 'waiting' && !u.busy)
    e.append(el('span', '', `It changes the engine (${u.files.join(', ')}), which can reach your files.`));
  const b = el('button', 'btn', { on: 'Undo', undone: 'Put it back', waiting: 'Use it' }[u.state]);
  b.type = 'button';
  b.disabled = !!u.busy;
  b.onclick = () => {
    b.disabled = true;
    post('/api/change', { card: u.card, do: u.state === 'waiting' ? 'use' : 'flip' }).catch(
      x => ((b.disabled = false), oops(x)),
    );
  };
  e.append(b);
}
const paintUpdates = () => lines.forEach(l => l?.m.who === 'update' && paintUpdate(l.e, l.m));
function lineFor(m) {
  let e;
  if (m.who === 'card') {
    e = el('div', 'm card-note ' + (m.status === 'blocked' ? 'blocked' : ''));
    const who = LOOK[m.agent.toLowerCase()]?.[0] || m.agent;
    const open = press(
      '',
      () =>
        openCard(
          cards.get(m.card) || {
            id: m.card,
            t: { id: m.card, title: m.title, status: m.status, created_at: m.at },
            el: e,
          },
        ),
      'nhead',
    );
    open.title = 'Open the card';
    const h = el('span');
    h.append(el('small', '', `${who} ${m.status === 'blocked' ? 'needs you' : 'finished'}, ${since_(m.at)}`), el('b', '', m.title));
    open.append(body(m.agent.toLowerCase()), h);
    const says = el('div', 'says', m.text || '');
    e.append(open, says);
    if (/(…|\.\.\.)$/.test(m.text || '')) e.append(wholeNote(m, says));
  } else e = el('div', 'm ' + m.who);
  if (m.who === 'update') paintUpdate(e, m);
  return { e, m, shown: 0 };
}
// a report in the chat is the beginning of what the agent wrote; this shows all of it, right there
function wholeNote(m, says) {
  let all = false;
  const b = press('Show all', async () => {
    if (all) {
      all = false;
      says.replaceChildren(m.text);
      return setText(b, 'Show all');
    }
    b.disabled = true;
    try {
      const r = await fetch('/api/card?id=' + encodeURIComponent(m.card));
      const c = await r.json();
      const near = (c.talk || []).filter(t => t.who !== 'you' && t.who !== 'checker' && t.text).sort((a, b) => Math.abs(a.at - m.at) - Math.abs(b.at - m.at))[0];
      const text = near?.text || c.result || c.ask || m.text;
      says.replaceChildren(markdown([near?.ask, text].filter(Boolean).join('\n\n'), { name: c.project || '' }, ''));
      all = true;
      setText(b, 'Show less');
    } catch {
      oops('The card could not be read. Try again');
    }
    b.disabled = false;
  }, 'more');
  return b;
}
function hearChat(d) {
  const fresh = d.round !== rnd;
  if (fresh) {
    rnd = d.round;
    for (const l of lines) l.e.remove();
    lines = [];
  }
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  d.msgs.forEach((m, i) => {
    const k = d.from + i;
    let l = lines[k];
    if (!l) {
      l = lines[k] = lineFor(m);
      log.append(l.e);
      if (!fresh && !calm())
        l.e.animate(
          [
            { transform: 'translateY(14px)', opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
          { duration: 300, easing: 'cubic-bezier(.2,1.2,.4,1)' },
        );
    }
    l.m = m;
    if (m.who === 'card' || m.who === 'update') l.shown = 1e9;
    else if (fresh || m.who !== 'dispatcher' || calm() || document.hidden) {
      l.shown = m.text.length;
      rich(l.e, m.text);
    }
  });
  queue_.replaceChildren(
    ...(d.waiting || []).map(w => {
      const e = el('div', 'm you queued', w.text);
      const x = press('Remove', () => post('/api/unsay', { id: w.id }).catch(oops), 'more');
      const s = el('span', '', 'Waits for its turn');
      s.append(x);
      e.append(s);
      return e;
    }),
  );
  queue_.hidden = !d.waiting?.length;
  log.append(queue_);
  if (d.busy && !talk.busy) since = Date.now();
  talk = d;
  const ag = agent('dispatcher');
  ag.el.classList.toggle('talk', d.busy);
  const a = $('#ask');
  a.hidden = !d.ask;
  a.textContent = '';
  if (d.ask) {
    const w = el('div');
    for (const o of d.ask.options) {
      const b = el('button', 'btn', o.name);
      b.type = 'button';
      b.onclick = () => post('/api/answer', { id: o.id }).catch(oops);
      w.append(b);
    }
    a.append(el('p', '', d.ask.text), w);
  }
  ready();
  if (near || fresh) log.scrollTop = log.scrollHeight;
  if (!typing) {
    typing = true;
    requestAnimationFrame(typeOut);
  }
  steps();
  words();
}
function typeOut() {
  // lets the words flow in evenly, however unevenly they arrive
  let more = false;
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  for (const l of lines.slice(-6))
    if (l && l.shown < l.m.text.length) {
      l.shown = Math.min(l.m.text.length, l.shown + Math.max(1, Math.ceil((l.m.text.length - l.shown) * 0.09)));
      rich(l.e, l.m.text.slice(0, l.shown));
      more = true;
    }
  if (more && near) log.scrollTop = log.scrollHeight;
  if (more) requestAnimationFrame(typeOut);
  else typing = false;
}
function steps() {
  const g = live?.gpu,
    sec = Math.round((Date.now() - since) / 1000);
  let t = hint.text ?? hint;
  const sofar = heard ? Math.round((performance.now() - heard) / 1000) : 0;
  if (ear === 'writing') t = 'Writing down what you said' + (sofar > 2 ? `, ${span(sofar)}` : '');
  else if (ear) t = heard ? `Listening, ${span(sofar)}. Pause or click the microphone to send, Esc to cancel` : 'Opening the microphone';
  else if (talk.busy) {
    t = talk.ask ? 'Waiting for your answer' : talk.step || 'Answering';
    if (t === 'Thinking' && g) {
      if (g.paused === 'heavy') t = 'A heavy job has the graphics card. This goes through when it is done';
      else if (g.switching) t = `Loading ${modelName(g.switching)}, about a minute`;
      else if (g.follows && g.small.includes(g.loaded)) t = `A larger model is about to load, ${modelName(g.loaded)} is too small for this`;
    }
    if (sec > 4 && !talk.ask) t += `, ${span(sec)}`;
  }
  const s = $('#step'),
    bad = !!hint.bad && t === hint.text;
  if (s._t === t && s._bad === bad) return;
  s._t = t;
  s._bad = bad;
  s.classList.toggle('bad', bad);
  s.replaceChildren(el('span', '', t));
  if (bad) {
    if (hint.act) s.append(press(hint.act[0], hint.act[1], 'btn'));
    const x = press('\u00d7', () => ((hint = ''), steps()), 'x');
    x.setAttribute('aria-label', 'Close this message');
    s.append(x);
  }
}
setInterval(() => {
  if (talk.busy && !document.hidden) steps();
}, 1000);
const ready = () => {
  // something written: it can always be sent, and waits for its turn. An empty box: the button stops the answer
  const stops = talk.busy && !box.value.trim();
  if (sendB._stops !== stops) sendB.innerHTML = (sendB._stops = stops) ? SQUARE : ARROW;
  sendB.setAttribute('aria-label', stops ? 'Stop' : 'Send');
  sendB.disabled = !talk.busy && !box.value.trim();
};
// something went wrong: said in full under the conversation, and on top when that cannot be seen. act: [button, what it does]
const oops = (e, act) => {
  hint = { text: e.message || String(e), act, bad: true };
  steps();
  if (document.querySelector('dialog:modal') || document.body.matches('.panel-off')) toast(hint.text, act);
};
async function tellDesk(text) {
  if (mode !== 'live') go('live');
  hint = '';
  const screen = about();
  log.scrollTop = log.scrollHeight;
  await post('/api/say', { text, screen });
}
$('#talk').onsubmit = async e => {
  e.preventDefault();
  const t = box.value.trim();
  if (!t) return talk.busy && post('/api/stop').catch(oops);
  box.value = '';
  ready();
  try {
    await tellDesk(t);
  } catch (x) {
    box.value = t;
    ready();
    oops(x);
  }
};
box.oninput = () => {
  hint = '';
  ready();
  steps();
};
box.onkeydown = e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (box.value.trim()) $('#talk').requestSubmit();
  }
};
$('#new').onclick = () =>
  post('/api/new')
    .then(() => {
      hint = '';
      steps();
    })
    .catch(oops);

/* ---------- voice: you talk, the answer is always written ---------- */
let rec = null,
  held = false;
/* Tells speech from the room. The room's level is followed all the time (Edge turns the volume up in a pause), and what is much
   softer than your voice was a moment ago counts as a pause. now in ms; true = you are talking. */
function voice() {
  let room = 0,
    peak = 0,
    was = 0;
  return (rms, now) => {
    const s = was ? Math.min(0.25, (now - was) / 1000) : 0;
    was = now;
    room = !room || rms < room ? Math.max(rms, 0.0015) : room * 1.18 ** s;
    const loud = rms > Math.max(room * 2.4 + 0.003, peak * 0.2);
    peak = loud ? Math.max(rms, peak * 0.8 ** s) : peak * 0.9 ** s;
    return loud;
  };
}
async function listen(hold) {
  if (ear) return;
  ear = 'on';
  heard = 0;
  held = hold;
  hint = '';
  mic.classList.add('on');
  steps();
  words();
  post('/api/listen').catch(() => {});
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { ...(stored('mic') ? { deviceId: { ideal: stored('mic') } } : {}), echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    ear = null;
    mic.classList.remove('on');
    words();
    const how = ['Show me how', () => openSettings('voice')];
    if (e.name !== 'NotAllowedError') return oops(e.name === 'NotReadableError' ? 'Another program is using the microphone' : 'No microphone was found', how);
    return (await micState()) === 'denied'
      ? oops('Edge blocks the microphone for this window. Only you can allow it, it takes a minute', how)
      : oops('Edge asked for the microphone and got no yes. Click it again and choose Allow');
  }
  if (ear !== 'on') {
    stream.getTracks().forEach(t => t.stop());
    return;
  }
  const ac = new AudioContext(),
    an = ac.createAnalyser(),
    buf = new Float32Array(1024),
    bits = [],
    r = new MediaRecorder(stream),
    t0 = performance.now(),
    talks = voice();
  an.fftSize = 1024;
  ac.createMediaStreamSource(stream).connect(an);
  let lv = 0,
    spoke = 0,
    quiet = t0,
    last = t0;
  rec = {
    cancel: false,
    stop(c) {
      if (r.state === 'inactive') return;
      rec.cancel = c;
      r.stop();
    },
  };
  r.ondataavailable = e => bits.push(e.data);
  r.onstop = async () => {
    const drop = rec.cancel;
    rec = null;
    stream.getTracks().forEach(t => t.stop());
    ac.close();
    mic.style.setProperty('--lv', 0);
    agent('dispatcher').perch.style.transform = '';
    mic.classList.remove('on');
    if (drop) {
      ear = null;
      hint = '';
      steps();
      words();
      return;
    }
    ear = 'writing';
    heard = performance.now();
    steps();
    words();
    try {
      const d = await post('/api/voice', new Blob(bits, { type: r.mimeType }));
      ear = null;
      if (!d.text) hint = 'I could not make out any words. Click the microphone and try again';
      else if (box.value.trim() || stored('voice') === 'read') {
        box.value = (box.value + ' ' + d.text).trim();
        ready();
        box.oninput();
        box.focus();
      } else await tellDesk(d.text);
    } catch (e) {
      oops(e);
    }
    ear = null;
    steps();
    words();
  };
  r.start();
  const look = () => {
    if (!rec) return;
    an.getFloatTimeDomainData(buf);
    let s = 0;
    for (const v of buf) s += v * v;
    const rms = Math.sqrt(s / buf.length),
      n = performance.now();
    if (talks(rms, n) && n - t0 > 120) {
      spoke += n - last;
      quiet = n;
    }
    last = n;
    lv += (Math.min(1, rms * 9) - lv) * 0.45;
    mic.style.setProperty('--lv', (1 + lv * 0.9).toFixed(3));
    agent('dispatcher').perch.style.transform = `scale(${(1 + lv * 0.35).toFixed(3)})`;
    if ((!held && ((spoke > 200 && n - quiet > 1400) || (spoke <= 200 && n - t0 > 12000))) || n - t0 > 180000) rec.stop(false);
    steps();
  };
  heard = t0;
  const clock_ = setInterval(() => (rec ? look() : clearInterval(clock_)), 40); // also runs when another window is in front
}
let down = 0;
mic.onpointerdown = e => {
  e.preventDefault();
  if (ear) {
    if (rec) rec.stop(false);
    down = 0;
    return;
  }
  down = performance.now();
  mic.setPointerCapture(e.pointerId);
  listen(true);
};
mic.onpointerup = () => {
  if (!down) return;
  const quick = performance.now() - down < 350;
  down = 0;
  if (quick || !rec) held = false;
  else rec.stop(false);
};
mic.onkeydown = e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) ear ? rec?.stop(false) : listen(false);
  }
};
const free = () =>
  (document.activeElement === document.body || document.activeElement === log) &&
  !document.querySelector('dialog:modal');
addEventListener('keydown', e => {
  if (e.key === ' ' && free()) {
    e.preventDefault();
    if (!e.repeat && !ear) {
      down = performance.now();
      listen(true);
    }
  } else if (e.key === 'Escape' && ear && ear !== 'writing') {
    if (rec) rec.stop(true);
    else {
      ear = null;
      mic.classList.remove('on');
      steps();
      words();
    }
  }
});
addEventListener('keyup', e => {
  if (e.key === ' ' && down && !mic.matches(':focus')) {
    const quick = performance.now() - down < 350;
    down = 0;
    if (quick || !rec) held = false;
    else rec.stop(false);
  }
});
