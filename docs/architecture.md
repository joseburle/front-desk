# How it is built

Plain Python (standard library and Pillow), plain JavaScript and CSS, no build step, no framework.

```
 you ── window (board/web) ── engine (board/server.py) ── dispatcher (a Hermes profile, over ACP)
              │                      │                          │
              │                      └── reads ── Hermes kanban database ── writes ──┘
              │                                         │
              └── buttons ── cards.py, plans.py, loops.py ── "hermes kanban ..."
                                                        │
 Hermes gateway ── plugin, once a minute ── lane.py ── starts ── Codex / Claude Code / Antigravity / local
                                              │
                                              └── proof.py ── the checker model
```

## The way of a card

1. A card is a row in Hermes's kanban database, made by the dispatcher or a button. Status `ready`.
2. The plugin calls `lane.py tick`; the open window starts new cards at once. For each free lane, `lane.py run <card>` starts as its own process.
3. It takes file locks (the card, the lane, the folder), claims the card, and Hermes makes the worktree and the branch `wt/<card>`.
4. It starts the agent with the rules, what you added, your project notes, earlier cards and the card's text.
5. The agent works, leaves proof in `.proof` and ends with `RESULT: DONE` or `RESULT: NEEDS HUMAN: ...`.
6. `proof.py` moves the proof to `state/proof`, collects what really changed and asks the checker. Not convinced: one more round, then the card waits for you.
7. `lane.py` commits the work on the card's branch and completes the card. Merging is your click.

If the process dies at any point, its locks fall away; the next tick sees that and parks the card for you. It never starts it again.

## Files

| File | What |
|---|---|
| `lane.py` | the runner, and the settings everything else uses |
| `cards.py`, `reopen.py` | what a person does with a card: stop, add to it, merge, accept, run again |
| `proof.py` | proof and the checker |
| `plans.py` | times, night shift, factories, keeping the PC awake |
| `loops.py` | cards that come back round after round |
| `update.py`, `check.mjs` | the window changing itself |
| `phone.py`, `phone/`, `qr.py` | the link to the phone, the app, its code |
| `make_dispatcher.py`, `dispatcher.md` | the dispatcher's instructions |
| `plugin/` | the Hermes plugin: one hook that calls `lane.py tick` |
| `board/server.py` | the engine of the window: reads the database, pushes changes to the page as server-sent events |
| `board/chat.py`, `board/tools.py`, `board/ears.py` | the conversation, the dispatcher's tools (MCP), speech to text |
| `board/work.py` | the live view, read from the records the agents keep themselves |
| `board/outbox.py`, `board/projects.py` | what is still on its way to the board; projects, files, pictures, search |
| `board/web/` | the page, see `board/AGENTS.md` |
| `demo.py`, `demo/` | the demo: a pretend Hermes, agent and model around the real program |

## Settings by environment

For tests and the demo, these win over `lanes.json`: `FRONTDESK_CONFIG`, `FRONTDESK_PROJECTS`, `FRONTDESK_HERMES_HOME`, `FRONTDESK_DB`,
`FRONTDESK_STATE`, `FRONTDESK_LOGS`, `FRONTDESK_BOARD_PORT`, `FRONTDESK_PHONE_PORT`, `FRONTDESK_PHONE_HOSTS`, `FRONTDESK_CHECK_WAIT` (seconds the checker waits for its model).
