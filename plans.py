"""Jobs at a time of day, the night shift, and factories (a goal the local model turns into jobs, once or every night).
lane.py calls due() about once a minute. "keep" is a small helper that keeps the PC awake while something is planned for the
next 14 hours or a card runs, and looks after the clock itself if the Hermes gateway is closed.
Rules: a job the user stopped never comes back by itself; a time that passed while the PC was off for more than 2 hours is
skipped, not caught up."""
import ctypes
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path

import cards
import lane
import proof

FILE = lane.STATE / "plans.json"
REPEATS = ("", "daily", "weekdays", "weekly")
LATE = 2 * 3600
EMPTY = {"plans": [], "factories": [], "night": {"start": "00:30", "end": "07:30"}, "last": None}


def load():
    try:
        return EMPTY | json.loads(FILE.read_text("utf-8"))
    except FileNotFoundError:
        return json.loads(json.dumps(EMPTY))


class Open:
    """with Open() as d: ...  changes the file with nobody else in between."""
    def __enter__(self):
        self.k, end = lane.Lock("plans"), time.time() + 10
        while not self.k.take():
            if time.time() > end:
                raise RuntimeError("the schedule is busy, try again")
            time.sleep(0.05)
        self.d = load()
        return self.d

    def __exit__(self, kind, *_):
        try:
            if kind is None:
                tmp = FILE.with_suffix(".tmp")
                tmp.write_text(json.dumps(self.d, ensure_ascii=False, indent=1), "utf-8")
                os.replace(tmp, FILE)
        finally:
            self.k.free()


# --- time
def clock(text):
    m = re.fullmatch(r"([01]?\d|2[0-3]):([0-5]\d)", str(text or "").strip())
    if not m:
        raise ValueError("a time looks like 23:30")
    return int(m[1]), int(m[2])


def following(hhmm, now=None, weekdays=False):
    h, m = clock(hhmm)
    now = datetime.fromtimestamp(now or time.time())
    t = now.replace(hour=h, minute=m, second=0, microsecond=0)
    while t <= now or (weekdays and t.weekday() > 4):
        t = (t + timedelta(days=1)).replace(hour=h, minute=m)
    return t.timestamp()


def next_time(p):
    t = datetime.fromtimestamp(p["at"])
    while t.timestamp() <= time.time() or (p["repeat"] == "weekdays" and t.weekday() > 4):
        t += timedelta(days=7 if p["repeat"] == "weekly" else 1)
    return t.timestamp()


def at_time(when):
    """"tonight", "HH:MM" (the next one) or "YYYY-MM-DDTHH:MM"."""
    if when == "tonight":
        d = load()["night"]
        h, m = clock(d["start"])
        now = datetime.now()
        inside = in_night(d)
        return time.time() if inside else following(d["start"])
    if re.fullmatch(r"\d\d?:\d\d", str(when)):
        return following(when)
    try:
        t = datetime.fromisoformat(str(when)).timestamp()
    except ValueError:
        raise ValueError("choose a day and a time")
    if t < time.time() - 60:
        raise ValueError("that time is in the past")
    return t


def in_night(n, at=None):
    t = datetime.fromtimestamp(at or time.time())
    a, b, x = clock(n["start"]), clock(n["end"]), (t.hour, t.minute)
    return a <= x < b if a < b else x >= a or x < b


def words(t):
    d = datetime.fromtimestamp(t)
    days = (d.date() - datetime.now().date()).days
    return ("today" if days == 0 else "tomorrow" if days == 1 else d.strftime("%A %d %b")) + d.strftime(" at %H:%M")


# --- single jobs
def add(when, repeat="", card=None, make=None, again=False):
    """card: an existing one goes to work at that time. make: {project, title, body, kind, who}: a new card each time."""
    if repeat not in REPEATS:
        raise ValueError("it can repeat daily, on weekdays or weekly")
    p = {"id": uuid.uuid4().hex[:8], "at": at_time(when), "repeat": repeat, "night": when == "tonight", "card": card, "make": make, "again": again}
    if card:
        s = cards.look(card)
        if s["status"] == "running":
            raise ValueError("this card is being worked on. Add what you want, it goes on with that")
        if repeat:
            raise ValueError("a card can run once at a time. For something that repeats, use the box on the project page")
        if s["status"] in ("ready", "todo"):
            park(card)
    with Open() as d:
        d["plans"] = [x for x in d["plans"] if not card or x["card"] != card] + [p]
    helper()
    return "Planned for " + words(p["at"]) + (", then " + repeat if repeat else "") + "."


