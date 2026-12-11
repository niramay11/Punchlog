"""
TimeTrackAiUsage — standalone AI-tool usage tracker process.

Dispatched via `TimeTrackAgent.exe --mode=ai-usage` (see main.py's mode
dispatch), but from here on it is a COMPLETELY SEPARATE process from the
main agent AND from the app-usage tracker: its own mutex
(Local\\TimeTrackAiUsageMutex), its own sampling loop, its own credentials
load, its own HTTP calls, its own on-disk queue (ai_usage_queue.json). It
does not import `main.py`, `TimeTrackAgent`, `app_usage_process`, or any of
the main agent's runtime modules (heartbeat loop, shift-state loop, watchdog,
session manager, retry queue). The only main-agent-adjacent code it touches
is `core.calendar_gate.CalendarGate` (pure shift-window logic, no I/O) and
one stateless helper from core.screenshot_capture (workstation-lock check),
neither of which has import-time side effects.

Started by its own Scheduled Task (TimeTrackAiUsage), not spawned by the main
agent. If this process crashes, hangs, or misbehaves, punch-in/out, heartbeat,
idle detection, screenshots, app-usage tracking and tamper protection are
completely unaffected.

═══ THE ACCURACY CONTRACT ═══

Companies make spending decisions on this data, so the tracker NEVER guesses
and never blends signals. Every second is attributed to exactly one of three
counters, which the backend stores in separate columns and the reports must
label separately:

  active_seconds      The tool had FOREGROUND FOCUS and the user was not idle.
                      Unambiguous: a person is using the tool right now.
                      (ChatGPT desktop focused; a browser tab titled "ChatGPT";
                      a terminal running Claude Code focused.)

  background_seconds  The tool's process was BURNING CPU while not in the
                      foreground, or its local trace file was just written.
                      This is how agentic CLI work is caught: Claude Code
                      runs a 20-minute task while the employee reads a
                      browser. Foreground sampling alone would report zero.

  present_seconds     The process was ALIVE BUT IDLE. A Copilot language
                      server sits resident all day whether or not a single
                      suggestion is ever accepted; an IDE is open whether or
                      not its AI is used. This is "AI-enabled time", NOT usage.
                      The counter exists precisely so that presence can never
                      be silently sold as usage.

Deliberate consequence: in-IDE inline AI (Copilot autocomplete inside VS Code)
is NOT measurable from the endpoint — accepting a suggestion looks identical
to typing. It lands in present_seconds and is reported as enabled-time. We
under-claim rather than invent a number.

═══ PRIVACY ═══

Recorded: canonical tool name + seconds, per hour. Nothing else.
NOT recorded, ever: prompts, chat content, code, URLs, keystrokes, window
titles, or process command lines. Command lines are matched against the
catalog whitelist in memory and then discarded (they contain file paths and
project names). Trace files are stat()-ed for mtime only — never opened.
Capture happens only while the company feature is on, the user holds an AI
seat, the shift window is open, and the workstation is unlocked.

Who is tracked: an employee holding >= 1 ai_seat_allocations row. Allocating
a seat in the admin panel IS the tracking opt-in.
"""

from __future__ import annotations

import ctypes
import fnmatch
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
    import ctypes.wintypes

import psutil

import config
from core.calendar_gate import CalendarGate
from core.screenshot_capture import _workstation_is_locked

logger = logging.getLogger("TimeTrackAiUsage")

_AGENT_API_URL = f"{config.SUPABASE_URL}/functions/v1/agent-api"

_mutex_handle = None  # keep a ref for process lifetime, mirrors main.py's pattern

# Server-overridable via check_ai_usage → idle_threshold_seconds. Only gates
# ACTIVE (foreground) attribution: an idle user staring at a ChatGPT tab is
# not using it. Background/CPU work is deliberately NOT idle-gated — an
# agentic task running while the user steps away is still real tool usage.
_idle_threshold_seconds = float(config.IDLE_TIMEOUT_SECONDS)

