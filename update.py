"""The Front Desk window changes itself: a card on the board's own folder becomes a change the user sees at once.
lane.py calls land() when the agent is done. Changes to the page (web/) are tried in an invisible browser, and go live
when they pass. Changes to anything else (the engine, which can read files and start programs) wait for the user's
click. Every change is one commit in the board's own history, so each can be taken back.
For this the folder board/ is a git repository of its own (setup.py --window makes it one).
This file and check.mjs live outside the board's folder on purpose: the agents that change the board cannot change them.

  update.py use <card>    put a waiting change live     update.py flip <card>    take a change back, or put it back
"""
import ast
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import lane

HERE = Path(__file__).resolve().parent
BOARD = HERE / "board"
LIST = lane.STATE / "updates.json"
PORT = lane.PORT
NODE = shutil.which("node")


def is_board(ws):
    p = os.path.realpath(ws)
    return os.path.normcase(p).startswith(os.path.normcase(str(BOARD) + os.sep + ".worktrees" + os.sep))


def git(ws, *args, must=True):
    r = lane.git(str(ws), "-c", "user.name=Front Desk", "-c", "user.email=front-desk@localhost", "-c",
                 "core.hooksPath=NUL", *args)
    if must and r.returncode:
        raise RuntimeError((r.stderr or r.stdout).strip()[-400:])
    return r.stdout.strip()


def load():
    try:
        return json.loads(LIST.read_text("utf-8"))
    except (OSError, ValueError):
        return []


def put(cid, **new):
    rows = load()
    old = next((r for r in rows if r["card"] == cid), None)
    rows = [r for r in rows if r["card"] != cid] + [{**(old or {"card": cid}), **new, "at": time.time()}]
    tmp = LIST.with_suffix(f".{os.getpid()}")
    tmp.write_text(json.dumps(rows[-60:], ensure_ascii=False), "utf-8")
    os.replace(tmp, LIST)


class Turn:
    """One change at a time."""
    def __enter__(self):
        self.k, end = lane.Lock("board-update"), time.time() + 400
        while not self.k.take():
            if time.time() > end:
                raise RuntimeError("another change to the window is still being checked")
            time.sleep(1)

    def __exit__(self, *_):
        self.k.free()


def save_hand_edits():
    if git(BOARD, "status", "--porcelain"):
        git(BOARD, "add", "-A")
        git(BOARD, "commit", "-m", "Edited by hand")


def catch_up(ws):
    """Bring the agent's copy up to date with the live window first, so what is checked is what goes live."""
    save_hand_edits()
    r = lane.git(ws, "-c", "user.name=Front Desk", "-c", "user.email=front-desk@localhost", "merge", "--no-edit", "main")
    if r.returncode:
        lane.git(ws, "merge", "--abort")
        raise RuntimeError("it clashes with a newer change to the same lines of the window")
    if any(ln.startswith(("120000", "160000")) for ln in git(ws, "ls-tree", "-r", "HEAD").splitlines()):
        raise RuntimeError("the change contains links to other folders")
    return git(ws, "diff", "--name-only", "main", "HEAD").splitlines()


def check(ws, engine):
    """Open the changed window invisibly, on a copy of the board, and use it. Returns what is wrong, or None.
    Page changes run on the live engine; the changed engine runs only after the user said yes."""
    if not NODE:
        return "Node.js was not found, and without it a change to the window cannot be checked"
    tmp = Path(tempfile.mkdtemp(prefix="front-desk-check-"))
    proc = None
    try:
        (tmp / "state").mkdir()
        src = sqlite3.connect(f"file:{lane.DB.as_posix()}?mode=ro", uri=True)
        dst = sqlite3.connect(tmp / "kanban.db")
        src.backup(dst)
        src.close()
        dst.close()
        soul = Path(lane.HERMES_HOME, "profiles", "dispatcher", "SOUL.md")
        if soul.exists():                        # the list of projects stands in it
            (tmp / "profiles/dispatcher").mkdir(parents=True)
            shutil.copy(soul, tmp / "profiles/dispatcher")
        if (lane.STATE / "projects.json").exists():
            shutil.copy(lane.STATE / "projects.json", tmp / "state")
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        env = lane.base_env() | {"FRONTDESK_BOARD_PORT": str(port), "FRONTDESK_HERMES_HOME": str(tmp), "FRONTDESK_DB": str(tmp / "kanban.db"), "FRONTDESK_CHECK": "1",
                                 "FRONTDESK_STATE": str(tmp / "state"), "FRONTDESK_DIR": str(HERE), "FRONTDESK_WEB": str(Path(ws, "web"))}
        with open(tmp / "server.txt", "wb") as f:
            proc = subprocess.Popen([sys.executable, str(Path(ws if engine else BOARD, "server.py"))], env=env, cwd=tmp,
                                    stdin=subprocess.DEVNULL, stdout=f, stderr=f, creationflags=lane.NO_WINDOW)
        for _ in range(60):
            with socket.socket() as s:
                if s.connect_ex(("127.0.0.1", port)) == 0 or proc.poll() is not None:
                    break
            time.sleep(0.2)
        if proc.poll() is not None:
            return "the engine does not start: " + (tmp / "server.txt").read_text("utf-8", "replace")[-700:]
        r = subprocess.run([NODE, str(HERE / "check.mjs"), str(port), str(tmp), str(lane.LOGS)], capture_output=True, text=True,
                           encoding="utf-8", errors="replace", timeout=150, creationflags=lane.NO_WINDOW)
        return None if r.returncode == 0 else (r.stdout.strip() or r.stderr.strip())[-1500:]
    except subprocess.TimeoutExpired:
        return "the window hung during the check"
    finally:
        if proc and proc.poll() is None:
            lane.kill_tree(proc.pid)
        time.sleep(0.3)
        shutil.rmtree(tmp, ignore_errors=True)


