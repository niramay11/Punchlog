"""
Command Handler
Executes server-queued commands the agent picks up via get_config.

Two commands are supported:
  - `upload_logs` — admin requests one of the agent's local log files (main
    agent.log by default; params.file can select the standalone live_view /
    app_usage / ai_usage processes' logs) for diagnostics. The handler reads
    the file, gzips in memory, PUTs to a one-shot pre-signed R2 URL issued
    by the server, then reports completion.
  - `force_update` — admin's manual trigger for a device stuck on an old
    version after a failed/suppressed auto-update (see
    APPLICATION_CONTROL_UPDATE_FAILURES.md and CLAUDE.md's 1-strike
    suppression). This handler doesn't do the update itself — that touches
    TimeTrackAgent's update-suppression state and the updater handoff — it
    just invokes the `force_update_callback` given at construction and
    reports whatever that returns.

Designed to be extensible: new commands plug into `_dispatch` by adding
another branch. Unknown commands are reported as failed so admins see a
clear error rather than the command silently hanging.

Threading model:
    `process(commands)` returns immediately. Each batch of commands runs
    on a dedicated daemon worker so the caller (the shift-state loop)
    keeps its precise sleep cadence. Commands within a batch run
    sequentially — we don't expect more than 1-2 pending at once and
    serializing avoids hammering the network.
"""

import gzip
import logging
import os
import threading
import time
import urllib.request
import urllib.error
from collections import deque
from datetime import datetime
from typing import Callable, Optional

import config

logger = logging.getLogger(__name__)

# Hard cap on tail_mb regardless of what the server asks for. The server
# already clamps to 100 MB at admin-api/request_log_upload time; this is
# defense in depth in case a future server bug leaks a larger value.
_MAX_TAIL_MB = 100

# Retry the R2 PUT this many times with exponential backoff before
# reporting failure. Most transient network glitches recover within one
# retry; 3 attempts gives us ~3s of patience without dragging out the
# command for minutes on a truly broken network.
_UPLOAD_MAX_ATTEMPTS = 3

# Log files the server may request via params.file. A whitelist, never a
# caller-supplied path — a compromised server key must not turn this into
# an arbitrary-file exfiltration channel. All of them live in LOG_DIR and
# share the same 'YYYY-MM-DD HH:MM:SS,mmm [LEVEL]' line format, so the
# tail/date-range selection logic below works on any of them.
_LOG_FILES = {
    "agent": "agent.log",          # main agent process
    "live_view": "live_view.log",  # TimeTrackLiveView (--mode=live-view)
    "app_usage": "app_usage.log",  # TimeTrackAppUsage (--mode=app-usage)
    "ai_usage": "ai_usage.log",    # TimeTrackAiUsage (--mode=ai-usage)
}


