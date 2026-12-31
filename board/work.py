"""What an agent does, step by step, and what it changed: read from the records the agents keep themselves, never asked from a model.
Claude and Antigravity write a file per session, Codex too, the local models a database (Hermes). Only what is new is read each time."""
import glob
import json
import os
import re
import sqlite3
import subprocess
import threading
import time
from datetime import datetime
from pathlib import Path

import lane

HOME = Path.home()
MOST, LONG = 400, 5000
SKIP = {"node_modules", ".git", ".worktrees", "intermediate", "deriveddatacache", "saved", "build", "dist", "__pycache__", ".venv", "venv", ".proof"}
lock, cards = threading.Lock(), {}


def records(who):
    """Whose kind of record a lane keeps: `records` in lanes.json (codex, claude, antigravity, hermes), else its own name."""
    c = lane.CFG["lanes"].get(who, {})
    return c.get("records") or ("hermes" if c.get("exe") == "hermes" else who)


def cut(x, n=LONG):
    x = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", str(x or "")).strip()
    return x if len(x) <= n else x[:n * 2 // 3] + f"\n... {len(x) - n} characters left out ...\n" + x[-n // 3:]


def when(x):
    try:
        return datetime.fromisoformat(str(x).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return time.time()


def plain(c):
    """Text out of the shapes the agents wrap it in."""
    if isinstance(c, list):
        return "\n".join(plain(x) for x in c)
    if isinstance(c, dict):
        return "(a picture)" if c.get("type") in ("image", "input_image") else str(c.get("text") or c.get("output") or "")
    return str(c or "")


class Steps:
    def __init__(self, cid, who, ws, since):
        self.key, self.who, self.ws, self.since, self.cid = (who, ws, since), records(who), ws or "", since or 0, cid
        self.rows, self.open, self.v, self.file, self.pos, self.rest, self.looked, self.sid = [], {}, 0, None, 0, b"", 0, None

    def add(self, kind, title="", text="", at=None, ref=None):
        self.v += 1
        r = {"i": self.v, "v": self.v, "at": at or time.time(), "kind": kind, "title": " ".join(str(title or "").split())[:300], "text": cut(text), "out": "", "bad": False,
             "busy": bool(ref)}
        self.rows.append(r)
        del self.rows[:-MOST]
        if ref:
            self.open[ref] = r

    def done(self, ref, out, bad=False):
        r = self.open.pop(ref, None)
        if r:
            self.v += 1
            r.update(v=self.v, out=cut(out, 3000), bad=bool(bad), busy=False)

    def tool(self, name, i, at, ref):
        """One use of a tool, whichever agent it was, as something a person can read."""
        i = i if isinstance(i, dict) else {"input": i}
        if name == "tool_call" and isinstance(i.get("calls"), list) and i["calls"] and isinstance(i["calls"][0], dict):   # Hermes wraps rarely used tools
            c = i["calls"][0]
            name, i = c.get("name") or name, c.get("arguments") if isinstance(c.get("arguments"), dict) else i
        n, get = name.lower(), lambda *k: next((i[x] for x in k if i.get(x)), "")
        path = str(get("file_path", "path", "filePath", "AbsolutePath", "TargetFile", "notebook_path"))
        cmd = get("command", "cmd", "CommandLine", "code")
        if any(k in n for k in ("edit", "replace", "patch", "write", "create_file")) and "todo" not in n:
            old, new = get("old_string", "old_str", "TargetContent"), get("new_string", "new_str", "content", "ReplacementContent", "CodeContent", "file_text")
            body = str(get("patch", "input", "diff")) or "\n".join(["-" + x for x in str(old).splitlines()] + ["+" + x for x in str(new).splitlines()])
            if not path and (m := re.search(r"^\*\*\* (?:Update|Add|Delete) File: (.+)$", body, re.M)):
                path = m[1]
            return self.add("edit", self.short(path) or name, body, at, ref)
        if cmd:
            cmd = " ".join(cmd) if isinstance(cmd, list) else str(cmd)
            return self.add("run", get("description") or "", cmd, at, ref)
        if "read" in n or "view" in n:
            return self.add("read", self.short(path) or name, "", at, ref)
        text = get("description", "query", "pattern", "url", "prompt", "text", "Query") or (json.dumps(i, ensure_ascii=False) if i else "")
        self.add("tool", f"{name.replace('mcp__', '').replace('__', ', ')}: {str(text)[:200]}", "", at, ref)

    def short(self, p):
        p, w = str(p or "").replace("\\", "/"), self.ws.replace("\\", "/").rstrip("/")
        return p[len(w) + 1:] if w and p.lower().startswith(w.lower() + "/") else p

    # --- finding and reading the record
    def lines(self):
        if not self.file:
            if time.time() - self.looked < 2:
                return
            self.looked = time.time()
            self.file = self.find()
            if not self.file:
                return
        with open(self.file, "rb") as f:
            f.seek(self.pos)
            new = f.read(40_000_000)
        self.pos += len(new)
        *full, self.rest = (self.rest + new).split(b"\n")
        for row in full:
            try:
                d = json.loads(row)
            except ValueError:
                continue
            if isinstance(d, dict):
                yield d

    def mine(self, files):
        """The newest session of this run that was started with this card."""
        for f in sorted((f for f in files if os.path.getmtime(f) > self.since), key=os.path.getmtime, reverse=True)[:12]:
            with open(f, "rb") as h:
                if self.cid.encode() in h.read(400_000):
                    return f

    def find(self):
        if self.who == "claude":
            return self.mine(glob.glob(str(HOME / ".claude/projects" / re.sub(r"[^A-Za-z0-9]", "-", self.ws or "?") / "*.jsonl")))
        if self.who == "antigravity":
            return self.mine(glob.glob(str(HOME / ".gemini/antigravity-cli/brain/*/.system_generated/logs/transcript.jsonl")))
        try:
            m = re.search(r"session id: ([0-9a-f-]{36})", (lane.LOGS / f"{self.cid}.log").read_text("utf-8", errors="replace")[:4000])
        except OSError:
            return None
        return next(iter(glob.glob(str(HOME / f".codex/sessions/*/*/*/rollout-*{m[1]}.jsonl"))), None) if m else None

    def read(self):
        if self.who == "hermes":
            return self.hermes()
        for d in self.lines() or ():
            {"claude": self.claude, "antigravity": self.gemini}.get(self.who, self.codex)(d)

    def claude(self, d):
        at, parts = when(d.get("timestamp")), (d.get("message") or {}).get("content")
        if d.get("type") not in ("assistant", "user") or not isinstance(parts, list) or d.get("isMeta"):
            return
        for p in parts:
            if p.get("type") == "tool_result":
                self.done(p.get("tool_use_id"), plain(p.get("content")), p.get("is_error"))
            elif d["type"] != "assistant":
                continue
            elif p.get("type") == "tool_use":
                self.tool(p["name"], p.get("input"), at, p.get("id"))
            elif p.get("type") == "text" and p.get("text", "").strip():
                self.add("say", "", p["text"], at)
            elif p.get("type") == "thinking" and p.get("thinking", "").strip():
                self.add("think", "", p["thinking"], at)

    def codex(self, d):
        at, p = when(d.get("timestamp")), d.get("payload") or {}
        k = p.get("type")
        if d.get("type") != "response_item":
            return
        if k == "message" and p.get("role") == "assistant":
            self.add("say", "", plain(p.get("content")), at)
        elif k == "reasoning":
            t = plain(p.get("summary")) or plain(p.get("content"))
            if t.strip():
                self.add("think", "", t, at)
        elif k in ("custom_tool_call", "function_call", "local_shell_call"):
            i = p.get("input") if p.get("input") is not None else p.get("arguments") or p.get("action")
            try:
                i = json.loads(i) if isinstance(i, str) else i
            except ValueError:
                pass
            if isinstance(i, str) and (m := re.search(r"\bcmd:\s*(`|\"|')(.*?)(?<!\\)\1", i, re.S)):
                i = {"cmd": m[2]}
            elif isinstance(i, str) and "*** Begin Patch" in i:
                return self.tool("apply_patch", {"patch": i[i.index("*** Begin Patch"):].replace("\\n", "\n")}, at, p.get("call_id"))
            elif isinstance(i, str):
                i = {"code": i}
            self.tool(p.get("name") or "shell", i, at, p.get("call_id"))
        elif k in ("custom_tool_call_output", "function_call_output"):
            out = re.sub(r"^Script completed\s*\nWall time.*\n(Output:\n)?", "", plain(p.get("output"))).strip()
            try:
                j = json.loads(out)
                out = str(j["output"]) if isinstance(j, dict) and "output" in j else out
            except ValueError:
                j = None
            self.done(p.get("call_id"), out, isinstance(j, dict) and j.get("exit_code"))

    def gemini(self, d):
        at, k = when(d.get("created_at")), d.get("type") or ""
        if d.get("source") == "USER_EXPLICIT" or k == "USER_INPUT":
            return
        if d.get("thinking"):
            self.add("think", "", d["thinking"], at)
        if k == "PLANNER_RESPONSE":
            if (d.get("content") or "").strip():
                self.add("say", "", d["content"], at)
            for r in list(self.open):
                self.done(r, "")
            for n, c in enumerate(d.get("tool_calls") or []):
                self.tool(c.get("name") or "tool", c.get("args") or c.get("arguments") or {}, at, f"{self.v} {n}")
        elif d.get("content"):
            ref = next(iter(self.open), None)
            if ref:
                self.done(ref, d["content"], d.get("status") == "ERROR")
            else:
                self.add("tool", k.replace("_", " ").capitalize(), d["content"], at)

    def hermes(self):
        profile = lane.CFG["lanes"].get(self.key[0], {}).get("profile")      # a Hermes profile of its own, or the main one
        db = Path(lane.HERMES_HOME, *(("profiles", profile) if profile else ()), "state.db")
        if not db.exists():
            return
        con = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True, timeout=2)
        con.row_factory = sqlite3.Row
        try:
            if not self.sid:
                for s in con.execute("SELECT id FROM sessions WHERE started_at >= ? ORDER BY started_at DESC LIMIT 8", (self.since - 5,)).fetchall():
                    m = con.execute("SELECT content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id LIMIT 1", (s["id"],)).fetchone()
                    if m and self.cid in (m["content"] or ""):
                        self.sid = s["id"]
                        break
                else:
                    return
            for m in con.execute("SELECT * FROM messages WHERE session_id = ? AND id > ? ORDER BY id", (self.sid, self.pos)):
                self.pos, at = m["id"], m["timestamp"]
                if m["role"] == "tool":
                    out = m["content"] or ""
                    try:
                        j = json.loads(out)
                        out = j.get("output") or j.get("error") or out if isinstance(j, dict) else out
                    except ValueError:
                        pass
                    self.done(m["tool_call_id"], out)
                elif m["role"] == "assistant":
                    if (m["reasoning"] or "").strip():
                        self.add("think", "", m["reasoning"], at)
                    if (m["content"] or "").strip():
                        self.add("say", "", m["content"], at)
                    for c in json.loads(m["tool_calls"] or "[]"):
                        f = c.get("function") or {}
                        try:
                            args = json.loads(f.get("arguments") or "{}")
                        except ValueError:
                            args = {"input": f.get("arguments")}
                        self.tool(f.get("name") or "tool", args, at, c.get("id"))
        finally:
            con.close()


def steps(cid, who, ws, since, running, after=0):
    with lock:
        s = cards.get(cid)
        if not s or s.key != (who, ws, since):
            s = cards[cid] = Steps(cid, who, ws, since)
            after = 0
            for k in list(cards)[:-12]:
                del cards[k]
        try:
            s.read()
        except (OSError, sqlite3.Error, ValueError, KeyError, TypeError, AttributeError) as e:
            s.problem = str(e)[:200]
        rows = [r for r in s.rows if r["v"] > after]
        return {"v": s.v, "run": since, "steps": rows if running else [{**r, "busy": False} for r in rows]}


# --- what changed
def git(path, *a, n=400_000):
    r = subprocess.run(["git", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false", "--no-optional-locks", "-C", str(path), *a], capture_output=True, timeout=15,
                       creationflags=lane.NO_WINDOW)
    return r.stdout[:n].decode("utf-8", "replace") if r.returncode == 0 else ""


def repos(ws):
    """The repository the folder is in, or the ones just below it."""
    if git(ws, "rev-parse", "--is-inside-work-tree").strip() == "true":
        return [str(ws)]
    out = []
    for d in [ws, *[e.path for e in os.scandir(ws) if e.is_dir() and e.name.lower() not in SKIP][:40]]:
        try:
            out += [e.path for e in os.scandir(d) if e.is_dir() and e.name.lower() not in SKIP and os.path.exists(os.path.join(e.path, ".git"))]
        except OSError:
            pass
    return list(dict.fromkeys(out))[:6]


def base(repo, since):
    """What to compare with: where the card's own branch began, else the last commit before the work, else the last commit."""
    b = git(repo, "branch", "--show-current").strip()
    if b.startswith("wt/"):
        for m in ("main", "master"):
            if x := git(repo, "merge-base", "HEAD", m).strip():
                return x
    return (since and git(repo, "rev-list", "-1", f"--before={int(since)}", "HEAD").strip()) or git(repo, "rev-parse", "HEAD").strip()


def changes(ws, since=None):
    out = []
    for r in repos(ws):
        b, files = base(r, since), {}
        if b:
            how = dict(reversed(x.split("\t")[:1] + x.split("\t")[-1:]) for x in git(r, "diff", "--relative", "--name-status", b).splitlines() if "\t" in x)
            for x in git(r, "diff", "--relative", "--numstat", b).splitlines():
                a, d, p = x.split("\t", 2)
                files[p] = {"path": p, "how": (how.get(p) or "M")[0], "plus": int(a) if a.isdigit() else 0, "minus": int(d) if d.isdigit() else 0}
        for p in git(r, "ls-files", "--others", "--exclude-standard").splitlines()[:300]:
            if not p.startswith(".proof/"):
                files[p] = {"path": p, "how": "A", "plus": 0, "minus": 0, "new": True}
        log = [x.split("\x1f") for x in git(r, "log", "--format=%h\x1f%ct\x1f%s", *([f"{b}..HEAD"] if since else ["-12"])).splitlines()[:30]]
        rel = os.path.relpath(r, ws).replace("\\", "/")
        out.append({"repo": "" if rel == "." else rel, "name": os.path.basename(git(r, "rev-parse", "--show-toplevel").strip() or r), "branch": git(r, "branch", "--show-current").strip(),
                    "remote": re.sub(r"//[^@/]*@", "//", git(r, "remote", "get-url", "origin").strip()), "files": sorted(files.values(), key=lambda f: f["path"])[:400],
                    "commits": [{"id": c[0], "at": int(c[1]), "what": c[2]} for c in log if len(c) == 3]})
    if out or not since:
        return {"repos": out, "loose": []}
    loose, end = [], time.time() + 3
    for d, sub, names in os.walk(ws):
        sub[:] = [s for s in sub if s.lower() not in SKIP]
        for n in names:
            try:
                f = os.path.join(d, n)
                if os.path.getmtime(f) > since:
                    loose.append(os.path.relpath(f, ws).replace("\\", "/"))
            except OSError:
                pass
        if time.time() > end or len(loose) > 200:
            break
    return {"repos": [], "loose": sorted(loose)[:200]}


def diff(ws, repo, path, since=None):
    r = os.path.realpath(os.path.join(ws, repo or "."))
    if r not in [os.path.realpath(x) for x in repos(ws)]:
        raise ValueError("no such repository")
    d = git(r, "diff", "--relative", base(r, since), "--", path, n=200_000)
    if not d:
        d = subprocess.run(["git", "-C", r, "diff", "--no-index", "--", "NUL", path], capture_output=True, timeout=15,
                           creationflags=lane.NO_WINDOW).stdout[:200_000].decode("utf-8", "replace")
    i = d.find("@@")
    return {"diff": d[i:] if i >= 0 else d or "No difference in text"}