# Client-side caps — the server enforces its own (400 buckets/batch) so these
# only need to keep memory and payloads bounded.
_MAX_BUCKETS_IN_MEMORY = 400
_TOOL_NAME_MAX_CHARS = 60
_MAX_QUEUED_BATCHES = 500
_QUEUED_BATCH_MAX_AGE_SECONDS = 7 * 86400  # server rejects >7d-old days anyway

# A process counts as doing real work when it consumes at least this fraction
# of one CPU core across a scan interval. Tuned to sit above the idle noise of
# a resident language server (~0) and below any genuine inference/agent run.
_CPU_ACTIVE_FRACTION = 0.02

# Fallback catalog, used only until the first successful check_ai_usage. The
# server's catalog (agent-api AI_TOOL_CATALOG) always wins, so a new AI tool
# ships by deploying the edge function — no agent rebuild. Keep in sync.
# ORDER IS SIGNIFICANT: first match wins, so the most specific entry for an
# ambiguous exe name must come first. Claude Desktop and Claude Code BOTH run
# a "claude.exe", so one of them must be pinned by path. The desktop app has a
# single stable install dir (…\AnthropicClaude\…) while Claude Code ships from
# several (VS Code extension native-binary, npm, ~/.local/bin, standalone), so
# the DESKTOP is the pinned one and Claude Code is the catch-all — verified
# against a real machine, where Claude Code lives at
# …\.vscode\extensions\anthropic.claude-code-*\resources\native-binary\claude.exe.
_FALLBACK_CATALOG = [
    {"tool": "Claude", "kind": "app", "processes": ["claude"],
     "path_contains": ["anthropicclaude"], "titles": ["claude"]},
    {"tool": "Claude Code", "kind": "app", "processes": ["claude"],
     "hosts": ["node"], "cmdline": ["claude-code", "@anthropic-ai/claude"],
     "titles": ["claude code"], "trace_globs": ["~/.claude/projects/**/*.jsonl"]},
    {"tool": "ChatGPT", "kind": "app", "processes": ["chatgpt"], "titles": ["chatgpt"]},
    {"tool": "GitHub Copilot", "kind": "daemon",
     "processes": ["copilot-language-server", "copilot-agent"], "hosts": ["node"],
     "cmdline": ["copilot-language-server", "copilot-agent", "github.copilot"], "titles": []},
    {"tool": "Cursor", "kind": "ide", "processes": ["cursor"], "titles": ["cursor"]},
    {"tool": "Windsurf", "kind": "ide", "processes": ["windsurf"], "titles": ["windsurf"]},
    {"tool": "Gemini", "kind": "app", "processes": [], "titles": ["gemini"]},
    {"tool": "Perplexity", "kind": "app", "processes": ["perplexity"], "titles": ["perplexity"]},
]
_FALLBACK_BROWSERS = ["chrome", "msedge", "firefox", "brave", "opera", "arc", "vivaldi"]

_catalog: list = list(_FALLBACK_CATALOG)
_browser_processes: list = list(_FALLBACK_BROWSERS)


def _ensure_single_instance() -> bool:
    """Own named mutex, distinct from the main agent's and the app-usage
    tracker's. Deliberately duplicated (not imported) to keep this process
    fully self-contained — see module docstring."""
    global _mutex_handle
    if sys.platform != "win32":
        return True
    try:
        kernel32 = ctypes.windll.kernel32
        mutex = kernel32.CreateMutexW(None, True, "Local\\TimeTrackAiUsageMutex")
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
    """force=True for the same reason app_usage_process.py needs it: this
    module is loaded from inside TimeTrackAgent.exe's shared main.py, whose
    module-level basicConfig already claimed the root logger for agent.log."""
    log_path = os.path.join(_base_dir(), "logs", "ai_usage.log")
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
    """True while an agent update is mid-swap. A long-lived process running
    off the same exe image pins the file and would break the swap, so we
    flush and exit. Returns a bool (rather than exiting here) so the caller
    can persist the in-memory buffer to disk BEFORE standing down — this
    process holds up to one flush interval of unsent data.

    Stale locks (updater died) are ignored, not deleted — cleanup is the main
    agent's job. Deliberately duplicated per the self-containment rule.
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
    Deliberately duplicated from core.activity_monitor rather than imported —
    that module pulls in pynput, and this process must not install input
    hooks (the main agent already owns that surface)."""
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


