"""What the user does with cards and projects directly, without going through a new card each time: stop a card, add a bug,
a request or a note to it (a finished card goes back to work with it), file something on a project, keep project notes.
Used by the board window (its buttons and the dispatcher's tools) and by lane.py (what the specialist gets to read)."""
import json
import os
import re
import sqlite3
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

import lane

HERE = Path(__file__).resolve().parent
KINDS = {"request": "Request", "bug": "Bug", "answer": "Answer", "note": "Note"}
OWNER = "owner"                                  # author of what the user wrote; Hermes signs its own comments "default"
NOTES = lane.STATE / "notes.json"
PRIVATE = {n for n, c in lane.CFG["lanes"].items() if c.get("gpu_model") or c.get("private")}    # these work on this PC only


# --- cards
def show(cid):
    return json.loads(lane.kanban("show", cid, "--json"))


def look(cid):
    """Status and specialist, read straight from the board's file: Hermes itself takes seconds to answer that."""
    con = sqlite3.connect(f"file:{lane.DB.as_posix()}?mode=ro", uri=True, timeout=5)
    try:
        t = con.execute("SELECT status, assignee, title FROM tasks WHERE id = ?", (cid,)).fetchone()
    finally:
        con.close()
    if not t:
        raise ValueError("there is no such card")
    return {"status": t[0], "assignee": t[1], "title": t[2]}


def status(cid):
    return look(cid)["status"]


def hermes_inside():
    """Hermes's own Python and its code: reopen.py needs both, because Hermes has no command for that step."""
    python = os.path.expandvars(lane.CFG.get("hermes_python") or "")
    facts = sorted(Path(lane.HERMES_HOME, "installs").glob("*/facts.json"), key=lambda f: f.stat().st_mtime)
    if not python and facts:
        python = str(Path(json.loads(facts[-1].read_text("utf-8"))["packages"]["venv"]["environment"], "Scripts", "python.exe"))
    usual = [Path(os.path.expandvars(lane.CFG["hermes_code"]))] if lane.CFG.get("hermes_code") else [Path(lane.HERMES_HOME, "hermes-agent"), Path(lane.HERMES_HOME).parent / "agent"]
    code = next((p for p in usual if (p / "hermes_cli").is_dir()), None)
    if not python or not os.path.exists(python) or not code:
        raise RuntimeError("Hermes's own Python or code was not found, so a card cannot go back to work. Set hermes_python and hermes_code in lanes.json")
    return python, str(code)


def reopen(cid, quiet=False):
    """Any card that is not running goes back to "ready" (or waits for its parents). quiet: cards that build on it stay as they are."""
    if isinstance(lane.CFG.get("hermes_exe"), list):    # the pretend Hermes of the demo has a command for it
        lane.kanban("reopen", cid, *(["quiet"] if quiet else []))
        return
    python, code = hermes_inside()
    p = subprocess.run([python, str(HERE / "reopen.py"), cid, *(["quiet"] if quiet else [])], cwd=code, capture_output=True,
                       text=True, encoding="utf-8", errors="replace", timeout=60, creationflags=lane.NO_WINDOW,
                       env=lane.base_env() | {"PYTHONPATH": code})
    if p.returncode:
        raise RuntimeError("the card could not go back to work: " + (p.stderr or p.stdout).strip()[-200:])


def clean(text, whole=False):
    """A specialist's answer without what its program printed around it: coloured diffs, colour codes, the session number."""
    text = str(text or "").replace("\r\n", "\n")
    if "\x1b" in text:
        text = re.sub(r"^(?:\x1b\[[0-9;]*m)+[│┊].*\n?", "", text, flags=re.M)
        text = re.sub(r"\A[^\n]*\x1b\[0m\n", "", text)    # an old report that begins in the middle of such a line
        text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", text)
    text = re.sub(r"^session_id: \S+[ \t]*$", "", text, flags=re.M)
    return (text if whole else re.sub(r"^RESULT: DONE[ \t]*$", "", text, flags=re.M)).strip()


def short(text, most=260):
    """The first thing it says, as one plain line."""
    text = re.sub(r"\n+(Saved on branch|Branch) \S+[^\n]*\Z", "", clean(text))
    text = re.sub(r"\[([^\]\n]+)\]\([^)\n]+\)", r"\1", re.sub(r"\*\*|`|^#+ ", "", text, flags=re.M))
    first = " ".join(text.split("\n\n")[0].split())
    line = first if len(first) > 50 else " ".join(text.split())
    return line if len(line) <= most else line[:most].rsplit(" ", 1)[0] + "…"