def drop(pid):
    with Open() as d:
        d["plans"] = [p for p in d["plans"] if p["id"] != pid]
    return "Taken off the schedule."


def forget(card):
    """The user stopped, started or removed this card: its planned time is gone."""
    if any(p["card"] == card for p in load()["plans"]):
        with Open() as d:
            d["plans"] = [p for p in d["plans"] if p["card"] != card]


def park(cid):
    lane.kanban("block", cid, "Kept for later.", "--kind", "needs_input")
    lane.kanban("schedule", cid)


def night(start, end):
    clock(start), clock(end)
    if start == end:
        raise ValueError("the night needs a start and an end")
    with Open() as d:
        d["night"] = {"start": start, "end": end}
        for p in d["plans"]:
            if p["night"]:
                p["at"] = following(start, weekdays=p["repeat"] == "weekdays")
    return f"The night shift runs from {start} to {end}."


# --- what is due
def due():
    d = load()
    now = time.time()
    if lane.PAUSED.exists():
        return
    todo = [p for p in d["plans"] if p["at"] <= now]
    if todo:
        with Open() as d:                        # first move the clock on, then start: a crash can skip a job, never run it twice
            todo = [p for p in d["plans"] if p["at"] <= now]
            d["plans"] = [p for p in d["plans"] if p["at"] > now or p["repeat"]]
            for p in d["plans"]:
                if p["at"] <= now:
                    p["at"] = next_time(p)
    started = []
    for p in todo:
        if now - p["at"] > LATE and not p.get("late_ok"):
            lane.log(f"planned job skipped, the PC was off or paused at its time: {p['card'] or (p['make'] or {}).get('title') or p.get('factory')}")
            continue
        try:
            if p.get("factory"):
                subprocess.Popen([sys.executable, str(lane.HERE / "plans.py"), "factory", p["factory"]], cwd=lane.HERE, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=lane.NO_WINDOW)
            elif p["card"]:
                if cards.status(p["card"]) not in ("running", "ready", "" if p.get("again") else "done"):
                    cards.reopen(p["card"])
                    started.append(p["card"])
            else:
                started.append(cards.create(**p["make"]))
        except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as e:
            lane.log(f"planned job could not start: {e}")
    if started and in_night(load()["night"]):
        tell_night(started)
    d = load()
    last = d["last"]
    if last and not last.get("closed") and not in_night(d["night"]) and now > last["at"] + 60:
        with Open() as d:
            d["last"]["closed"] = now
        for cid in last["cards"]:                # morning: what did not get its turn waits for the user
            try:
                if cards.status(cid) == "ready":
                    park(cid)
            except (ValueError, RuntimeError):
                pass


def tell_night(ids):
    with Open() as d:
        if not d["last"] or d["last"].get("closed"):
            d["last"] = {"at": time.time(), "cards": []}
        d["last"]["cards"] += [i for i in ids if i not in d["last"]["cards"]]


# --- factories
DRAFT = """You plan the work of a small team of coding agents. The user gives a goal for one project. Turn it into a plan.
Return only JSON: {"name": "2-3 words", "goal": "one line that says what is true when it worked",
"jobs": [{"title": "at most 8 words", "text": "what to do, where in the project, what done looks like and how to prove it", "who": "specialist"}],
"checks": ["2 to 4 short checks every job must pass"], "limits": ["1 to 4 short things the agents must not do"]}
Rules: at most %d jobs, fewer is better. Jobs run at the same time in separate copies, so none may need another one's result or
change the same files. Only real work that serves the goal: use what you see in the project facts, and never invent files, bugs
or results. If the goal asks to find something first (bugs, slow parts), a job may be to find and fix one kind of it. Plain words, in the
language of the goal. Specialists: %s. Use %s unless the goal names another one."""