class CommandHandler:
    """Owns the dispatch + execution of server-queued commands."""

    def __init__(
        self,
        supabase_service,
        agent_dir: str,
        force_update_callback: Optional[Callable[[], dict]] = None,
    ):
        self._supabase = supabase_service
        self._agent_dir = agent_dir
        # Bound method on TimeTrackAgent (main.py) that actually clears
        # update-suppression state and launches the updater. Kept as an
        # injected callback rather than a direct import so this module
        # doesn't need to know about TimeTrackAgent's internals — it just
        # forwards whatever dict the callback returns as the command result.
        self._force_update_callback = force_update_callback
        # In-flight set so we never double-process a command if two
        # config refreshes happen to race. The server's atomic UPDATE
        # makes this practically impossible — but it's a cheap guard.
        self._in_flight: set[str] = set()
        self._in_flight_lock = threading.Lock()

    def process(self, commands: list) -> None:
        """Fire-and-forget — kicks off a worker thread for the batch."""
        if not commands:
            return
        logger.info(f"process() received {len(commands)} command(s): "
                    f"{[(c.get('id'), c.get('command')) for c in commands]}")
        # Filter to commands we haven't already picked up.
        with self._in_flight_lock:
            fresh = [c for c in commands if c.get("id") and c["id"] not in self._in_flight]
            for c in fresh:
                self._in_flight.add(c["id"])
        if not fresh:
            logger.info("process() all commands already in-flight, skipping")
            return
        logger.info(f"process() dispatching {len(fresh)} fresh command(s)")
        threading.Thread(
            target=self._run_batch,
            args=(fresh,),
            daemon=True,
            name="CommandHandler",
        ).start()

    # ── internals ───────────────────────────────────────────────────────

    def _run_batch(self, commands: list) -> None:
        for cmd in commands:
            cmd_id = cmd.get("id")
            try:
                self._dispatch(cmd)
            except Exception as e:
                # Defensive: report any uncaught failure so admin sees
                # the command resolve to a clear state, not stuck running.
                logger.exception(f"Command {cmd_id} crashed in dispatch")
                self._report(cmd_id, status="failed", error=f"dispatch error: {e}")
            finally:
                with self._in_flight_lock:
                    if cmd_id:
                        self._in_flight.discard(cmd_id)

    def _dispatch(self, cmd: dict) -> None:
        kind = cmd.get("command")
        cmd_id = cmd.get("id")
        if kind == "upload_logs":
            self._handle_upload_logs(cmd)
        elif kind == "force_update":
            self._handle_force_update(cmd)
        else:
            logger.warning(f"Unknown command type '{kind}' (id={cmd_id})")
            self._report(cmd_id, status="failed", error=f"unknown command: {kind}")

    # ── force_update ───────────────────────────────────────────────────

    def _handle_force_update(self, cmd: dict) -> None:
        cmd_id = cmd.get("id")
        if self._force_update_callback is None:
            self._report(cmd_id, status="failed", error="agent build does not support forced updates")
            return
        try:
            outcome = self._force_update_callback()
        except Exception as e:
            logger.exception(f"force_update callback crashed (cmd={cmd_id})")
            self._report(cmd_id, status="failed", error=str(e))
            return
        logger.info(f"force_update: {outcome} (cmd={cmd_id})")
        self._report(cmd_id, status="done", result=outcome)

    # ── upload_logs ────────────────────────────────────────────────────

    def _handle_upload_logs(self, cmd: dict) -> None:
        cmd_id = cmd.get("id")
        upload_url = cmd.get("upload_url")
        if not cmd_id or not upload_url:
            self._report(cmd_id, status="failed", error="missing id or upload_url")
            return

        params = cmd.get("params") or {}

        # Which log to upload. Absent/empty means agent.log (what every
        # server before 1.2.0 sends). Echoed back in the result so the
        # panel can tell which file actually got uploaded.
        file_key = str(params.get("file") or "agent")
        log_name = _LOG_FILES.get(file_key)
        if log_name is None:
            self._report(cmd_id, status="failed", error=f"unknown log file: {file_key}")
            return

        log_path = os.path.join(self._agent_dir, config.LOG_DIR, log_name)
        if not os.path.exists(log_path):
            logger.warning(f"upload_logs: log file not found at {log_path}")
            self._report(cmd_id, status="failed", error=f"log file not found: {log_name}")
            return

        # Two selection modes share this command:
        #   • date_range — lines whose 'YYYY-MM-DD' prefix ∈ [start, end].
        #     Detected by a valid start_date; end_date defaults to it so a
        #     single date means "just that day".
        #   • tail (default) — the last N MB of the file. This is what older
        #     servers send (only tail_mb), so the branch keeps them working.
        start_date = self._valid_date(params.get("start_date"))
        end_date = self._valid_date(params.get("end_date")) or start_date
        try:
            if start_date and end_date:
                if start_date > end_date:
                    start_date, end_date = end_date, start_date
                max_bytes = self._clamp_tail_mb(params.get("max_mb")) * 1024 * 1024
                raw_bytes, truncated = self._read_date_range(
                    log_path, start_date, end_date, max_bytes
                )
                meta = {
                    "mode": "date_range",
                    "start_date": start_date,
                    "end_date": end_date,
                    "truncated": truncated,
                }
                empty_msg = f"no log entries between {start_date} and {end_date}"
            else:
                tail_mb = self._clamp_tail_mb(params.get("tail_mb"))
                raw_bytes = self._read_tail(log_path, tail_mb)
                meta = {"mode": "tail", "tail_mb": tail_mb}
                empty_msg = "log file empty"
        except OSError as e:
            self._report(cmd_id, status="failed", error=f"read failed: {e}")
            return

        if not raw_bytes:
            self._report(cmd_id, status="failed", error=empty_msg)
            return

        try:
            gz_bytes = gzip.compress(raw_bytes)
        except Exception as e:
            self._report(cmd_id, status="failed", error=f"gzip failed: {e}")
            return

        logger.info(
            f"upload_logs: mode={meta.get('mode')} raw={len(raw_bytes)}B "
            f"gz={len(gz_bytes)}B (cmd={cmd_id})"
        )

        upload_err = self._put_with_retries(upload_url, gz_bytes)
        if upload_err:
            self._report(cmd_id, status="failed", error=f"upload failed: {upload_err}")
            return

        self._report(
            cmd_id,
            status="done",
            result={
                "size_bytes": len(gz_bytes),
                "raw_bytes": len(raw_bytes),
                "file": file_key,
                **meta,
            },
        )
        logger.info(f"upload_logs: completed (cmd={cmd_id})")

    @staticmethod
    def _clamp_tail_mb(v) -> int:
        try:
            n = int(v)
        except (TypeError, ValueError):
            return 5
        if n <= 0:
            return 5
        return min(_MAX_TAIL_MB, n)

    @staticmethod
    def _read_tail(path: str, tail_mb: int) -> bytes:
        """Read the last N MB of a file. If the file is smaller, return all of it."""
        size = os.path.getsize(path)
        start = max(0, size - tail_mb * 1024 * 1024)
        with open(path, "rb") as f:
            if start:
                f.seek(start)
            return f.read()

    @staticmethod
    def _valid_date(v) -> Optional[str]:
        """Parse a 'YYYY-MM-DD' date and return it zero-padded, else None.

        Normalizing guarantees the string compares correctly against the
        zero-padded date prefix on each log line (e.g. '2026-6-5' → '2026-06-05').
        """
        if not isinstance(v, str):
            return None
        try:
            return datetime.strptime(v.strip(), "%Y-%m-%d").strftime("%Y-%m-%d")
        except ValueError:
            return None

    @staticmethod
    def _read_date_range(
        path: str, start_date: str, end_date: str, max_bytes: int
    ) -> tuple[bytes, bool]:
        """Collect log lines whose date prefix ∈ [start_date, end_date] inclusive.

        agent.log lines are 'YYYY-MM-DD HH:MM:SS,mmm [LEVEL] name: msg'.
        Continuation lines (tracebacks, multi-line messages) carry no
        timestamp and inherit the date of the entry they follow. The file
        is written append-only by a single handler, so it's chronologically
        ordered — which lets us (a) stop the moment we pass end_date and
        (b) keep only the most-recent `max_bytes` when the matched range is
        larger than the cap (most recent is the useful end for diagnostics).

        Date comparison is plain string compare: ISO 'YYYY-MM-DD' sorts
        lexicographically the same as chronologically.

        Returns (data_bytes, truncated).
        """
        chunks: deque = deque()
        total = 0
        truncated = False
        in_range = False
        with open(path, "rb") as f:
            for line in f:
                head = line[:10]
                # Does this line begin a fresh timestamped entry?
                if (
                    len(head) == 10
                    and head[4:5] == b"-" and head[7:8] == b"-"
                    and head[:4].isdigit() and head[5:7].isdigit() and head[8:10].isdigit()
                ):
                    d = head.decode("ascii")
                    if d > end_date:
                        break  # chronological — nothing past here is in range
                    in_range = start_date <= d <= end_date
                # else: continuation line — inherit the current entry's state
                if in_range:
                    chunks.append(line)
                    total += len(line)
                    # Roll off the oldest matched lines once over the cap so
                    # we retain the most recent `max_bytes` of the range.
                    while total > max_bytes and len(chunks) > 1:
                        total -= len(chunks.popleft())
                        truncated = True
        return b"".join(chunks), truncated

    @staticmethod
    def _put_with_retries(url: str, body: bytes) -> Optional[str]:
        """PUT `body` to `url`. Returns None on success, or an error string."""
        last_err: Optional[str] = None
        for attempt in range(_UPLOAD_MAX_ATTEMPTS):
            try:
                req = urllib.request.Request(
                    url,
                    data=body,
                    method="PUT",
                    headers={
                        "Content-Type": "application/gzip",
                        "Content-Length": str(len(body)),
                    },
                )
                with urllib.request.urlopen(req, timeout=60) as resp:
                    if 200 <= resp.status < 300:
                        return None
                    last_err = f"HTTP {resp.status}"
            except urllib.error.HTTPError as e:
                # 403 from R2 typically means the pre-signed URL expired
                # (admin took >1h to act on it) or signature mismatch.
                # Don't retry — re-trigger from admin UI is the right fix.
                if e.code in (403, 400):
                    return f"upload_url_rejected (HTTP {e.code})"
                last_err = f"HTTP {e.code}"
            except Exception as e:
                last_err = str(e)
            # Backoff: 1s, 2s — keeps the whole batch under ~5s on a
            # truly broken network so we report failure quickly.
            if attempt < _UPLOAD_MAX_ATTEMPTS - 1:
                time.sleep(2 ** attempt)
        return last_err or "unknown upload error"

    # ── server reporting ───────────────────────────────────────────────

    def _report(
        self,
        cmd_id: Optional[str],
        status: str,
        result: Optional[dict] = None,
        error: Optional[str] = None,
    ) -> None:
        """Send the completion to agent-api/complete_command."""
        if not cmd_id:
            return
        try:
            self._supabase.complete_command(
                command_id=cmd_id,
                status=status,
                result=result,
                error=error,
            )
        except Exception as e:
            # Even reporting failed — there's nothing more we can do.
            # The server's expiry cron will eventually mark it expired.
            logger.error(f"complete_command failed for {cmd_id}: {e}")
