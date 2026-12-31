# The Front Desk window

One window from which the user runs all their AI projects: a board where agents fly to cards, a chat with the dispatcher
(typed or spoken), and all projects with their files and pictures. The user asks for changes to it in that chat, and you
build them. The result goes live in front of the user minutes later, without anyone reading it first. So: small, finished,
and nothing that worked before may stop working.

## Where things are
| file | what |
|---|---|
| `web/extras.js` | **new features go here**, one block per feature with a comment on top. Loads last and can use everything below |
| `web/style.css` | all looks. Colours are variables at the top (`--ink --grey --bg --pane --field --card --line`, and `--hot` your turn, `--ok` good, `--moon` planned); light and dark both work |
| `web/shell.css`, `web/shell.js` | the frame: folding and stretching panels and columns, settings (`PAGES`, `TABS`), the New card form (`makeCard`), what waits for the user, `toast(text, [button, fn])`, keys. Its CSS comes after `style.css` and wins |
| `web/index.html` | the frame: top bar (search, New card, what waits), menu on the left, side panel (agents, chat), the views in `#stage`, the line at the bottom, dialogs |
| `web/map.js` | the map (first page), night shift, factories: tiles, page, and the dialog that starts one |
| `web/board.js` | cards, agents, flights, live/replay/demo |
| `web/chat.js` | conversation, voice |
| `web/projects.js` | project tiles, project page, pictures, files |
| `web/cards.js` | one card (stop, bug, request, note, run again), the same box on a project, project notes |
| `web/work.js`, `web/work.css`, `work.py` | what an agent does (Live, Changes, Files), on a card, a project and in the phone app |
| `web/phone.js` | the dialog that connects a phone. The phone app itself is `../phone/` with `../phone.py`; it uses copies of `board.js`, `style.css` and `work.*`, so keep those free of other files' names where they are now |
| `web/app.js` | moving between views (`route`, `VIEWS`), search (`COMMANDS`), the live connection |
| `../cards.py`, `../plans.py`, `../loops.py`, `../proof.py` (outside this folder, not yours to change) | what those buttons do; jobs with a time and factories; cards that loop; the checker |
| `outbox.py` | what the user put down and is still on its way: buttons only write it here and return at once. Never let a form wait for Hermes (3 s per card) or the local model |
| `server.py`, `projects.py`, `chat.py`, `tools.py`, `ears.py` | the engine (Python standard library and Pillow) |

A change in `web/` goes live by itself after a check. A change to the engine needs the user's click first, so touch it only
when the page cannot do it alone.

## Useful from `extras.js`
- `live`: the newest state `{tasks, agents, gpu, paused, updates, plans, stats}`; `cards`, `agents` (Maps); `projects` (array); `view`
  (`map`, `factory`, `board`, `projects`, `project`); `current` (the open project)
- `el(tag, class, text)`, `press(text, fn)`, `link(class, href, ...children)`, `$(selector)`, `picture(project, path, width)`,
  `since_(time)`, `weight(bytes)`
- `get('changes', {p})`, `get('folder', {p, f})`, `get('text', {p, f})`, `get('pictures', {p})`, `get('cards', {p})`
- `showIt({what, project, path})`, `linkTo(project, tab, path)`, `openCard(card)`, `openId(id)`, `COMMANDS.push([name, fn])` (adds it to Ctrl+K)
- `blob(id)` (the picture of an agent), `part(root, key, sig, build)` (redraws one part of a page only when `sig` changed; a part with an `h3` can be folded by itself), `whenPick(changed)`
- a picture an agent left as proof: `/proof?f=<card>/<round>/<file>`; a task has `phase` (`checking`), `doing`, `proof`, `shown`
- new data: `es.addEventListener('message', ...)`; to remember a setting: `localStorage`; a new setting for the user: a `row_(title, text, control)` in `PAGES`

## Rules
- Plain JavaScript and CSS. No libraries, no build step, nothing loaded from the internet (the page blocks it).
- All scripts share one scope: a new top-level name must not exist in another file. Search before you add one.
- Fluid: animate only `transform` and `opacity`, never layout. Nothing may run while nothing happens: no endless animation,
  no timer faster than once a second, and none while `document.hidden`. Respect `calm()`.
- Text from cards, files and chats goes in with `textContent` or `el()`, never `innerHTML`.
- Keep the look: near-black or paper background, panes with a thin line and round corners, Segoe UI small and calm, grey for
  what is less important. Colour only means something: orange = the user's turn, green = works or proved, violet = planned.
  No emoji, no uppercase labels, no made-up numbers.
- Words on the screen are plain and short. Errors say what to do (`oops(error, [button, fn])` shows them in full). Never cut a text
  without a way to read all of it.
- The top bar, the message box, the microphone, the send button and the agents must stay visible and clickable, also in a
  window of 1000 x 700.
- Never write to a project, start a program or send anything without a click by the user.
- Do not weaken the checks in `server.py` (Host, Origin, `X-Front-Desk`, the content policy, `inside()`).

## Check your work
`node --check web/<file>.js`, and `python -m py_compile <file>.py` for the engine. After you finish, the Front Desk opens the
changed window in a browser, clicks through it and tells you if something broke. You need not start a server or browser.
