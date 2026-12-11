"""
TimeTrackAppUsage — standalone app & website usage tracker process.

Dispatched via `TimeTrackAgent.exe --mode=app-usage` (see main.py's mode
dispatch), but from here on it is a COMPLETELY SEPARATE process from the
main agent: its own mutex (Local\\TimeTrackAppUsageMutex), its own sampling
loop, its own credentials load, its own HTTP calls, its own on-disk queue
(app_usage_queue.json — deliberately NOT the main agent's
pending_queue.json). It does not import `main.py`, `TimeTrackAgent`, or any
of the main agent's runtime modules (heartbeat loop, shift-state loop,
watchdog, session manager, retry queue) — the only main-agent-adjacent code
it touches is `core.calendar_gate.CalendarGate` (pure shift-window logic,
no I/O, all time inputs injectable) and one stateless helper from
core.screenshot_capture (workstation-lock check), which have no side
effects at import time.

Started by its own Scheduled Task (TimeTrackAppUsage), not spawned by the
main agent. If this process crashes, hangs, or misbehaves, punch-in/out,
heartbeat, idle detection, screenshots, and tamper protection are
completely unaffected.

What it records — and deliberately does not:
- Records: foreground app name (exe basename) + window title, sampled every
  ~2s and accumulated into per-(app, hour) second counters, uploaded as one
  batch every ~5 minutes via the `log_app_usage` agent-api action.
- Only while ALL of: company `app_usage` feature flag on, inside a shift
  window (CalendarGate), workstation unlocked, input non-idle. Off-shift
  usage is never captured, not merely hidden.
- No URLs, no keystrokes, no per-tab history. Window titles are the Phase-1
  "website" surface; URL capture is a future, separately-consented phase.

See APP_USAGE_TRACKING_PLAN.md at the repo root for full design context.
"""

from __future__ import annotations

import ctypes
import json
import logging
import os
import sys
import time
import urllib.request
import uuid
from datetime import datetime
from typing import Optional

if sys.platform == "win32":
    import ctypes.wintypes  # DWORD for the foreground-window helpers

import config
from core.calendar_gate import CalendarGate
from core.screenshot_capture import _workstation_is_locked

logger = logging.getLogger("TimeTrackAppUsage")

_AGENT_API_URL = f"{config.SUPABASE_URL}/functions/v1/agent-api"

_mutex_handle = None  # keep a ref for process lifetime, mirrors main.py's pattern

# Server-overridable via check_app_usage → idle_threshold_seconds. Sampling
# stops once input has been idle this long — AFK time is not app time.
_idle_threshold_seconds = float(config.IDLE_TIMEOUT_SECONDS)

# Client-side caps — the server enforces its own (400 buckets/batch, top-5
# titles) so these only need to keep memory and payloads bounded.
_MAX_BUCKETS_IN_MEMORY = 400
_MAX_TITLES_PER_BUCKET = 15
_TITLES_PER_BUCKET_UPLOADED = 5
_TITLE_MAX_CHARS = 120
_APP_NAME_MAX_CHARS = 120
_MAX_QUEUED_BATCHES = 500
_QUEUED_BATCH_MAX_AGE_SECONDS = 7 * 86400  # server rejects >7d-old days anyway


def _ensure_single_instance() -> bool:
    """Own named mutex, distinct from the main agent's Local\\TimeTrackAgentMutex.
    Deliberately duplicated (not imported from main.py) to keep this process
    fully self-contained — see module docstring."""
    global _mutex_handle
    if sys.platform != "win32":
        return True
    try:
        kernel32 = ctypes.windll.kernel32
        mutex = kernel32.CreateMutexW(None, True, "Local\\TimeTrackAppUsageMutex")
        last_error = kernel32.GetLastError()
        if mutex == 0:
            return False
        if last_error == 183:  # ERROR_ALREADY_EXISTS
            kernel32.CloseHandle(mutex)
            return False
        _mutex_handle = mutex
        return True
    except Exception:
        return False