def lanes_ok(who):
    if who not in lane.CFG["lanes"]:
        raise ValueError(f"there is no specialist called {who}")
    if lane.CFG["lanes"][who].get("off"):
        raise ValueError(f"{who} is not ready: {lane.CFG['lanes'][who]['off']}")
    if not lane.program(lane.CFG["lanes"][who]):
        raise ValueError(f"the program of {who} was not found on this PC. See `exe` in lanes.json")


def stop(cid):
    """End the work on a card now. What it did so far stays in its folder. Only the user puts it back to work."""
    import loops
    import plans
    (lane.STATE / f"next-{cid}").unlink(missing_ok=True)
    plans.forget(cid)
    looped, s = loops.drop(cid), status(cid)
    if looped and s in ("done", "blocked"):
        return "The loop is over."
    if s in ("ready", "todo", "scheduled"):
        lane.kanban("block", cid, "Stopped by you before it started.", "--kind", "needs_input")
        return "It will not start."
    if s != "running":
        raise ValueError("nobody is working on this card")
    info, flag = lane.STATE / f"card-{cid}.json", lane.STATE / f"card-{cid}.stop"
    if not info.exists():
        lane.finish(cid, "Stopped by you.", "needs_input")
        return "Stopped."
    d = json.loads(info.read_text("utf-8"))
    flag.write_text("", "utf-8")
    if d.get("stops"):                           # the runner sees the flag, ends the specialist and closes the card
        end = time.time() + 40
        while info.exists() and time.time() < end:
            time.sleep(0.2)
    if info.exists():                            # an older runner, or one that hangs
        lane.kill_tree(d["pid"])
        time.sleep(0.4)
        lane.sweep()
    k, end = lane.Lock("card-" + cid), time.time() + 5
    while not k.take() and time.time() < end:
        time.sleep(0.2)
    k.free()
    if status(cid) == "running":
        raise RuntimeError("it did not stop. lane.py stop ends everything")
    return "Stopped."


def say(cid, kind, text="", who="", now=False):
    """The user adds something to a card. A note is only kept. Anything else puts the card to work with it: at once, or
    when the present work ends (now=True stops the present work first)."""
    kind, text = kind if kind in KINDS else "request", str(text or "").strip()[:8000]
    if kind == "note" and not text:
        raise ValueError("write something first")
    t = look(cid)
    s = t["status"]
    if s == "running" and not text:
        raise ValueError("write something first")
    if who and who != t["assignee"]:
        lanes_ok(who)
        if s == "running" and not now:
            raise ValueError("another specialist can take over only when this one is stopped")
    if text:
        lane.kanban("comment", cid, f"{KINDS[kind]}: {text}", "--author", OWNER)
    if kind == "note":
        return "Saved on the card. The next specialist who works on it reads it."
    if s == "running":
        if not now:
            (lane.STATE / f"next-{cid}").write_text("", "utf-8")
            return "Saved. It starts on this as soon as the present work ends."
        stop(cid)
    import plans
    plans.forget(cid)
    if who and who != t["assignee"]:
        lane.kanban("reassign", cid, who)
    if s not in ("ready", "todo"):
        import loops
        reopen(cid, bool(loops.on(cid)))
    return "It is on its way."


def later(cid, kind, text, who, when):
    """The same as say(), but at a time."""
    import plans
    text, t = str(text or "").strip()[:8000], look(cid)
    if t["status"] == "done" and not text:
        raise ValueError("this card is done. Write what should happen next")
    if who and who != t["assignee"]:
        lanes_ok(who)
        lane.kanban("reassign", cid, who)
    said = plans.add(when, card=cid, again=bool(text))
    if text:
        lane.kanban("comment", cid, f"{KINDS.get(kind, 'Request')}: {text}", "--author", OWNER)
    return said


def after(cid):
    """The work on a card ended. If the user added something meanwhile, it goes on with that; not if it was stopped or
    is waiting for the user."""
    flag = lane.STATE / f"next-{cid}"
    if flag.exists():
        if status(cid) == "done":
            import loops
            reopen(cid, bool(loops.on(cid)))
            lane.log(f"{cid} goes on with what the user added")
        flag.unlink(missing_ok=True)             # last, so the card never looks finished in between


def remove(cid):
    if status(cid) == "running":
        raise ValueError("stop it first")
    import loops
    import plans
    plans.forget(cid)
    loops.drop(cid, "The card was removed.")
    lane.kanban("archive", cid)
    return "Taken off the board."


def question(reason):
    """What a card that waits for the user asks: the question alone, answers to click, and the report behind it."""
    text = re.sub(r"^[a-z]+: ", "", str(reason or "").strip())
    options = re.findall(r"^OPTION: *(.+)$", text, re.M)
    ask, _, rest = re.sub(r"^OPTION: .*\n*", "", text, flags=re.M).partition("\n\n")
    return {"ask": " ".join(ask.split())[:600], "options": options[:4], "report": rest.strip()}


