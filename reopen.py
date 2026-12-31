"""Put a card back to work, whatever became of it: finished, stopped, blocked, saved for later. Run by cards.py with
Hermes's own Python, because Hermes has this only as a drag in its dashboard, not as a command.   reopen.py <card> [quiet]
quiet: the cards that build on this one do not run again (the next round of a loop)."""
import sys
import time

from hermes_cli import kanban_db as kb
from hermes_cli.kanban_db_connect import connect_closing

cid, ends = sys.argv[1], []
with connect_closing() as con, kb.write_txn(con):
    was = kb._task_status(con, cid)
    if was is None:
        sys.exit("there is no such card")
    if was == "running":
        sys.exit("it is being worked on")
    new = kb._landing_status_after_parents(con, cid)
    # The user asked for this round, so what went wrong in earlier rounds no longer counts against the card.
    con.execute("UPDATE tasks SET status = ?, completed_at = NULL, current_run_id = NULL, claim_lock = NULL, claim_expires = NULL, "
                "worker_pid = NULL, scheduled_until = NULL, consecutive_failures = 0, last_failure_error = NULL, block_kind = NULL, "
                "block_recurrences = 0 WHERE id = ?", (new, cid))
    kb._append_event(con, cid, "status", {"status": new, "requested_status": "ready", "by": "user"})
    if was in ("done", "archived") and "quiet" not in sys.argv:              # cards that build on this one wait for the new result
        kb.invalidate_descendants_for_parent_reopen(con, cid, author="user")
print(new)
