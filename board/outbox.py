"""What the user put down and is still on its way. Pressing a button only writes it here, so no form ever waits for Hermes (about
three seconds per card) or for the local model (as long as it is busy). Two workers do the rest: one puts cards on the board, one has
the local model split a wish into cards. Every line is a file in ../state/outbox, so nothing is lost when this window restarts."""
import json
import os
import sqlite3
import subprocess
import threading
import time
import uuid


class Outbox:
    def __init__(self, folder, put_card, split, ring, failed):
        self.dir, self.put_card, self.split, self.ring, self.failed = folder, put_card, split, ring, failed
        self.rows, self.version, self.lock, self.bell = [], 0, threading.Lock(), threading.Condition()
        for f in sorted(folder.glob("new-*.json")) if folder.exists() else []:
            try:
                self.rows.append(json.loads(f.read_text("utf-8")))
            except (OSError, ValueError):
                pass
        self.rows.sort(key=lambda r: r["at"])

    def start(self):
        threading.Thread(target=self.work, args=("cards", self.one_card), daemon=True).start()
        threading.Thread(target=self.work, args=("split", self.one_split), daemon=True).start()

    def add(self, kind, body, **more):
        """kind: cards (more: cards = [{title, who, status}], project, factory) or split (title, factory)."""
        row = {"id": "new-" + uuid.uuid4().hex[:10], "kind": kind, "at": time.time(), "state": "wait", "said": "", "body": body, **more}
        self.dir.mkdir(parents=True, exist_ok=True)
        self.keep(row)
        with self.lock:
            self.rows.append(row)
        self.moved()
        return row

    def keep(self, row):
        f = self.dir / (row["id"] + ".json")
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(row, ensure_ascii=False), "utf-8")
        os.replace(tmp, f)

    def drop(self, rid):
        with self.lock:
            self.rows = [r for r in self.rows if r["id"] != rid]
        (self.dir / (rid + ".json")).unlink(missing_ok=True)
        self.moved()

    def has(self, row):
        return any(r is row for r in self.rows)

    def moved(self):
        self.version += 1
        with self.bell:
            self.bell.notify_all()
        self.ring()

    def work(self, kind, do):
        while True:
            row = next((r for r in list(self.rows) if r["kind"] == kind and r["state"] == "wait"), None)
            if row:
                do(row)
            else:
                with self.bell:
                    self.bell.wait(5)

    def one_card(self, row):
        for n in range(3):
            try:
                self.put_card(row)
                return self.drop(row["id"])
            except ValueError as e:
                why = e
                break
            except (OSError, RuntimeError, sqlite3.Error, subprocess.SubprocessError) as e:
                why = e                          # the same card is never made twice: each has its own key in Hermes
                time.sleep(2 + 3 * n)
        self.drop(row["id"])
        self.failed(row, str(why))

    def one_split(self, row):
        for _ in range(4):
            try:
                jobs = self.split(row, lambda: not self.has(row))
                if not self.has(row):
                    return
                row.update(state="ready" if jobs else "failed", jobs=jobs or [], said="" if jobs else "The local model found nothing to split here.")
                break
            except ValueError as e:
                row.update(state="failed", said=str(e))
                break
            except (OSError, RuntimeError) as e:
                row["said"] = str(e)
                time.sleep(5)
        else:
            row["state"] = "failed"
        if self.has(row):
            self.keep(row)
            self.moved()

    # --- for the page
    def coming(self, rows):
        """The board's cards, and the ones that are not there yet. Hermes keeps our number with a card, so each is shown once."""
        there = {t["was"]: t for t in rows if t.get("was")}
        for r in list(self.rows):
            for i, c in enumerate(r.get("cards") or []):
                key = f"{r['id']}-{i}"
                if key in there:
                    there[key]["factory"] = r.get("factory", "")
                else:
                    rows.append({"id": key, "title": c["title"], "status": c.get("status") or "ready", "assignee": c["who"], "created_by": "user", "created_at": r["at"],
                                 "started_at": None, "completed_at": None, "project": r.get("project", ""), "next": False, "coming": True, "factory": r.get("factory", "")})
        return rows

    def splits(self):
        return [{**{k: r.get(k, "") for k in ("id", "at", "title", "factory", "state", "said")}, "text": r["body"]["text"], "jobs": r.get("jobs", [])}
                for r in list(self.rows) if r["kind"] == "split"]
