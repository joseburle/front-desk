"""Writes the dispatcher's instructions (the SOUL.md of the Hermes profile `dispatcher`) with the current list of projects and
specialists. Run it again after adding a project folder or a specialist. Folders can be skipped or described in projects.json."""
import json
import os
import re
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import lane

HERE = Path(__file__).resolve().parent
SOUL = Path(lane.HERMES_HOME, "profiles", "dispatcher", "SOUL.md")
FILE = Path(os.environ.get("FRONTDESK_PROJECTS") or HERE / "projects.json")
if not FILE.exists():
    raise SystemExit("projects.json is missing. Run setup.py, or copy projects.example.json, and put the folders with your projects in it")
if not SOUL.parent.is_dir():
    raise SystemExit(f"There is no Hermes profile called dispatcher in {lane.HERMES_HOME}. Make it with: hermes profile create dispatcher --clone")
P = {"roots": [], "active_days": 365, "worktree_max_mb": 400, "skip": [], "extra": [], "notes": {}} | json.loads(FILE.read_text(encoding="utf-8"))


def look(d):
    try:
        names = [e.name for e in os.scandir(d)]
        used = max([d.stat().st_mtime] + [e.stat().st_mtime for e in os.scandir(d)])
    except OSError:
        return None
    if not names or used < time.time() - P["active_days"] * 86400:
        return None
    unreal = any(n.endswith(".uproject") for n in names)
    mode = "dir"
    if ".git" in names and not unreal:
        r = subprocess.run(["git", "-C", str(d), "ls-tree", "-r", "-l", "HEAD"], capture_output=True, text=True,
                           encoding="utf-8", errors="replace")
        size = sum(int(x.split()[3]) for x in r.stdout.splitlines() if x.split()[3].isdigit())
        if r.returncode == 0 and 0 < size < P["worktree_max_mb"] * 1e6:
            mode = "worktree"
    kind = "Unreal" if unreal else "Node" if "package.json" in names else ""
    note = P["notes"].get(d.name, "")
    return used, f"- {d} | {mode}" + (f" | {kind}" if kind else "") + (f" | {note}" if note else "")


roots = [Path(os.path.expandvars(r)) for r in P["roots"]]
for r in roots:
    if not r.is_dir():
        print("This folder from projects.json is not there:", r)
dirs = [d for r in roots if r.is_dir() for d in r.iterdir() if d.is_dir() and not d.name.startswith(("$", ".")) and d.name not in P["skip"]]
with ThreadPoolExecutor(6) as ex:
    rows = [x for x in ex.map(look, dirs) if x]
rows += [(time.time(), "- " + r) for r in P["extra"]]
text = (HERE / "dispatcher.md").read_text(encoding="utf-8")
if not (HERE / "board" / ".git").exists():       # the window can change itself only when its folder is a git repository of its own
    text = re.sub(r"# Changing this window\n.*?(?=\n# )", "# Changing this window\nThis is switched off. The user can switch it on with setup.py --window.\n", text, flags=re.S)
table = ["| assignee | good for | notes |", "|---|---|---|"] + [f"| {n} | {c.get('good_for', '')} | {c.get('about', '')} |" for n, c in lane.CFG["lanes"].items() if not c.get("off")]
text = text.replace("{{SPECIALISTS}}", "\n".join(table)).replace("{{DEFAULT}}", lane.first_lane()).replace("{{HERE}}", str(HERE))
SOUL.write_text(text.replace("{{PROJECTS}}", "\n".join(r for _, r in sorted(rows, reverse=True))), encoding="utf-8")
print(len(rows), "projects written to", SOUL)
