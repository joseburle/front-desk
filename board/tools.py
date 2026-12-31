"""The dispatcher's eyes and hands on this window, as a small MCP server at /mcp: it can look through projects and open
things on the user's screen, stop a card, continue one with what the user added, keep project notes, and take back the last
change made to the window itself. While the user gives the agents full access, it can also run commands."""
import json
import subprocess
import time

import lane
import loops
import phone
import plans
from projects import SECRET


def schema(**props):
    need = [k for k, v in props.items() if v.pop("need", False)]
    return {"type": "object", "properties": props, "required": need}


def s(text, **more):
    return {"type": "string", "description": text, **more}


TOOLS = [
    ("show", "Open something on the user's screen, right now, in the Front Desk window. Use it whenever the user asks to see, "
             "show, open or pull up a project, a file, a picture, screenshots, a card or the board.",
     schema(what=s("what to open", enum=["board", "projects", "project", "screenshots", "files", "file", "card"], need=True),
            project=s("project name (for project, screenshots, files, file)"),
            path=s("path inside the project, for file (also pictures, video, PDF) or a folder for files"),
            card=s("card id, for card"))),
    ("find", "Find projects and files by words in their names. Give a project to search only there. Newest pictures of a "
             "project: use pictures.",
     schema(words=s("words to look for", need=True), project=s("project name, optional"))),
    ("pictures", "The newest screenshots and renders of a project, with dates.", schema(project=s("project name", need=True))),
    ("about", "What a project is: folder, kind, branch, unsaved work, last commits, newest files, screenshots.",
     schema(project=s("project name", need=True))),
    ("read", "Read the start of a text file in a project, to understand a request or write a better card.",
     schema(project=s("project name", need=True), path=s("path inside the project", need=True))),
    ("status", "Which specialists can take cards right now and why not, what is running, and what the graphics card is doing.",
     schema()),
    ("cards", "Every card of a project, finished ones too, newest first, with their ids. Look here before you make a card: when the "
              "user means something a card already did, use follow_up on that card.", schema(project=s("project name", need=True))),
    ("card", "One card in full: what it asks the user, why it stopped, and everything the specialist, the user and you wrote on it. Read it "
             "before you say anything about a card. Never ask the user what a card says.", schema(card=s("card id", need=True))),
    ("follow_up", "Add the user's bug, request or answer to an existing card, finished or not, and put it back to work with it. The same "
                  "card, folder and history go on. kind note only keeps it on the card.",
     schema(card=s("card id", need=True), kind=s("what it is", enum=["bug", "request", "answer", "note"], need=True),
            text=s("what the user wants, in their own words, plus what you know that helps", need=True),
            who=s("another specialist, only if the user asks for one"),
            now={"type": "boolean", "description": "card is being worked on: stop that work and start on this at once. Only when the "
                                                   "user says so; otherwise it starts when the present work ends"})),
    ("stop_card", "Stop the work on one card now. Only when the user asks for it.", schema(card=s("card id", need=True))),
    ("plan_card", "Let an existing card start at a time instead of now, for example tonight.",
     schema(card=s("card id", need=True), when=s("tonight, HH:MM (the next one) or YYYY-MM-DDTHH:MM", need=True))),
    ("plan_job", "A new job for a project that starts at a time, once or again and again (a daily check, a weekly clean-up).",
     schema(project=s("project name", need=True), text=s("the job, complete, as you would write a card", need=True),
            who=s("specialist", need=True), when=s("tonight, HH:MM (the next one) or YYYY-MM-DDTHH:MM", need=True),
            repeat=s("leave out for once", enum=["daily", "weekdays", "weekly"]))),
    ("loop", "Make a card go round and round for an ongoing goal: it returns to the waiting queue after every round, and each round can put new cards on the board "
             "(requests, bugs, reviews) for any specialist; the next round starts when those are finished. start: an existing card (card=) or a new goal (project= and "
             "text=, who=). end: no more rounds after the present one. Use it when the user says loop, keep going, again and again, or until a time.",
     schema(do=s("what to do", enum=["start", "end"], need=True), card=s("card id of an existing card"), project=s("project name, for a new one"),
            text=s("the goal, complete, for a new one"), who=s("specialist for a new one"), until=s("stop at HH:MM (the next one) or YYYY-MM-DDTHH:MM, optional"),
            rounds={"type": "integer", "description": "at most this many rounds, optional"},
            pause={"type": "integer", "description": "minutes between two rounds, optional"})),
    ("reach_user", "Send a notification to the user's phone, now. For when they ask to be told or reminded there, or when something cannot wait and they "
                   "are not at the PC. Finished cards and cards that need the user already notify by themselves, and so do your answers to messages from "
                   "the phone: never repeat those.",
     schema(text=s("the message, short and complete, in the user's language", need=True), card=s("card id it is about, optional"))),
    ("schedule", "What is planned, the hours of the night shift, what the last night did, and the factories.", schema()),
    ("factory", "Start a factory: a goal for a project, cut into a few jobs that run side by side. draft shows the plan and starts nothing; start "
                "runs it. With repeat, every round plans new jobs from what came out before. Tell the user the plan before you start it.",
     schema(project=s("project name", need=True), goal=s("what should be true at the end, in the user's words", need=True),
            do=s("what to do", enum=["draft", "start"], need=True), when=s("now, tonight or HH:MM"),
            repeat=s("leave out for once", enum=["daily", "weekdays"]))),
    ("change_factory", "Change a factory that exists, also while it runs. add: one more job (kind request, bug or review; a review looks at the work of "
                       "the factory, or of one card with card=). take_out: remove a planned job nobody works on (card= its id). rules: a new goal.",
     schema(factory=s("its name", need=True), do=s("what to do", enum=["add", "take_out", "rules"], need=True), text=s("the job, complete, or the new goal"),
            who=s("specialist for the new job"), kind=s("what the new job is", enum=["request", "bug", "review"]),
            card=s("card id: the one to take out, to review, or that must be finished before the new job"))),
    ("project_note", "Keep a fact about a project that every specialist must know from now on (an address, a rule, a taste). Only "
                     "what the user said.", schema(project=s("project name", need=True), text=s("the note", need=True))),
    ("run", "Run a PowerShell command on this PC and get what it prints: look into folders, search files, git, gh (the user's GitHub), "
            "start or stop a program. Use it to find things out and for small jobs the user asks for; a piece of real work is "
            "a card. 90 seconds at most. Works only while the user has given the agents full access.",
     schema(command=s("the command", need=True), project=s("run it in this project's folder, optional"))),
    ("undo_window_change", "Take back the newest change made to this Front Desk window itself. Only when the user asks for it.", schema()),
]


