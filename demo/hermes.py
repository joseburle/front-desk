"""A pretend Hermes Agent for the demo: just enough of `hermes kanban ...` and `hermes acp` for the Front Desk to run without
Hermes, a model or an account. It keeps the same tables as the real one. Not a replacement: use it only through demo.py."""
import argparse
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
import uuid
from pathlib import Path

HOME = Path(os.environ["HERMES_HOME"])
DB = Path(os.environ.get("HERMES_KANBAN_DB") or HOME / "kanban.db")
SLOW = float(os.environ.get("FRONTDESK_DEMO_SLOW") or 1)
TABLES = """
CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT, assignee TEXT, status TEXT NOT NULL, created_by TEXT,
  created_at INTEGER NOT NULL, started_at INTEGER, completed_at INTEGER, workspace_kind TEXT NOT NULL DEFAULT 'scratch', workspace_path TEXT,
  branch_name TEXT, result TEXT, idempotency_key TEXT, max_runtime_seconds INTEGER, model_override TEXT);
CREATE TABLE IF NOT EXISTS task_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, profile TEXT, status TEXT NOT NULL,
  started_at INTEGER NOT NULL, ended_at INTEGER, outcome TEXT, summary TEXT, metadata TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS task_events (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, run_id INTEGER, kind TEXT NOT NULL,
  payload TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS task_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS task_links (parent_id TEXT NOT NULL, child_id TEXT NOT NULL, PRIMARY KEY (parent_id, child_id));
"""


def connect():
    con = sqlite3.connect(DB, timeout=20)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(TABLES)
    return con


def event(con, cid, kind, **payload):
    con.execute("INSERT INTO task_events (task_id, kind, payload, created_at) VALUES (?,?,?,?)", (cid, kind, json.dumps(payload), int(time.time())))


def create(con, title, assignee, workspace="scratch", body="", created_by="user", blocked=False, parents=(), key=None):
    old = key and con.execute("SELECT id FROM tasks WHERE idempotency_key = ?", (key,)).fetchone()
    if old:
        return old["id"]
    kind, _, path = workspace.partition(":")
    cid = "t_" + uuid.uuid4().hex[:8]
    waits = any(con.execute("SELECT status FROM tasks WHERE id = ?", (p,)).fetchone()["status"] != "done" for p in parents)
    status = "blocked" if blocked else "todo" if waits else "ready"
    con.execute("INSERT INTO tasks (id, title, body, assignee, status, created_by, created_at, workspace_kind, workspace_path, idempotency_key) VALUES (?,?,?,?,?,?,?,?,?,?)",
                (cid, title, body, assignee, status, created_by, int(time.time()), kind, path or str(HOME / "scratch" / cid), key))
    con.executemany("INSERT OR IGNORE INTO task_links VALUES (?,?)", [(p, cid) for p in parents])
    event(con, cid, "created", status=status, assignee=assignee)
    return cid


def task(con, cid):
    t = con.execute("SELECT * FROM tasks WHERE id = ?", (cid,)).fetchone()
    if not t:
        sys.exit("no such task: " + cid)
    return dict(t)


def close(con, cid, outcome, text, meta=None):
    con.execute("UPDATE task_runs SET status = ?, outcome = ?, ended_at = ?, summary = ?, metadata = ? WHERE task_id = ? AND ended_at IS NULL",
                (outcome, outcome, int(time.time()), text, meta, cid))


def promote(con, cid):
    for r in con.execute("SELECT child_id FROM task_links WHERE parent_id = ?", (cid,)).fetchall():
        left = con.execute("SELECT COUNT(*) FROM task_links l JOIN tasks t ON t.id = l.parent_id WHERE l.child_id = ? AND t.status != 'done'", (r[0],)).fetchone()[0]
        if not left and con.execute("UPDATE tasks SET status = 'ready' WHERE id = ? AND status = 'todo'", (r[0],)).rowcount:
            event(con, r[0], "promoted")


def claim(con, cid):
    t = task(con, cid)
    if t["status"] != "ready":
        sys.exit("not ready")
    ws, branch = t["workspace_path"], t["branch_name"]
    if t["workspace_kind"] == "worktree" and not os.path.isdir(ws):
        root, branch = re.split(r"[\\/]\.worktrees[\\/]", ws)[0], "wt/" + cid
        r = subprocess.run(["git", "-C", root, "worktree", "add", "-q", "-b", branch, ws], capture_output=True, text=True)
        if r.returncode:
            sys.exit(r.stderr)
    elif t["workspace_kind"] == "scratch":
        os.makedirs(ws, exist_ok=True)
    now = int(time.time())
    con.execute("UPDATE tasks SET status = 'running', started_at = ?, branch_name = ? WHERE id = ?", (now, branch, cid))
    con.execute("INSERT INTO task_runs (task_id, profile, status, started_at) VALUES (?,?,'running',?)", (cid, t["assignee"], now))
    event(con, cid, "claimed", assignee=t["assignee"])
    return ws