def _get_foreground(_title_max: int = 256) -> Optional[tuple[str, str, str]]:
    """(app_name_lower, exe_path_lower, window_title_lower) for the foreground
    window.

    The exe path is needed for the same reason the process scanner needs it:
    "claude.exe" alone cannot tell the Claude desktop app from the Claude Code
    CLI shim. The title is used ONLY to match catalog substrings in memory (so
    a browser tab titled "ChatGPT — Chrome" is recognised without touching any
    URL). Both are discarded after matching — never buffered, queued, or
    uploaded.
    """
    if sys.platform != "win32":
        return None
    try:
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32

        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return None

        title_buf = ctypes.create_unicode_buffer(_title_max)
        user32.GetWindowTextW(hwnd, title_buf, _title_max)
        title = (title_buf.value or "").strip().lower()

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
            if not kernel32.QueryFullProcessImageNameW(handle, 0, path_buf, ctypes.byref(size)):
                return None
            full_path = path_buf.value or ""
            exe = os.path.basename(full_path)
        finally:
            kernel32.CloseHandle(handle)

        app = (exe[:-4] if exe.lower().endswith(".exe") else exe).strip().lower()
        if not app:
            return None
        return app, full_path.lower(), title
    except Exception:
        return None


# ── Detection ───────────────────────────────────────────────────────────

def _entry_matches_process(
    entry: dict,
    exe: str,
    exe_path: str,
    cmdline_lower: Optional[str],
) -> bool:
    """Does this catalog entry describe the given process?

    Two ways to match:
      • exe basename is in `processes` (cursor.exe, chatgpt.exe) — and, when
        the entry declares `path_contains`, the full exe path must contain one
        of those fragments too. That path check is what tells the Claude Code
        CLI (…\\npm\\claude.exe, …\\node_modules\\…) apart from the Claude
        desktop app (…\\AnthropicClaude\\…\\claude.exe): both are "claude.exe",
        and without it one process would be credited to two different tools.
      • exe is a known host (node.exe) AND the command line contains one of
        `cmdline` — this is how terminal AI (Claude Code as a node process) is
        caught. The command line is inspected here and DISCARDED; it is never
        stored, queued, or uploaded.

    Callers must use FIRST-MATCH-WINS over the catalog: a single process must
    never be attributed to more than one tool, or its time is double-counted.
    """
    names = [p.lower() for p in entry.get("processes", []) or []]
    if exe in names:
        fragments = [p.lower() for p in entry.get("path_contains", []) or []]
        if not fragments:
            return True
        if exe_path and any(f in exe_path for f in fragments):
            return True
        # Declared a path requirement and it didn't hold — this entry is not
        # the right tool for this process. Fall through so a later, less
        # specific entry can claim it.
        return False

    hosts = [h.lower() for h in entry.get("hosts", []) or []]
    needles = [c.lower() for c in entry.get("cmdline", []) or []]
    if exe in hosts and cmdline_lower and needles:
        return any(n in cmdline_lower for n in needles)
    return False


def _trace_touched_since(entry: dict, since_ts: float) -> bool:
    """True if any of the tool's local trace/session files was written since
    `since_ts`. Claude Code appends a JSONL transcript on every turn, so an
    mtime bump is event-level proof that a request happened — the strongest
    signal available on the endpoint, and the one that catches agentic work
    that burns no measurable CPU in the sample window.

    stat() only — the file is never opened and its contents are never read.
    """
    for pattern in entry.get("trace_globs", []) or []:
        expanded = os.path.expanduser(pattern)
        # Split at the wildcard: walk the fixed root, fnmatch the rest. Cheaper
        # and safer than glob(recursive=True) over a large home directory.
        star = expanded.find("*")
        root = expanded if star == -1 else expanded[:star]
        root = os.path.dirname(root) if star != -1 else root
        if not root or not os.path.isdir(root):
            continue
        try:
            for dirpath, _dirs, files in os.walk(root):
                for name in files:
                    full = os.path.join(dirpath, name)
                    if not fnmatch.fnmatch(full.replace("\\", "/"), expanded.replace("\\", "/")):
                        continue
                    try:
                        if os.path.getmtime(full) >= since_ts:
                            return True
                    except OSError:
                        continue
        except OSError:
            continue
    return False


