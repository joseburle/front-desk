"""Loops: a card that goes back to the waiting queue every time it finishes a round, and that can put new cards on the board
(requests, bugs, reviews) for any specialist. Its next round starts when the cards it handed out are finished.

lane.py asks for the text a round begins with (brief), takes what the round handed out (take) and calls step() about once a minute.
Kept in state/loops.json. While a loop waits, its card is simply "done" in Hermes, so when a loop ends nothing has to be undone.
Rules: whatever the user stops ends the loop; a card that waits for the user holds only itself; after a restart of Hermes a loop
that was between two rounds stops instead of starting by itself; what a last round hands out is kept for later, not started."""
import json
import os
import re
import shutil
import sqlite3
import subprocess
import time
from datetime import datetime
from pathlib import Path

import cards
import lane

FILE = lane.STATE / "loops.json"
MOST, EMPTY_ROUNDS = 6, 3                        # cards per round; rounds in a row in which nothing came out
KINDS = ("request", "bug", "review")
seen = [None, {}]


def load():
    """{card: loop}. Read often, so only when the file changed."""
    try:
        m = FILE.stat().st_mtime_ns
    except OSError:
        return {}
    if seen[0] != m:
        seen[:] = [m, json.loads(FILE.read_text("utf-8"))]
    return json.loads(json.dumps(seen[1]))


class Open:
    """with Open() as d: ...  changes the file with nobody else in between."""
    def __enter__(self):
        self.k, end = lane.Lock("loops"), time.time() + 10
        while not self.k.take():
            if time.time() > end:
                raise RuntimeError("the loops are busy, try again")
            time.sleep(0.05)
        seen[0] = None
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


def change(cid, **new):
    with Open() as d:
        if cid in d:
            d[cid].update(new)


def on(cid):
    x = load().get(cid)
    return x if x and x["on"] else None


def row(cid):
    con = sqlite3.connect(f"file:{lane.DB.as_posix()}?mode=ro", uri=True, timeout=5)
    con.row_factory = sqlite3.Row
    try:
        t = con.execute("SELECT * FROM tasks WHERE id = ?", (cid,)).fetchone()
        runs = con.execute("SELECT id, summary, started_at, ended_at FROM task_runs WHERE task_id = ? AND outcome = 'completed' ORDER BY id", (cid,)).fetchall()
    finally:
        con.close()
    return t, runs


# --- what the user does
def clock(until):
    """HH:MM (the next one) or YYYY-MM-DDTHH:MM, or nothing."""
    import plans
    return plans.at_time(until) if until else 0


def rules(until="", most=0, pause=0):
    most, pause = int(most or 0), int(pause or 0)
    if not 0 <= most <= 500 or not 0 <= pause <= 1440:
        raise ValueError("choose fewer rounds or a shorter pause")
    return {"until": clock(until), "most": most, "pause": pause}


def start(cid, until="", most=0, pause=0, base=()):
    """Make a card go round and round. base: commits or branches its work starts from. One that is finished, stopped or kept for later starts its first round now."""
    new, (t, runs) = rules(until, most, pause), row(cid)
    if not t or t["status"] == "archived":
        raise ValueError("there is no such card")
    with Open() as d:
        old = d.get(cid)
        if old and old["on"]:                    # only other limits
            old.update(new)
        else:
            d[cid] = {"on": True, "made": time.time(), "round": 0, "last": runs[-1]["id"] if runs else 0, "cards": (old or {}).get("cards", []), "ended": 0,
                      "empty": 0, "done": "", "note": "", "base": list(base), **new}
            (lane.STATE / f"loop-{cid}.json").unlink(missing_ok=True)    # left from an earlier loop that was stopped
        for k in list(d)[:-200]:
            if not d[k]["on"]:
                del d[k]
    if old and old["on"] and t["status"] != "scheduled":
        return "Saved."
    if t["status"] not in ("ready", "todo", "running"):
        import plans
        plans.forget(cid)
        cards.reopen(cid)
    helper()
    lane.log(f"loop {cid} is on")
    return "The loop is on."


def end(cid, why="You ended the loop."):
    """No more rounds. A round that runs now may finish."""
    if not on(cid):
        raise ValueError("this card is not a loop")
    change(cid, on=False, done=why)
    return "The loop is over." if cards.status(cid) != "running" else "This round is the last one."


