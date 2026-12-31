"""The conversation on the board. Talks to the Hermes agent `dispatcher` through `hermes acp` (its live connection to the
running Hermes) and to ears.py for speech. Nothing is ever sent on its own: only what the user types or says.
The transcript shown on the page is kept in ../state/board-chat.json; Hermes keeps the conversation itself."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
NO_WINDOW = subprocess.CREATE_NO_WINDOW


def end(p):
    if p and p.poll() is None:
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(p.pid)], capture_output=True, creationflags=NO_WINDOW)


class Chat:
    def __init__(self, lane, notify):
        self.lane, self.notify, self.tools = lane, notify, None
        self.soul = Path(lane.HERMES_HOME, "profiles", "dispatcher", "SOUL.md")
        self.file, self.rules, self.catch_up = lane.STATE / "board-chat.json", "", ""
        self.lock = threading.RLock()
        self.version, self.round = 1, 1          # round: raised when the list starts over
        self.msgs, self.session, self.busy, self.ask, self.step = [], None, False, None, ""
        self.proc, self.replies, self.nid, self.live, self.mute = None, {}, 0, None, False
        self.leading = False
        self.turn, self.waiting = 0, []          # waiting: what the user wrote while an answer was still coming
        try:
            d = json.loads(self.file.read_text("utf-8"))
            self.msgs, self.session, self.rules = d["msgs"][-200:], d["session"], d.get("rules", "")
            for w in d.get("waiting", []):       # the PC went off before it was sent. Nothing starts by itself
                self.msgs.append({"who": "note", "text": "Not sent: " + w["text"], "at": time.time()})
        except (OSError, ValueError, KeyError):
            pass

    # --- what the page sees
    def changed(self, save=False):
        self.version += 1
        if save:
            self.lane.STATE.mkdir(exist_ok=True)
            tmp = self.file.with_suffix(".tmp")
            tmp.write_text(json.dumps({"session": self.session, "rules": self.rules, "msgs": self.msgs[-200:], "waiting": self.waiting}, ensure_ascii=False), "utf-8")
            os.replace(tmp, self.file)
        self.notify()

    def view(self, seen):
        """Everything from the last message the page already has. `seen` = (round, number of messages)."""
        with self.lock:
            start = max(0, seen[1] - 1) if seen[0] == self.round else 0
            return ({"round": self.round, "from": start, "msgs": self.msgs[start:], "busy": self.busy, "step": self.step,
                     "waiting": [{"id": w["id"], "text": w["text"]} for w in self.waiting],
                     "ask": self.ask and {"text": self.ask["text"], "options": self.ask["options"]}},
                    (self.round, len(self.msgs)), self.version)

    def add(self, who, text, **more):
        with self.lock:
            self.msgs.append({"who": who, "text": text, "at": time.time(), **more})
            self.changed(save=True)

    # --- the connection to Hermes
    def rpc(self, method, params, timeout=60):
        with self.lock:
            self.nid += 1
            n = self.nid
            slot = self.replies[n] = {"done": threading.Event(), "msg": None}
            self.write({"jsonrpc": "2.0", "id": n, "method": method, "params": params})
        ok = slot["done"].wait(timeout)
        self.replies.pop(n, None)
        if not ok:
            raise RuntimeError("Hermes did not answer in time")
        if slot["msg"] is None:
            raise RuntimeError("the connection to Hermes was lost")
        if "error" in slot["msg"]:
            e = slot["msg"]["error"]
            raise RuntimeError(str((e.get("data") or {}).get("details") or e.get("message") if isinstance(e.get("data"), dict)
                                   else e.get("message"))[:300])
        return slot["msg"]["result"]

    def write(self, msg):
        if not self.proc or self.proc.poll() is not None:
            raise RuntimeError("the connection to Hermes was lost")
        self.proc.stdin.write((json.dumps(msg) + "\n").encode())
        self.proc.stdin.flush()

    def connect(self):
        if self.proc and self.proc.poll() is None:
            return
        program = self.lane.hermes()             # says so when Hermes is not there
        if not self.soul.exists():
            raise RuntimeError("the dispatcher is not set up yet. See the README, Install")
        self.lane.LOGS.mkdir(exist_ok=True)
        with open(self.lane.LOGS / "board-chat.log", "wb") as err:
            self.proc = subprocess.Popen([*program, "-p", "dispatcher", "acp"], stdin=subprocess.PIPE,
                                         stdout=subprocess.PIPE, stderr=err, env=self.lane.base_env(), cwd=HERE.parent,
                                         creationflags=NO_WINDOW)
        threading.Thread(target=self.read, args=(self.proc,), daemon=True).start()
        self.rpc("initialize", {"protocolVersion": 1, "clientCapabilities": {}})
        where = {"cwd": str(HERE.parent), "mcpServers": self.tools or []}
        rules = hashlib.sha1(self.soul.read_bytes() + (HERE / "tools.py").read_bytes()).hexdigest()
        if self.session and rules != self.rules:
            # A Hermes conversation keeps the instructions it began with. New ones need a new conversation underneath;
            # the page keeps the old lines, and the dispatcher gets the last of them.
            self.session = None
            said = [f"{'User' if m['who'] == 'you' else 'You'}: {m['text'][:600]}" for m in self.msgs[:-1]
                    if m["who"] in ("you", "dispatcher")][-10:]
            self.catch_up = "[Earlier in this conversation:\n" + "\n".join(said) + "]\n\n" if said else ""
        self.rules = rules
        if self.session:
            self.mute = True                     # Hermes repeats the old conversation here; the page already has it
            try:
                self.rpc("session/load", {**where, "sessionId": self.session})
                return
            except RuntimeError:
                self.session = None
                self.add("note", "The earlier conversation could not be opened, so this is a new one.")
            finally:
                self.mute = False
        self.session = self.rpc("session/new", where)["sessionId"]

    def read(self, proc):
        for line in proc.stdout:
            try:
                m = json.loads(line)
            except ValueError:
                continue
            if "method" not in m:
                slot = self.replies.get(m.get("id"))
                if slot:
                    slot["msg"] = m
                    slot["done"].set()
            elif m["method"] == "session/update":
                if not self.mute:
                    self.update(m["params"]["update"])
            elif m["method"] == "session/request_permission":
                p = m["params"]
                call = p.get("toolCall") or {}
                parts = [c.get("content", {}).get("text", "") for c in call.get("content") or [] if c.get("type") == "content"]
                with self.lock:
                    self.ask = {"id": m["id"], "text": "\n".join(x for x in dict.fromkeys(y.strip() for y in [call.get("title") or "", *parts]) if x),
                                "options": [{"id": o["optionId"], "name": o["name"]} for o in p.get("options", [])]}
                    self.changed()
            elif "id" in m:
                self.write({"jsonrpc": "2.0", "id": m["id"], "error": {"code": -32601, "message": "not supported"}})
        for slot in list(self.replies.values()):
            slot["done"].set()
        with self.lock:
            if self.proc is proc:
                self.ask, self.live = None, None
                self.changed()

    def update(self, u):
        kind = u.get("sessionUpdate")
        with self.lock:
            if kind == "agent_message_chunk":
                text = (u.get("content") or {}).get("text", "")
                if self.live is None or self.live.get("id") != u.get("messageId"):
                    if not text.strip():
                        return
                    self.live = {"who": "dispatcher", "text": "", "at": time.time(), "id": u.get("messageId")}
                    self.msgs.append(self.live)
                self.live["text"] = (self.live["text"] + text).lstrip()
                self.step = ""
            elif kind == "agent_thought_chunk":
                if self.step == "Thinking":
                    return
                self.step = "Thinking"
            elif kind == "tool_call":
                t = (u.get("title") or "").lower()
                self.step = ("Opening it for you" if "show" in t else "Looking through your projects" if "desk" in t
                             else "Writing a card" if "create" in t else "Making a note" if "memory" in t
                             else "Asking you" if "clarify" in t else "Looking at the board")
            else:
                return
            self.changed()

    # --- what the user does
    def say(self, text, screen=""):
        """`screen` says what the user has open, so "fix this" has a meaning. The page does not show it in the chat."""
        text = text.strip()[:20000]
        if not text:
            return
        with self.lock:
            if self.busy:                        # it goes out as soon as this answer is there
                self.waiting.append({"id": uuid.uuid4().hex[:8], "text": text, "screen": screen})
                return self.changed(save=True)
            self.busy, self.step, self.live = True, "Connecting", None
            self.turn += 1
            turn = self.turn
            self.add("you", text)
            if not self.leading and self.lane.CFG.get("switcher"):
                self.leading = True
                threading.Thread(target=self.lead, daemon=True).start()
        threading.Thread(target=self.send, args=((f"[On my screen: {screen}]\n\n" if screen else "") + text, turn), daemon=True).start()

    def send(self, text, turn):
        problem = None
        try:
            self.connect()
            with self.lock:
                if turn != self.turn or not self.busy:
                    return                       # stopped while connecting
                self.step = "Thinking"
                self.changed()
            r = self.rpc("session/prompt", {"sessionId": self.session, "prompt": [{"type": "text", "text": self.catch_up + text}]}, 3600)
            self.catch_up = ""
            if r.get("stopReason") == "cancelled":
                problem = "Stopped."
            elif r.get("stopReason") != "end_turn":
                problem = f"The answer ended early ({r.get('stopReason')})."
        except (RuntimeError, OSError) as e:
            problem = f"That did not work: {e}"
        with self.lock:
            if turn != self.turn:
                return
            self.busy, self.step, self.ask, self.live = False, "", None, None
            if problem:
                self.add("note", problem)
            self.changed(save=True)
            self.next()

    def lead(self):
        """While the dispatcher answers, it goes first on the local model: cards there wait at their next pause (see
        docs/local-models.md, /first). Not while it waits for a click from the user."""
        on, idle = None, 0
        while True:
            with self.lock:
                if not self.busy and not self.waiting:
                    idle += 1
                    if idle > 1:
                        self.leading = False
                        break
                else:
                    idle = 0
                want = self.busy and not self.ask
            try:
                if want or on:
                    self.lane.ask_switcher("/first", {"mark": self.soul.read_text("utf-8").split("\n")[0][:80], "seconds": 30 if want else 0})
                on = want
            except (OSError, ValueError):
                pass
            for _ in range(20):
                time.sleep(0.5)
                if (self.busy and not self.ask) != want:
                    break
        try:
            self.lane.ask_switcher("/first", {"seconds": 0})
        except (OSError, ValueError):
            pass

    def next(self):
        with self.lock:
            if self.waiting and not self.busy:
                w = self.waiting.pop(0)
                self.say(w["text"], w["screen"])

    def unsay(self, wid):
        with self.lock:
            self.waiting = [w for w in self.waiting if w["id"] != wid]
            self.changed(save=True)

    def stop(self):
        with self.lock:
            if not self.busy:
                return
            if self.step == "Connecting":
                self.turn += 1
                self.busy, self.step = False, ""
                self.add("note", "Stopped.")
                return self.next()
            self.step = "Stopping"
            self.changed()
            self.write({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": self.session}})

    def answer(self, option):
        with self.lock:
            if self.ask and option in [o["id"] for o in self.ask["options"]]:
                name = next(o["name"] for o in self.ask["options"] if o["id"] == option)
                self.write({"jsonrpc": "2.0", "id": self.ask["id"],
                            "result": {"outcome": {"outcome": "selected", "optionId": option}}})
                question, self.ask, self.live = self.ask["text"], None, None
                self.add("dispatcher", question)
                self.add("you", name)

    def new(self):
        with self.lock:
            if self.busy:
                raise RuntimeError("still answering the last message")
            self.msgs, self.session, self.live, self.catch_up = [], None, None, ""
            self.round += 1
            end(self.proc)
            self.proc = None
            self.changed(save=True)

    def close(self):
        end(self.proc)


class Ears:
    """Keeps ears.py running while the user talks, and feeds it one recording at a time."""
    def __init__(self, lane):
        self.proc, self.lock, self.lane, self.words = None, threading.Lock(), lane, ""

    def wake(self):
        """Called when the microphone opens, so the speech model loads while the user is still talking."""
        with self.lock:
            self.start()

    def start(self):
        if self.proc and self.proc.poll() is None:
            return
        self.words = "Front Desk, " + ", ".join([*(n.capitalize() for n in self.lane.CFG["lanes"]), *self.projects()]) + "."
        python = os.path.expandvars(self.lane.CFG.get("speech_python") or sys.executable)
        if not os.path.exists(python):
            raise RuntimeError("speech_python in lanes.json is not there")
        self.lane.LOGS.mkdir(exist_ok=True)
        with open(self.lane.LOGS / "board-ears.log", "wb") as err:
            self.proc = subprocess.Popen([python, "-I", str(HERE / "ears.py")], stdin=subprocess.PIPE,
                                         stdout=subprocess.PIPE, stderr=err, creationflags=NO_WINDOW)

    def projects(self):
        """Names of the most recent projects, so they are spelled right."""
        try:
            soul = Path(self.lane.HERMES_HOME, "profiles", "dispatcher", "SOUL.md").read_text("utf-8")
            return [ln[2:].split(" | ")[0].rsplit("\\", 1)[-1] for ln in soul.splitlines()
                    if ln.startswith("- ") and " | " in ln and ":\\" in ln][:22]
        except OSError:
            return []

    def hear(self, audio):
        with self.lock:
            self.start()
            fd, name = tempfile.mkstemp(prefix="front-desk-", suffix=".webm")
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(audio)
                self.proc.stdin.write((json.dumps({"file": name, "words": self.words}) + "\n").encode())
                self.proc.stdin.flush()
                while True:
                    line = self.proc.stdout.readline()
                    if not line:
                        self.proc = None
                        raise RuntimeError("speech recognition stopped, see logs\\board-ears.log")
                    out = json.loads(line)
                    if "ready" not in out:
                        break
            finally:
                os.unlink(name)                  # the recording is never kept
        if "error" in out:
            raise RuntimeError(out["error"])
        return out

    def close(self):
        end(self.proc)