class _ProcessScanner:
    """Periodic scan of the process table for catalog tools, with per-process
    CPU deltas so "running" can be told apart from "working".

    CPU is measured as (cpu_times delta) / (wall delta) — the fraction of one
    core the process consumed since the previous scan. psutil's cpu_percent()
    is avoided because its first call per process always returns 0.0, which
    would systematically under-report short agent runs.
    """

    def __init__(self):
        self._prev_cpu: dict = {}       # pid -> (cpu_seconds, wall_ts)
        self._last_scan_ts: float = 0.0
        # tool -> {"alive": bool, "working": bool}
        self.state: dict = {}

    def scan(self) -> None:
        now = time.time()
        window_start = self._last_scan_ts or (now - config.AI_USAGE_PROCESS_SCAN_SECONDS)
        state: dict = {}
        seen_pids: set = set()

        for proc in psutil.process_iter(["pid", "name", "exe", "cmdline", "cpu_times"]):
            try:
                info = proc.info
                name = (info.get("name") or "").lower()
                if not name:
                    continue
                exe = name[:-4] if name.endswith(".exe") else name
                exe_path = (info.get("exe") or "").lower()

                # Only build the (potentially expensive, definitely sensitive)
                # command-line string when some catalog entry hosts a CLI in
                # this exe — and never keep it beyond this loop iteration.
                cmdline_lower = None
                if any(exe in [h.lower() for h in e.get("hosts", []) or []] for e in _catalog):
                    parts = info.get("cmdline") or []
                    cmdline_lower = " ".join(parts).lower() if parts else None

                # FIRST MATCH WINS. One process belongs to exactly one tool —
                # without the break, a claude.exe that matches both the
                # "Claude Code" and "Claude" entries would have its time
                # counted twice under two different tool names.
                for entry in _catalog:
                    if not _entry_matches_process(entry, exe, exe_path, cmdline_lower):
                        continue
                    tool = entry["tool"]
                    pid = info["pid"]
                    seen_pids.add(pid)

                    cpu_times = info.get("cpu_times")
                    cpu_secs = (cpu_times.user + cpu_times.system) if cpu_times else 0.0
                    prev = self._prev_cpu.get(pid)
                    self._prev_cpu[pid] = (cpu_secs, now)

                    working = False
                    if prev:
                        prev_cpu, prev_ts = prev
                        wall = max(now - prev_ts, 0.001)
                        fraction = max(0.0, cpu_secs - prev_cpu) / wall
                        working = fraction >= _CPU_ACTIVE_FRACTION

                    slot = state.setdefault(tool, {"alive": False, "working": False})
                    slot["alive"] = True
                    slot["working"] = slot["working"] or working
                    break
            except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
                continue
            except Exception:
                continue

        # Trace-file evidence: promotes a tool to "working" even when its CPU
        # was too low to register (a long poll waiting on the API burns almost
        # nothing, but the transcript was just appended to).
        for entry in _catalog:
            if not entry.get("trace_globs"):
                continue
            try:
                if _trace_touched_since(entry, window_start):
                    slot = state.setdefault(entry["tool"], {"alive": False, "working": False})
                    slot["alive"] = True
                    slot["working"] = True
            except Exception:
                continue

        # Drop CPU history for processes that have exited, so the dict can't
        # grow without bound over a long shift.
        for pid in list(self._prev_cpu):
            if pid not in seen_pids:
                self._prev_cpu.pop(pid, None)

        self.state = state
        self._last_scan_ts = now