def _base_dir() -> str:
    if getattr(sys, "frozen", False):
        return os.path.dirname(sys.executable)
    return os.path.join(os.path.dirname(os.path.abspath(__file__)))


def _setup_logging() -> None:
    """force=True for the same reason live_view_process.py needs it: this
    module is loaded from inside TimeTrackAgent.exe's shared main.py, whose
    module-level basicConfig already claimed the root logger for agent.log."""
    log_path = os.path.join(_base_dir(), "logs", "app_usage.log")
    try:
        os.makedirs(os.path.dirname(log_path), exist_ok=True)
        logging.basicConfig(
            filename=log_path,
            level=logging.INFO,
            format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
            force=True,
        )
    except Exception:
        logging.basicConfig(level=logging.INFO, force=True)


_UPDATE_LOCKFILE_NAME = ".update_lock"  # mirrors main.py / updater.py
_UPDATE_LOCKFILE_FRESH_SECONDS = 900


def _update_in_progress() -> bool:
    """True while an agent update is mid-swap (see live_view_process.py's
    _stand_down_if_updating for the full rationale: a long-lived process on
    the same exe image pins the file and eventually breaks updates).

    Returns a bool instead of exiting so callers can persist the in-memory
    usage buffer to the disk queue BEFORE standing down — this process holds
    up to 5 minutes of unflushed data, unlike live view which holds nothing.
    Deliberately duplicated from main.py per the self-containment rule.
    Stale locks (updater died) are ignored, not deleted — cleanup is the
    main agent's job.
    """
    lockpath = os.path.join(_base_dir(), _UPDATE_LOCKFILE_NAME)
    try:
        if not os.path.exists(lockpath):
            return False
        with open(lockpath, "r", encoding="utf-8") as f:
            ts = float(f.read().strip())
        return time.time() - ts < _UPDATE_LOCKFILE_FRESH_SECONDS
    except Exception:
        return False


def _load_credentials() -> tuple[Optional[str], Optional[str]]:
    """Same agent_credentials.json the main agent reads — read-only, no
    coordination needed since neither process ever writes to it."""
    cred_path = os.path.join(_base_dir(), "agent_credentials.json")
    try:
        with open(cred_path, "r") as f:
            creds = json.load(f)
        return creds["user_id"], creds["api_key"]
    except Exception as e:
        logger.error("Failed to load credentials: %s", e)
        return None, None


