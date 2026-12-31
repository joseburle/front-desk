"""Projects on this PC, read-only: the list (from the dispatcher's own list), files, pictures, changes and search.
Nothing here writes into a project. Small copies of pictures are kept in ../state/thumbs."""
import hashlib
import io
import json
import mimetypes
import os
import re
import subprocess
import threading
import time
from pathlib import Path

from PIL import Image, ImageOps

import lane

Image.MAX_IMAGE_PIXELS = 200_000_000
SKIP = {"node_modules", ".git", "intermediate", "deriveddatacache", "binaries", ".venv", "venv", "__pycache__", "dist",
        "build", ".next", ".worktrees", "site-packages", "target", ".cache", "cache", "obj", ".vs", ".idea", "temp"}
PICTURES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
MOVIES = {".mp4", ".webm", ".mov", ".mkv"}
SOUNDS = {".wav", ".mp3", ".ogg", ".flac", ".m4a"}
SHOT = re.compile(r"screen|shot|captur|render|preview|autoscreenshot", re.I)
NOT_SHOT = re.compile(r"texture|sprite|icon|favicon|normal|rough|albedo|mask|atlas|tileset|heightmap|_[nrd]\.png", re.I)
SECRET = re.compile(r"(^|[\\/])(\.env(\..*)?|\.npmrc|\.netrc|id_rsa.*|id_ed25519.*|.*\.(pem|key|pfx|p12|kdbx|keystore|jks)"
                    r"|.*(credential|secret|password|token)s?[^\\/]*\.(json|txt|ya?ml|ini|toml|cfg))$", re.I)
NO_WINDOW = subprocess.CREATE_NO_WINDOW
MOST = 40000


def name_of(path):
    """What a project folder is called on the screen."""
    p = str(path).replace("\\", "/").rstrip("/")
    return "Front Desk" if p.lower() == (lane.HERE / "board").as_posix().lower() else p.rsplit("/", 1)[-1]


def short(text, most=180):
    """The first sentences that fit, or a clean cut."""
    text = " ".join(text.split())
    if len(text) <= most:
        return text
    end = max(text.rfind(x, 40, most) for x in (". ", "! ", "? "))
    return text[:end + 1] if end > 0 else text[:text.rfind(" ", 0, most)].rstrip(",;:") + "…"


def kind_of(name):
    e = os.path.splitext(name)[1].lower()
    return ("picture" if e in PICTURES else "movie" if e in MOVIES else "sound" if e in SOUNDS else
            "pdf" if e == ".pdf" else "file")


