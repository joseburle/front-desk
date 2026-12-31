/* ---------- the phone app: connect one, see which are connected, remove one ---------- */
const phoneBox = $('#phone');
let phoneCode = null;
function paintPhone() {
  const P = live?.phone || { phones: [] };
  const sig = JSON.stringify([P.phones, phoneCode?.url]);
  if (phoneBox._sig === sig) return;
  phoneBox._sig = sig;
  const said = el('p', 'said');
  said.setAttribute('role', 'status');
  const go = press(P.phones.length ? 'Connect another phone' : 'Connect a phone', async () => {
    go.disabled = true;
    try {
      phoneCode = { ...(await post('/api/phone', { do: 'pair' })), had: P.phones.length };
      paintPhone();
    } catch (e) {
      said.classList.add('bad');
      setText(said, e.message);
      go.disabled = false;
    }
  }, 'btn' + (P.phones.length ? '' : ' main'));
  const rows = P.phones.map(p => {
    const r = el('div', 'line');
    r.append(el('span', '', p.name), el('small', '', `last here ${since_(p.seen)}`), press('Remove', () => post('/api/phone', { do: 'remove', id: p.id }).catch(oops), 'more'));
    return r;
  });
  const parts = [el('h2', '', 'Front Desk on your phone'), ...rows];
  if (phoneCode && P.phones.length > phoneCode.had) phoneCode = null;
  if (phoneCode) {
    const c = el('div', 'code');
    const ns = 'http://www.w3.org/2000/svg';
    const s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', `0 0 ${phoneCode.size} ${phoneCode.size}`);
    s.setAttribute('shape-rendering', 'crispEdges');
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', phoneCode.path);
    s.append(p);
    const l = el('ol');
    for (const t of ['Phone on the same Wi-Fi as this PC.', 'Point the camera at the code and open the page.', 'Install the app, go back to the page, press Connect.']) l.append(el('li', '', t));
    c.append(s, l);
    parts.push(c, el('p', 'quiet', 'The code works once, for 15 minutes.'));
  } else if (!P.phones.length) parts.push(el('p', '', 'Talk to the dispatcher, answer cards and get a notification when something needs you. It goes straight from this PC to your phone, through no other company.'));
  const foot = el('div', 'ffoot');
  foot.append(...(phoneCode ? [] : [go]), el('i', 'gap'), press('Close', () => phoneBox.close()));
  parts.push(said, foot);
  phoneBox.replaceChildren(...parts);
}
$('#phone-open').onclick = () => {
  phoneBox._sig = '';
  paintPhone();
  phoneBox.showModal();
};
phoneBox.onclick = e => e.target === phoneBox && phoneBox.close();
phoneBox.onclose = () => (phoneCode = null);
