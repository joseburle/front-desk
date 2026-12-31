"""The demo: the real window, runner, checker and loops, with invented projects, pretend agents and a pretend Hermes. It needs no
account, no model and no Hermes, and it touches nothing outside its own temporary folder.

  python demo.py              start it and open the window. Ctrl+C ends it and removes its folder
  python demo.py --no-open    without opening the window       --port 8951    another port       --empty    without the first cards
  python demo.py --folder C:\\Users\\Public\\demo       another place for its files; the folder must not exist yet, and it is removed at the end
"""
import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
SLOW = float(os.environ.get("FRONTDESK_DEMO_SLOW") or 1)
PY = sys.executable
WHY = ("The screenshot shows the change on the real page, and the changed files match the card.", "The output of the check is there and it passed. The answer leaves nothing out.")


class Model(BaseHTTPRequestHandler):
    """The pretend local model: says that it is loaded, and accepts every proof after a moment."""
    def log_message(self, *_):
        pass

    def send(self, d):
        body = json.dumps(d).encode()
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        try:
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:              # who asked was stopped
            pass

    def do_GET(self):
        self.send({"loaded": "demo-model", "switching": None, "paused": None, "first": None, "models": ["demo-model"]})

    def do_POST(self):
        d = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        if not self.path.endswith("/chat/completions"):
            return self.send({"ok": True})
        text = json.dumps(d["messages"])
        if "You plan the work of a small team" in text:          # a new factory
            time.sleep(2 * SLOW)
            out = json.dumps({"name": "Ready to show", "goal": "A visitor can use it without help", "checks": ["The page opens without errors", "A screenshot shows the change"],
                              "limits": ["Do not change the texts"], "jobs": [
                                  {"title": "Make the page fit a small screen", "text": "Check it at 390 pixels wide and fix what does not fit.", "who": "codex"},
                                  {"title": "Tidy up the import screen", "text": "Remove what nobody needs.", "who": "claude"}]})
        else:
            time.sleep(3 * SLOW)
            out = "VERDICT: PASS\nWHY: " + WHY["image_url" not in text]
        self.send({"choices": [{"message": {"role": "assistant", "content": out}}]})


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def owner(port):
    """The process that serves the window. After a change to its engine that is not the one we started. The port was free before us."""
    for ln in subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True, errors="replace").stdout.splitlines():
        w = ln.split()
        if len(w) > 4 and w[1] == f"127.0.0.1:{port}" and w[2] == "0.0.0.0:0":
            return w[-1]


def git(folder, *a):
    subprocess.run(["git", "-C", str(folder), "-c", "user.name=Demo", "-c", "user.email=demo@localhost", "-c", "core.autocrlf=false", *a], check=True, capture_output=True)


def prepare(base, model_port):
    for d in ("home/profiles/dispatcher", "state", "logs"):
        (base / d).mkdir(parents=True)
    shutil.copytree(HERE / "demo/projects", base / "projects")
    for p in (base / "projects").iterdir():
        git(p, "init", "-q", "-b", "main")
        for k, v in (("user.name", "Demo"), ("user.email", "demo@localhost"), ("core.autocrlf", "false")):
            git(p, "config", k, v)
        git(p, "add", "-A")
        git(p, "commit", "-q", "-m", "First version")
    agent = lambda does, only=False, **more: {"does": does, "good_for": does, "exe": "python", "records": "hermes", "only_when_named": only,  # noqa: E731
                                              "args": [str(HERE / "demo/agent.py"), "{ws}", "{prompt}"], **more}
    (base / "lanes.json").write_text(json.dumps({
        "hermes_exe": [PY, str(HERE / "demo/hermes.py")], "hermes_home": str(base / "home"), "switcher": f"http://127.0.0.1:{model_port}", "checker_model": "demo-model",
        "lanes": {"codex": agent("Writes the code"), "claude": agent("Hard problems"), "antigravity": agent("Web pages"),
                  "local": agent("Checks the proof", private=True)}}, indent=1), "utf-8")
    (base / "projects.json").write_text(json.dumps({"roots": [str(base / "projects")], "notes": {}}), "utf-8")


DONE = (("harbor-bakery", "Make the page fit a small screen", "claude", 90, "bakery-small.png",
         "The home page now fits a screen of 390 pixels: the three boxes stand under each other and the buttons are large enough for a thumb."),
        ("paper-rockets", "Show the wind at the top", "antigravity", 70, "rocket-wind.png", "An arrow at the top shows the direction and the strength of the wind. Changed: index.html."),
        ("lantern-notes", "Find notes by date", "codex", 45, "", "The search finds notes by date too: \"march\" and \"12 march\" both work. All 9 tests pass."))