# --- projects
def root_of(path):
    return re.split(r"[\\/]\.worktrees[\\/]", str(path or ""))[0].rstrip("\\/")


def same(path):
    return os.path.normcase(os.path.normpath(path)) if path else ""


def notes(path=None):
    try:
        d = json.loads(NOTES.read_text("utf-8"))
    except (OSError, ValueError):
        d = {}
    return d if path is None else d.get(same(path), [])


def keep(d):
    tmp = NOTES.with_suffix(f".{uuid.uuid4().hex[:6]}")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), "utf-8")
    os.replace(tmp, NOTES)


def note(path, text):
    text = str(text or "").strip()[:2000]
    if not text:
        raise ValueError("write something first")
    d = notes()
    d.setdefault(same(path), []).append({"id": uuid.uuid4().hex[:8], "at": time.time(), "text": text})
    keep(d)
    return "Kept. Every specialist who works on this project reads it."


def drop_note(path, nid):
    d = notes()
    d[same(path)] = [n for n in d.get(same(path), []) if n["id"] != nid]
    keep(d)
    return "Removed."


def name(text, kind=""):
    first = " ".join(text.split("\n")[0].split())
    return ("Bug: " if kind == "bug" else "") + (first if len(first) <= 80 else first[:80].rsplit(" ", 1)[0] + "…")


def issue(project, kind, text, who="", later=False, plan=None, key="", loop=None):
    """A bug or a request for a project: one card, straight to a specialist, kept for later, or at a time: plan {when, repeat}.
    loop {until, most, pause}: it comes back round after round."""
    text = str(text or "").strip()[:12000]
    if not text:
        raise ValueError("write something first")
    if kind == "note":
        return {"say": note(project["path"], text)}
    who = who or lane.first_lane()
    lanes_ok(who)
    title = name(text, kind)
    if loop is not None:
        import loops
        loops.rules(**loop)
        cid = create(project, title, f"The user's goal for the project {project['name']}, in their own words:\n\n{text}\n\nRead AGENTS.md or README.md first if the project has one.", who, True, key=key)    # it starts when the loop is on, not before
        return {"card": cid, "say": loops.start(cid, **loop)}
    body = (f"The user filed this {'bug' if kind == 'bug' else 'request'} on the project {project['name']}, in their own words:\n\n{text}\n\n"
            "Read AGENTS.md or README.md first if the project has one. " +
            ("Find the cause before you change anything. Done = the cause is fixed, and you checked it in a way that would have shown the bug."
             if kind == "bug" else "Done = it works, and you checked it."))
    if plan and plan.get("repeat"):
        import plans
        return {"say": plans.add(plan["when"], plan["repeat"], make={"project": {k: project[k] for k in ("name", "path", "mode")},
                                                                    "title": title, "body": body, "who": who})}
    cid = create(project, title, body, who, bool(later or plan), key=key)
    if plan:
        import plans
        return {"card": cid, "say": plans.add(plan["when"], card=cid)}
    return {"card": cid, "say": "Kept for later. It starts when you say so." if later else "It is on its way."}


def create(project, title, body, who, later=False, after=(), key=""):
    """after: cards that must be finished first. key: asking twice with the same one gives the same card."""
    if project["mode"] == "worktree":
        slug = re.sub(r"[^a-z0-9]+", "-", re.sub(r"^bug: ", "", title.lower())).strip("-")[:28].strip("-") or "work"
        ws = f"worktree:{project['path']}\\.worktrees\\{slug}-{uuid.uuid4().hex[:4]}"
    else:
        ws = "dir:" + project["path"]
    with tempfile.TemporaryDirectory() as d:
        f = Path(d, "body.md")
        f.write_text(body, "utf-8")
        t = json.loads(lane.kanban("create", title, "--assignee", who, "--workspace", ws, "--created-by", "user", "--body-file", str(f),
                                   *(["--initial-status", "blocked"] if later else []), *[x for a in after for x in ("--parent", a)], *(["--idempotency-key", key] if key else []), "--json"))
    cid = t.get("task", t)["id"]
    if later:
        lane.kanban("schedule", cid)
    return cid


# --- the user says yes
def accept(cid):
    """Done, although the checker or the specialist was not sure."""
    if status(cid) not in ("blocked", "triage"):
        raise ValueError("this card does not wait for you")
    t = show(cid)["task"]
    more = lane.save_work(t, t["workspace_path"]) if os.path.isdir(t.get("workspace_path") or "") else ""
    lane.kanban("complete", cid, "--force", "--summary", "Accepted by you as it is." + more)
    return "Accepted."