def drop(cid, why="You stopped the loop."):
    """The user stopped or removed the card itself."""
    if on(cid):
        change(cid, on=False, done=why)
        (lane.STATE / f"loop-{cid}.json").unlink(missing_ok=True)
        return True


def helper():
    import plans
    plans.helper()


def awake():
    """Is a loop on that will go on without the user?"""
    for cid, x in load().items():
        if x["on"]:
            try:
                if cards.status(cid) in ("ready", "running", "done", "todo", *(["scheduled"] if x.get("rest") else [])):
                    return True
            except ValueError:
                pass
    return False


# --- between two rounds
def busy(ids, states):
    con = sqlite3.connect(f"file:{lane.DB.as_posix()}?mode=ro", uri=True, timeout=5)
    try:
        return con.execute(f"SELECT COUNT(*) FROM tasks WHERE status IN ({','.join('?' * len(states))}) AND id IN ({','.join('?' * len(ids))})", (*states, *ids)).fetchone()[0]
    finally:
        con.close()


def status(cid):
    try:
        return cards.status(cid)
    except ValueError:
        return "gone"


def step(since):
    for cid, x in load().items():
        try:
            if x["on"] or (lane.STATE / f"loop-{cid}.json").exists():
                one(cid, since)
        except (ValueError, RuntimeError, OSError, sqlite3.Error, subprocess.SubprocessError) as e:
            lane.log(f"loop {cid}: {e}")


def over(x, at=None):
    if x["until"] and (at or time.time()) >= x["until"]:
        return "Its time is up."
    if x["most"] and x["round"] >= x["most"]:
        return f"It did its {x['most']} rounds."
    return ""


def one(cid, since):
    k = lane.Lock("loop-" + cid)
    if not k.take():
        return
    try:
        t, runs = row(cid)
        x = load()[cid]
        if not t or t["status"] == "archived":
            return drop(cid, "The card was removed.")
        fresh = [r for r in runs if r["id"] > x["last"]]
        if fresh:                                # a round is over
            text = fresh[-1]["summary"] or ""
            x.update(round=x["round"] + len(fresh), last=fresh[-1]["id"], ended=fresh[-1]["ended_at"] or time.time())
            box = lane.STATE / f"loop-{cid}.json"
            out = json.loads(box.read_text("utf-8")) if box.exists() else {}
            x["empty"] = 0 if out.get("cards") or "(nothing new to commit)" not in text or x["pause"] else x["empty"] + 1
            stop = "The goal is reached." if out.get("finished") else over(x) or ("Three rounds in a row brought nothing new." if x["empty"] >= EMPTY_ROUNDS else "")
            change(cid, **{n: x[n] for n in ("round", "last", "ended", "empty")}, **({"on": False, "done": stop} if stop and x["on"] else {}))
            lane.log(f"loop {cid}: round {x['round']} is over. {stop}")
        issue(cid, t)
        x = on(cid)
        if not x or t["status"] != "done" and not (t["status"] == "scheduled" and x.get("rest")):
            return
        if over(x):
            return change(cid, on=False, done=over(x))
        if busy(x["cards"], ("ready", "running")) or time.time() < max(x["ended"] + x["pause"] * 60, x.get("rest", 0)):
            return
        if x["ended"] and x["ended"] < since and not x.get("rest"):
            return change(cid, on=False, done="Hermes was restarted between two rounds.")
        cards.reopen(cid, True)
        change(cid, rest=0)
    finally:
        k.free()


