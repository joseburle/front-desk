"""The phone side of Front Desk. A program of its own, so that the phone reaches this PC also when no window is open.
  8942  encrypted; answers only phones the user connected (the app knows this PC's certificate, this PC knows the phone's key)
  8943  plain page with the app to download; open for 15 minutes after "Connect a phone" was pressed in the window
Runs only while a phone is connected or being connected. What the phone may do goes on to the window's engine (board/server.py).
Messages to the phone go straight over this connection, no outside service. Notes: phone/README.md"""
import base64
import hashlib
import http.client
import json
import os
import re
import secrets
import shutil
import socket
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cards
import lane
import loops
import plans
import proof
import qr

sys.path.append(str(lane.HERE / "board"))
from projects import SECRET  # noqa: E402

HERE, STATE = lane.HERE, lane.STATE
PORT = int(os.environ.get("FRONTDESK_PHONE_PORT") or lane.CFG.get("phone_port") or 8942)
BOARD = lane.PORT
FILE, EVENTS, OUT, CERT = STATE / "phones.json", STATE / "phone-events.json", STATE / "phone-out", STATE / "phone-cert.pem"
APK = HERE / "phone" / "Front-Desk.apk"
GIT = Path(shutil.which("git") or r"C:\Program Files\Git\cmd\git.exe").parent.parent        # Git for Windows brings openssl along
OPENSSL = next((str(p) for p in (GIT / "mingw64/bin/openssl.exe", GIT / "usr/bin/openssl.exe") if p.exists()), None) or shutil.which("openssl")
OPEN_FOR = 15 * 60
GET = {"/api/stream", "/api/card", "/api/cards", "/api/changes", "/api/pictures", "/thumb", "/proof", "/api/steps", "/api/changed", "/api/diff",
       "/api/folder", "/api/text"}
POST = {"/api/say", "/api/unsay", "/api/answer", "/api/stop", "/api/new", "/api/voice", "/api/listen", "/api/card", "/api/issue", "/api/plan", "/api/factory",
        "/api/drop-note", "/api/pause", "/api/agent"}   # not here: the access switch, changes to the window, opening things on the PC
bell = threading.Condition()
gate = threading.RLock()


def sha(x):
    return hashlib.sha256(x.encode()).hexdigest()


def read(f, empty):
    try:
        return json.loads(f.read_text("utf-8"))
    except (OSError, ValueError):
        return empty


def write(f, d):
    tmp = f.with_suffix(f".{secrets.token_hex(3)}")
    tmp.write_text(json.dumps(d, ensure_ascii=False), "utf-8")
    os.replace(tmp, f)


def load():
    return {"phones": [], "pair": None} | read(FILE, {})


def certificate():
    """This PC's own certificate, made once. The phone learns its fingerprint from the QR code and trusts nothing else."""
    if not CERT.exists():
        if not OPENSSL:
            raise ValueError("openssl was not found. Git for Windows brings it along")
        key, crt = STATE / "phone-key.new", STATE / "phone-crt.new"     # short names: openssl cannot take a path with an accent
        r = subprocess.run([OPENSSL, "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-days", "9000",
                            "-subj", "/CN=Front Desk", "-keyout", key.name, "-out", crt.name], cwd=STATE, capture_output=True, text=True, creationflags=lane.NO_WINDOW,
                           env={**os.environ, **({"OPENSSL_CONF": str(GIT / "mingw64/etc/ssl/openssl.cnf")} if (GIT / "mingw64/etc/ssl/openssl.cnf").exists() else {})})
        if r.returncode:
            raise OSError("no certificate: " + r.stderr[-200:])
        CERT.write_text(key.read_text() + crt.read_text())
        key.unlink()
        crt.unlink()
    pem = re.search(r"-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----", CERT.read_text(), re.S)[0]
    return base64.urlsafe_b64encode(hashlib.sha256(ssl.PEM_cert_to_DER_cert(pem)).digest()).decode().rstrip("=")