def first_cards(base):
    """What is on the board when the window opens: finished cards, one that waits for an answer."""
    sys.path.insert(0, str(HERE / "demo"))
    import hermes
    p = base / "projects"
    with hermes.connect() as con:
        now = int(time.time())
        for project, title, who, ago, proof, said in DONE:
            at = now - ago * 60
            cid = hermes.create(con, title, who, f"dir:{p / project}", title + ".")
            con.execute("UPDATE tasks SET status = 'done', created_at = ?, started_at = ?, completed_at = ?, result = ? WHERE id = ?", (at - 700, at - 600, at, said, cid))
            con.execute("INSERT INTO task_runs (task_id, profile, status, started_at, ended_at, outcome, summary) VALUES (?, ?, 'completed', ?, ?, 'completed', ?)", (cid, who, at - 600, at, said))
            d = base / "state/proof" / cid / "1"
            d.mkdir(parents=True)
            if proof:
                shutil.copy(HERE / "demo/proof" / proof, d)
            else:
                (d / "tests.txt").write_text("node --test\ntests 9\npass 9\nfail 0\n", "utf-8")
            (d / "check.json").write_text(json.dumps({"at": at - 10, "ok": True, "why": WHY[not proof]}), "utf-8")
        b = hermes.create(con, "Show the week view", "claude", f"worktree:{p / 'lantern-notes'}\\.worktrees\\week-view", "A view with the notes of one week.")
        hermes.claim(con, b)
        why = "claude: Should the week start on Monday or on Sunday?\n\nOPTION: Monday\n\nOPTION: Sunday\n\nThe view is built and works. Only the first day of the week is open."
        hermes.close(con, b, "blocked", why)
        con.execute("UPDATE tasks SET status = 'blocked', created_at = ? WHERE id = ?", (now - 900, b))
        hermes.event(con, b, "blocked", reason=why)
    con.close()                                  # else its file could not be removed at the end


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--port", type=int, default=8951)
    a.add_argument("--no-open", action="store_true")
    a.add_argument("--empty", action="store_true")
    a.add_argument("--folder", help="a new folder for it, instead of one among the temporary files")
    a = a.parse_args()
    signal.signal(signal.SIGBREAK, signal.default_int_handler)      # closing the console ends the demo like Ctrl+C
    if not shutil.which("git"):
        raise SystemExit("git is needed for the demo")
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1", a.port)) == 0:
            raise SystemExit(f"Port {a.port} is in use. Choose another one: python demo.py --port 8961")
    if a.folder:
        base = Path(a.folder).absolute()
        if base.exists():
            raise SystemExit(f"{base} exists already. The demo removes its folder at the end, so it only takes a new one")
        base.mkdir(parents=True)
    else:
        base = Path(os.path.realpath(tempfile.mkdtemp(prefix="front-desk-demo-")))
    model = ThreadingHTTPServer(("127.0.0.1", 0), Model)
    threading.Thread(target=model.serve_forever, daemon=True).start()
    prepare(base, model.server_address[1])
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("FRONTDESK_", "HERMES_"))} | {
        "FRONTDESK_CONFIG": str(base / "lanes.json"), "FRONTDESK_PROJECTS": str(base / "projects.json"), "FRONTDESK_HERMES_HOME": str(base / "home"),
        "FRONTDESK_DB": str(base / "home/kanban.db"), "FRONTDESK_STATE": str(base / "state"), "FRONTDESK_LOGS": str(base / "logs"), "FRONTDESK_BOARD_PORT": str(a.port),
        "FRONTDESK_PHONE_PORT": str(free_port()), "FRONTDESK_DEMO_SLOW": str(SLOW), "HERMES_HOME": str(base / "home"), "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    os.environ.update(env)
    subprocess.run([PY, str(HERE / "make_dispatcher.py")], env=env, check=True, capture_output=True)
    first_cards(base) if not a.empty else subprocess.run([PY, str(HERE / "demo/hermes.py"), "kanban", "list", "--status", "ready"], env=env, check=True, capture_output=True)
    quiet = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "creationflags": subprocess.CREATE_NO_WINDOW}
    with open(base / "logs/window.txt", "wb") as err:
        window = subprocess.Popen([PY, str(HERE / "board/server.py")], env=env, stderr=err, **quiet)
    began = time.time() - 5
    print(f"The demo runs at http://127.0.0.1:{a.port}/   Everything in it is invented. Its folder: {base}\nCtrl+C ends it.", flush=True)
    try:
        if not a.no_open:
            subprocess.run([PY, str(HERE / "board/server.py"), "--open"], env=env)
        while window.poll() is None or owner(a.port) or (time.sleep(6) or owner(a.port)):      # what the Hermes gateway does in a real setup
            subprocess.run([PY, str(HERE / "lane.py"), "tick", "--since", str(began)], env=env, stderr=subprocess.DEVNULL, **quiet)
            time.sleep(4)
        print("The window ended.", (base / "logs/window.txt").read_text("utf-8", "replace")[-600:])
    except KeyboardInterrupt:
        pass
    finally:
        subprocess.run([PY, str(HERE / "lane.py"), "stop"], env=env, stderr=subprocess.DEVNULL, **quiet)
        for pid in {str(window.pid), owner(a.port)} - {None}:
            subprocess.run(["taskkill", "/T", "/F", "/PID", pid], capture_output=True)
        for _ in range(20):                          # the helper that keeps the PC awake ends within half a minute
            subprocess.run(["cmd", "/c", "rd", "/s", "/q", str(base)], capture_output=True)      # git's files are read-only, which rmtree does not like
            if not base.exists():
                break
            time.sleep(2)
        print("The demo is over." + ("" if not base.exists() else f" This folder could not be removed: {base}"))


if __name__ == "__main__":
    main()
