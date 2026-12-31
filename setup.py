"""Prepares Front Desk and says what is still missing. It can be run again at any time; it never overwrites your settings.

  python setup.py            make lanes.json and projects.json, look for everything, say what is missing
  python setup.py --hermes   also copy the plugin into Hermes and write the dispatcher's instructions
  python setup.py --window   let the window change itself: makes board/ a git repository of its own
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
OK, NO, MAYBE = "  ok       ", "  MISSING  ", "  optional "


def main():
    if os.name != "nt":
        raise SystemExit("Front Desk runs on Windows only.")
    if sys.version_info < (3, 11):
        raise SystemExit("Python 3.11 or newer is needed.")
    for name in ("lanes", "projects"):
        if not (HERE / f"{name}.json").exists():
            shutil.copy(HERE / f"{name}.example.json", HERE / f"{name}.json")
            print(f"Made {name}.json. Look through it and change what is different on your PC.")
    import lane                                  # after the settings are there
    import proof
    lane.STATE.mkdir(exist_ok=True)
    print("\nNeeded")
    try:
        import PIL
        print(OK + "Pillow " + PIL.__version__)
    except ImportError:
        print(NO + "Pillow: python -m pip install pillow")
    print((OK if shutil.which("git") else NO) + "git")
    try:
        print(OK + "Hermes Agent: " + " ".join(lane.hermes()))
        there = True
    except RuntimeError as e:
        print(NO + str(e))
        there = False
    print((OK if lane.DB.exists() else NO) + f"its kanban board: {lane.DB}" + ("" if lane.DB.exists() else ". Hermes makes it with: hermes kanban init"))
    print("\nAgents (one is enough)")
    for n, c in lane.CFG["lanes"].items():
        p = lane.program(c)
        print((MAYBE if c.get("off") else OK if p else MAYBE) + f"{n}: " + (c.get("off") or (" ".join(p) if p else "not found")))
    print("\nOptional")
    print((OK if proof.MODEL and proof.URL else MAYBE) + "checker model" + ("" if proof.MODEL and proof.URL else ": without one, finished cards say \"not checked\". See docs/local-models.md"))
    print((OK if shutil.which("node") else MAYBE) + "Node.js 22 or newer: only to let the window change itself")
    print((OK if shutil.which("ffmpeg") else MAYBE) + "ffmpeg: only so that the checker can look into clips")
    if "--hermes" in sys.argv:
        hermes(lane, there)
    if "--window" in sys.argv:
        window()


def hermes(lane, there):
    if not there or not Path(lane.HERMES_HOME).is_dir():
        raise SystemExit("\nHermes was not found, so nothing was put into it. Set hermes_home and hermes_exe in lanes.json.")
    to = Path(lane.HERMES_HOME, "plugins", "front-desk-lanes")
    to.mkdir(parents=True, exist_ok=True)
    for f in ("plugin.yaml", "__init__.py"):
        shutil.copy(HERE / "plugin" / f, to / f)
    (to / "front-desk.json").write_text(json.dumps({"python": sys.executable, "lane": str(HERE / "lane.py")}, indent=1), "utf-8")
    print("\nThe plugin is in", to)
    r = subprocess.run([sys.executable, str(HERE / "make_dispatcher.py")], capture_output=True, text=True, encoding="utf-8", errors="replace", env=os.environ | {"PYTHONUTF8": "1"})
    print((r.stdout + r.stderr).strip())
    print("Now do the steps under \"Connect Hermes\" in the README: switch the plugin on, change three settings, restart Hermes.")


def window():
    b = HERE / "board"
    if (b / ".git").exists():
        print("\nThe window can already change itself.")
        return
    who = ("-c", "user.name=Front Desk", "-c", "user.email=front-desk@localhost")
    for a in (("init", "-b", "main"), ("add", "-A"), (*who, "commit", "-m", "The window as it came")):
        r = subprocess.run(["git", "-C", str(b), *a], capture_output=True, text=True)
        if r.returncode:
            raise SystemExit("git: " + (r.stderr or r.stdout).strip())
    print("\nThe window can change itself now. Run `python setup.py --hermes` once more, so the dispatcher knows.")


if __name__ == "__main__":
    main()