def trust(cid):
    """The user does not mind the checker: the card counts as done with the answer it has, and what waits for it goes on."""
    if status(cid) != "running":
        return accept(cid)
    info = lane.STATE / f"card-{cid}.json"
    if not info.exists() or json.loads(info.read_text("utf-8")).get("phase") not in ("checking", "again"):
        raise ValueError("the checker is not at work on this card")
    (lane.STATE / f"card-{cid}.trust").write_text("", "utf-8")
    return "The checker is ignored. It goes on."


def merge_state(t):
    """None: nothing to merge. Otherwise the branch, and whether the project already has it."""
    ws = t.get("folder") or ""
    if t["status"] != "done" or ".worktrees" not in ws or not os.path.isdir(ws):
        return None
    branch, root = lane.git(ws, "branch", "--show-current").stdout.strip(), root_of(ws)
    if not branch:
        return None
    return {"branch": branch, "into": lane.git(root, "branch", "--show-current").stdout.strip(),
            "done": lane.git(root, "merge-base", "--is-ancestor", branch, "HEAD").returncode == 0}


def merge(cid):
    """Bring a finished card's branch into the project. On a conflict everything is put back as it was."""
    t = show(cid)["task"]
    m = merge_state({"status": t["status"], "folder": t["workspace_path"]})
    if not m or m["done"]:
        raise ValueError("there is nothing to merge")
    root = root_of(t["workspace_path"])
    if lane.git(root, "status", "--porcelain", "--untracked-files=no").stdout.strip():
        raise ValueError(f"the project has changes that are not committed yet, so the merge waits. Folder: {root}")
    r = lane.git(root, "merge", "--no-ff", "-m", f"{t['title']}\n\nFront Desk card {cid}", m["branch"])
    if r.returncode:
        lane.git(root, "merge", "--abort")
        raise ValueError(f"it does not fit together with newer work in {m['into']}. Nothing was changed. Send the card back with: bring this up to date with {m['into']}")
    return f"Merged into {m['into']}. Nothing was pushed."


# --- what the specialist gets to read
def when(t):
    return time.strftime("%d %b %H:%M", time.localtime(t))


def earlier(cid, root, name, only=None, most=4):
    """The last finished cards of this project. What a model on this PC did stays on this PC."""
    con = sqlite3.connect(f"file:{lane.DB.as_posix()}?mode=ro", uri=True, timeout=5)
    try:
        rows = con.execute("SELECT id, title, assignee, completed_at, workspace_path, (SELECT summary FROM task_runs r WHERE "
                           "r.task_id = t.id AND r.outcome = 'completed' ORDER BY r.id DESC LIMIT 1) FROM tasks t WHERE completed_at "
                           "IS NOT NULL AND id != ? AND workspace_path IS NOT NULL ORDER BY completed_at DESC LIMIT 400", (cid,)).fetchall()
    finally:
        con.close()
    mine = [r for r in rows if (only is None or r[0] in only) and same(root_of(r[4])) == same(root) and (name in PRIVATE or r[2] not in PRIVATE)]
    return [f"- {when(at)}, {who}: {title}\n  {' '.join(clean(text).split())[:500]}" for _, title, who, at, _, text in mine[:most]]


def context(cid, ws, name, scratch=False):
    """Goes in front of the card: what the user added since it was last finished, project notes, earlier work."""
    d, out = show(cid), []
    done = [r for r in d["runs"] if r["outcome"] == "completed"]
    since = max([r["started_at"] for r in done], default=0)
    new = [c for c in d["comments"] if c["author"] in (OWNER, "dashboard", "dispatcher") and c["created_at"] >= since]
    if new:
        head = ("This card was finished before. The user came back to it with what follows. Do this now; the card, its earlier "
                "results and older comments below are background. Do not repeat finished work." if done else
                "The user added this to the card after it was written. Where it differs from the card, this counts.")
        out.append("=== NEW FROM THE USER ===\n" + head + "\n" + "\n".join(f"- ({when(c['created_at'])}{', through the dispatcher' if c['author'] == 'dispatcher' else ''}) {c['body'][:4000]}" for c in new[-12:]))
    if not scratch:
        kept = notes(root_of(ws))
        if kept:
            out.append("=== THE USER'S NOTES ON THIS PROJECT ===\n" + "\n".join("- " + n["text"] for n in kept[-20:]))
        past = earlier(cid, root_of(ws), name)
        if past:
            out.append("=== EARLIER CARDS ON THIS PROJECT (background) ===\n" + "\n".join(past))
    return "\n\n".join(out) + "\n\n" if out else ""