def _foreground_tool(fg_app: str, fg_path: str, fg_title: str) -> Optional[tuple[str, str]]:
    """(tool, kind) for the foreground window, or None.

    First-match-wins over the catalog, same as the process scanner (and using
    the same exe-path discrimination, so a focused Claude Code terminal is not
    logged as the Claude desktop app or vice versa).

    Title matching is only trusted when the foreground app is a BROWSER (the
    title is then a tab title — how chatgpt.com / claude.ai are recognised
    without any URL capture). Without that guard, an editor with a file named
    `chatgpt_client.ts` open would be logged as ChatGPT usage.
    """
    for entry in _catalog:
        if _entry_matches_process(entry, fg_app, fg_path, None):
            return entry["tool"], entry.get("kind", "app")

    if fg_app in [b.lower() for b in _browser_processes]:
        for entry in _catalog:
            titles = [t.lower() for t in entry.get("titles", []) or []]
            if any(t in fg_title for t in titles):
                # A browser tab is a person actively using the tool, whatever
                # `kind` the desktop app carries.
                return entry["tool"], "app"
    return None


# ── Aggregation buffer ──────────────────────────────────────────────────

class _UsageBuffer:
    """In-memory per-(day, hour, tool) counters for the three metric tiers.
    Single-threaded (only the sampling loop touches it), so no locking."""

    def __init__(self):
        self._buckets: dict = {}
        self._overflow_warned = False

    def add(self, tool: str, tier: str, seconds: float, now: datetime) -> None:
        """tier ∈ {"active", "background", "present"} — never mixed."""
        tool = tool.strip()[:_TOOL_NAME_MAX_CHARS]
        if not tool or seconds <= 0:
            return
        key = (now.strftime("%Y-%m-%d"), now.hour, tool)
        bucket = self._buckets.get(key)
        if bucket is None:
            if len(self._buckets) >= _MAX_BUCKETS_IN_MEMORY:
                if not self._overflow_warned:
                    logger.warning("AI usage buffer full (%d buckets) — dropping new tools until next flush", len(self._buckets))
                    self._overflow_warned = True
                return
            bucket = {"active": 0.0, "background": 0.0, "present": 0.0}
            self._buckets[key] = bucket
        bucket[tier] += seconds

    def drain(self) -> list:
        """Upload-shaped buckets; resets the buffer. Buckets whose three
        counters all round to zero carry no information and are dropped."""
        out = []
        for (day, hour, tool), b in self._buckets.items():
            active = int(b["active"])
            background = int(b["background"])
            present = int(b["present"])
            if active + background + present < 1:
                continue
            out.append({
                "day": day,
                "hour": hour,
                "tool": tool,
                "active_seconds": min(active, 3600),
                "background_seconds": min(background, 3600),
                "present_seconds": min(present, 3600),
            })
        self._buckets = {}
        self._overflow_warned = False
        return out


# ── Offline batch queue ─────────────────────────────────────────────────

class _BatchQueue:
    """Persistent FIFO of un-acknowledged upload batches. Its own file
    (ai_usage_queue.json) — deliberately NOT the main agent's
    pending_queue.json nor the app tracker's app_usage_queue.json, so no two
    processes ever write the same file. Every batch carries a client batch_id;
    the backend dedupes on it, so a batch whose HTTP response was lost is safe
    to retry."""

    def __init__(self):
        self._path = os.path.join(_base_dir(), "ai_usage_queue.json")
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
            logger.warning("Corrupt ai_usage_queue.json (%s) — starting empty", e)
        return []

    def _save(self) -> None:
        try:
            tmp = self._path + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self._batches, f)
            os.replace(tmp, self._path)
        except Exception as e:
            logger.warning("Could not persist AI usage queue: %s", e)

    def append(self, buckets: list) -> None:
        self._batches.append({
            "batch_id": str(uuid.uuid4()),
            "buckets": buckets,
            "queued_at": time.time(),
        })
        if len(self._batches) > _MAX_QUEUED_BATCHES:
            dropped = len(self._batches) - _MAX_QUEUED_BATCHES
            self._batches = self._batches[dropped:]
            logger.warning("AI usage queue over cap — dropped %d oldest batch(es)", dropped)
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
                logger.info("Dropping expired AI usage batch %s", batch.get("batch_id"))
                changed = True
                continue
            if stop_sending:
                remaining.append(batch)
                continue
            resp = _call_agent_api("log_ai_usage", user_id, api_key, {
                "batch_id": batch["batch_id"],
                "buckets": batch["buckets"],
            })
            if resp is None:
                remaining.append(batch)
                stop_sending = True
            else:
                # accepted / duplicate / dropped-because-untracked all mean the
                # server has made its decision — dequeue.
                changed = True
        self._batches = remaining
        if changed:
            self._save()