def facts(path):
    out = [f"Folder: {path}"]
    try:
        out.append("In it: " + ", ".join(sorted(os.listdir(path))[:70]))
    except OSError:
        raise ValueError("the project folder is not there")
    for n in ("README.md", "AGENTS.md", "package.json"):
        f = Path(path, n)
        if f.is_file():
            out.append(f"--- {n}\n" + f.read_text("utf-8", errors="replace")[:3000])
    if Path(path, ".git").exists():
        out.append("--- branch and last commits\n" + lane.git(path, "log", "--oneline", "-12", "--decorate").stdout[:1500])
        out.append("--- files\n" + lane.git(path, "ls-files").stdout[:3500])
    out += ["--- the user's notes on this project"] + [n["text"] for n in cards.notes(path)] if cards.notes(path) else []
    past = cards.earlier("", path, "local")
    return "\n".join(out + (["--- last finished cards"] + past if past else []))


def draft(project, goal, most=4, past=""):
    goal = str(goal or "").strip()[:3000]
    if not goal:
        raise ValueError("say what the factory should do")
    if proof.ready():
        raise ValueError("the local model writes the plan, and it is busy or off: " + proof.ready())
    open_ = {n: c for n, c in lane.CFG["lanes"].items() if not c.get("off")}
    who = "; ".join(f"{n} ({c.get('good_for', '')})" for n, c in open_.items())
    text = f"GOAL: {goal}\n\nPROJECT: {project['name']}\n{facts(project['path'])}" + (f"\n\nWHAT EARLIER ROUNDS OF THIS FACTORY DID (do not repeat it):\n{past}" if past else "")
    for _ in range(2):
        out = proof.ask([{"role": "system", "content": DRAFT % (most, who, lane.first_lane())}, {"role": "user", "content": text[:26000]}], 5000, 240)
        try:
            p = json.loads(out[out.index("{"):out.rindex("}") + 1])
            jobs = [{"title": " ".join(str(j["title"]).split())[:90], "text": str(j["text"]).strip()[:4000],
                     "who": worker(str(j.get("who") or ""), goal, open_)} for j in p["jobs"][:most] if j.get("title") and j.get("text")]
            if jobs or past:
                return {"name": str(p.get("name") or "Factory")[:40], "goal": str(p.get("goal") or goal)[:300], "jobs": jobs,
                        "checks": [str(x)[:160] for x in p.get("checks", [])[:4]], "limits": [str(x)[:160] for x in p.get("limits", [])[:4]]}
        except (ValueError, KeyError, TypeError, AttributeError):
            continue
    raise RuntimeError("the local model gave no usable plan. Say the goal in other words and try again")


def worker(who, goal, open_):
    """The plan may use a plan with limits, or paid work, only if the user named it."""
    who = who.lower().strip()
    if who not in open_ or (lane.named_only(who) and who not in goal.lower()):
        return lane.first_lane()
    return who


def start(project, plan, wish, when="now", repeat=""):
    """when: now, tonight, HH:MM. repeat: "" once, daily, weekdays, weekly; each round the model plans new jobs."""
    jobs = [j for j in plan["jobs"] if str(j.get("text") or "").strip()][:8]
    if not jobs:
        raise ValueError("there is no job in this plan")
    for j in jobs:
        cards.lanes_ok(j["who"])
    if repeat not in REPEATS:
        raise ValueError("it can repeat daily, on weekdays or weekly")
    f = {"id": uuid.uuid4().hex[:8], "name": str(plan["name"])[:40], "goal": str(plan["goal"])[:300], "wish": str(wish)[:3000], "jobs": jobs,
         "checks": plan["checks"][:6], "limits": plan["limits"][:6], "max": len(jobs), "project": {k: project[k] for k in ("name", "path", "mode")},
         "repeat": repeat, "on": True, "made": time.time(), "cards": [], "rounds": 0, "said": ""}
    at = time.time() if when == "now" else at_time(when)
    with Open() as d:
        d["factories"].append(f)
        d["plans"].append({"id": uuid.uuid4().hex[:8], "at": at, "repeat": repeat, "night": when == "tonight", "card": None, "make": None, "factory": f["id"]})
    helper()
    if when == "now":
        due()
    return {"factory": f["id"], "say": "The factory is starting." if when == "now" else "The factory starts " + words(at) + "."}


