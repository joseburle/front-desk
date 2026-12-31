// Opens a changed Front Desk window in an invisible browser and uses it like a person would. Prints what is wrong and ends
// with 1, or ends with 0. Called by update.py:  node check.mjs <port> <temp folder> <folder for pictures>
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [port, tmp, pics] = process.argv.slice(2);
const zz = ms => new Promise(r => setTimeout(r, ms));
const dir = join(tmp, 'edge');
const browser = ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']
  .flatMap(p => ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA'].map(v => join(process.env[v] || 'C:/', p)))
  .find(existsSync);
if (!browser) {
  console.log('Edge or Chrome was not found, and without one the window cannot be checked');
  process.exit(1);
}
const edge = spawn(browser, ['--headless=new', '--no-first-run', '--user-data-dir=' + dir, '--remote-debugging-port=0', '--window-size=1440,900', 'about:blank'], { stdio: 'ignore' });
const wrong = [];
const bad = t => wrong.includes(t) || wrong.push(t);
const quit = () => {
  spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  if (wrong.length) console.log(wrong.slice(0, 8).join('\n'));
  process.exit(wrong.length ? 1 : 0);
};
setTimeout(() => (bad('the window hung during the check'), quit()), 100000);
try {
  let at;
  for (let i = 0; i < 75 && !at; i++) {
    await zz(200);
    try {
      at = readFileSync(join(dir, 'DevToolsActivePort'), 'utf8').split('\n')[0];
    } catch {}
  }
  const page = (await (await fetch(`http://127.0.0.1:${at}/json`)).json()).find(t => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => (ws.onopen = r));
  let n = 0;
  const wait = {};
  const cdp = (method, params = {}) => new Promise(r => ((wait[++n] = r), ws.send(JSON.stringify({ id: n, method, params }))));
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id) wait[d.id]?.(d.result);
    if (d.method === 'Runtime.exceptionThrown') bad('error in the page: ' + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text).slice(0, 400));
    if (d.method === 'Runtime.consoleAPICalled' && d.params.type === 'error') bad('error in the page: ' + d.params.args.map(a => a.value ?? a.description).join(' ').slice(0, 400));
    if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error' && d.params.entry.source === 'security') bad('blocked by the page rules: ' + d.params.entry.text.slice(0, 300));
  };
  const ev = async e => {
    const r = await cdp('Runtime.evaluate', { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true });
    if (r?.exceptionDetails) throw Error(r.exceptionDetails.exception?.description?.slice(0, 300) || 'script error');
    return r?.result?.value;
  };
  const until = async (e, what, ms = 8000) => {
    for (const end = Date.now() + ms; Date.now() < end; await zz(120)) if (await ev(`return !!(${e})`)) return true;
    bad(what);
  };
  const shot = async name => writeFileSync(join(pics, `check-${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  // in view, big enough, and not covered by something else
  const reach = async (sel, what) => {
    if (!(await ev(`const e=document.querySelector('${sel}');if(!e)return false;const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(r.width<20||r.height<20||r.left<0||r.top<0||r.right>innerWidth+1||r.bottom>innerHeight+1)return false;const h=document.elementFromPoint(x,y);return !!h&&(e===h||e.contains(h))`))) bad(`${what} cannot be seen or clicked`);
  };
  const frame = async when => {
    for (const [s, w] of [['#box', 'the message box'], ['#send', 'the send button'], ['#mic', 'the microphone button'], ['#nav a[data-v=map]', 'the Map link'], ['#nav a[data-v=board]', 'the Board link'], ['#nav a[data-v=projects]', 'the Projects link'], ['#find-open', 'the search button'], ['#new', 'the New chat button'], ['#log', 'the conversation']]) await reach(s, `${w} (${when})`);
  };
  await cdp('Runtime.enable');
  await cdp('Log.enable');
  await cdp('Page.enable');
  await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/#board` });
  await until(`window.board && board.agents.size > 4 && document.querySelectorAll('#cols .col').length === 5`, 'the board does not load', 15000);
  await zz(700);
  await frame('board');
  await shot('board');
  await ev(`const b=document.querySelector('#box');b.focus();b.value='check';b.dispatchEvent(new Event('input',{bubbles:true}))`);
  await until(`!document.querySelector('#send').disabled`, 'typing does not switch the send button on');
  await ev(`document.querySelector('#send').click()`);
  await until(`document.querySelector('#box').value === ''`, 'a message cannot be sent');
  if (await ev(`return board.cards.size > 0`)) {
    await ev(`openCard([...board.cards.values()][0])`);
    if (await until(`document.querySelector('#dlg').open && document.querySelector('#dlg .writer textarea')`, 'a card does not open, or has no box to add something')) {
      await zz(500);
      await reach('#dlg .writer textarea', 'the box on a card');
      await reach('#dlg .top .btn', 'the Close button of a card');
      await shot('card');
    }
    await ev(`document.querySelector('#dlg').close()`);
  }
  await ev(`document.querySelector('#modes [data-m=demo]').click()`);
  await until(`board.cards.size > 4`, 'the demo shows no cards');
  const moved = await ev(`const p=()=>[...board.agents.values()].map(a=>a.x+','+a.y).join();let last=p(),n=0,f=0;const t=performance.now();while(performance.now()-t<4000){await new Promise(requestAnimationFrame);f++;const q=p();if(q!==last)n++;last=q}return {n,f}`);
  if (moved.n < 20) bad('the agents do not fly in the demo');
  if (moved.f < 80) bad(`the window became slow: ${Math.round(moved.f / 4)} pictures a second`);
  await shot('demo');
  await ev(`document.querySelector('#modes [data-m=live]').click()`);
  await zz(400);
  await ev(`location.hash='#projects'`);
  if (await until(`document.querySelectorAll('#v-projects .tile').length`, 'the projects page is empty', 12000)) {
    await zz(700);
    await frame('projects');
    await shot('projects');
    await ev(`[...document.querySelectorAll('#v-projects .tile')].find(t=>t.querySelector('img')||1).click()`);
    await until(`document.querySelector('#v-project.on .page .two')`, 'a project does not open', 15000);
    await zz(900);
    await frame('project');
    await shot('project');
    await ev(`document.querySelector('#v-project .tabs [data-t=files]').click()`);
    await until(`document.querySelector('#v-project .list .line')`, 'the files of a project do not show');
    await zz(500);
    await shot('files');
    await ev(`document.querySelector('#v-project .tabs [data-t=shots]').click()`);
    await until(`document.querySelector('#v-project .pick')`, 'the screenshots page does not open');
  }
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'k', code: 'KeyK', windowsVirtualKeyCode: 75, modifiers: 2 });
  if (await until(`document.querySelector('#finder').open`, 'Ctrl+K does not open the search')) {
    await until(`document.querySelectorAll('#hits .hit').length`, 'the search shows nothing');
    await ev(`document.querySelector('#finder').close()`);
  }
  await ev(`location.hash='#board'`);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1000, height: 700, deviceScaleFactor: 1, mobile: false });
  await zz(700);
  await frame('small window');
  if (await ev(`return document.documentElement.scrollWidth>innerWidth+1`)) bad('the window scrolls sideways when it is small');
} catch (e) {
  bad('the check could not finish: ' + e.message);
}
quit();