# ── Feature / calendar gate refresh ─────────────────────────────────────

def _refresh_gate(gate: CalendarGate, user_id: str, api_key: str) -> Optional[bool]:
    """Pull check_ai_usage: feature flag + seat check + calendar + catalog.

    Returns True (tracked, gate updated), False (feature off, company
    soft-disabled, or no AI seat allocated for this user), or None (network
    failure — caller keeps the last known config).

    get_config is OFF LIMITS from this process: it atomically claims pending
    agent_commands for whoever calls it, so polling it here would steal
    commands from the main agent (same rule as app-usage and live view).
    """
    global _idle_threshold_seconds, _catalog, _browser_processes
    status = _call_agent_api("check_ai_usage", user_id, api_key)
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

    # Server catalog wins — this is what lets a new AI tool ship without an
    # agent rebuild. Only replace on a well-formed, non-empty list.
    catalog = status.get("tool_catalog")
    if isinstance(catalog, list) and catalog:
        valid = [e for e in catalog if isinstance(e, dict) and e.get("tool")]
        if valid:
            _catalog = valid
    browsers = status.get("browser_processes")
    if isinstance(browsers, list) and browsers:
        _browser_processes = [str(b) for b in browsers]
    return True


# ── Loops ───────────────────────────────────────────────────────────────

def _flush(buffer: _UsageBuffer, queue: _BatchQueue, user_id: str, api_key: str) -> None:
    buckets = buffer.drain()
    if buckets:
        queue.append(buckets)
    queue.drain(user_id, api_key)