def work(fid):
    """One round: the planned jobs, and after the first round new ones, thought up from what came out."""
    k = lane.Lock("factory-" + fid)
    if not k.take():
        return
    try:
        f = next((x for x in load()["factories"] if x["id"] == fid and x["on"]), None)
        if not f:
            return
        jobs, said = f["jobs"], ""
        if f["rounds"]:
            waiting = [c for c in f["cards"] if status(c) in ("ready", "running", "todo", "blocked", "triage")]
            if len(waiting) >= f["max"]:
                said, jobs = "No new jobs: the last ones still wait for you or are not finished.", []
            else:
                end = time.time() + 3600
                while proof.ready() and time.time() < end:
                    time.sleep(30)
                try:
                    past = "\n".join(cards.earlier("", f["project"]["path"], "local", set(f["cards"]), 12))
                    jobs = draft(f["project"], f["wish"], f["max"] - len(waiting), past)["jobs"]
                    said = "" if jobs else "Nothing left to do for this goal."
                except (ValueError, RuntimeError, OSError) as e:
                    said, jobs = f"No new jobs: {e}", []
        made = []
        for j in jobs:
            if not next((x for x in load()["factories"] if x["id"] == fid and x["on"]), None):
                break                            # stopped by the user meanwhile
            made.append(cards.create(f["project"], j["title"], job_text(f, j), j["who"]))
        with Open() as d:
            for x in d["factories"]:
                if x["id"] == fid:
                    x.update(rounds=x["rounds"] + 1, cards=(x["cards"] + made)[-60:], said=said)
        if made and in_night(load()["night"]):
            tell_night(made)
        if not next((x for x in load()["factories"] if x["id"] == fid), {"on": False})["on"]:
            for c in made:
                cards.stop(c)
        lane.log(f"factory {f['name']}: {len(made)} new cards. {said}")
        since = lane.STATE / "since"
        lane.tick(float(since.read_text()) if since.exists() else 0)
    finally:
        k.free()


def title(cid):
    return cards.look(cid)["title"]


def job_text(f, j):
    tree = f["project"]["mode"] == "worktree"
    seen = [c for c in j.get("look") or [] if status(c) != "gone"]
    after = j.get("after") if j.get("after") and status(j["after"]) != "gone" else ""
    out = j["text"]
    if j.get("kind") == "bug":
        out += "\n\nFind the cause before you change anything. Done = the cause is fixed, and you checked it in a way that would have shown the bug."
    if j.get("kind") == "review":
        out = (f"Review work of this factory. What the user wants looked at:\n{j['text']}\n\nThe work:\n"
               + "".join(f"- {title(c)} (card {c}" + (f", branch wt/{c}: see it with git diff HEAD...wt/{c}, try it with git merge --no-commit wt/{c}" if tree else "") + ")\n" for c in seen)
               + "Try the thing itself, do not only read. Do not fix anything. Write down each finding with the file and line, what goes wrong and how to see it, "
                 "the worst first, in .proof/review.md, and say plainly if there is nothing. Your answer says the same in short.")
    elif after:
        out += f"\n\nThis builds on card {after} ({title(after)})." + (f" Its work is on the branch wt/{after}: before anything else, run git merge --ff-only wt/{after}." if tree else "")
    return (f"{out}\n\nThis job is part of the factory \"{f['name']}\" in the project {f['project']['name']}. Its goal: {f['goal']}\n"
            + ("Every job must pass:\n" + "".join(f"- {c}\n" for c in f["checks"]) if f["checks"] and j.get("kind") != "review" else "")
            + ("Limits:\n" + "".join(f"- {c}\n" for c in f["limits"]) if f["limits"] else "")
            + "Other jobs run beside yours in their own copies: stay with this one.")


# --- the user changes a factory that runs
def one(fid):
    """By its number or its name."""
    fs = load()["factories"]
    f = next((x for x in fs if x["id"] == fid), None) or next((x for x in reversed(fs) if x["name"].lower() == str(fid).strip().lower()), None)
    if not f:
        raise ValueError("there is no such factory. There are: " + (", ".join(x["name"] for x in fs) or "none"))
    return f


