"""
Retry Queue — persists failed API calls to disk so they can be retried
when network comes back. Prevents data loss during internet outages.
"""

import json
import logging
import os
import sys
import threading
import time
from datetime import datetime, timezone
from typing import Callable, Optional

logger = logging.getLogger(__name__)

# Outcomes the api_caller passed to process() must return.
SENT = "sent"    # server accepted it — remove from queue
RETRY = "retry"  # network down / 5xx / 429 — keep it, try again later
DROP = "drop"    # permanent 4xx (e.g. "No active attendance session") —
                 # retrying can never succeed, so remove it now

# Give up on one item after this many transient failures (~100 min at the
# default 60s interval), matching the previous behavior.
MAX_ATTEMPTS = 100


class RetryQueue:
    """Thread-safe persistent queue for failed API calls."""

    def __init__(self, queue_file: Optional[str] = None):
        if queue_file is None:
            if getattr(sys, "frozen", False):
                base_dir = os.path.dirname(sys.executable)
            else:
                base_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
            queue_file = os.path.join(base_dir, "pending_queue.json")

        self._queue_file = queue_file
        self._lock = threading.Lock()          # guards self._queue + the file
        self._process_lock = threading.Lock()  # only one flush at a time
        self._wake = threading.Event()         # kick() → flush now, not in 60s
        self._queue = self._load()
        self._running = False
        self._thread: Optional[threading.Thread] = None
        logger.info(f"Retry queue initialized with {len(self._queue)} pending items")

    def _load(self) -> list:
        try:
            if os.path.exists(self._queue_file):
                with open(self._queue_file, "r") as f:
                    return json.load(f)
        except Exception as e:
            logger.warning(f"Failed to load retry queue: {e}")
        return []

    def _save(self):
        try:
            with open(self._queue_file, "w") as f:
                json.dump(self._queue, f)
        except Exception as e:
            logger.error(f"Failed to save retry queue: {e}")

    def add(self, action: str, data: dict):
        """Queue a failed API call. Adds event_time = now so server uses original timestamp."""
        with self._lock:
            # Only queue actions where timestamp matters
            item = {
                "action": action,
                "data": {
                    **data,
                    "event_time": datetime.now(timezone.utc).isoformat(),
                },
                "attempts": 0,
                "queued_at": datetime.now(timezone.utc).isoformat(),
            }
            self._queue.append(item)
            self._save()
            logger.info(f"Queued failed API call: {action} (queue size: {len(self._queue)})")

    def size(self) -> int:
        with self._lock:
            return len(self._queue)

    def kick(self):
        """Ask the background thread to flush now instead of at the next tick."""
        self._wake.set()

    def _remove_head(self, item: dict):
        """Remove `item` if it is still the head. Only the processor ever
        removes items and add() only appends, so this is a safety check."""
        if self._queue and self._queue[0] is item:
            self._queue.pop(0)
            self._save()

    def process(self, api_caller: Callable[[str, dict], str]):
        """Send queued items strictly oldest-first.

        Order matters: idle_start must reach the server before its idle_end,
        otherwise idle_end closes an older orphan idle event and produces a
        fake multi-hour break (POSSIBLE_BUGS.md bug #2). So the moment one
        item hits a transient failure we STOP and leave it and everything
        behind it for the next round — later items never overtake it.

        api_caller returns SENT, RETRY or DROP. Permanent 4xx failures are
        dropped immediately instead of being retried 100 times (bug #3).

        The network call happens WITHOUT holding self._lock, so the main
        thread's add()/size() never wait on a slow request.
        """
        with self._process_lock:
            with self._lock:
                if not self._queue:
                    return
                logger.info(f"Processing retry queue: {len(self._queue)} pending items")

            sent = 0
            while True:
                with self._lock:
                    if not self._queue:
                        break
                    item = self._queue[0]

                try:
                    outcome = api_caller(item["action"], item["data"])
                except Exception as e:
                    logger.warning(f"Retry error for {item['action']}: {e}")
                    outcome = RETRY

                with self._lock:
                    if outcome == SENT:
                        self._remove_head(item)
                        sent += 1
                        continue
                    if outcome == DROP:
                        logger.warning(
                            f"Dropping queued {item['action']} — server rejected it "
                            f"permanently (event_time={item['data'].get('event_time')})"
                        )
                        self._remove_head(item)
                        continue
                    # Transient failure: count it, keep order, stop this round.
                    item["attempts"] = item.get("attempts", 0) + 1
                    if item["attempts"] >= MAX_ATTEMPTS:
                        logger.warning(
                            f"Dropping {item['action']} after {MAX_ATTEMPTS} attempts"
                        )
                        self._remove_head(item)
                    else:
                        self._save()
                    break

            with self._lock:
                remaining = len(self._queue)
            if sent > 0:
                logger.info(f"Retry queue: sent {sent}, remaining {remaining}")

    def start_background(self, api_caller: Callable[[str, dict], str], interval_seconds: int = 60):
        """Start a background thread that processes the queue every N seconds
        (or sooner when kick() is called)."""
        if self._thread and self._thread.is_alive():
            return

        self._running = True

        def _loop():
            while self._running:
                try:
                    self.process(api_caller)
                except Exception as e:
                    logger.error(f"Retry queue loop error: {e}")
                self._wake.wait(interval_seconds)
                self._wake.clear()

        self._thread = threading.Thread(target=_loop, daemon=True)
        self._thread.start()
        logger.info("Retry queue background processor started")

    def stop(self):
        self._running = False
        self._wake.set()