def _call_agent_api(action: str, user_id: str, api_key: str, data: dict = None, timeout: int = 15) -> Optional[dict]:
    payload = {"action": action, "user_id": user_id, "data": data or {}}
    body = json.dumps(payload).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
        "apikey": config.SUPABASE_KEY,
    }
    req = urllib.request.Request(_AGENT_API_URL, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            result = json.loads(resp.read().decode("utf-8"))
            if result.get("success"):
                return result.get("data") or {}
            logger.warning("agent-api error (%s): %s", action, result.get("error"))
            return None
    except Exception as e:
        logger.warning("agent-api call failed (%s): %s", action, e)
        return None


# ── Win32 sampling helpers ──────────────────────────────────────────────

def _get_input_idle_seconds() -> float:
    """OS-level seconds since last keyboard/mouse input (GetLastInputInfo).
    Tiny helper deliberately duplicated from core.activity_monitor rather
    than imported — that module pulls in pynput, and this process must not
    install input hooks (the main agent already owns that surface)."""
    if sys.platform != "win32":
        return 0.0
    try:
        class LASTINPUTINFO(ctypes.Structure):
            _fields_ = [("cbSize", ctypes.c_uint), ("dwTime", ctypes.c_uint)]

        lii = LASTINPUTINFO()
        lii.cbSize = ctypes.sizeof(LASTINPUTINFO)
        if not ctypes.windll.user32.GetLastInputInfo(ctypes.byref(lii)):
            return 0.0
        millis = ctypes.windll.kernel32.GetTickCount() - lii.dwTime
        return max(0.0, millis / 1000.0)
    except Exception:
        return 0.0


_PROCESS_QUERY_LIMITED_INFORMATION = 0x1000


def _get_foreground_app() -> Optional[tuple[str, str]]:
    """(app_name, window_title) for the current foreground window, or None.

    app_name is the process exe basename without extension ("Code",
    "chrome", "EXCEL"). Pure ctypes — no psutil/pywin32 dependency, and
    OpenProcess with QUERY_LIMITED_INFORMATION works from a standard user
    on other same-user processes, which is all the foreground window can
    realistically be.
    """
    if sys.platform != "win32":
        return None
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32

        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return None

        title_buf = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, title_buf, 256)
        title = (title_buf.value or "").strip()[:_TITLE_MAX_CHARS]

        pid = ctypes.wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if not pid.value:
            return None

        handle = kernel32.OpenProcess(_PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
        if not handle:
            return None
        try:
            path_buf = ctypes.create_unicode_buffer(1024)
            size = ctypes.wintypes.DWORD(1024)
            ok = kernel32.QueryFullProcessImageNameW(handle, 0, path_buf, ctypes.byref(size))
            if not ok:
                return None
            exe = os.path.basename(path_buf.value)
        finally:
            kernel32.CloseHandle(handle)

        app = exe[:-4] if exe.lower().endswith(".exe") else exe
        app = app.strip()[:_APP_NAME_MAX_CHARS]
        if not app:
            return None
        return app, title
    except Exception:
        return None


# ── Aggregation buffer ──────────────────────────────────────────────────

class _UsageBuffer:
    """In-memory per-(day, hour, app) second counters with per-app title
    counters. Single-threaded (only the sampling loop touches it), so no
    locking. Bounded: at most _MAX_BUCKETS_IN_MEMORY bucket keys."""

    def __init__(self):
        self._buckets: dict = {}
        self._overflow_warned = False

    def add(self, app: str, title: str, seconds: float, now: datetime) -> None:
        key = (now.strftime("%Y-%m-%d"), now.hour, app)
        bucket = self._buckets.get(key)
        if bucket is None:
            if len(self._buckets) >= _MAX_BUCKETS_IN_MEMORY:
                if not self._overflow_warned:
                    logger.warning("Usage buffer full (%d buckets) — dropping new apps until next flush", len(self._buckets))
                    self._overflow_warned = True
                return
            bucket = {"seconds": 0.0, "titles": {}}
            self._buckets[key] = bucket
        bucket["seconds"] += seconds
        if title:
            titles = bucket["titles"]
            if title in titles:
                titles[title] += seconds
            elif len(titles) < _MAX_TITLES_PER_BUCKET:
                titles[title] = seconds
            # else: at cap — the app-level seconds still count; only the
            # per-title split loses precision, and the server keeps top-5 anyway.

    def drain(self) -> list:
        """Return upload-shaped buckets and reset the buffer. Sub-second
        totals are dropped (a bucket needs >= 1 whole second to matter)."""
        out = []
        for (day, hour, app), b in self._buckets.items():
            secs = int(b["seconds"])
            if secs < 1:
                continue
            top_titles = sorted(b["titles"].items(), key=lambda kv: kv[1], reverse=True)
            out.append({
                "day": day,
                "hour": hour,
                "app_name": app,
                "seconds": min(secs, 3600),
                "titles": [
                    {"title": t, "seconds": int(s)}
                    for t, s in top_titles[:_TITLES_PER_BUCKET_UPLOADED]
                    if int(s) >= 1
                ],
            })
        self._buckets = {}
        self._overflow_warned = False
        return out


# ── Offline batch queue ─────────────────────────────────────────────────

class _BatchQueue:
    """Persistent FIFO of un-acknowledged upload batches. Same spirit as the
    main agent's services/retry_queue.py but deliberately its own file and
    its own (much simpler) implementation — sharing pending_queue.json would
    mean two processes writing one file. Every batch carries a client
    batch_id; the backend dedupes on it, so a batch whose HTTP response was
    lost is safe to retry."""

    def __init__(self):
        self._path = os.path.join(_base_dir(), "app_usage_queue.json")
        self._batches: list = self._load()

    def _load(self) -> list:
        try:
            with open(self._path, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list):
                return data
        except FileNotFoundError:
            pass
        except Exception as e:
            logger.warning("Corrupt app_usage_queue.json (%s) — starting empty", e)
        return []

    def _save(self) -> None:
        try:
            tmp = self._path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self._batches, f)
            os.replace(tmp, self._path)
        except Exception as e:
            logger.warning("Could not persist app usage queue: %s", e)

    def append(self, buckets: list) -> None:
        self._batches.append({
            "batch_id": str(uuid.uuid4()),
            "buckets": buckets,
            "queued_at": time.time(),
        })
        # Drop oldest first if something has gone very wrong for very long.
        if len(self._batches) > _MAX_QUEUED_BATCHES:
            dropped = len(self._batches) - _MAX_QUEUED_BATCHES
            self._batches = self._batches[dropped:]
            logger.warning("App usage queue over cap — dropped %d oldest batch(es)", dropped)
        self._save()

    def drain(self, user_id: str, api_key: str) -> None:
        """Send queued batches oldest-first; stop at the first failure (the
        network is likely down — later batches would fail too). Expired
        batches are dropped: the backend rejects their days regardless."""
        if not self._batches:
            return
        changed = False
        remaining = []
        stop_sending = False
        for batch in self._batches:
            if time.time() - batch.get("queued_at", 0) > _QUEUED_BATCH_MAX_AGE_SECONDS:
                logger.info("Dropping expired app usage batch %s", batch.get("batch_id"))
                changed = True
                continue
            if stop_sending:
                remaining.append(batch)
                continue
            resp = _call_agent_api("log_app_usage", user_id, api_key, {
                "batch_id": batch["batch_id"],
                "buckets": batch["buckets"],
            })
            if resp is None:
                remaining.append(batch)
                stop_sending = True
            else:
                # accepted / duplicate / dropped-because-feature-off all mean
                # the server has made its decision — dequeue.
                changed = True
        self._batches = remaining
        if changed:
            self._save()