def kanban(argv):
    a = argparse.ArgumentParser()
    a.add_argument("do")
    a.add_argument("rest", nargs="*")
    for x in ("--assignee", "--workspace", "--created-by", "--body-file", "--initial-status", "--idempotency-key", "--status", "--author", "--summary", "--metadata", "--kind", "--ttl"):
        a.add_argument(x)
    a.add_argument("--parent", action="append", default=[])
    a.add_argument("--json", action="store_true")
    a.add_argument("--force", action="store_true")
    a = a.parse_args(argv)
    cid, now = (a.rest or [""])[0], int(time.time())
    with connect() as con:
        if a.do == "create":
            cid = create(con, cid, a.assignee, a.workspace or "scratch", Path(a.body_file).read_text("utf-8") if a.body_file else "", a.created_by or "user",
                         a.initial_status == "blocked", a.parent, a.idempotency_key)
            print(json.dumps({"task": task(con, cid)}))
        elif a.do == "show":
            rows = {n: [dict(r) for r in con.execute(f"SELECT * FROM task_{n} WHERE task_id = ? ORDER BY id", (cid,))] for n in ("runs", "events", "comments")}
            print(json.dumps({"task": task(con, cid), **rows}))
        elif a.do == "list":
            print(json.dumps([dict(r) for r in con.execute("SELECT * FROM tasks WHERE status = ? ORDER BY created_at", (a.status,))]))
        elif a.do == "context":
            t = task(con, cid)
            print(f"# {t['title']}\nCard: {cid}\n\n{t['body'] or ''}")
        elif a.do == "claim":
            print("Workspace:", claim(con, cid))
        elif a.do == "complete":
            close(con, cid, "completed", a.summary, a.metadata)
            con.execute("UPDATE tasks SET status = 'done', completed_at = ?, result = ? WHERE id = ?", (now, a.summary, cid))
            event(con, cid, "completed")
            promote(con, cid)
        elif a.do == "block":
            why = " ".join(a.rest[1:])
            close(con, cid, "blocked", why)
            con.execute("UPDATE tasks SET status = 'blocked' WHERE id = ?", (cid,))
            event(con, cid, "blocked", reason=why, block_kind=a.kind)
        elif a.do == "comment":
            con.execute("INSERT INTO task_comments (task_id, author, body, created_at) VALUES (?,?,?,?)", (cid, a.author or "user", " ".join(a.rest[1:]), now))
        elif a.do == "reassign":
            con.execute("UPDATE tasks SET assignee = ? WHERE id = ?", (a.rest[1], cid))
            event(con, cid, "assigned", assignee=a.rest[1])
        elif a.do in ("schedule", "archive"):
            to = {"schedule": "scheduled", "archive": "archived"}[a.do]
            con.execute("UPDATE tasks SET status = ? WHERE id = ?", (to, cid))
            event(con, cid, to)
        elif a.do == "reopen":                       # the real Hermes has no such command; reopen.py does it there
            con.execute("UPDATE tasks SET status = 'ready', completed_at = NULL WHERE id = ?", (cid,))
            event(con, cid, "status", status="ready")


# --- the pretend dispatcher
def projects():
    rows = re.findall(r"^- ([A-Za-z]:\\[^|\n]+) \| (\w+)", (HOME / "profiles/dispatcher/SOUL.md").read_text("utf-8"), re.M)
    return [(p.rsplit("\\", 1)[-1], p, mode) for p, mode in rows]


def answer(text, say):
    text = re.sub(r"^\[On my screen: [^\]]*\]\s*", "", text).strip()
    flat = re.sub(r"[^a-z0-9]+", " ", text.lower())
    hit = next((p for p in projects() if p[0].replace("-", " ") in flat or p[0].split("-")[-1] in flat), None)
    if not hit:
        return say("This is the demo, so I am only pretending. Name one of the projects (" + ", ".join(p[0] for p in projects()) + ") and say what you want, and I put a card on the board.")
    first = " ".join(re.split(r"[.\n]", text)[0].split())
    first = re.sub(r"^(please |on|in|for)?\s*(the )?" + hit[0].replace("-", "[ -]") + r"\s*[:,]?\s*", "", first, flags=re.I) or first
    who = next((w for w in ("claude", "antigravity", "local") if w in flat), "codex")
    slug = re.sub(r"[^a-z0-9]+", "-", first.lower()).strip("-")[:28]
    with connect() as con:
        create(con, (first[0].upper() + first[1:])[:80], who, f"{hit[2]}:{hit[1]}" + (f"\\.worktrees\\{slug}-{uuid.uuid4().hex[:4]}" if hit[2] == "worktree" else ""),
               f"What the user asked for:\n\n{text}\n\nDone = it works, and a screenshot shows it.", "dispatcher")
    say(f"On its way. I made one card for **{hit[0]}** and gave it to {who.capitalize()}. You see the result here when the checker has looked at the proof.")


def acp():
    def send(d):
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", **d}) + "\n")
        sys.stdout.flush()
    for line in sys.stdin:
        m = json.loads(line)
        if "id" not in m or "method" not in m:
            continue
        out = {"sessionId": "demo"} if m["method"] == "session/new" else {}
        if m["method"] == "session/prompt":
            n = uuid.uuid4().hex

            def say(text):
                for w in re.findall(r"\S+\s*", text):
                    send({"method": "session/update", "params": {"update": {"sessionUpdate": "agent_message_chunk", "messageId": n, "content": {"type": "text", "text": w}}}})
                    time.sleep(0.03 * SLOW)
            time.sleep(0.7 * SLOW)
            answer(m["params"]["prompt"][0]["text"], say)
            out = {"stopReason": "end_turn"}
        send({"id": m["id"], "result": out})


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stdin.reconfigure(encoding="utf-8")
    args = sys.argv[1:]
    if args[:1] == ["-p"]:
        args = args[2:]
    acp() if args == ["acp"] else kanban(args[1:])