def ago(t):
    d = time.time() - t
    return f"{int(d // 60)} min ago" if d < 5400 else f"{int(d // 3600)} h ago" if d < 129600 else f"{int(d // 86400)} days ago"


class Desk:
    def __init__(self, projects, board, show, change, cards, of_project, card=None):
        self.drafts = {}
        self.p, self.board, self.send, self.change, self.c, self.of_project, self.card = projects, board, show, change, cards, of_project, card

    def call(self, name, a):
        return getattr(self, "do_" + name)(**a)

    def do_reach_user(self, text, card=""):
        return phone.reach(text, card)

    def do_show(self, what, project="", path="", card=""):
        if what in ("board", "projects"):
            self.send({"what": what})
            return f"The {what} view is on the screen."
        if what == "card":
            if card not in [t["id"] for t in self.board()["tasks"]]:
                raise ValueError("no such card on the board")
            self.send({"what": "card", "card": card})
            return "The card is open on the screen."
        p = self.p.named(project)
        path = path.replace("\\", "/")
        if path.lower().startswith(p["path"].replace("\\", "/").lower()):
            path = path[len(p["path"]):].strip("/")
        if what in ("file", "files") and path:
            self.p.inside(p, path)
        elif what == "file":
            raise ValueError("path is missing")
        self.send({"what": what, "project": p["name"], "path": path})
        return f"{what} of {p['name']} {path} is on the screen."

    def do_find(self, words, project=""):
        hits = self.p.find(words, self.p.named(project) if project else None, 25)
        return "\n".join(h["project"] + (": " + h["path"] if "path" in h else "  (project)") for h in hits) or "nothing found"

    def do_pictures(self, project):
        p = self.p.named(project)
        shots = self.p.pictures(p)
        rows = (shots or self.p.pictures(p, True))[:15]
        return (f"{len(shots)} screenshots. Newest:\n" if shots else "No screenshots; newest pictures:\n") + "\n".join(
            f"{x['path']}  ({ago(x['at'])})" for x in rows) if rows else "no pictures in this project"

    def do_about(self, project):
        p = self.p.named(project)
        c, i = self.p.changes(p), self.p.info.get(p["name"], {})
        out = [f"{p['name']}: {p['path']} | {p['mode']} {p['kind']}", i.get("blurb", ""), f"{i.get('files', '?')} files, "
               f"{i.get('shots', 0)} screenshots"]
        if c["branch"]:
            out.append(f"branch {c['branch']}, {c['open']} files changed and not committed")
        out += [f"commit {x['id']} {ago(int(x['at']))}: {x['what']}" for x in c["commits"][:6]]
        out += ["unmerged Front Desk branch: " + b for b in c["branches"]]
        out += [f"{x['path']} ({ago(x['at'])})" for x in c["newest"][:6]]
        return "\n".join(x for x in out if x)

    def do_read(self, project, path):
        if SECRET.search(path):
            raise ValueError("this file may hold passwords or keys, so it stays closed")
        t = self.p.text(self.p.named(project), path, 14000)
        return "this is not a text file" if t.get("binary") else t["text"] + ("\n[cut here]" if t["cut"] else "")

    def do_status(self):
        b = self.board()
        out = ["The Front Desk is PAUSED: no cards start." if b.get("paused") else "The Front Desk is on."]
        out += ["The agents and you have FULL access to this PC." if b.get("full") else "The agents have LIMITED access; you cannot run commands."]
        out += [f"{a['id']}: {a['why'] or 'can take cards'}" for a in b.get("agents", []) if a["id"] != "dispatcher"]
        out += [f"working: {t['title']} ({t['assignee']}, started {ago(t['started_at'] or time.time())})"
                for t in b.get("tasks", []) if t["status"] == "running"]
        out += [f"change to this window: {u['title']}: " + {"on": "live", "undone": "taken back", "waiting":
                "waits for the user to click Use it in the chat"}[u["state"]] for u in b.get("updates", [])[-5:]]
        g = b.get("gpu") or {}
        return "\n".join(out + [f"graphics card: {g.get('loaded') or 'no model'} loaded"])

    def do_cards(self, project):
        p = self.p.named(project)
        rows = [f"{t['id']} {t['status']} ({t['assignee']}, {ago(t['completed_at'] or t['created_at'])}): {t['title']}" for t in self.of_project(p)[:25]]
        return "\n".join(rows + ["note: " + n["text"] for n in self.c.notes(p["path"])]) or "no cards yet"

    def do_card(self, card):
        c = self.card(card)
        if not c:
            raise ValueError("there is no such card")
        proofs = [f"round {x['n']}: {', '.join(x['files']) or 'no files'}" for x in c.get("proofs") or []]
        out = [f"{c['title']} | {c['status']} | {c['assignee']} | {c['folder']} | branch {c['branch'] or '-'}"]
        if c["status"] in ("blocked", "triage"):
            out.append("It waits for this: " + (c.get("ask") or c.get("reason") or "no reason given"))
        for y in sorted(c["talk"], key=lambda y: -(y["at"] or 0))[:8]:
            text = "\n".join(x for x in (y["text"], y.get("ask")) if x)
            out.append(f"--- {y['who']}, {ago(y['at'] or 0)}:\n{text[:3500]}")
        return "\n".join(out + (["proof: " + "; ".join(proofs)] if proofs else []) + ["--- the card itself:\n" + c["body"][:3000]])

    def do_follow_up(self, card, kind, text, who="", now=False):
        return self.c.say(card, kind, text, who, now is True)

    def do_plan_card(self, card, when):
        return plans.add(when, card=card)

    def do_plan_job(self, project, text, who, when, repeat=""):
        return self.c.issue(self.p.named(project), "request", text, who, False, {"when": when, "repeat": repeat})["say"]

    def do_loop(self, do, card="", project="", text="", who="", until="", rounds=0, pause=0):
        if do == "end":
            return loops.end(card)
        if card:
            return loops.start(card, until, rounds, pause)
        return self.c.issue(self.p.named(project), "loop", text, who, loop={"until": until, "most": rounds, "pause": pause})["say"]

    def do_schedule(self):
        d = plans.view()
        title = {t["id"]: t["title"] for t in self.board().get("tasks", [])}
        name = {f["id"]: f["name"] for f in d["factories"]}
        out = [f"Night shift: {d['night']['start']} to {d['night']['end']}"]
        out += [f"{plans.words(p['at'])}{', ' + p['repeat'] if p['repeat'] else ''}: {p['title'] or title.get(p['card']) or 'factory ' + name.get(p['factory'], '')}" for p in d["plans"]]
        out += [f"factory {f['name']} ({f['project']}, {'on' if f['on'] else 'off'}, {f['rounds']} rounds): {f['goal']}. {f['said']} Jobs: " + "; ".join(f"{c} {title.get(c, '')}" for c in f["cards"]) if f["cards"] else f"factory {f['name']} ({f['project']}), not started yet. Jobs: " + "; ".join(j["title"] for j in f["jobs"])
                for f in d["factories"]]
        out += [f"loop {c} {title.get(c, '')}: {x['round']} rounds done" + (f", until {plans.words(x['until'])}" if x["until"] else "") for c, x in loops.load().items() if x["on"]]
        if d["last"]:
            out += ["last night, " + plans.words(d["last"]["at"]) + ": " + "; ".join(f"{c} {title.get(c, '')}" for c in d["last"]["cards"])]
        return "\n".join(out)

    def do_factory(self, project, goal, do, when="now", repeat=""):
        p = self.p.named(project)
        key = (p["name"], goal.strip())
        plan = self.drafts.get(key) or plans.draft(p, goal)
        self.drafts[key] = plan
        if do == "start":
            self.drafts.pop(key)
            return plans.start(p, plan, goal, when, repeat)["say"]
        return "Not started yet. " + json.dumps(plan, ensure_ascii=False)

    def do_change_factory(self, factory, do, text="", who="", kind="request", card=""):
        if do == "take_out":
            return plans.take_out(factory, card or text)
        if do == "rules":
            return plans.rules(factory, goal=text)
        return plans.extend(factory, [{"text": text, "who": who or lane.first_lane(), "kind": kind, "look": [card] if card else [], "after": card or None}])

    def do_stop_card(self, card):
        return self.c.stop(card)

    def do_project_note(self, project, text):
        return self.c.note(self.p.named(project)["path"], text)

    def do_run(self, command, project=""):
        if not lane.FULL.exists():
            raise ValueError("the agents have limited access. The user can change that with the button Give full access, in Settings under Agents")
        where = self.p.named(project)["path"] if project else str(lane.HERE.parent)
        lane.log(f"dispatcher ran in {where}: {command[:300]}")
        utf8 = "[Console]::OutputEncoding = [Text.Encoding]::UTF8; "
        p = subprocess.Popen(["powershell", "-NoProfile", "-NonInteractive", "-Command", utf8 + command], cwd=where, env=lane.base_env(),
                             stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, creationflags=lane.NO_WINDOW)
        try:
            out, end = p.communicate(timeout=90)[0], f"exit code {p.returncode}"
        except subprocess.TimeoutExpired:
            lane.kill_tree(p.pid)
            out, end = b"", "stopped after 90 seconds. Longer work belongs on a card"
        text = out.decode("utf-8", "replace").strip()
        return (text if len(text) < 9000 else text[:4000] + "\n[...]\n" + text[-5000:]) + f"\n({end})"

    def do_undo_window_change(self):
        on = [u for u in self.board().get("updates", []) if u["state"] == "on"]
        if not on:
            raise ValueError("there is no change to take back")
        u = max(on, key=lambda u: u["at"])
        self.change(u["card"], "flip")
        return f"Taking back: {u['title']}. The window updates itself in a few seconds."

    def answer(self, m):
        """One MCP message in, one answer out (None for notifications)."""
        if "id" not in m:
            return None
        try:
            if m["method"] == "initialize":
                r = {"protocolVersion": m["params"].get("protocolVersion", "2025-06-18"), "capabilities": {"tools": {}},
                     "serverInfo": {"name": "desk", "version": "1.0.0"}}
            elif m["method"] == "tools/list":
                r = {"tools": [{"name": n, "description": d, "inputSchema": i} for n, d, i in TOOLS]}
            elif m["method"] == "tools/call":
                q = m["params"]
                try:
                    if q["name"] not in [t[0] for t in TOOLS]:
                        raise ValueError("no such tool")
                    r = {"content": [{"type": "text", "text": self.call(q["name"], q.get("arguments") or {})}]}
                except (ValueError, TypeError, OSError, KeyError, RuntimeError) as e:
                    r = {"content": [{"type": "text", "text": f"Error: {e}"}], "isError": True}
            elif m["method"] == "ping":
                r = {}
            else:
                return {"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32601, "message": "not supported"}}
        except (KeyError, TypeError) as e:
            return {"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32602, "message": json.dumps(str(e))}}
        return {"jsonrpc": "2.0", "id": m["id"], "result": r}