def save(fid, fn):
    with Open() as d:
        for x in d["factories"]:
            if x["id"] == fid:
                fn(x)


def ideas(fid, text):
    """The local model cuts a wish into jobs for this factory. Nothing starts."""
    f = one(fid)
    now = "\n".join("- " + j["title"] for j in f["jobs"]) + "\n" + "\n".join(f"- {title(c)}" for c in f["cards"][-20:] if status(c) != "gone")
    return {"jobs": draft(f["project"], f"{text}\n(This is added to a factory whose goal is: {f['goal']})", 4, now)["jobs"]}


def wanted(fid, jobs):
    """What the user asked for, checked. Raises when something is missing; quick, so a form can wait for it."""
    f, new = one(fid), []
    for j in jobs[:8]:
        text = str(j.get("text") or "").strip()[:8000]
        kind = j.get("kind") if j.get("kind") in ("bug", "review", "loop") else "request"
        loop = {k: j.get("loop", {}).get(k) or 0 for k in ("until", "most", "pause")} if kind == "loop" else None
        if loop:
            import loops
            loops.rules(**loop)
        if not text:
            raise ValueError("write something first")
        cards.lanes_ok(j["who"])
        first = " ".join(str(j.get("title") or text.split("\n")[0]).split())
        title = first if len(first) <= 80 else first[:80].rsplit(" ", 1)[0] + "…"
        mine = [c for c in f["cards"] if status(c) != "gone"]
        look = [c for c in (j.get("look") or mine) if c in mine] if kind == "review" else []
        if kind == "review" and not look:
            raise ValueError("there is no work in this factory yet that could be reviewed")
        new.append({"title": {"bug": "Bug: ", "review": "Review: "}.get(kind, "") + title, "text": text, "who": j["who"], "kind": kind,
                    "after": j.get("after") if j.get("after") in mine and not loop else None, "look": look, "loop": loop})
    if not new:
        raise ValueError("write something first")
    return f, new


def extend(fid, jobs, key=""):
    """New jobs for a factory: {text, who, kind: request, bug or review, after: card, look: [cards]}. They start as soon as there is room."""
    f, new = wanted(fid, jobs)
    if not f["rounds"] and f["on"] and not any(j["loop"] for j in new):    # not begun yet: they join the plan
        save(f["id"], lambda x: x["jobs"].extend(new))
        return f"Added. {'It starts' if len(new) == 1 else 'They start'} with the factory."
    made = []
    for n, j in enumerate(new):
        waits = [c for c in j["look"] if status(c) in ("ready", "running", "todo")] if j["kind"] == "review" else [j["after"]] if j["after"] else []
        cid = cards.create(f["project"], j["title"], job_text(f, j), j["who"], bool(j["loop"]), after=waits, key=key and f"{key}-{n}")
        made.append(cid)
        if j["loop"]:
            import loops
            loops.start(cid, **j["loop"])
        save(f["id"], lambda x: x.update(cards=[c for c in x["cards"] if c != cid] + [cid], on=True, said=""))
    since = lane.STATE / "since"
    lane.tick(float(since.read_text()) if since.exists() else 0)
    lane.log(f"factory {f['name']}: the user added {len(made)}: {', '.join(made)}")
    return "Added." if all(status(c) != "todo" for c in made) else "Added. It starts when the work before it is finished."


def take_out(fid, what):
    """what: a card of the factory that nobody works on, or the title of a job that is not a card yet."""
    f = one(fid)
    if what in f["cards"]:
        if status(what) == "running":
            raise ValueError("an agent works on this. Stop it on its card first")
        if status(what) != "gone":
            cards.remove(what)
        save(f["id"], lambda x: x.update(cards=[c for c in x["cards"] if c != what]))
        return "Taken out of the factory."
    if f["rounds"] or what not in [j["title"] for j in f["jobs"]]:
        raise ValueError("there is no such planned job")
    if len(f["jobs"]) == 1:
        raise ValueError("this is the last job. Stop the factory instead")
    save(f["id"], lambda x: x.update(jobs=[j for j in x["jobs"] if j["title"] != what]))
    return "Taken out of the plan."