def issue(cid, t):
    """Put what the round handed out on the board. A crash in between makes no card twice: each has its own key."""
    box = lane.STATE / f"loop-{cid}.json"
    if not box.exists():
        return
    import plans
    out, x = json.loads(box.read_text("utf-8")), load()[cid]
    if out["round"] > x["round"]:                # that round is not over yet
        return
    f = next((f for f in plans.load()["factories"] if cid in f["cards"]), None)
    root = cards.root_of(t["workspace_path"])
    project = f["project"] if f else {"name": root.replace("\\", "/").rsplit("/", 1)[-1], "path": root, "mode": "worktree" if t["workspace_kind"] == "worktree" else "dir"}
    made = []
    for n, j in enumerate(out.get("cards", [])):
        after = [made[i - 1] for i in j["after"] if 0 < i <= len(made)]
        new = cards.create(project, {"bug": "Bug: ", "review": "Review: "}.get(j["kind"], "") + j["title"], text(cid, t, j, f, after, project["mode"] == "worktree"), j["who"],
                           later=not x["on"], after=after if x["on"] else (), key=f"loop-{cid}-{out['round']}-{n}")
        made.append(new)
        with Open() as d:
            d[cid]["cards"] = [c for c in d[cid]["cards"] if c != new][-199:] + [new]
        if f:
            plans.save(f["id"], lambda y: y.update(cards=[c for c in y["cards"] if c != new] + [new]))
    if made:
        lane.log(f"loop {cid}: {len(made)} new cards: {', '.join(made)}")
    box.unlink(missing_ok=True)


def text(cid, t, j, f, after, tree):
    out = j["text"]
    if j["kind"] == "bug":
        out += "\n\nFind the cause before you change anything. Done = the cause is fixed, and you checked it in a way that would have shown the bug."
    if j["kind"] == "review":
        out += ("\n\nThis is a review. Try the thing itself, do not only read. Do not fix anything. Write down each finding with the file and line, what goes wrong and how to "
                "see it, the worst first, in .proof/review.md, and say plainly if there is nothing. Your answer says the same in short.")
    if after:
        out += "\n\nThis comes after: " + "; ".join(f"{cards.look(c)['title']} (card {c})" for c in after) + "."
    out += f"\n\nThis card was handed out by the loop \"{t['title']}\" (card {cid})."
    if tree:
        out += " What the loop made so far is already in your folder; build on it."
    if f:
        out += (f" It is part of the factory \"{f['name']}\". Its goal: {f['goal']}\n" + ("Every job must pass:\n" + "".join(f"- {c}\n" for c in f["checks"]) if f["checks"] and j["kind"] != "review" else "")
                + ("Limits:\n" + "".join(f"- {c}\n" for c in f["limits"]) if f["limits"] else ""))
    return out + " Do this one thing; the rest is on other cards."


# --- one branch for the whole loop: finished work comes together in the loop's own folder
def of(cid):
    """The loop that handed out this card."""
    return next((c for c, x in load().items() if cid in x["cards"]), None)


def merge(ws, branch):
    """"" when it is in, else what did not fit. A conflict leaves everything as it was."""
    if lane.git(ws, "rev-parse", "--verify", "-q", branch).returncode or not lane.git(ws, "merge-base", "--is-ancestor", branch, "HEAD").returncode:
        return ""
    r = lane.git(ws, "merge", "--no-edit", branch)
    if not r.returncode:
        return ""
    clash = lane.git(ws, "diff", "--name-only", "--diff-filter=U").stdout.split("\n")
    lane.git(ws, "merge", "--abort")
    return f"{branch} does not fit ({', '.join(c for c in clash[:8] if c) or (r.stderr or r.stdout).strip()[-200:]})"


def gather(cid):
    """Bring the project's newest state and the finished cards of a loop into the loop's folder. -> what did not fit."""
    t, _ = row(cid)
    ws = t["workspace_path"] or ""
    if t["workspace_kind"] != "worktree" or not os.path.isdir(ws):
        return []
    k = lane.Lock("gather-" + cid)
    while not k.take():
        time.sleep(0.5)
    try:
        lane.save_work(dict(t), ws)
        main = lane.git(cards.root_of(ws), "rev-parse", "HEAD").stdout.strip()
        return [w for w in [merge(ws, main) if main else ""] + [merge(ws, b) for b in load()[cid].get("base", [])] + [merge(ws, "wt/" + c) for c in load()[cid]["cards"] if status(c) == "done"] if w]
    finally:
        k.free()


def before(cid, task, ws):
    """Called when a card begins: a loop gathers its finished work, a card of a loop starts from what the loop has. -> text for the specialist."""
    if on(cid):
        return brief(cid, task, ws, gather(cid))
    boss = of(cid)
    if not boss or task["workspace_kind"] != "worktree":
        return ""
    if status(boss) != "running":
        gather(boss)
    bad = merge(ws, "wt/" + boss)
    return f"=== THE LOOP'S WORK ===\nIt could not be brought into your folder: {bad}. Bring it together yourself first if you need it.\n\n" if bad else ""


