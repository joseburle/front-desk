"""A pretend coding agent for the demo. It gets a card like a real one, "works" on it step by step (stories.json), changes real
files in its folder, leaves proof and ends with the RESULT line. No model, no internet.   agent.py <folder> <prompt>"""
import json
import os
import re
import shutil
import sqlite3
import sys
import time
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
SLOW = float(os.environ.get("FRONTDESK_DEMO_SLOW") or 1)
ws, prompt = Path(sys.argv[1]), sys.argv[2]
sys.stdout.reconfigure(encoding="utf-8")
card = prompt.rsplit("=== CARD ===", 1)[-1]
title = re.search(r"^# (.+)$", card, re.M)[1]
rounds = re.search(r"LOOP\. ROUND (\d+)", prompt)
stories = json.loads((HERE / "stories.json").read_text("utf-8"))
story = next((s for s in stories if re.search(s["for"], title, re.I) and s.get("round", 0) == (min(int(rounds[1]), 2) if rounds else 0)), None)
if not story or ("NEW FROM THE USER" in prompt and not story.get("ask")):
    story = stories[-1]
if story.get("ask") and "NEW FROM THE USER" in prompt:
    story = story["then"]

con = sqlite3.connect(Path(os.environ["HERMES_HOME"], "state.db"), timeout=20)      # the record the window reads, in Hermes's own shape
con.execute("PRAGMA journal_mode=WAL")
con.executescript("""CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, started_at REAL);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, reasoning TEXT, tool_calls TEXT, tool_call_id TEXT, timestamp REAL);""")
sid = uuid.uuid4().hex


def write(role, content="", reasoning="", calls=None, ref=None):
    with con:
        con.execute("INSERT INTO messages (session_id, role, content, reasoning, tool_calls, tool_call_id, timestamp) VALUES (?,?,?,?,?,?,?)",
                    (sid, role, content, reasoning, json.dumps(calls) if calls else None, ref, time.time()))


with con:
    con.execute("INSERT INTO sessions VALUES (?,?)", (sid, time.time()))
write("user", prompt)


def tool(name, args, out, seconds):
    ref = uuid.uuid4().hex
    write("assistant", calls=[{"id": ref, "function": {"name": name, "arguments": json.dumps(args)}}])
    time.sleep(seconds * SLOW)
    write("tool", out, ref=ref)


for s in story["steps"]:
    wait = s.get("seconds", 1)
    if "think" in s:
        write("assistant", reasoning=s["think"])
        time.sleep(wait * SLOW)
    elif "say" in s:
        write("assistant", s["say"])
        time.sleep(wait * SLOW)
    elif "run" in s:
        tool("terminal", {"command": s["run"]}, s.get("out", ""), wait)
    elif "read" in s:
        tool("read_file", {"path": s["read"]}, "", wait)
    elif "edit" in s:
        f = ws / s["edit"]
        old = f.read_text("utf-8") if f.exists() else ""
        new = old.replace(s["old"], s["new"], 1) if s.get("old") else old + s["new"]
        f.write_text(new, "utf-8", newline="\n")
        tool("patch", {"path": s["edit"], "old_string": s.get("old", ""), "new_string": s["new"]}, "ok", wait)
if story.get("proof"):
    (ws / ".proof").mkdir(exist_ok=True)
    for p in story["proof"]:
        shutil.copy(HERE / "proof" / p, ws / ".proof" / p)
if story.get("output"):
    (ws / ".proof").mkdir(exist_ok=True)
    (ws / ".proof" / "check.txt").write_text(story["output"], "utf-8")
if story.get("cards"):
    (ws / ".loop").mkdir(exist_ok=True)
    (ws / ".loop" / "cards.json").write_text(json.dumps(story["cards"]), "utf-8")
print(story["answer"])
if story.get("ask"):
    print("".join(f"OPTION: {o}\n" for o in story["options"]) + "RESULT: NEEDS HUMAN: " + story["ask"])
else:
    print("RESULT: DONE")