def rules(fid, goal=None, checks=None, limits=None):
    """Another goal, checks or limits: for what is planned and for later rounds. What runs now keeps what it was given."""
    f, new = one(fid), {}
    if goal is not None:
        if not str(goal).strip():
            raise ValueError("the factory needs a goal")
        new = {"goal": str(goal).strip()[:300]} | ({"wish": str(goal).strip()[:3000]} if str(goal).strip() != f["goal"] else {})
    for k, v in (("checks", checks), ("limits", limits)):
        if v is not None:
            new[k] = [str(x).strip()[:160] for x in v if str(x).strip()][:8]
    save(f["id"], lambda x: x.update(new))
    f = one(f["id"])
    text = f"The factory's rules changed; these count now. Goal: {f['goal']}\nEvery job must pass:\n" + "\n".join("- " + c for c in f["checks"]) + "\nLimits:\n" + "\n".join("- " + c for c in f["limits"])
    for c in f["cards"]:
        if status(c) in ("ready", "todo"):
            lane.kanban("comment", c, text, "--author", cards.OWNER)
    return "Saved. It counts for every job that has not started yet."


def status(cid):
    try:
        return cards.status(cid)
    except ValueError:
        return "gone"


def stop(fid):
    """Off: no more rounds, and its cards stop now."""
    with Open() as d:
        d["plans"] = [p for p in d["plans"] if p.get("factory") != fid]
        f = next((x for x in d["factories"] if x["id"] == fid), None)
        if not f:
            raise ValueError("there is no such factory")
        f["on"] = False
    import loops
    for c in f["cards"]:
        if status(c) in ("ready", "running", "todo") or loops.on(c):
            try:
                cards.stop(c)
            except (ValueError, RuntimeError):
                pass
    return f"{f['name']} is stopped. Its cards stay on the board."


def remove(fid):
    stop(fid)
    with Open() as d:
        d["factories"] = [f for f in d["factories"] if f["id"] != fid]
    return "Removed. Its cards stay on the board."


# --- awake
def helper():
    """Start the helper if something is coming up and it is not there yet."""
    if soon():
        k = lane.Lock("awake")
        if k.take():
            k.free()
            subprocess.Popen([sys.executable, str(lane.HERE / "plans.py"), "keep"], cwd=lane.HERE, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, creationflags=lane.NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP)


def soon():
    import loops
    return (any(p["at"] < time.time() + 14 * 3600 for p in load()["plans"]) or loops.awake()) and not lane.PAUSED.exists()


def keep():
    k = lane.Lock("awake")
    if not k.take():
        return
    born = max(f.stat().st_mtime for f in lane.HERE.glob("*.py"))
    while soon() or lane.running():
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)    # the PC stays awake; the screen may go dark
        since = lane.STATE / "since"
        try:
            lane.tick(float(since.read_text()) if since.exists() else 0)
        except (OSError, RuntimeError, ValueError, sqlite3.Error, subprocess.SubprocessError) as e:
            lane.log(f"clock: {e}")
        if max(f.stat().st_mtime for f in lane.HERE.glob("*.py")) != born:    # new version: hand over
            k.free()
            helper()
            return
        time.sleep(30)
    ctypes.windll.kernel32.SetThreadExecutionState(0x80000000)
    k.free()


def view():
    """For the window."""
    d = load()
    return {"plans": sorted(({**{k: p.get(k) for k in ("id", "at", "repeat", "night", "card", "factory")}, "title": (p.get("make") or {}).get("title"),
                              "project": ((p.get("make") or {}).get("project") or {}).get("name"), "who": (p.get("make") or {}).get("who")} for p in d["plans"]),
                            key=lambda p: p["at"]),
            "factories": [{**{k: f[k] for k in ("id", "name", "goal", "jobs", "checks", "limits", "repeat", "on", "made", "cards", "rounds", "said")},
                           "project": f["project"]["name"]} for f in d["factories"]],
            "night": d["night"] | {"now": in_night(d["night"])}, "last": d["last"]}


if __name__ == "__main__":
    if sys.argv[1] == "keep":
        keep()
    elif sys.argv[1] == "factory":
        work(sys.argv[2])