# ── Feature / calendar gate refresh ─────────────────────────────────────

def _refresh_gate(gate: CalendarGate, user_id: str, api_key: str) -> Optional[bool]:
    """Pull check_app_usage and feed the calendar gate.

    Returns True (feature on, gate updated), False (feature off or company
    soft-disabled), or None (network failure — caller keeps the last known
    config). get_config is OFF LIMITS from this process: it atomically
    claims pending agent_commands for whoever calls it, so polling it here
    would steal commands from the main agent (same rule as live view).
    """
    global _idle_threshold_seconds
    status = _call_agent_api("check_app_usage", user_id, api_key)
    if status is None:
        return None
    if not status.get("feature_enabled"):
        return False
    try:
        gate.update(
            working_days=status.get("working_days"),
            holidays=status.get("holidays"),
            shift_start=status.get("shift_start_time"),
            shift_end=status.get("shift_end_time"),
            early_grace_minutes=status.get("shift_early_grace_minutes"),
            late_grace_minutes=status.get("shift_late_grace_minutes"),
        )
    except Exception as e:
        logger.warning("Calendar gate update failed: %s", e)
    try:
        idle = float(status.get("idle_threshold_seconds") or 0)
        if idle > 0:
            _idle_threshold_seconds = idle
    except (TypeError, ValueError):
        pass
    return True


# ── Loops ───────────────────────────────────────────────────────────────

def _flush(buffer: _UsageBuffer, queue: _BatchQueue, user_id: str, api_key: str) -> None:
    buckets = buffer.drain()
    if buckets:
        queue.append(buckets)
    queue.drain(user_id, api_key)


