"""The Front Desk window: the flying-agents board and the chat with the dispatcher. Reads the Hermes kanban board (what the
user does to a card or a project goes through ../cards.py), serves the page on this PC only (127.0.0.1, port 8941) and pushes every change to it. Closes itself 10 minutes after the last window is closed.
Python standard library and Pillow.   server.py          run      server.py --open   run if needed and open the window"""
import json
import os
import re
import secrets
import socket
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    import PIL  # noqa: F401
except ImportError:
    raise SystemExit("Pillow is missing. Run: python -m pip install pillow")

HERE = Path(__file__).resolve().parent
sys.path.insert(1, os.environ.get("FRONTDESK_DIR") or str(HERE.parent))
import lane  # noqa: E402  (the Front Desk runner: lanes, pause switch, graphics card rule)
import loops  # noqa: E402  (cards that come back round after round)
import cards  # noqa: E402  (stop a card, add to it, file something on a project)
import phone  # noqa: E402  (the phone app: connecting it, and messages to it)
import plans  # noqa: E402  (times, night shift, factories)
import proof  # noqa: E402  (what the specialists show, and the checker)
import update  # noqa: E402  (puts changes to this window live, and takes them back)
from chat import Chat, Ears  # noqa: E402
from outbox import Outbox  # noqa: E402  (what the user put down and is still on its way)
from projects import Projects, media_type, kind_of, name_of  # noqa: E402
from tools import Desk  # noqa: E402
import work  # noqa: E402  (what an agent does, step by step, and what it changed)

PORT = lane.PORT
DB = lane.DB
CHECK = bool(os.environ.get("FRONTDESK_CHECK"))  # update.py is trying out a change: look, but do nothing for real
COLS = ("id, title, status, assignee, created_by, created_at, started_at, completed_at, workspace_kind, workspace_path, idempotency_key")
latest, version, clients = {}, 0, 0
last_seen = time.time()
changed = threading.Condition()


def ring():
    with changed:
        changed.notify_all()


WEB = Path(os.environ.get("FRONTDESK_WEB") or HERE / "web")
shows = []                                       # things the dispatcher opened on the screen: (number, what)


def show(d):
    with changed:
        shows.append((len(shows) + 1, d))
        changed.notify_all()


projects = Projects(lane, ring)
desk = Desk(projects, lambda: latest, show, lambda cid, do: change(cid, do), cards, lambda p: project_cards(p), lambda i: card(i))
chat, ears = Chat(lane, ring), Ears(lane)


def put_card(row):
    b = row["body"]
    if "id" in b:
        plans.extend(b["id"], b["jobs"], row["id"])
    else:
        cards.issue(b["project"], b["kind"], b["text"], b["who"], b["later"], key=row["id"] + "-0", loop=b.get("loop"))


def split(row, stopped):
    if not proof.MODEL or not proof.URL:
        raise ValueError(proof.ready())
    while proof.ready():                         # another model is loaded, or a heavy job has the graphics card
        if stopped():
            return []
        time.sleep(5)
    return plans.ideas(row["factory"], row["body"]["text"])["jobs"]


outbox = Outbox(lane.STATE / "outbox", put_card, split, ring, lambda row, why: chat.add(
    "note", f"This card could not be added: {why}\n\n" + "\n\n".join(j["text"] for j in row["body"].get("jobs") or [row["body"]])))


def key():
    """The password the dispatcher's tools use to reach this window. Made once, stays on this PC."""
    f = lane.STATE / "desk-key"
    if not f.exists():
        lane.STATE.mkdir(exist_ok=True)
        f.write_text(secrets.token_urlsafe(32), "utf-8")
    return f.read_text("utf-8")


chat.tools = [{"type": "http", "name": "desk", "url": f"http://127.0.0.1:{PORT}/mcp",
               "headers": [{"name": "X-Desk-Key", "value": key()}]}]


def change(cid, do):
    """Put a waiting change to this window live, take one back, or put it back. Runs apart, because it may restart us."""
    row = next((r for r in update.load() if r["card"] == cid), None)
    if not row or row.get("busy") or (do == "use") != (row["state"] == "waiting"):
        raise ValueError("that change cannot be changed right now")
    subprocess.Popen([sys.executable, str(Path(update.__file__)), "use" if do == "use" else "flip", cid], cwd=update.HERE,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     creationflags=subprocess.CREATE_NO_WINDOW)


def build():
    """Changes when the page's files change; open windows then load the new version by themselves."""
    return max(int(f.stat().st_mtime * 1000) for f in WEB.iterdir())