class Projects:
    def __init__(self, lane, notify):
        self.soul = Path(lane.HERMES_HOME, "profiles", "dispatcher", "SOUL.md")
        self.thumbs, self.saved = lane.STATE / "thumbs", lane.STATE / "projects.json"
        self.notify, self.lock, self.pics = notify, threading.Lock(), threading.Semaphore(3)
        self.scans, self.info, self.rows, self.read_at, self.version = {}, {}, {}, 0, 0
        try:
            self.info = json.loads(self.saved.read_text("utf-8"))
        except (OSError, ValueError):
            pass

    # --- the list
    def list(self):
        try:
            at = self.soul.stat().st_mtime
        except OSError:
            return self.rows
        if at != self.read_at:
            rows = {}
            for ln in self.soul.read_text("utf-8").splitlines():
                p = ln[2:].split(" | ")
                if ln.startswith("- ") and len(p) > 1 and re.match(r"[A-Za-z]:\\", p[0]) and os.path.isdir(p[0]):
                    name = name_of(p[0])
                    name = name if name not in rows else p[0].replace("\\", "/")
                    rows[name] = {"name": name, "path": p[0], "mode": p[1], "kind": p[2] if len(p) > 2 and p[2] in ("Node", "Unreal") else ""}
            self.rows, self.read_at = rows, at
        return self.rows

    def named(self, name):
        rows = self.list()
        if name in rows:
            return rows[name]
        want = re.sub(r"[^a-z0-9]", "", str(name).lower())
        flat = {re.sub(r"[^a-z0-9]", "", k.lower()): v for k, v in rows.items()}
        if want in flat:
            return flat[want]
        near = [v for k, v in flat.items() if want and (want in k or k in want and len(k) > 4)]
        if len(near) == 1:
            return near[0]
        raise ValueError(f"no project called {name}" + (". Close: " + ", ".join(v["name"] for v in near[:6]) if near else ""))

    def inside(self, project, rel):
        """The real path of a file in a project; anything that leads outside the project is refused."""
        root = os.path.realpath(project["path"])
        full = os.path.realpath(os.path.join(root, rel or "."))
        if full != root and os.path.commonpath([root, full]) != root:
            raise ValueError("that is outside the project")
        if not os.path.exists(full):
            raise ValueError(f"not found: {rel}")
        return full

    # --- reading a project
    def scan(self, project, fresh=60):
        name = project["name"]
        old = self.scans.get(name)
        if old and time.time() - old["at"] < fresh:
            return old
        files, root, t = [], project["path"], time.time()
        for d, dirs, names in os.walk(root):
            dirs[:] = [x for x in dirs if x.lower() not in SKIP]
            rel = os.path.relpath(d, root)
            for n in names:
                files.append(n if rel == "." else rel.replace("\\", "/") + "/" + n)
            if len(files) > MOST or time.time() - t > 6:
                break
        s = self.scans[name] = {"at": time.time(), "files": files, "cut": len(files) > MOST or time.time() - t > 6}
        return s

    def stat(self, project, rel):
        try:
            s = os.stat(os.path.join(project["path"], rel))
            return {"path": rel, "size": s.st_size, "at": s.st_mtime, "kind": kind_of(rel)}
        except OSError:
            return None

    def pictures(self, project, everything=False):
        """Screenshots and renders, newest first (or every picture)."""
        s = self.scan(project)
        if "pics" not in s:
            pics = [self.stat(project, f) for f in s["files"] if kind_of(f) == "picture"]
            s["pics"] = sorted((p for p in pics if p and p["size"] > 9000), key=lambda p: -p["at"])
            s["shots"] = [p for p in s["pics"] if SHOT.search(p["path"]) and not NOT_SHOT.search(p["path"])]
        return s["pics"] if everything else s["shots"]

    def cover(self, project):
        wide = []
        for p in self.pictures(project)[:25] + [x for x in self.pictures(project, True) if not NOT_SHOT.search(x["path"])][:25]:
            try:
                with Image.open(os.path.join(project["path"], p["path"])) as im:
                    w, h = im.size
            except (OSError, ValueError, Image.DecompressionBombError):
                continue
            if w >= 480 and 1.15 < w / h < 2.6:
                return p["path"]
            if w >= 300 and h >= 200:
                wide.append(p["path"])
        return wide[0] if wide else None

    def blurb(self, project):
        try:
            d = json.loads(Path(project["path"], "package.json").read_text("utf-8"))
            if len(d.get("description") or "") > 12:
                return short(d["description"])
        except (OSError, ValueError, AttributeError):
            pass
        for n in ("README.md", "readme.md", "README.txt", "AGENTS.md"):
            try:
                text = Path(project["path"], n).read_text("utf-8", errors="replace")[:6000]
            except OSError:
                continue
            for para in re.split(r"\n\s*\n", re.sub(r"```.*?```|<[^>]+>", "", text, flags=re.S)):
                para = " ".join(para.split())
                if len(para) > 25 and para[0] not in "#!|[-*>=`":
                    return short(re.sub(r"[*_`]|\[([^\]]*)\]\([^)]*\)", r"\1", para))
        return ""

    def refresh(self):
        """Look through every project in the background, one at a time, so tiles have a picture and search knows the files."""
        for p in list(self.list().values()):
            try:
                s = self.scan(p, fresh=900)
                recent = max([os.path.getmtime(p["path"])] + [e.stat().st_mtime for e in os.scandir(p["path"])
                                                              if e.name.lower() not in SKIP])
                new = {"used": recent, "files": len(s["files"]), "cut": s["cut"], "shots": len(self.pictures(p)),
                       "cover": self.cover(p), "blurb": self.blurb(p)}
                if new != self.info.get(p["name"]):
                    self.info[p["name"]] = new
                    if new["cover"]:
                        self.thumb(p, new["cover"], 640)
                    self.version += 1
                    self.notify()
            except (OSError, ValueError):
                continue
            time.sleep(0.02)
        self.saved.write_text(json.dumps(self.info, ensure_ascii=False), "utf-8")

    def view(self):
        rows = [{**p, **self.info.get(n, {})} for n, p in self.list().items()]
        return sorted(rows, key=lambda p: -p.get("used", 0))

    def folder(self, project, rel):
        full = self.inside(project, rel)
        out = []
        for e in os.scandir(full):
            try:
                s = e.stat()
                out.append({"name": e.name, "dir": e.is_dir(), "size": s.st_size, "at": s.st_mtime,
                            "kind": "folder" if e.is_dir() else kind_of(e.name), "dim": e.name.lower() in SKIP})
            except OSError:
                continue
        return sorted(out, key=lambda e: (not e["dir"], e["dim"], e["name"].lower()))[:3000]

    def text(self, project, rel, most=400_000):
        full = self.inside(project, rel)
        size = os.path.getsize(full)
        with open(full, "rb") as f:
            raw = f.read(most)
        if b"\0" in raw[:8000] and not raw.startswith((b"\xff\xfe", b"\xfe\xff")):
            return {"binary": True, "size": size}
        code = "utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8"
        return {"text": raw.decode(code, errors="replace"), "size": size, "cut": size > most}

    def changes(self, project):
        """Branch, unsaved work and the last commits; without git, the newest files."""
        def git(*a):
            r = subprocess.run(["git", "-c", "core.fsmonitor=false", "--no-optional-locks", "-C", project["path"], *a],
                               capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=12,
                               creationflags=NO_WINDOW)
            return r.stdout if r.returncode == 0 else ""
        out = {"branch": "", "open": 0, "commits": [], "branches": [], "newest": []}
        if os.path.exists(os.path.join(project["path"], ".git")):
            try:
                out["branch"] = git("branch", "--show-current").strip()
                out["commits"] = [dict(zip(("id", "at", "who", "what"), ln.split("\x1f"))) for ln in
                                  git("log", "-12", "--format=%h%x1f%ct%x1f%an%x1f%s").splitlines()]
                out["branches"] = git("for-each-ref", "--sort=-committerdate", "--count=8", "--format=%(refname:short)",
                                      "refs/heads/wt").split()
                out["open"] = len(git("status", "--porcelain", "-uno").splitlines())
            except subprocess.TimeoutExpired:
                pass
        s = self.scan(project)
        if "newest" not in s:
            got = [self.stat(project, f) for f in s["files"][:12000]]
            s["newest"] = sorted((x for x in got if x), key=lambda x: -x["at"])[:12]
        out["newest"] = s["newest"]
        return out

    # --- pictures and search
    def thumb(self, project, rel, width):
        full = self.inside(project, rel)
        s = os.stat(full)
        f = self.thumbs / (hashlib.sha1(f"{full}|{s.st_mtime}|{s.st_size}|{width}".encode()).hexdigest() + ".webp")
        if not f.exists():
            with self.pics:
                self.thumbs.mkdir(parents=True, exist_ok=True)
                with Image.open(full) as im:
                    im.draft("RGB", (width * 2, width * 2))
                    im = ImageOps.exif_transpose(im)
                    im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") else "RGB")
                    im.thumbnail((width, width * 2), Image.LANCZOS)
                    b = io.BytesIO()
                    im.save(b, "WEBP", quality=82, method=3)
                tmp = f.with_suffix(f".{threading.get_ident()}")
                tmp.write_bytes(b.getvalue())
                os.replace(tmp, f)
        return f.read_bytes()

    def find(self, q, project=None, most=40, kind=None):
        words = [w for w in re.split(r"[\s\\/]+", q.lower()) if w]
        hits = []
        rows = [project] if project else list(self.list().values())
        for i, p in enumerate(rows):
            n = p["name"].lower()
            if not project and words and all(w in n for w in words):
                hits.append((200 - len(n) + 40 * n.startswith(words[0]), {"type": "project", "project": p["name"]}))
            s = self.scans.get(p["name"]) or (self.scan(p) if project else None)
            if not s:
                continue
            left = [w for w in words if project or w not in n]      # "website logo" finds logo files in Website
            if words and not left:
                continue
            got = 0
            for f in s["files"]:
                low = f.lower()
                if all(w in low for w in left) and (not kind or kind_of(f) == kind):
                    base = low.rsplit("/", 1)[-1]
                    hits.append((sum(20 for w in left if w in base) + 30 * (len(left) < len(words)) + 25 * (
                        bool(left) and base.startswith(left[0])) - len(low) / 12, {"type": "file", "project": p["name"],
                                                                                  "path": f, "kind": kind_of(f)}))
                    got += 1
                    if got > 400:
                        break
        hits.sort(key=lambda h: -h[0])
        return [h for _, h in hits[:most]]


def media_type(path):
    return mimetypes.guess_type(path)[0] or "application/octet-stream"