def hosts():
    """Where the phone can find this PC: at home by its address or name, elsewhere through Tailscale when that is on."""
    if os.environ.get("FRONTDESK_PHONE_HOSTS"):
        return os.environ["FRONTDESK_PHONE_HOSTS"].split(",")
    first = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 9))              # sends nothing; tells which network card leads out
            first = [s.getsockname()[0]]
    except OSError:
        pass
    ips = [a[4][0] for a in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
    ok = [i for i in dict.fromkeys(ips + first) if not i.startswith(("127.", "169.254.", "172."))]
    ok.sort(key=lambda i: (not i.startswith("192.168."), not i.startswith("10."), i))
    return ok + [socket.gethostname().lower() + ".local"]


def away():
    return any(h.startswith("100.") for h in hosts())


# --- called by the window
def view():
    d = load()
    p = d["pair"] if d["pair"] and d["pair"]["until"] > time.time() else None
    return {"phones": [{k: x.get(k) for k in ("id", "name", "at", "seen")} for x in d["phones"]], "app": APK.exists(), "pairing": bool(p)}


def pair():
    if not APK.exists():
        raise ValueError("the app is not built yet: run phone\\build.py")
    print_, code, home = certificate(), secrets.token_urlsafe(16), hosts()[0]
    with gate:
        d = load()
        d["pair"] = {"hash": sha(code), "until": time.time() + OPEN_FOR}
        write(FILE, d)
    ensure()
    url = f"http://{home}:{PORT + 1}/"
    size, squares = qr.path(f"{url}#{code}.{print_}")
    return {"size": size, "path": squares, "url": url, "until": d["pair"]["until"], "away": away()}


def remove(pid):
    with gate:
        d = load()
        d["phones"] = [p for p in d["phones"] if p["id"] != pid]
        write(FILE, d)
    return "Removed. That phone cannot reach this PC any more."


def wanted():
    d = load()
    return bool(d["phones"] or d["pair"] and d["pair"]["until"] > time.time())


def ensure():
    """Start the phone side if a phone is connected and it does not run."""
    if not wanted():
        return
    k = lane.Lock("phone")
    if k.take():
        k.free()
        subprocess.Popen([str(Path(sys.executable).with_name("python.exe")), str(HERE / "phone.py")], cwd=HERE, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=lane.NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP)


def reach(text, card=""):
    """The dispatcher has something to say to the user, now."""
    text = str(text or "").strip()[:1500]
    if not text:
        raise ValueError("write what the user should read")
    if not load()["phones"]:
        raise ValueError("no phone is connected. The user connects one in the window: Phone, on the left")
    OUT.mkdir(exist_ok=True)
    write(OUT / f"{time.time_ns()}.json", {"text": text, "card": str(card or "")})
    ensure()
    return "Sent to the phone. It arrives as a notification, or as soon as the phone is online."


# --- messages for the phone
class Post:
    def __init__(self):
        d = read(EVENTS, {})
        self.n, self.rows, self.seen = d.get("n", int(time.time())), d.get("rows", []), d.get("seen")
        self.last_night = d.get("night")

    def keep(self):
        write(EVENTS, {"n": self.n, "rows": self.rows[-120:], "seen": self.seen, "night": self.last_night})

    def add(self, kind, title, text="", **more):
        with bell:
            self.n += 1
            self.rows = [r for r in self.rows if r["at"] > time.time() - 86400][-119:]
            self.rows.append({"n": self.n, "at": time.time(), "kind": kind, "title": title, "text": " ".join(str(text).split())[:900], **more})
            self.keep()
            bell.notify_all()

    def since(self, n):
        rows = [r for r in self.rows if r["n"] > n and r["at"] > time.time() - 86400]
        gone = {r["card"] for r in rows if r["kind"] == "clear"}     # answered in the meantime: only say that it is gone
        return [r for r in rows if not (r["kind"] == "needs" and r["card"] in gone and any(
            c["kind"] == "clear" and c["card"] == r["card"] and c["n"] > r["n"] for c in rows))]


post = Post()
NAMES = {"codex": "Codex", "claude": "Claude", "antigravity": "Antigravity", "deepseek": "DeepSeek", "local": "Local model", "quick": "Quick model"}


def look(con):
    """What changed on the board since the last look. Reads the board itself, so it needs no window and no model."""
    rows = con.execute("SELECT id, title, status, assignee, workspace_kind, workspace_path, completed_at, result FROM tasks WHERE status != 'archived' "
                       "AND (status NOT IN ('done') OR completed_at > ?)", (time.time() - 86400,)).fetchall()
    now = {r["id"]: "blocked" if r["status"] == "triage" else "scheduled" if r["status"] == "done" and loops.on(r["id"]) else r["status"] for r in rows}
    old, post.seen = post.seen, now
    if old is None:
        return post.keep()
    for r in rows:
        cid, st, was = r["id"], now[r["id"]], old.get(r["id"])
        if st == was:
            continue
        who = NAMES.get(r["assignee"], r["assignee"] or "An agent")
        path = "" if r["workspace_kind"] == "scratch" else cards.root_of(r["workspace_path"]).replace("\\", "/")
        more = {"card": cid, "who": r["assignee"] or "", "project": path.rsplit("/", 1)[-1], "job": r["title"], "quiet": plans.in_night(plans.load()["night"])}
        if was == "blocked":
            post.add("clear", "", card=cid)
        if (lane.STATE / f"next-{cid}").exists():
            continue                                 # it goes on by itself with what the user added
        if st == "blocked":
            why = con.execute("SELECT payload FROM task_events WHERE task_id = ? AND kind IN ('blocked', 'block_loop_detected') ORDER BY id DESC LIMIT 1",
                              (cid,)).fetchone()
            q = cards.question((json.loads(why["payload"] or "{}").get("reason") if why else "") or "")
            if q["ask"].startswith(("Stopped by you", "Kept for later", "Planned for")):
                continue
            post.add("needs", f"{who} needs you", q["ask"] or "It stopped. Open it to see why.", options=q["options"], **more)
        elif st == "done" and was:
            run = con.execute("SELECT summary FROM task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 1", (cid,)).fetchone()
            c = (proof.rounds(cid) or [{}])[-1]
            pic = next((f"{c['n']}/{f}" for f in c.get("files", []) if f.lower().endswith(proof.PICTURES)), "")
            post.add("done", f"{who} finished", cards.clean((run and run["summary"]) or r["result"]), proved=c.get("ok"), pic=f"{cid}/{pic}" if pic else "", **more)
    if old != now:
        post.keep()


def night():
    last = plans.load()["last"]
    if last and last.get("closed") and last["closed"] != post.last_night:
        fresh, post.last_night = last["closed"] > time.time() - 6 * 3600, last["closed"]
        st = [post.seen.get(c, "done") for c in last["cards"]]
        if st and fresh:
            n = {k: sum(x == k for x in st) for k in ("done", "blocked")}
            post.add("night", "Last night", f"{n['done']} done, {n['blocked']} for you" + (f", {len(st) - n['done'] - n['blocked']} still open" if len(st) > n["done"] + n["blocked"] else ""))
        post.keep()


def watch(born):
    con = None
    while True:
        try:
            if not con:
                con = sqlite3.connect(f"file:{lane.DB.as_posix()}?mode=ro", uri=True, timeout=2, check_same_thread=False)
                con.row_factory, mark = sqlite3.Row, None
            m = con.execute("PRAGMA data_version").fetchone()[0], loops.FILE.stat().st_mtime if loops.FILE.exists() else 0
            if m != mark or post.seen is None:
                look(con)
                mark = m
            night()
            for f in sorted(OUT.glob("*.json")) if OUT.exists() else []:
                d = read(f, {})
                f.unlink(missing_ok=True)
                if d.get("text"):
                    post.add("say", "Dispatcher", d["text"], card=d.get("card", ""), always=True)
        except (sqlite3.Error, OSError, KeyError) as e:
            lane.log(f"phone: {e}")
            con = None
        if not wanted() or stamp() != born:
            if stamp() != born and wanted():
                time.sleep(3)                        # the other files of the same change
                lock.free()
                ensure()
            os._exit(0)
        time.sleep(2)


def stamp():
    return max(Path(f).stat().st_mtime for f in (__file__, cards.__file__, plans.__file__, loops.__file__, proof.__file__, lane.__file__))


# --- the window's engine
def engine(method, path, body=None, kind="application/json", timeout=600):
    """One request to the engine, starting it first if no window has it open."""
    for i in range(60):
        try:
            c = http.client.HTTPConnection("127.0.0.1", BOARD, timeout=timeout)
            c.request(method, path, body, {"Host": f"127.0.0.1:{BOARD}", "Origin": f"http://127.0.0.1:{BOARD}", "X-Front-Desk": "1", "Content-Type": kind})
            return c, c.getresponse()
        except ConnectionRefusedError:
            if i == 0:
                subprocess.Popen([sys.executable, str(HERE / "board" / "server.py")], cwd=HERE, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL, creationflags=lane.NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP)
            time.sleep(0.25)
    raise OSError("Front Desk does not start on the PC")


following = threading.Lock()


def follow():
    """The phone asked the dispatcher something: send the answer as a message too, for when the app is no longer open."""
    if not following.acquire(blocking=False):
        return
    c = None
    try:
        c, r = engine("GET", "/api/stream", timeout=60)
        msgs, kind, asked, began = [], "", None, False
        while line := r.readline():
            line = line.decode().rstrip("\n")
            if line.startswith("event: "):
                kind = line[7:]
            elif line.startswith("data: ") and kind == "chat":
                d = json.loads(line[6:])
                msgs = msgs[:d["from"]] + d["msgs"]
                began = began or d["busy"]
                if d["ask"] and d["ask"] != asked:
                    post.add("say", "Dispatcher asks", d["ask"]["text"], answers=d["ask"]["options"])
                asked = d["ask"]
                if not d["busy"]:
                    m = next((m for m in reversed(msgs) if m["who"] in ("dispatcher", "note", "you")), None)
                    if m and m["who"] != "you":
                        post.add("say", "Dispatcher", m["text"])
                    return
            elif not line:
                kind = ""
    except (OSError, ValueError, KeyError) as e:
        lane.log(f"phone: {e}")
    finally:
        if c:
            c.close()
        following.release()


# --- what the phone talks to
class Quiet(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        """A phone that goes out of reach is normal."""


class Safe(Quiet):
    def finish_request(self, request, client_address):
        request.settimeout(15)
        with CTX.wrap_socket(request, server_side=True) as tls:
            tls.settimeout(90)
            self.RequestHandlerClass(tls, client_address, self)
            try:                                     # say goodbye properly, or the last answer can get lost on its way
                tls.settimeout(2)
                tls.unwrap()
            except (OSError, ValueError):
                pass


wrong = []                                           # times of refused keys


class Phone(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def send(self, d, code=200):
        body = json.dumps(d).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def who(self):
        h = sha((self.headers.get("Authorization") or "").removeprefix("Bearer "))
        with gate:
            d = load()
            p = next((p for p in d["phones"] if secrets.compare_digest(p["hash"], h)), None)
            if p and time.time() - (p.get("seen") or 0) > 300:
                p["seen"] = time.time()
                write(FILE, d)
        if not p:
            self.refuse()
        return p

    def refuse(self):
        self.close_connection = True
        wrong[:] = [t for t in wrong if t > time.time() - 60] + [time.time()]
        time.sleep(min(5, len(wrong) / 4))
        self.send({"error": "This phone is not connected to this PC. Connect it again."}, 401)

    def do_GET(self):
        try:
            if not self.who():
                return
            u = urllib.parse.urlparse(self.path)
            if u.path == "/hello":
                return self.send({"pc": socket.gethostname(), "hosts": hosts(), "app": app_version(), "away": away()})
            if u.path == "/events":
                return self.events(int(dict(urllib.parse.parse_qsl(u.query)).get("since") or 0))
            if u.path == "/apk":
                return self.file(APK)
            if u.path not in GET:
                return self.send({"error": "not found"}, 404)
            if SECRET.search(dict(urllib.parse.parse_qsl(u.query)).get("f") or ""):
                return self.send({"error": "Files with passwords or keys open only on the PC."}, 403)
            self.on("GET", self.path)
        except (OSError, ValueError, http.client.HTTPException):
            self.close_connection = True

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length") or 0)
            if self.path == "/pair":
                return self.join(json.loads(self.rfile.read(min(size, 4000))))
            if not self.who():
                return
            if self.path not in POST or size > 30_000_000:
                self.rfile.read(min(size, 100_000))
                self.close_connection = True
                return self.send({"error": "That only works on the PC."}, 403)
            body = self.rfile.read(size)
            self.on("POST", self.path, body, self.headers.get("Content-Type") or "application/json")
            if self.path == "/api/say":
                threading.Thread(target=follow, daemon=True).start()
        except (OSError, ValueError, KeyError, http.client.HTTPException) as e:
            try:
                self.send({"error": str(e)[:200]}, 502)
            except OSError:
                pass
            self.close_connection = True

    def on(self, method, path, body=None, kind=""):
        c, r = engine(method, path, body, kind)
        try:
            size = r.getheader("Content-Length")
            self.send_response(r.status)
            self.send_header("Content-Type", r.getheader("Content-Type") or "application/octet-stream")
            if size is None:
                self.send_header("Connection", "close")
                self.close_connection = True
            else:
                self.send_header("Content-Length", size)
            self.end_headers()
            while part := r.read1(65536):
                self.wfile.write(part)
                self.wfile.flush()
        finally:
            c.close()

    def file(self, f):
        send_file(self, f)

    def join(self, d):
        code, name = str(d.get("code") or ""), " ".join(str(d.get("name") or "Phone").split())[:40]
        with gate:
            s = load()
            p = s["pair"]
            if not p or p["until"] < time.time() or not secrets.compare_digest(p["hash"], sha(code)):
                return self.refuse()
            token = secrets.token_urlsafe(32)
            s["phones"].append({"id": secrets.token_hex(4), "name": name, "hash": sha(token), "at": time.time(), "seen": time.time()})
            s["pair"] = None                         # a code works once
            write(FILE, s)
        lane.log(f"phone connected: {name}")
        self.send({"token": token, "pc": socket.gethostname(), "hosts": hosts(), "n": post.n})
        post.add("say", "Dispatcher", "Hello. This is how I reach you from now on.")

    def events(self, n):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        self.wfile.write(b"\n")
        self.wfile.flush()
        me = sha((self.headers.get("Authorization") or "").removeprefix("Bearer "))
        while any(p["hash"] == me for p in load()["phones"]):
            with bell:
                rows = post.since(n) if post.n > n else []
                if not rows:
                    n = max(n, post.n)
                    bell.wait(100)
                    rows = post.since(n) if post.n > n else []
            for r in rows:
                self.wfile.write(json.dumps(r).encode() + b"\n")
                n = r["n"]
            if not rows:
                self.wfile.write(b"\n")              # still here
            self.wfile.flush()


def send_file(h, f):
    size = f.stat().st_size
    h.send_response(200)
    h.send_header("Content-Type", "application/vnd.android.package-archive")
    h.send_header("Content-Disposition", 'attachment; filename="Front-Desk.apk"')
    h.send_header("Content-Length", str(size))
    h.end_headers()
    with open(f, "rb") as r:
        while part := r.read(262144):
            h.wfile.write(part)


def app_version():
    try:
        return int((HERE / "phone" / "version").read_text())
    except (OSError, ValueError):
        return 0


class Hello(BaseHTTPRequestHandler):
    """The page behind the QR code. The secret part of the address stays in the phone's browser; it is never sent here."""
    timeout = 20

    def log_message(self, *_):
        pass

    def do_GET(self):
        p = load()["pair"]
        if not (p and p["until"] > time.time()) and time.time() > open_until[0]:
            self.send_error(404)
        elif self.path == "/app.apk":
            send_file(self, APK)
        elif self.path == "/":
            body = (HERE / "phone" / "hello.html").read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        else:
            self.send_error(404)


open_until = [0]


def door():
    """Opens and closes the plain page."""
    web = None
    while True:
        p = load()["pair"]
        if p and p["until"] > time.time():
            open_until[0] = p["until"]
        if time.time() < open_until[0] and not web:
            web = Quiet(("0.0.0.0", PORT + 1), Hello)
            threading.Thread(target=web.serve_forever, daemon=True).start()
        elif time.time() >= open_until[0] and web:
            web.shutdown()
            web.server_close()
            web = None
        time.sleep(1)


lock = lane.Lock("phone")
if __name__ == "__main__":
    if wanted() and lock.take():
        certificate()
        CTX = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        CTX.minimum_version = ssl.TLSVersion.TLSv1_2
        CTX.load_cert_chain(CERT)
        threading.Thread(target=watch, args=(stamp(),), daemon=True).start()
        threading.Thread(target=door, daemon=True).start()
        Safe(("0.0.0.0", PORT), Phone).serve_forever()