def _track_loop(user_id: str, api_key: str, gate: CalendarGate, queue: _BatchQueue) -> None:
    """Active-mode loop (feature on): sample the foreground window every
    ~APP_USAGE_POLL_SECONDS, flush every ~APP_USAGE_FLUSH_SECONDS.

    Returns when the server explicitly reports the feature off/company
    disabled — the caller drops back to the slow dormant cadence. A failed
    config refresh (network blip) keeps tracking on the last known calendar,
    UNLESS the gate never initialized — then we don't sample at all
    (privacy-safe default: no shift config, no capture).

    Time accounting is sample-based, not session-based: each tick attributes
    the *measured* elapsed-since-last-tick (clamped) to the current
    foreground app. Sleep/suspend gaps therefore never inflate totals, and
    there's no open-session state to corrupt on crash — at most one flush
    interval of data is lost.
    """
    buffer = _UsageBuffer()
    next_flush = time.monotonic() + config.APP_USAGE_FLUSH_SECONDS
    next_refresh = time.monotonic() + config.APP_USAGE_CONFIG_REFRESH_SECONDS
    last_tick = time.monotonic()

    logger.info("App usage tracking active")
    while True:
        time.sleep(config.APP_USAGE_POLL_SECONDS)
        now_mono = time.monotonic()
        elapsed = now_mono - last_tick
        last_tick = now_mono

        if _update_in_progress():
            logger.info("Agent update in progress — flushing buffer and exiting for binary swap.")
            _flush(buffer, queue, user_id, api_key)
            sys.exit(0)

        if now_mono >= next_refresh:
            next_refresh = now_mono + config.APP_USAGE_CONFIG_REFRESH_SECONDS
            enabled = _refresh_gate(gate, user_id, api_key)
            if enabled is False:
                logger.info("app_usage feature turned off — flushing and going dormant.")
                _flush(buffer, queue, user_id, api_key)
                return

        if now_mono >= next_flush:
            next_flush = now_mono + config.APP_USAGE_FLUSH_SECONDS
            _flush(buffer, queue, user_id, api_key)

        # ── Sampling gates (all must pass) ──────────────────────────
        # Suspend/resume shows up as a huge elapsed value — clamp so a
        # wake-from-sleep tick can't attribute hours to one app.
        seconds = min(max(elapsed, 0.0), config.APP_USAGE_POLL_SECONDS * 3)
        if seconds <= 0:
            continue
        if not gate.is_initialized():
            continue
        try:
            state = gate.get_shift_state()
        except Exception:
            continue
        # should_track covers IN_SHIFT / IN_LATE_GRACE / IN_OVERTIME. This
        # process never learns about granted overtime extensions (that
        # handshake lives in the main agent), so IN_OVERTIME won't occur
        # here — overtime app usage is simply not captured in v1, which is
        # the privacy-conservative direction to miss in.
        if not state.should_track:
            continue
        if _workstation_is_locked():
            continue
        if _get_input_idle_seconds() >= _idle_threshold_seconds:
            continue

        fg = _get_foreground_app()
        if fg is None:
            continue
        app, title = fg
        buffer.add(app, title, seconds, datetime.now())


def main() -> None:
    _setup_logging()

    if not _ensure_single_instance():
        logger.info("Another TimeTrackAppUsage instance is already running. Exiting.")
        return

    user_id, api_key = _load_credentials()
    if not user_id or not api_key:
        logger.error("No credentials found; exiting.")
        return

    logger.info("TimeTrackAppUsage started for user=%s", user_id)

    gate = CalendarGate()
    queue = _BatchQueue()

    # Dormant/active structure mirrors live_view_process.main(): stay alive
    # and re-check the flag on a slow cadence rather than exit-and-respawn.
    while True:
        enabled = _refresh_gate(gate, user_id, api_key)

        if enabled:
            # Push any backlog from a previous run before sampling resumes.
            queue.drain(user_id, api_key)
            _track_loop(user_id, api_key, gate, queue)  # returns only when feature turns off
        else:
            # Feature off / soft-disabled / network failure: dormant sleep in
            # short slices so a mid-sleep agent update never waits behind us.
            slept = 0.0
            while slept < config.APP_USAGE_DORMANT_RECHECK_SECONDS:
                if _update_in_progress():
                    logger.info("Agent update in progress — exiting so the binary can be swapped.")
                    sys.exit(0)
                time.sleep(15)
                slept += 15


if __name__ == "__main__":
    main()