def alive():
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/alive", timeout=2) as r:
            return json.load(r)["engine"]
    except (OSError, ValueError, KeyError):
        return None


def came_back(before):
    """After an engine change the open window restarts itself. False if it does not come back."""
    if before is None:
        return True                              # the window is closed; nothing to wait for
    end, gone = time.time() + 75, None
    while time.time() < end:
        a = alive()
        if a and a != before:
            return True
        gone = None if a else gone or time.time()
        if gone and time.time() - gone > 15:
            return False
        time.sleep(0.5)
    return True                                  # it is busy talking and restarts after that


def start_board():
    subprocess.Popen([sys.executable, str(BOARD / "server.py")], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                     stderr=subprocess.DEVNULL, creationflags=lane.NO_WINDOW | subprocess.DETACHED_PROCESS)


def go_live(branch, title, cid, files):
    """Merge into the live folder as one commit. The open window notices and loads the new version by itself."""
    before = alive() if any(f.endswith(".py") for f in files) else None
    r = lane.git(str(BOARD), "merge", "--squash", branch)
    if r.returncode:
        git(BOARD, "reset", "--merge", must=False)
        raise RuntimeError("it clashes with a newer change to the same lines of the window")
    git(BOARD, "commit", "-m", f"{title}\n\nFront Desk card {cid}")
    sha = git(BOARD, "rev-parse", "HEAD")
    if not came_back(before):
        git(BOARD, "revert", "--no-edit", sha)
        start_board()
        raise RuntimeError("the window did not start with this change, so it was taken back")
    return sha


def land(task, ws):
    """Called by lane.py when an agent finished a card on the board's folder. Returns (fine, text for the card)."""
    with Turn():
        cid, title = task["id"], task["title"]
        try:
            files = catch_up(ws)
            old = [r for r in load() if r["card"].split(".")[0] == cid]
            if old and old[-1]["state"] != "waiting":     # the card came back with a follow-up: that is a change of its own
                cid = f"{cid}.{len(old) + 1}"
            elif old:
                cid = old[-1]["card"]
            if not files:
                return True, "Nothing in the window had to change."
            branch = git(ws, "branch", "--show-current")
            row = {"title": title, "branch": branch, "ws": ws, "files": files, "agent": task["assignee"], "problem": ""}
            if all(f.startswith("web/") for f in files):
                wrong = check(ws, engine=False)
                if wrong:
                    return False, wrong
                put(cid, **row, state="on", sha=go_live(branch, title, cid, files))
                return True, "It passed the check and is live in the Front Desk window. Undo is one click in the chat."
            for f in files:
                if f.endswith(".py") and Path(ws, f).exists():
                    try:
                        ast.parse(Path(ws, f).read_text("utf-8"), f)
                    except (SyntaxError, ValueError) as e:
                        return False, f"{f} is not valid Python: {e}"
            put(cid, **row, state="waiting", sha="")
            return True, ("It changes the engine of the window (" + ", ".join(files) + "), so it waits for the user: \"Use it\" "
                          "in the chat checks it and puts it live.")
        except RuntimeError as e:
            return False, str(e)


def use(cid):
    row = next((r for r in load() if r["card"] == cid and r["state"] == "waiting"), None)
    if not row:
        return
    put(cid, busy="Checking it", problem="")
    try:
        with Turn():
            files = catch_up(row["ws"])
            wrong = check(row["ws"], engine=True)
            if wrong:
                raise RuntimeError("the check failed: " + wrong)
            put(cid, state="on", sha=go_live(row["branch"], row["title"], cid, files), busy="")
    except (RuntimeError, OSError) as e:
        put(cid, busy="", problem=str(e)[:600])


def flip(cid):
    """Take a live change back, or put an undone one back: both are a revert of the last commit made for it."""
    row = next((r for r in load() if r["card"] == cid and r["state"] in ("on", "undone") and r["sha"]), None)
    if not row:
        return
    put(cid, busy="Undoing it" if row["state"] == "on" else "Putting it back", problem="")
    try:
        with Turn():
            save_hand_edits()
            before = alive() if any(f.endswith(".py") for f in row["files"]) else None
            if lane.git(str(BOARD), "-c", "user.name=Front Desk", "-c", "user.email=front-desk@localhost", "revert", "--no-edit",
                        row["sha"]).returncode:
                git(BOARD, "revert", "--abort", must=False)
                raise RuntimeError("a later change builds on this one. Undo the later one first")
            sha = git(BOARD, "rev-parse", "HEAD")
            if not came_back(before):
                git(BOARD, "revert", "--no-edit", sha)
                start_board()
                raise RuntimeError("the window did not start that way, so nothing was changed")
            put(cid, state="undone" if row["state"] == "on" else "on", sha=sha, busy="")
    except (RuntimeError, OSError) as e:
        put(cid, busy="", problem=str(e)[:600])


if __name__ == "__main__":
    {"use": use, "flip": flip}[sys.argv[1]](sys.argv[2])