# --- what a round gets to read, and what it leaves
def open_lanes(t):
    """Specialists a round may give work to. A plan with limits, or paid work, only when the user named it."""
    said = " ".join([t["title"] or "", t["body"] or ""] + [c["body"] for c in cards.show(t["id"])["comments"] if c["author"] == cards.OWNER]).lower()
    return {n: c.get("good_for", "") for n, c in lane.CFG["lanes"].items() if not c.get("off") and (not lane.named_only(n) or n in said or n == t["assignee"])}


def brief(cid, task, ws, bad):
    x, now = on(cid), time.time()
    n, last = x["round"] + 1, bool(x["most"] and x["round"] + 1 >= x["most"])
    limits = [f"until {datetime.fromtimestamp(x['until']):%d %b %H:%M}" if x["until"] else "", f"for {x['most']} rounds at most" if x["most"] else ""]
    out = [f"=== THIS CARD IS A LOOP. ROUND {n} ===",
           f"It is {datetime.fromtimestamp(now):%d %b %H:%M}. This card comes back to you round after round, {' and '.join(w for w in limits if w) or 'until the user stops it'}. The card below is the "
           "goal of the whole loop, not of one round.",
           "One round: see where the goal stands now, choose what helps it most, do it or hand it out, check it, end. The Front Desk starts the next round. So do not repeat, "
           "wait or keep watch yourself, and do not try to do everything now. RESULT: DONE means that this round is finished."]
    if last:
        out.append("This is the last round. Hand out no more cards: finish, check the whole and sum up what was reached.")
    else:
        who = "; ".join(f"{k} ({v})" for k, v in open_lanes(dict(task)).items())
        out.append(f"To put cards on the board, write {Path(ws, '.loop', 'cards.json')} : a JSON list, at most {MOST}, of\n"
                   '{"title": "at most 8 words", "text": "what to do, where, what done looks like and how to prove it", "kind": "request, bug or review", "who": "specialist", "after": [1]}\n'
                   f"after is optional: the numbers of cards in this list that must be finished first. Each card is one finished piece of work, understandable without you. Specialists: {who}. "
                   "The Front Desk puts them on the board when your round ends, and your next round starts when they are finished. If the card asks you to open cards, do it this way, "
                   "and do not do that work a second time yourself. No file means no cards.")
    out.append("Keep what later rounds must know (plan, findings, what was tried) in your answer: the next round reads it. When the goal of the whole loop is reached and you have "
               "checked that, write a line LOOP: FINISHED above the RESULT line.")
    if x["note"]:
        out.append("From the last round: " + x["note"])
    if task["workspace_kind"] == "worktree":
        out.append("The finished work of the cards below is already together in your folder." + (" Except: " + "; ".join(bad) + ". Bring that together by hand, or open a card for it." if bad else ""))
    if x["cards"]:
        out.append("Cards this loop handed out, newest last:\n" + "\n".join(filter(None, map(told, x["cards"][-20:]))))
    done = [r for r in row(cid)[1] if r["id"] <= x["last"]][-min(3, x["round"]):] if x["round"] else []
    if done:
        out.append("What your last rounds said:\n" + "\n".join(f"- ({cards.when(r['ended_at'])}) {cards.clean(r['summary'])[:1500]}" for r in done))
    return "\n".join(out) + "\n\n"


def told(c):
    t, runs = row(c)
    if not t or t["status"] == "archived":
        return ""
    state = {"done": "done", "blocked": "waits for the user", "triage": "waits for the user", "scheduled": "kept for later"}.get(t["status"], t["status"])
    return f"- {c} {t['title']} ({t['assignee']}, {state})" + (": " + cards.short(runs[-1]["summary"], 220) if t["status"] == "done" and runs else "")