def engine():
    files = [f for f in HERE.glob("*.py") if f.name != "ears.py"] + [Path(lane.__file__), Path(cards.__file__), Path(plans.__file__), Path(loops.__file__), Path(proof.__file__), Path(phone.__file__), lane.CONFIG]
    return max(int(f.stat().st_mtime * 1000) for f in files)


BORN = engine()


def restart():
    """The engine's own files changed: hand over to a fresh copy. The page reconnects by itself."""
    chat.close()
    ears.close()
    subprocess.Popen([sys.executable, str(HERE / "server.py"), "--after", str(os.getpid())], stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    os._exit(0)


def connect():
    con = sqlite3.connect(f"file:{DB.as_posix()}?mode=ro", uri=True, timeout=2, check_same_thread=False)
    con.row_factory = sqlite3.Row
    return con


def project(t):
    p = (t["workspace_path"] or "").replace("\\", "/").rstrip("/")
    if t["workspace_kind"] == "scratch" or not p:
        return ""
    return name_of(p.split("/.worktrees/")[0])


def brief(t):
    d = {k: t[k] for k in ("id", "title", "status", "assignee", "created_by", "created_at", "started_at", "completed_at")}
    if d["status"] == "triage":                  # Hermes parks a card there after two questions in a row; here it simply waits for the user
        d["status"] = "blocked"
    if (t["idempotency_key"] or "").startswith("new-"):
        d["was"] = t["idempotency_key"]              # the number it had while it was on its way
    x = loops.load().get(t["id"])
    if x:
        d["loop"] = loops.view(x)
        if x["on"] and d["status"] == "done":
            d["status"] = "scheduled"            # between two rounds it stands in the waiting queue
    d |= {"project": project(t), "next": (lane.STATE / f"next-{t['id']}").exists()}
    if d["status"] == "running":
        try:
            d["phase"] = json.loads((lane.STATE / f"card-{t['id']}.json").read_text("utf-8")).get("phase", "")
        except (OSError, ValueError):
            d["phase"] = ""
        d["doing"] = doing(t["id"], t["workspace_path"], t["assignee"], t["started_at"])
    elif d["status"] in ("done", "blocked"):
        c = proof.rounds(t["id"])
        if c:
            d["proof"], d["shown"] = c[-1].get("ok"), next((f"{c[-1]['n']}/{f}" for f in c[-1]["files"] if f.lower().endswith(proof.PICTURES)), "")
    return d


tails = {}                                       # card -> (time, lines): what a specialist did last, read from its own log


def run_of(cid):
    """The latest run of a card: who, where, since when, still running."""
    with connect() as con:
        t = con.execute("SELECT status, assignee, workspace_path, started_at FROM tasks WHERE id = ?", (cid,)).fetchone()
        r = con.execute("SELECT profile, started_at FROM task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 1", (cid,)).fetchone()
    if not t:
        raise ValueError("not found")
    return (r and r["profile"]) or t["assignee"], t["workspace_path"] or "", (r and r["started_at"]) or t["started_at"] or 0, t["status"] == "running"


SHORT = {"run": "", "edit": "Changes ", "read": "Reads "}


def doing(cid, ws, who, since):
    """The last few things the specialist did, one short line each."""
    at, lines = tails.get(cid, (0, []))
    if time.time() - at < 3.5:
        return lines
    try:
        who, ws, since, _ = run_of(cid)
        rows = work.steps(cid, who, ws, since, True)["steps"][-6:]
        lines = [" ".join((SHORT.get(r["kind"], "") + (r["title"] or r["text"])).split())[:160] for r in rows]
    except (OSError, ValueError, sqlite3.Error):
        lines = []
    if not lines:                                # no record yet: what the program printed
        try:
            text = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", tail(lane.LOGS / f"{cid}.log"))
            lines = [" ".join(x.split())[:160] for x in text.splitlines()[1:] if x.strip()][-6:] if work.records(who) != "codex" else []
        except OSError:
            pass
    tails[cid] = (time.time(), lines)
    return lines


def tail(f, n=60000):
    with open(f, "rb") as h:
        h.seek(max(0, os.path.getsize(f) - n))
        return h.read().decode("utf-8", "replace")


def tasks(con):
    day = time.time() - 86400
    q = f"SELECT {COLS} FROM tasks WHERE status != 'archived' AND (status != 'done' OR completed_at > ? OR id IN (SELECT value FROM json_each(?))) ORDER BY created_at"
    rows = [brief(t) for t in con.execute(q, (day, json.dumps([c for c, x in loops.load().items() if x["on"]])))]
    for t in rows:
        if t["status"] == "blocked":
            t["ask"] = cards.question(reason_of(con, t["id"]))["ask"]
    return outbox.coming(rows)


def reason_of(con, cid):
    why = con.execute("SELECT payload FROM task_events WHERE task_id = ? AND kind IN ('blocked', 'block_loop_detected') ORDER BY id DESC "
                      "LIMIT 1", (cid,)).fetchone()
    return (json.loads(why["payload"] or "{}").get("reason") if why else "") or ""


def agents():
    out = [{"id": "dispatcher", "why": ""}]
    for name, cfg in lane.CFG["lanes"].items():
        out.append({"id": name, "why": lane.lane_problem(cfg) or "", "off": bool(cfg.get("off")) or not lane.program(cfg), "about": cfg.get("does", "")})
    return out


def gpu():
    """Which local model is loaded, being loaded, or held back by a heavy job."""
    try:
        s = lane.ask_switcher("/status", timeout=2)
        return {"loaded": s.get("loaded"), "switching": s.get("switching"), "paused": s.get("paused"), "names": lane.CFG.get("model_names") or {},
                "small": lane.CFG.get("too_small") or [], "follows": bool(lane.CFG.get("dispatcher_follows"))}
    except (OSError, ValueError):
        return None


def start_now(before, after):
    """A card became ready while we watch: start it at once instead of at the next minute. lane.py checks everything
    itself (pause switch, one card per lane, graphics card), and its locks make a double start impossible."""
    old = {t["id"]: t["status"] for t in before}
    for t in after:
        if t["status"] == "ready" and not t.get("coming") and old.get(t["id"]) != "ready" and t["assignee"] in lane.CFG["lanes"] and not CHECK:
            subprocess.Popen([sys.executable, str(Path(lane.__file__)), "run", t["id"]], cwd=lane.HERE, stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP)


def tell(before, after):
    """A line in the chat when a card finishes or needs the user. Comes from the board itself, so no model runs for it."""
    old = {t["id"]: t["status"] for t in before}
    rounds = {t["id"]: t["loop"]["round"] for t in before if t.get("loop")}
    own = {r["card"] for r in update.load()}
    for t in after:
        if t["id"] in own and t["status"] == "done":
            continue                             # a change to this window has its own line, with Undo
        was, name = old.get(t["id"]), (t["assignee"] or "someone").capitalize()
        x, y = t.get("loop") or {}, rounds.get(t["id"], 0)
        if x.get("on") and x["round"] > y:
            c = card(t["id"]) or {}
            chat.add("card", cards.short(c.get("result")), card=t["id"], title=f"{t['title']}, round {x['round']}", status="done", agent=name)
            continue
        if was and was != t["status"] and t["status"] in ("done", "blocked"):
            c = card(t["id"]) or {}
            text = (c.get("ask") if t["status"] == "blocked" else c.get("result")) or ""
            if text.startswith("Stopped by you") or t["next"]:
                continue
            title = t["title"] + (f", the loop is over after {x['round']} round{'s' * (x['round'] != 1)}. {x['done']}" if x and t["status"] == "done" else "")
            chat.add("card", cards.short(text), card=t["id"], title=title, status=t["status"], agent=name)


told = {r["card"] for r in update.load() if r["at"] < time.time() - 90} | {m.get("card") for m in chat.msgs}


def updates():
    """Changes to this window. A new one gets a line in the chat; the page draws its buttons from this list."""
    rows = update.load()
    for r in rows:
        if r["card"] not in told and not CHECK:
            told.add(r["card"])
            chat.add("update", r["title"], card=r["card"])
    return [{k: r.get(k, "") for k in ("card", "title", "state", "busy", "problem", "files", "at", "agent")} for r in rows[-30:]]


counted = [0, None]


def numbers():
    """Finished cards per day for the last 7 days, and how many of them the checker saw and accepted."""
    if time.time() - counted[0] > 20:
        day = time.mktime(time.localtime()[:3] + (0, 0, 0, 0, 0, -1)) - 6 * 86400
        with connect() as con:
            rows = con.execute("SELECT id, completed_at FROM tasks WHERE status IN ('done', 'archived') AND completed_at >= ?", (day,)).fetchall()
        days = [0] * 7
        for r in rows:
            days[min(6, int((r["completed_at"] - day) // 86400))] += 1
        proved = sum(1 for r in rows if (proof.HOME / r["id"]).is_dir() and (proof.rounds(r["id"]) or [{}])[-1].get("ok"))
        counted[:] = [time.time(), {"days": days, "from": day, "proved": proved}]
    return counted[1]


def hermes_open():
    """The plugin in the Hermes gateway calls lane.py about once a minute, and that leaves a file behind."""
    try:
        return time.time() - (lane.STATE / "since").stat().st_mtime < 200
    except OSError:
        return False


def watch():
    global latest, version
    con, seen, slow, extra, sent = None, None, 0, {}, 0
    while True:
        try:
            con = con or connect()
            now = con.execute("PRAGMA data_version").fetchone()[0]
            fresh = time.time() - slow > 4 or extra.get("full") != lane.FULL.exists()
            if fresh:
                slow = time.time()
                if not CHECK and engine() != BORN and time.time() * 1000 - engine() > 3000 and not chat.busy and not chat.ask:
                    restart()
                extra = {"agents": agents(), "paused": lane.PAUSED.exists(), "full": lane.FULL.exists(), "hermes": hermes_open(), "gpu": gpu(), "build": build(),
                         "updates": updates(), "stats": numbers(), "phone": phone.view()}
            if now != seen or fresh or sent != outbox.version:
                seen, sent = now, outbox.version
                state = {"tasks": tasks(con)}    # the cards before the factories: a card that just got its number is in one of them
                state |= {**extra, "plans": plans.view(), "splits": outbox.splits()}
                if state != latest:
                    if latest:
                        tell(latest["tasks"], state["tasks"])
                        if state["hermes"]:
                            start_now(latest["tasks"], state["tasks"])
                    with changed:
                        latest, version = state, version + 1
                        changed.notify_all()
        except (sqlite3.Error, OSError):
            con = None
            if not DB.exists() and not (latest or {}).get("missing"):     # Hermes was never started here, or its folder is another one
                with changed:
                    latest, version = {"tasks": [], "agents": agents(), "paused": False, "full": lane.FULL.exists(), "hermes": False, "gpu": gpu(), "build": build(),
                                       "updates": [], "stats": {"days": [0] * 7, "from": time.time() - 6 * 86400, "proved": 0}, "phone": phone.view(),
                                       "plans": plans.view(), "splits": [], "missing": str(DB)}, version + 1
                    changed.notify_all()
            time.sleep(2)
        if not clients and not chat.busy and time.time() - last_seen > 600:
            chat.close()
            ears.close()
            os._exit(0)
        time.sleep(0.35)


def card(cid):
    with connect() as con:
        t = con.execute("SELECT * FROM tasks WHERE id = ?", (cid,)).fetchone()
        if not t:
            return None
        run = con.execute("SELECT summary, error, metadata, started_at, ended_at FROM task_runs WHERE task_id = ? "
                          "ORDER BY id DESC LIMIT 1", (cid,)).fetchone()
        reason = reason_of(con, cid)
        talk = [{"at": r["ended_at"], "who": r["profile"] or t["assignee"], "how": r["outcome"], "text": r["summary"] or r["error"] or ""}
                for r in con.execute("SELECT * FROM task_runs WHERE task_id = ? AND ended_at IS NOT NULL ORDER BY id", (cid,))
                if r["outcome"] in ("completed", "blocked")]
        for r in talk:
            r["text"] = cards.clean(r["text"])
            if r["how"] == "blocked":
                q = cards.question(r["text"])
                r.update(text=q["report"], ask=q["ask"])
        bots = ("dispatcher", *lane.CFG["lanes"])
        said = [{"at": c["created_at"], "who": "you" if c["author"] == cards.OWNER else c["author"], "how": "", "text": c["body"]} for c in
                con.execute("SELECT * FROM task_comments WHERE task_id = ?", (cid,)) if c["author"] in (cards.OWNER, *bots)]
        checks = proof.rounds(cid)
        talk += [{"at": c["at"], "who": "checker", "how": {True: "passed", False: "failed", None: "unsure"}[c["ok"]], "text": c["why"]}
                 for c in checks if "at" in c]
        for r in talk:                           # a report that also stands in a comment, in full, is shown once
            if r["text"] and any(r["who"] == c["who"] and r["text"][-300:].strip() in c["text"] for c in said):
                r["text"] = ""
        talk += said
        built_on = con.execute("SELECT COUNT(*) FROM task_links l JOIN tasks c ON c.id = l.child_id WHERE l.parent_id = ? AND c.status = 'done'",
                               (cid,)).fetchone()[0]
    return brief(t) | {"body": t["body"] or "", "folder": t["workspace_path"] or "", "branch": t["branch_name"] or "",
                       "result": cards.clean((run and run["summary"]) or t["result"]), "reason": reason, **{k: v for k, v in cards.question(reason).items() if k != "report"},
                       "talk": sorted(talk, key=lambda x: x["at"]), "built_on": built_on, "scratch": t["workspace_kind"] == "scratch",
                       "proofs": checks, "merge": merge_state(t),
                       "plan": next((p for p in plans.load()["plans"] if p["card"] == cid), None)}


def merge_state(t):
    try:
        return cards.merge_state({"status": t["status"], "folder": t["workspace_path"]})
    except (OSError, subprocess.SubprocessError):
        return None


def project_cards(p):
    """Every card of a project that is still on the board, newest first."""
    with connect() as con:
        rows = [brief(t) for t in con.execute(f"SELECT {COLS} FROM tasks WHERE status != 'archived' ORDER BY created_at DESC LIMIT 600")]
    return [t for t in rows if t["project"].lower() == name_of(p["path"]).lower()][:60]


def place(q):
    """The folder a request is about: a project (p), or the folder a card works in (c), with the time its work began."""
    if not q.get("c"):
        return projects.named(q["p"]), None
    who, ws, since, _ = run_of(q["c"])
    if not ws or not os.path.isdir(ws):
        raise ValueError("this card has no folder")
    with connect() as con:
        first = con.execute("SELECT MIN(started_at) FROM task_runs WHERE task_id = ?", (q["c"],)).fetchone()[0]
    return {"name": "card " + q["c"], "path": ws}, first or since


def open_outside(p, rel, how):
    """Show a file in Windows Explorer or VS Code. Never runs it."""
    full = projects.inside(p, rel)
    if how == "code":
        code = lane.newest(r"%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe") or lane.newest(r"%ProgramFiles%\Microsoft VS Code\Code.exe")
        if not code:
            raise ValueError("VS Code was not found")
        subprocess.Popen([code, full])
    elif os.path.isdir(full):
        subprocess.Popen(["explorer.exe", full])
    else:
        subprocess.Popen(f'explorer.exe /select,"{full}"')


def history(start, end):
    with connect() as con:
        ev = [{"task": e["task_id"], "kind": e["kind"], "at": e["created_at"], "data": json.loads(e["payload"] or "{}")}
              for e in con.execute("SELECT * FROM task_events WHERE created_at >= ? AND created_at < ? AND kind IN ('created',"
                                   "'claimed','spawned','completed','blocked','unblocked','promoted','reclaimed','archived',"
                                   "'status','assigned','scheduled') ORDER BY id", (start, end))]
        ids = sorted({e["task"] for e in ev})
        rows = []
        for i in range(0, len(ids), 400):
            part = ids[i:i + 400]
            rows += con.execute(f"SELECT {COLS} FROM tasks WHERE id IN ({','.join('?' * len(part))})", part)
    keep = ("assignee", "status")
    return {"tasks": [brief(t) for t in rows],
            "events": [e | {"data": {k: v for k, v in (e["data"] or {}).items() if k in keep}} for e in ev]}


PAGES = {"/": ("index.html", "text/html"), "/style.css": ("style.css", "text/css"),
         **{f"/{n}.js": (n + ".js", "text/javascript") for n in ("board", "chat", "projects", "cards", "map", "phone", "work", "app", "shell", "extras")},
         "/work.css": ("work.css", "text/css"), "/shell.css": ("shell.css", "text/css")}


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        """A window that closes mid-answer is normal, not an error."""


class Page(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def send(self, body, kind="application/json; charset=utf-8", code=200, cache=False):
        body = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "private, max-age=600" if cache else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        if kind.startswith("text/html"):
            self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
                                                        "frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def project(self, path, p, q):
        rel = q.get("f", "")
        if path == "/thumb":
            return self.send(projects.thumb(p, rel, 1280 if q.get("w") == "1280" else 640 if q.get("w") == "640" else 320),
                             "image/webp", cache=True)
        if path == "/raw":
            return self.raw(projects.inside(p, rel))
        if path == "/api/pictures":
            rows, a = projects.pictures(p, q.get("all") == "1"), int(q.get("from", 0))
            return self.send({"total": len(rows), "rows": rows[a:a + 80]})
        return self.send({"/api/folder": lambda: {"rows": projects.folder(p, rel)}, "/api/text": lambda: projects.text(p, rel),
                          "/api/changes": lambda: projects.changes(p), "/api/cards": lambda: {"rows": project_cards(p), "notes": cards.notes(p["path"])}}[path]())

    def raw(self, full):
        """A picture, video, sound or PDF from a project, with seeking. Pages and scripts are only ever shown as text."""
        size, kind = os.path.getsize(full), media_type(full)
        if kind_of(full) == "file" and kind != "image/svg+xml":
            kind = "text/plain; charset=utf-8"
        a, b = 0, size - 1
        m = re.match(r"bytes=(\d*)-(\d*)$", self.headers.get("Range") or "")
        if m and (m[1] or m[2]):
            a = int(m[1]) if m[1] else max(0, size - int(m[2]))
            b = min(b, int(m[2])) if m[1] and m[2] else b
        self.send_response(206 if m else 200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(max(0, b - a + 1)))
        self.send_header("Accept-Ranges", "bytes")
        if m:
            self.send_header("Content-Range", f"bytes {a}-{b}/{size}")
        if kind != "application/pdf":
            self.send_header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.end_headers()
        with open(full, "rb") as f:
            f.seek(a)
            left = b - a + 1
            while left > 0:
                part = f.read(min(left, 262144))
                if not part:
                    break
                self.wfile.write(part)
                left -= len(part)

    def mcp(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if not secrets.compare_digest(self.headers.get("X-Desk-Key") or "", key()):
            return self.send({"error": "no"}, code=403)
        m = json.loads(body)
        out = [x for x in map(desk.answer, m if isinstance(m, list) else [m]) if x]
        if not out:
            return self.send(b"", code=202)
        self.send(out if isinstance(m, list) else out[0])

    def do_POST(self):
        """Only this page may post: another website cannot set the X-Front-Desk header or pass the Origin check."""
        global last_seen
        last_seen = time.time()
        if self.path == "/mcp" and self.headers.get("Host") == f"127.0.0.1:{PORT}" and not self.headers.get("Origin"):
            return self.mcp()
        size = int(self.headers.get("Content-Length") or 0)
        if (self.headers.get("Host") != f"127.0.0.1:{PORT}" or self.headers.get("Origin") != f"http://127.0.0.1:{PORT}"
                or self.headers.get("X-Front-Desk") != "1" or size > 30_000_000):
            self.close_connection = True
            return self.send({"error": "only the Front Desk page may do this"}, code=403)
        body = self.rfile.read(size)
        try:
            out = _post(self.path, body)
            self.send(out or {"error": "not found"}, code=200 if out else 404)
        except (RuntimeError, ValueError, KeyError, OSError, subprocess.SubprocessError) as e:
            self.send({"error": str(e)}, code=409)

    def do_GET(self):
        global clients, last_seen
        last_seen = time.time()
        if self.headers.get("Host") not in (f"127.0.0.1:{PORT}", f"localhost:{PORT}"):
            return self.send({"error": "local only"}, code=403)
        u = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        try:
            if u.path in PAGES:
                name, kind = PAGES[u.path]
                return self.send((WEB / name).read_bytes(), kind + "; charset=utf-8")
            if u.path in ("/api/folder", "/api/text", "/api/changes", "/api/pictures", "/api/cards", "/raw", "/thumb"):
                return self.project(u.path, place(q)[0], q)
            if u.path == "/api/steps":           # what the agent on a card does or did, from a point on
                return self.send(work.steps(q["c"], *run_of(q["c"]), int(q.get("after") or 0)))
            if u.path == "/api/changed":
                p, since = place(q)
                return self.send(work.changes(p["path"], since))
            if u.path == "/api/diff":
                p, since = place(q)
                return self.send(work.diff(p["path"], q.get("r", ""), q.get("f", ""), since))
            if u.path == "/api/alive":
                return self.send({"engine": BORN})
            if u.path == "/api/find":
                return self.send({"hits": projects.find(q.get("q", ""), projects.named(q["p"]) if q.get("p") else None)})
            if u.path == "/api/card":
                c = card(q.get("id", ""))
                return self.send(c or {"error": "not found"}, code=200 if c else 404)
            if u.path == "/proof":               # a file a specialist left as proof: card, round, name
                m = re.fullmatch(r"(t_\w+)/(\d+)/([\w.\-]+)", q.get("f", ""))
                full = (proof.HOME / m[1] / m[2] / m[3]).resolve() if m else None
                if not full or not full.is_relative_to(proof.HOME.resolve()) or not full.is_file():
                    return self.send({"error": "not found"}, code=404)
                return self.raw(str(full))
            if u.path == "/api/history":
                return self.send(history(float(q["from"]), float(q["to"])))
            if u.path != "/api/stream":
                return self.send({"error": "not found"}, code=404)
        except (sqlite3.Error, OSError, ValueError, KeyError, SyntaxError, subprocess.SubprocessError) as e:
            return self.send({"error": str(e)}, code=404)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        with changed:
            clients += 1
        sent, chat_sent, seen, shown, tiles, tiles_at = 0, 0, (0, 0), len(shows), -1, 0
        try:
            while True:
                with changed:
                    changed.wait_for(lambda: version != sent and latest or chat.version != chat_sent
                                     or len(shows) > shown or projects.version != tiles and time.time() - tiles_at > 1, timeout=15)
                    now, state = version, latest
                out = b""
                if now != sent and state:
                    out += f"data: {json.dumps(state)}\n\n".encode()
                    sent = now
                if chat.version != chat_sent:
                    part, seen, chat_sent = chat.view(seen)
                    out += f"event: chat\ndata: {json.dumps(part)}\n\n".encode()
                for n, d in shows[shown:]:
                    out += f"event: show\ndata: {json.dumps(d)}\n\n".encode()
                    shown = n
                if projects.version != tiles and time.time() - tiles_at > 1:
                    tiles, tiles_at = projects.version, time.time()
                    out += f"event: projects\ndata: {json.dumps(projects.view())}\n\n".encode()
                self.wfile.write(out or b": still here\n\n")
                self.wfile.flush()
                time.sleep(0.04)                 # groups the words of a fast answer into about 25 updates a second
        except OSError:
            pass
        finally:
            with changed:
                clients -= 1
            last_seen = time.time()


def _post(path, body):
    if CHECK:
        return {"ok": True}
    if path == "/api/voice":
        return ears.hear(body)
    d = json.loads(body or b"{}")
    if path == "/api/say":
        chat.say(str(d["text"]), str(d.get("screen") or "")[:400])
    elif path == "/api/unsay":
        chat.unsay(str(d["id"]))
    elif path == "/api/answer":
        chat.answer(str(d["id"]))
    elif path == "/api/stop":
        chat.stop()
    elif path == "/api/new":
        chat.new()
    elif path == "/api/listen":
        threading.Thread(target=ears.wake, daemon=True).start()
    elif path == "/api/outside":
        open_outside(projects.named(d["p"]), str(d.get("path") or ""), d.get("how"))
    elif path == "/api/card":
        cid = str(d["id"])
        do = {"stop": cards.stop, "remove": cards.remove, "accept": cards.accept, "merge": cards.merge, "end-loop": loops.end, "trust": cards.trust}.get(d["do"])
        if d["do"] == "loop":
            if str(d.get("text") or "").strip():
                cards.say(cid, "note", d["text"])
            return {"say": loops.start(cid, **limits(d))}
        return {"say": do(cid) if do else cards.later(cid, d.get("kind"), d.get("text"), str(d.get("who") or ""), str(d["when"])) if d["do"] == "plan" else
                cards.say(cid, d.get("kind"), d.get("text"), str(d.get("who") or ""), bool(d.get("now")))}
    elif path == "/api/issue":
        p, text, who, later = projects.named(d["p"]), str(d.get("text") or "").strip(), str(d.get("who") or lane.first_lane()), bool(d.get("later"))
        if d.get("when") or d.get("kind") == "note" or not text:
            return cards.issue(p, d.get("kind"), text, who, later, {"when": str(d["when"]), "repeat": str(d.get("repeat") or "")} if d.get("when") else None)
        cards.lanes_ok(who)
        loop = limits(d) if d.get("kind") == "loop" else None
        if loop:
            loops.rules(**loop)
        outbox.add("cards", {"loop": loop, "project": {k: p[k] for k in ("name", "path", "mode")}, "kind": d.get("kind"), "text": text, "who": who, "later": later},
                   project=name_of(p["path"]), cards=[{"title": cards.name(text, d.get("kind")), "who": who, "status": "scheduled" if later else "ready"}])
        return {"say": "Kept for later. It starts when you say so." if later else "Added."}
    elif path == "/api/plan":
        return {"say": plans.night(str(d["start"]), str(d["end"])) if "start" in d else plans.drop(str(d["drop"]))}
    elif path == "/api/factory":
        do = d["do"]
        if do == "draft":
            return plans.draft(projects.named(d["p"]), d.get("goal"))
        if do == "start":
            return plans.start(projects.named(d["p"]), d["plan"], d.get("goal"), str(d.get("when") or "now"), str(d.get("repeat") or ""))
        if do == "ideas":
            return plans.ideas(str(d["id"]), str(d.get("text") or ""))
        if do == "add":
            f, new = plans.wanted(str(d["id"]), d["jobs"])
            if not f["rounds"] and f["on"]:      # it has not begun: they only join its plan
                say = plans.extend(f["id"], d["jobs"])
            else:
                outbox.add("cards", {"id": f["id"], "jobs": d["jobs"][:8]}, project=name_of(f["project"]["path"]), factory=f["id"],
                           cards=[{"title": j["title"], "who": j["who"], "status": "todo" if j["after"] or j["kind"] == "review" else "ready"} for j in new])
                say = "Added."
            if d.get("split"):
                outbox.drop(str(d["split"]))
            return {"say": say}
        if do == "split":
            f, text = plans.one(str(d["id"])), str(d.get("text") or "").strip()[:8000]
            if not text:
                raise ValueError("write something first")
            outbox.add("split", {"text": text}, title=cards.name(text), factory=f["id"])
            return {"say": "The local model splits it when it is free."}
        if do == "drop-split":
            outbox.drop(str(d["split"]))
            return {"say": "Removed."}
        if do == "take-out":
            return {"say": plans.take_out(str(d["id"]), str(d["what"]))}
        if do == "rules":
            return {"say": plans.rules(str(d["id"]), d.get("goal"), d.get("checks"), d.get("limits"))}
        return {"say": {"stop": plans.stop, "remove": plans.remove}[do](str(d["id"]))}
    elif path == "/api/phone":                   # only from this window: the phone itself cannot connect another one
        return phone.pair() if d["do"] == "pair" else {"say": phone.remove(str(d["id"]))}
    elif path == "/api/drop-note":
        return {"say": cards.drop_note(projects.named(d["p"])["path"], str(d["id"]))}
    elif path == "/api/access":                  # the button in the window; no tool of the dispatcher can do this
        if d["full"] is True:
            lane.FULL.write_text(time.strftime("%Y-%m-%d %H:%M:%S"), "utf-8")
        else:
            lane.FULL.unlink(missing_ok=True)
        lane.log("the user gave the agents " + ("full" if d["full"] is True else "limited") + " access")
    elif path == "/api/pause":                   # running cards go on, nothing new begins
        if d["on"] is True:
            lane.PAUSED.write_text(time.strftime("%Y-%m-%d %H:%M"), "utf-8")
        else:
            lane.PAUSED.unlink(missing_ok=True)
        lane.log("the user " + ("paused" if d["on"] is True else "resumed") + " new cards")
    elif path == "/api/agent":
        switch(str(d["id"]), d["on"] is True)
    elif path == "/api/change":
        change(str(d["card"]), d["do"])
    elif path == "/api/look-again":
        threading.Thread(target=projects.refresh, daemon=True).start()
    else:
        return None
    return {"ok": True}


def switch(name, on):
    """The user gives an agent no more cards, or again. It stays in lanes.json like any other reason to be off."""
    f = lane.HERE / "lanes.json" if lane.CONFIG.name == "lanes.example.json" else lane.CONFIG
    d = json.loads(lane.CONFIG.read_text("utf-8"))
    row = d["lanes"].get(name)
    if row is None:
        raise ValueError("there is no such agent")
    if on and not str(row.get("off") or OFF).startswith(OFF):
        raise ValueError("it is off for another reason: " + row["off"])
    row.pop("off", None)
    if not on:
        row["off"] = OFF
    t = f.with_suffix(".new")
    t.write_text(json.dumps(d, indent=2, ensure_ascii=False) + "\n", "utf-8")
    t.replace(f)
    if on:
        lane.CFG["lanes"][name].pop("off", None)
    else:
        lane.CFG["lanes"][name]["off"] = OFF
    global BORN                                  # we know this change already, so it is no reason to start again
    BORN = engine()
    lane.log(f"the user switched {name} " + ("on" if on else "off"))


OFF = "Switched off by you"


def tidy():
    """Reports in the chat from before they were cleaned: read them again from the card."""
    for m in chat.msgs:
        if m["who"] == "card" and "\x1b" in m["text"]:
            try:
                m["text"] = cards.short((card(m["card"]) or {}).get("result")) or cards.short(m["text"])
            except (sqlite3.Error, OSError):
                pass


def limits(d):
    x = d.get("loop") or {}
    return {"until": str(x.get("until") or ""), "most": x.get("most") or 0, "pause": x.get("pause") or 0}


def listening():
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", PORT)) == 0


def open_window():
    if not listening():
        subprocess.Popen([sys.executable, str(HERE / "server.py")], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW | subprocess.DETACHED_PROCESS)
        for _ in range(40):
            if listening():
                break
            time.sleep(0.15)
    url = f"http://127.0.0.1:{PORT}/"
    edge = next(filter(None, map(lane.newest, (r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe", r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe",
                                               r"%ProgramFiles%\Google\Chrome\Application\chrome.exe"))), None)
    if edge:
        subprocess.Popen([edge, "--app=" + url, "--window-size=1440,900"])
    else:
        webbrowser.open(url)


if __name__ == "__main__":
    if "--open" in sys.argv:
        open_window()
        sys.exit()
    if "--after" in sys.argv:                    # taking over from the copy that is closing
        for _ in range(60):
            if not listening():
                break
            time.sleep(0.1)
    if not listening():
        tidy()
        if not (CHECK and projects.info):
            threading.Thread(target=projects.refresh, daemon=True).start()
        threading.Thread(target=watch, daemon=True).start()
        if not CHECK:
            outbox.start()
        Server(("127.0.0.1", PORT), Page).serve_forever()