def _track_loop(user_id: str, api_key: str, gate: CalendarGate, queue: _BatchQueue) -> None:
    """Active-mode loop (user is tracked): sample every ~AI_USAGE_POLL_SECONDS,
    rescan the process table every ~AI_USAGE_PROCESS_SCAN_SECONDS, flush every
    ~AI_USAGE_FLUSH_SECONDS.

    Returns when the server reports the user is no longer tracked (feature off,
    company disabled, or last seat removed) — the caller drops back to the slow
    dormant cadence. A failed refresh (network blip) keeps tracking on the last
    known calendar, UNLESS the gate never initialized — then nothing is sampled
    (privacy-safe default: no shift config, no capture).

    Time accounting is sample-based, not session-based: each tick attributes the
    *measured* elapsed-since-last-tick (clamped) to the tiers that apply right
    now. Sleep/suspend gaps therefore never inflate totals, and there is no open
    session state to corrupt on crash — at most one flush interval is lost.
    """
    buffer = _UsageBuffer()
    scanner = _ProcessScanner()
    now_mono = time.monotonic()
    next_flush = now_mono + config.AI_USAGE_FLUSH_SECONDS
    next_refresh = now_mono + config.AI_USAGE_CONFIG_REFRESH_SECONDS
    next_scan = now_mono  # scan immediately on entry
    last_tick = now_mono

    logger.info("AI usage tracking active (%d tools in catalog)", len(_catalog))
    while True:
        time.sleep(config.AI_USAGE_POLL_SECONDS)
        now_mono = time.monotonic()
        elapsed = now_mono - last_tick
        last_tick = now_mono

        if _update_in_progress():
            logger.info("Agent update in progress — flushing buffer and exiting for binary swap.")
            _flush(buffer, queue, user_id, api_key)
            sys.exit(0)

        if now_mono >= next_refresh:
            next_refresh = now_mono + config.AI_USAGE_CONFIG_REFRESH_SECONDS
            tracked = _refresh_gate(gate, user_id, api_key)
            if tracked is False:
                logger.info("AI usage no longer tracked for this user — flushing and going dormant.")
                _flush(buffer, queue, user_id, api_key)
                return

        if now_mono >= next_flush:
            next_flush = now_mono + config.AI_USAGE_FLUSH_SECONDS
            _flush(buffer, queue, user_id, api_key)

        # ── Sampling gates (all must pass) ──────────────────────────
        # Suspend/resume shows up as a huge elapsed value — clamp so a
        # wake-from-sleep tick can't attribute hours to one tool.
        seconds = min(max(elapsed, 0.0), config.AI_USAGE_POLL_SECONDS * 3)
        if seconds <= 0:
            continue
        if not gate.is_initialized():
            continue
        try:
            state = gate.get_shift_state()
        except Exception:
            continue
        # should_track covers IN_SHIFT / IN_LATE_GRACE / IN_OVERTIME. Like the
        # app-usage tracker, this process never learns about granted overtime
        # extensions (that handshake lives in the main agent), so overtime AI
        # usage is simply not captured — the conservative direction to miss in.
        if not state.should_track:
            continue
        if _workstation_is_locked():
            continue

        if now_mono >= next_scan:
            next_scan = now_mono + config.AI_USAGE_PROCESS_SCAN_SECONDS
            scanner.scan()

        user_idle = _get_input_idle_seconds() >= _idle_threshold_seconds

        # ── Tier attribution — every tool gets exactly ONE tier per tick ──
        fg = _get_foreground()
        fg_tool = None
        if fg is not None:
            match = _foreground_tool(fg[0], fg[1], fg[2])
            if match is not None:
                fg_tool, fg_kind = match
                if fg_kind == "ide":
                    # An open AI-native editor is enabled-time, not usage:
                    # accepting a Copilot/Cursor suggestion is indistinguishable
                    # from ordinary typing at this layer. Never counted active.
                    buffer.add(fg_tool, "present", seconds, datetime.now())
                elif user_idle:
                    # Tool on screen but nobody at the keyboard — presence only.
                    buffer.add(fg_tool, "present", seconds, datetime.now())
                else:
                    buffer.add(fg_tool, "active", seconds, datetime.now())

        for tool, st in scanner.state.items():
            if tool == fg_tool:
                continue  # already attributed above — never double-count
            if st.get("working"):
                # CPU-burning or trace-writing off-screen: agentic work. NOT
                # idle-gated on purpose — a task running while the user steps
                # away is still genuine tool usage.
                buffer.add(tool, "background", seconds, datetime.now())
            elif st.get("alive"):
                buffer.add(tool, "present", seconds, datetime.now())


def main() -> None:
    _setup_logging()

    if not _ensure_single_instance():
        logger.info("Another TimeTrackAiUsage instance is already running. Exiting.")
        return

    user_id, api_key = _load_credentials()
    if not user_id or not api_key:
        logger.error("No credentials found; exiting.")
        return

    logger.info("TimeTrackAiUsage started for user=%s", user_id)

    gate = CalendarGate()
    queue = _BatchQueue()

    # Dormant/active structure mirrors app_usage_process.main(): stay alive and
    # re-check on a slow cadence rather than exit-and-respawn. Most users will
    # never hold an AI seat, so the dormant path is the fleet-wide common case
    # and must stay cheap: one small POST every AI_USAGE_DORMANT_RECHECK_SECONDS.
    while True:
        tracked = _refresh_gate(gate, user_id, api_key)

        if tracked:
            # Push any backlog from a previous run before sampling resumes.
            queue.drain(user_id, api_key)
            _track_loop(user_id, api_key, gate, queue)  # returns only when untracked
        else:
            # Not tracked / network failure: dormant sleep in short slices so a
            # mid-sleep agent update never waits behind us.
            slept = 0.0
            while slept < config.AI_USAGE_DORMANT_RECHECK_SECONDS:
                if _update_in_progress():
                    logger.info("Agent update in progress — exiting so the binary can be swapped.")
                    sys.exit(0)
                time.sleep(15)
                slept += 15


if __name__ == "__main__":
    main()