def take(cid, ws, body):
    """Out of the folder, into the state: the cards this round hands out, and whether it says that the goal is reached. -> body without the marks, and titles."""
    src, x = Path(ws, ".loop"), load().get(cid)
    rows, note = [], ""
    f = src / "cards.json"
    if f.is_file():
        try:
            rows, note = read(f.read_text("utf-8-sig"), cid)
        except (ValueError, TypeError, AttributeError, KeyError) as e:
            note = f"your cards file could not be read ({str(e)[:150]}), so no card was made."
    shutil.rmtree(src, ignore_errors=True)
    finished = bool(re.search(r"^[\s*]*LOOP: *FINISHED", body, re.M))
    box = lane.STATE / f"loop-{cid}.json"
    tmp = box.with_suffix(".tmp")
    tmp.write_text(json.dumps({"round": x["round"] + 1, "at": time.time(), "cards": rows, "finished": finished}, ensure_ascii=False), "utf-8")
    os.replace(tmp, box)
    change(cid, note=note)
    body = re.sub(r"^[\s*]*LOOP: *FINISHED.*$", "", body, flags=re.M).strip()
    return body, [r["title"] for r in rows]


def read(raw, cid):
    d = json.loads(raw)
    d = d.get("cards", [d]) if isinstance(d, dict) else d
    t = dict(row(cid)[0])
    may, rows, note = open_lanes(t), [], ""
    for j in d[:MOST]:
        title, body = " ".join(str(j.get("title") or "").split()), str(j.get("text") or j.get("body") or "").strip()
        if not (title or body):
            continue
        who = str(j.get("who") or "").lower().strip()
        title = re.sub(r"^(bug|review|request): *", "", title or body.split("\n")[0], flags=re.I)
        after = j.get("after") or []
        rows.append({"title": title if len(title) <= 80 else title[:80].rsplit(" ", 1)[0] + "…", "text": (body or title)[:8000], "kind": j.get("kind") if j.get("kind") in KINDS else "request",
                     "who": who if who in may else t["assignee"] if t["assignee"] in may else lane.first_lane(),
                     "after": [int(n) for n in (after if isinstance(after, list) else [after]) if str(n).isdigit()]})
    if len(d) > MOST:
        note = f"only the first {MOST} of your {len(d)} cards were made."
    return rows, note


def for_checker(titles):
    return ("This card is a loop: it comes back round after round. Judge only this round. It is fine when the round moved the goal and says honestly where it stands; the whole goal "
            "need not be reached, and handing out cards counts as work. "
            + ("The program saw this round hand out these cards: " + "; ".join(titles) if titles else "The program saw no new cards in this round.") + "\n\n")


def view(x):
    """For the window: one short state."""
    if not x:
        return None
    open_ = busy(x["cards"], ("ready", "running")) if x["on"] and x["cards"] else 0
    return {k: x[k] for k in ("on", "round", "until", "most", "pause", "done")} | {"open": open_, "cards": len(x["cards"]), "next": max(x["ended"] + x["pause"] * 60 if x["pause"] and x["ended"] else 0, x.get("rest", 0))}


def again_at(text, now=None):
    """The time at which a used-up allowance is back, as the specialist's program says it. 0: it does not say, or not within six hours."""
    m = re.search(r"usage limit[^\n]*?try again at (\d{1,2}):(\d\d) ?([AP])M", text or "", re.I)
    if not m:
        return 0
    now = now or time.time()
    at = datetime.fromtimestamp(now).replace(hour=int(m[1]) % 12 + 12 * (m[3].upper() == "P"), minute=int(m[2]), second=0, microsecond=0).timestamp()
    at += 86400 if at < now else 0
    return at + 60 if at - now < 6 * 3600 else 0


def rest(cid, at):
    """A loop, or a card it handed out, ran into a used-up allowance (the card is blocked now): it goes on by itself when that is back,
    as long as the user lets the loop run. Any other card waits for the user."""
    boss = cid if on(cid) else of(cid)
    x = boss and on(boss)
    if not x or not at or (x["until"] and at >= x["until"]):
        return False
    import plans
    change(boss, rest=at + 120)                  # its cards first; one() starts the loop itself when they are finished
    if cid != boss:
        plans.add(datetime.fromtimestamp(at).strftime("%Y-%m-%dT%H:%M"), card=cid)
    lane.kanban("schedule", cid)
    lane.log(f"loop {boss}: {cid} goes on {plans.words(at)}, the allowance is used up")
    return True


def heard(cid, why):
    """The checker did not accept a round: the next one gets to know."""
    x = load().get(cid)
    if x:
        change(cid, note=(x["note"] + " " if x["note"] else "") + f"the checker was not convinced: {why}")
