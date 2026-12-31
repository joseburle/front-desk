"""Front Desk: once per kanban tick, let lane.py start the cards meant for outside agents. setup.py copies this folder into
Hermes's plugins and writes front-desk.json beside it, which says where lane.py and Python are."""
import json
import subprocess
import time
from pathlib import Path

WHERE = Path(__file__).resolve().parent / "front-desk.json"
STARTED = time.time()


def on_tick(dry_run=False, **_):
    if not dry_run and WHERE.exists():
        d = json.loads(WHERE.read_text("utf-8"))
        subprocess.Popen([d["python"], d["lane"], "tick", "--since", str(STARTED)], stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)


def register(ctx):
    ctx.register_hook("on_kanban_dispatch_tick", on_tick)
