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
        self._lock = threading.Lock()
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

    def process(self, api_caller: Callable[[str, dict], Optional[dict]]):
        """Try to send all queued items. Remove successful ones."""
        with self._lock:
            if not self._queue:
                return

            logger.info(f"Processing retry queue: {len(self._queue)} pending items")
            remaining = []
            sent = 0

            for item in self._queue:
                try:
                    result = api_caller(item["action"], item["data"])
                    if result is not None:
                        sent += 1
                    else:
                        item["attempts"] += 1
                        # Drop after 100 failed attempts (100 min of retries)
                        if item["attempts"] < 100:
                            remaining.append(item)
                        else:
                            logger.warning(f"Dropping {item['action']} after 100 attempts")
                except Exception as e:
                    logger.warning(f"Retry error for {item['action']}: {e}")
                    item["attempts"] += 1
                    if item["attempts"] < 100:
                        remaining.append(item)

            self._queue = remaining
            self._save()
            if sent > 0:
                logger.info(f"Retry queue: sent {sent}, remaining {len(remaining)}")

    def start_background(self, api_caller: Callable[[str, dict], Optional[dict]], interval_seconds: int = 60):
        """Start a background thread that processes the queue every N seconds."""
        if self._thread and self._thread.is_alive():
            return

        self._running = True

        def _loop():
            while self._running:
                try:
                    self.process(api_caller)
                except Exception as e:
                    logger.error(f"Retry queue loop error: {e}")
                time.sleep(interval_seconds)

        self._thread = threading.Thread(target=_loop, daemon=True)
        self._thread.start()
        logger.info("Retry queue background processor started")

    def stop(self):
        self._running = False
