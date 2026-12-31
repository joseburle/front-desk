# Front Desk

One window for all your AI coding projects. You say what you want, a dispatcher turns it into cards on a board, and the coding
agents on your PC (Codex, Claude Code, Antigravity, a local model) pick the cards up, do the work and show proof.

[![The board: agents work on cards in five columns](docs/media/board.jpg)](docs/media/front-desk.mp4)

*Click the picture for a short video. Everything in it is invented: it is the demo that comes with this repository.*

> **Before you install it:** this program starts coding agents that change files and run commands on your PC. Read
> [SECURITY.md](SECURITY.md) first. It is a personal project that grew on one Windows PC, not a finished product.

## Try it in a minute

You need Windows, [Python](https://www.python.org/) 3.11 or newer and [git](https://git-scm.com/).

```powershell
git clone https://github.com/joseburle/front-desk.git
cd front-desk
python -m pip install pillow
python demo.py
```

The demo is the real window with invented projects, pretend agents and a pretend checker. It needs no account and no model, and
it works in a temporary folder that it removes when you press Ctrl+C. Try: *"Harbor Bakery: show today's opening hours on the home page"*.

## What it does

- **A board you can watch.** Five columns: Waiting, Working, Checking, Needs you, Done. Agents fly to their cards and carry them on.
- **A dispatcher.** Type or say what you want. It finds the project, writes the card and gives it to the right agent. Or press New card and write it yourself.
- **Work in separate copies.** In git projects each card gets its own worktree and branch. Nothing is merged until you press Merge,
  and nothing is pushed unless a card says so.
- **A checker.** An agent leaves a screenshot or real output as proof. A second model compares it with the card. If it is not convinced,
  the work goes back once, then to you. You can always overrule it.
- **Live view.** Open a card to see what the agent thinks, reads, changes and runs, and the difference in each file.
- **Cards are threads.** Add a bug, a request or an answer to a finished card and the same card goes on, with its history.
- **Loops.** A card for an ongoing goal comes back round after round, and can put other cards on the board.
- **Factories.** One goal for a project, cut into a few jobs that run side by side, once or every night.
- **Night shift.** Plan cards for tonight, for a time, or for every day.
- **Your projects.** All of them with files, pictures, changes and search.
- **Room for what you need.** The menu, the agents, the chat and each column fold away and open again; the chat can also fill the panel.
- **A phone app.** The board, the dispatcher and notifications on Android, straight from your PC, with no service in between.
- **It can change itself.** Ask for a feature of the window; it is built in a copy, checked in an invisible browser, put live, and can be undone.

One rule runs through all of it: **what you stopped, or what was interrupted, never starts again by itself.**

| Watching an agent work | A finished card with its proof |
|---|---|
| ![A card with the steps of the agent and its changes](docs/media/card.jpg) | ![A finished card with the picture the agent left](docs/media/proof.jpg) |
| **The map: who does what, factories, night shift** | **The phone app** |
| ![The map](docs/media/map.jpg) | <img src="docs/media/phone.jpg" width="220" alt="The board on a phone"> |

## What you need

| | |
|---|---|
| Needed | Windows 10 or 11, Python 3.11+, Pillow, git, [Hermes Agent](https://github.com/NousResearch/hermes-agent) (it holds the board and the dispatcher), at least one agent with a command line, signed in |
| Agents set up as examples | [Codex CLI](https://github.com/openai/codex), [Claude Code](https://claude.com/claude-code), Antigravity (`agy`), a local model through Hermes |
| Optional | a model for the checker ([docs/local-models.md](docs/local-models.md)), `faster-whisper` for the microphone, Node.js 22+ to let the window change itself, ffmpeg so the checker can look into clips, Android SDK and Java to build the phone app |

Agents use your own accounts and their limits. Front Desk has no account of its own.

## Install

```powershell
python setup.py
```

It makes `lanes.json` (your agents) and `projects.json` (the folders with your projects), and lists what is there and what is missing.
Look through both files. Then:

### Connect Hermes

1. Install Hermes Agent and set it up with a model. Make its board: `hermes kanban init`.
2. Make the dispatcher, a Hermes profile of its own: `hermes profile create dispatcher --clone`.
   In its `config.yaml` (folder `profiles\dispatcher` in Hermes's home), let it use the board only, so that it hands work out instead of doing it:

   ```yaml
   platform_toolsets:
     cli: [kanban, memory, clarify]
     acp: [kanban, memory, clarify]
   ```
3. `python setup.py --hermes` copies a small plugin into Hermes and writes the dispatcher's instructions with your projects and agents.
   **It replaces the `SOUL.md` of the profile `dispatcher`.**
4. `hermes plugins enable front-desk-lanes`
5. In Hermes's main `config.yaml`, keep Hermes from working on the cards itself:

   ```yaml
   kanban:
     dispatch_profiles: []
     auto_decompose: false
     failure_limit: 1
   ```
6. Restart the Hermes gateway (`hermes gateway run`, or the Hermes app). Cards start only while it runs.

### First start

Double-click `Front Desk.cmd`. The window opens in Edge or Chrome at `http://127.0.0.1:8941`. Write to the dispatcher, for example
*"In my-website, make the menu stay open when the pointer leaves it"*. `python lane.py status` shows in the console what is ready.

`Front Desk on-off.cmd` ends every running card and starts no more; run it again to switch back on.

### Keys

| Key | What |
|---|---|
| N | new card, without the dispatcher |
| Ctrl K | search projects, files, cards and commands |
| Ctrl B | fold or open the agents and the chat |
| Ctrl , | settings: colours, motion, voice, agents, night shift, phone |
| Alt 1, 2, 3 | map, board, projects |
| hold Space | talk to the dispatcher |
| Ctrl Enter | send what you wrote on a card |
| Esc | close what is open |

An agent that you switch off in the settings gets no new cards; its running card goes on. *Start new cards* there pauses all of them.

## Adding an agent

Any program that takes a prompt and ends when it is done can be a specialist. Add an entry to `lanes` in `lanes.json`:

```json
"my-agent": {
  "good_for": "what the dispatcher should give it",
  "about": "cloud or on this PC, costs, limits",
  "exe": ["my-agent", "%LOCALAPPDATA%\\MyAgent\\my-agent.exe"],
  "args": ["run", "--folder", "{ws}", "{prompt}"],
  "full_args": ["run", "--no-questions", "--folder", "{ws}", "{prompt}"]
}
```

| Setting | Meaning |
|---|---|
| `exe` | a name on PATH or a path; `*` stands for anything, the newest counts. A list is tried from the left. `hermes` and `python` mean the ones Front Desk uses |
| `args`, `full_args` | arguments with limited and with full access. `{ws}` the card's folder, `{prompt}` the text (without it, the text goes to standard input), `{last}` a file for the final answer |
| `only_when_named` | loops and factories use it only when you named it: for plans with limits or paid work |
| `private` | it runs on this PC; what it did is not shown to cloud agents |
| `records` | where the live view reads its steps: `codex`, `claude`, `antigravity` or `hermes`. Without it, the live view shows only what the program prints |
| `rules` | Claude Code only: model, effort and `permissions\` files work |
| `off` | a reason, which switches it off. `off_check: true` skips the checker |
| `slot`, `gpu_model`, `may_replace`, `give_back` | for local models, see [docs/local-models.md](docs/local-models.md) |

Then run `python setup.py --hermes` so the dispatcher knows. The agent has to end its answer with `RESULT: DONE` or
`RESULT: NEEDS HUMAN: <question>`; Front Desk tells it so.

## Adding projects

Put the folders that hold your projects under `roots` in `projects.json`, and run `python make_dispatcher.py`. Every folder in them that was
used in the last `active_days` becomes a project. `skip` leaves folders out, `notes` tells the dispatcher something about one. Git projects
below `worktree_max_mb` are worked on in separate copies; other folders are edited in place, one card at a time.

## How the parts behave

**Access.** One button: Settings, Agents (or click the words at the bottom left). *Limited* is how it starts: each agent works in its project folder with its own program's limits. *Full*
means every agent runs any command and uses any folder without asking, and the dispatcher gets a terminal. In full access, "do not push, publish,
spend or delete" is an instruction to the agents, not a lock. Only the button changes it, never a tool of the dispatcher.

**The checker** needs a model that can see pictures. Without one, finished cards say "not checked" and nothing waits for it. It sees the card,
the proof, the changed files and the answer. *Ignore checker and keep going* on a card accepts the work as it is.

**Loops.** Press Loop on a new or an existing card and choose a time, a number of rounds, or neither. After each round the card goes back to
the waiting queue. A round can hand out up to 6 cards; the next round starts when they are finished. It ends at your limit, when the agent says that the goal is
reached, after three rounds that brought nothing, or when you stop it.

**Factories.** Map, New factory: write a goal, a local model drafts the jobs, checks and limits, you change what you like and press Start.
With a repeat, every round plans new jobs from what came out before. This needs the same model as the checker.

**Night shift and times.** What did not get its turn by morning waits for you. The PC has to be on; it is kept awake while something is planned
in the next 14 hours. A job that is more than two hours late is skipped, not caught up.

**The window changes itself.** Off until you run `python setup.py --window`, which makes `board\` a git repository of its own. Changes to the page go live
after a check in an invisible browser. Changes to its engine wait for your click. Each has an Undo button. If you use this, updating
Front Desk with `git pull` can clash with your own changes in `board\`.

**The microphone** uses Whisper on the processor of this PC. Once: `python -m pip install faster-whisper`, then `python board\ears.py download`
(two models, about 600 MB). Recordings are deleted at once. Another Python can be set as `speech_python` in `lanes.json`.

**The phone app** has to be built once: [phone/README.md](phone/README.md).

## Where your data goes

Front Desk itself sends nothing to anyone and has no telemetry. Cards, chat and logs stay in `state\`, `logs\` and in Hermes's database, and git ignores them. But the **agents**
send what they read to their makers, as they do without Front Desk: a card for Codex goes to OpenAI, one for Claude Code to Anthropic, one for
Antigravity to Google. Cloud agents also get your project notes and the last finished cards of that project. The dispatcher sends your chat to
whatever model you gave Hermes. Mark lanes that run on your PC as `private`: what they did is then left out for the others.

## Limits, and what is not tested

- Windows only. The runner uses Windows file locks and process trees.
- It grew on one PC with one Hermes version (1.1). It reads Hermes's database directly, and `reopen.py` uses Hermes's own code, so a Hermes update can break it.
- The steps under *Install* were written from that PC and have **not** been tried on a fresh one. The demo was.
- One card per agent and per folder at a time, 90 minutes at most per card (`max_minutes`).
- The checker is a model and can be wrong in both directions.
- Claude Code, Codex and Antigravity change their command lines now and then; if one stops working, look at `args` first.
- The words of the window are English only.

## When something does not work

| You see | Look at |
|---|---|
| "Hermes is closed, so no cards will start" | The gateway is not running, or the plugin is not enabled. The window notices the plugin's call, which comes about once a minute |
| "Hermes has no board yet" | `hermes kanban init`, or `hermes_home` in `lanes.json` points to the wrong folder |
| A card stays in Waiting | `python lane.py status` says why for each agent. "Paused" means the on-off switch |
| "its program was not found" | `exe` in `lanes.json`: use the full path |
| An agent fails at once | `logs\<card>.log`. Often its sign-in ran out: start the agent by hand once |
| "a card cannot go back to work" | set `hermes_python` and `hermes_code` in `lanes.json` (Hermes's own `python.exe` and the folder that holds `hermes_cli`) |
| "Not checked" | [docs/local-models.md](docs/local-models.md) |
| The dispatcher does not know a project | `python make_dispatcher.py`, then New chat |
| The microphone does nothing | Settings, Voice says whether the browser allows it and has a test; then `logs\board-ears.log`, which also has the time each recording took |

## More

- [docs/architecture.md](docs/architecture.md): the parts and how a card travels
- [docs/local-models.md](docs/local-models.md): checker model, local agents, the small protocol of a model switcher
- [SECURITY.md](SECURITY.md): what it can do on your PC, what listens where
- [board/AGENTS.md](board/AGENTS.md): the code of the window, written for the agents that change it

## Licence

[MIT](LICENSE). It bundles no third-party code, fonts or pictures; what it uses from your PC is listed in [THIRD_PARTY.md](THIRD_PARTY.md).
Front Desk is not connected to OpenAI, Anthropic, Google or Nous Research. Their product names are used only to say what it works with.
