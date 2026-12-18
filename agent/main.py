"""
TimeTrack Desktop Agent - Main Entry Point
==========================================
This is the main orchestrator that ties together all components:
- Auto-login on system boot
- Activity monitoring (keyboard/mouse)
- Idle detection with break reason dialog (runs as subprocess)
- Auto-logout on shutdown
- Heartbeat to admin panel
- Tamper protection
"""

import json
import logging
import os
import subprocess
import sys
import time
import threading
import ctypes
from datetime import datetime, timedelta
from typing import Optional

# Ensure the agent directory is in path
# When running as PyInstaller exe, use the exe's directory for logs/credentials
if getattr(sys, "frozen", False):
    agent_dir = os.path.dirname(sys.executable)
else:
    agent_dir = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, agent_dir)

import config


_mutex_handle = None  # keep reference alive for the process lifetime

# Updater writes this file at the start of its run and removes it on exit.
# Must match LOCKFILE_NAME in updater.py. The agent also writes it just
# before spawning the updater (closes the bootstrap race window — see
# _write_update_lock below) and the updater heartbeats it during long
# downloads so slow networks don't outlive the freshness window.
_UPDATE_LOCKFILE_NAME = ".update_lock"
_UPDATE_LOCKFILE_FRESH_SECONDS = 900  # 15 min — generous for slow 50+ MB downloads


def _write_update_lock() -> None:
    """Write a fresh `.update_lock` next to the agent exe.

    Called by the agent right before it spawns TimeTrackUpdater.exe, so the
    watchdog scheduled task (fires every 1 min) sees an update is already
    in progress while the updater is still bootstrapping. Without this, a
    watchdog-spawned agent can race the updater's own _create_lock and pop
    a duplicate "Update Now" modal on top of the running update."""
    try:
        lockpath = os.path.join(agent_dir, _UPDATE_LOCKFILE_NAME)
        with open(lockpath, "w", encoding="utf-8") as f:
            f.write(str(time.time()))
    except Exception:
        # Best-effort — if we can't write the lockfile, the duplicate-modal
        # bug may resurface but the update itself still proceeds.
        pass


def _remove_update_lock() -> None:
    """Remove `.update_lock` if we wrote it but the updater subprocess never
    actually started (see _launch_updater's failure path). Leaving it behind
    would make an unrelated crash+respawn within the 15-minute freshness
    window silently stand down thinking a real update is still in progress,
    when nothing is actually running."""
    try:
        os.remove(os.path.join(agent_dir, _UPDATE_LOCKFILE_NAME))
    except FileNotFoundError:
        pass
    except Exception:
        pass


def _update_in_progress() -> bool:
    """True if an updater is currently mid-swap.

    The watchdog scheduled task fires every minute; without this gate it would
    spawn a fresh agent during the update window, that agent would see it's
    below min_supported_version, and pop a SECOND Update Required modal on top
    of the one the user is already watching. The lockfile is the updater's way
    of saying "stand down — I'm handling this."

    Stale lockfiles (older than 180s with no removal) mean the updater died
    without cleaning up; we delete them and proceed normally.
    """
    if sys.platform != "win32":
        return False
    lockpath = os.path.join(agent_dir, _UPDATE_LOCKFILE_NAME)
    if not os.path.exists(lockpath):
        return False
    try:
        with open(lockpath, "r", encoding="utf-8") as f:
            ts = float(f.read().strip())
        age = time.time() - ts
        if age < _UPDATE_LOCKFILE_FRESH_SECONDS:
            return True
    except Exception:
        # Unreadable / corrupt → treat as stale and clean up
        pass
    try:
        os.remove(lockpath)
    except Exception:
        pass
    return False


def _ensure_single_instance():
    """Ensure only one instance of the agent runs at a time using a Windows named mutex.
    Uses Local\\ namespace so it works without SeCreateGlobalPrivilege.
    Per-user session is fine because we install per-user."""
    global _mutex_handle
    if sys.platform != "win32":
        return True
    try:
        mutex_name = "Local\\TimeTrackAgentMutex"
        kernel32 = ctypes.windll.kernel32
        mutex = kernel32.CreateMutexW(None, True, mutex_name)
        last_error = kernel32.GetLastError()
        if mutex == 0:
            # Mutex creation failed — fail safe, refuse to start
            return False
        if last_error == 183:  # ERROR_ALREADY_EXISTS
            kernel32.CloseHandle(mutex)
            return False
        _mutex_handle = mutex  # hold ref for process lifetime
        return True
    except Exception:
        return False


def _ensure_live_view_task() -> None:
    """Self-heal the TimeTrackLiveView scheduled task at agent boot.

    The task is normally created by the elevated installer, but the
    auto-updater only swaps the binary — machines that received live-view
    support via auto-update (not a fresh install/reinstall) have the code
    with nothing launching it, so live view silently never streams there.

    Runs as the logged-in (standard) user, so the created task deliberately
    omits /RL HIGHEST — screen capture and HTTPS uploads need no elevation,
    and a standard user can only register tasks in their own context anyway.

    Regardless of task state, the process is also spawned directly once,
    detached, so live view works for this logon even when the task exists
    but is broken — the installer runs elevated, so its task can be
    registered under the installing admin's account and never fire in the
    employee's interactive session (observed in the field as "streamed
    once after install, dead after the next logoff"). The spawn is
    idempotent because the process holds its own named mutex
    (Local\\TimeTrackLiveViewMutex) and a duplicate exits immediately.

    Best-effort by design: called from a daemon thread, every failure is
    logged and swallowed — agent boot and tracking are never affected.
    """
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return
    no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    exe = sys.executable
    try:
        # stdin must be explicitly redirected: this exe is built --noconsole,
        # and children inheriting a windowed parent's (invalid) stdin handle
        # can fail to launch at all. Same reason updater.py redirects all
        # three streams on its own spawns.
        query = subprocess.run(
            ["schtasks", "/Query", "/TN", "TimeTrackLiveView"],
            capture_output=True, stdin=subprocess.DEVNULL,
            creationflags=no_window, timeout=30,
        )
        if query.returncode != 0:
            logger.info("TimeTrackLiveView task missing (agent likely arrived via auto-update) — creating it")
            create = subprocess.run(
                [
                    "schtasks", "/Create",
                    "/TN", "TimeTrackLiveView",
                    "/TR", f'"{exe}" --mode=live-view',
                    "/SC", "MINUTE", "/MO", "1",
                    "/F",
                ],
                capture_output=True, stdin=subprocess.DEVNULL,
                creationflags=no_window, timeout=30,
            )
            if create.returncode == 0:
                logger.info("TimeTrackLiveView task created")
            else:
                err = (create.stderr or create.stdout or b"").decode(errors="replace").strip()
                logger.warning(f"Could not create TimeTrackLiveView task (rc={create.returncode}): {err}")

        # Start it once right now in EVERY case — not only when the task
        # was missing. A task that exists but was registered under a
        # different account (elevated installs) queries as healthy yet
        # never fires in this session; the mutex makes this spawn a no-op
        # whenever the task-launched process is already alive.
        subprocess.Popen(
            [exe, "--mode=live-view"],
            close_fds=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=no_window
                          | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                          | getattr(subprocess, "DETACHED_PROCESS", 0),
        )
        logger.info("Spawned TimeTrackLiveView directly for this session")
    except Exception as e:
        logger.warning(f"TimeTrackLiveView task self-heal failed (non-fatal): {e}")


def _ensure_app_usage_task() -> None:
    """Self-heal the TimeTrackAppUsage scheduled task at agent boot.

    Exact analogue of _ensure_live_view_task: the task is normally created
    by the elevated installer, but the auto-updater only swaps the binary —
    machines that received app-usage support via auto-update have the code
    with nothing launching it, so the tracker silently never runs there.

    Runs as the logged-in (standard) user; the task omits /RL HIGHEST —
    reading the foreground window + HTTPS uploads need no elevation. The
    process is also always spawned directly once, detached (see
    _ensure_live_view_task for the broken-task rationale); the spawn is
    idempotent because the process holds its own named mutex
    (Local\\TimeTrackAppUsageMutex).

    Best-effort by design: daemon thread, every failure logged and
    swallowed — agent boot and tracking are never affected.
    """
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return
    no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    exe = sys.executable
    try:
        query = subprocess.run(
            ["schtasks", "/Query", "/TN", "TimeTrackAppUsage"],
            capture_output=True, stdin=subprocess.DEVNULL,
            creationflags=no_window, timeout=30,
        )
        if query.returncode != 0:
            logger.info("TimeTrackAppUsage task missing (agent likely arrived via auto-update) — creating it")
            create = subprocess.run(
                [
                    "schtasks", "/Create",
                    "/TN", "TimeTrackAppUsage",
                    "/TR", f'"{exe}" --mode=app-usage',
                    "/SC", "MINUTE", "/MO", "1",
                    "/F",
                ],
                capture_output=True, stdin=subprocess.DEVNULL,
                creationflags=no_window, timeout=30,
            )
            if create.returncode == 0:
                logger.info("TimeTrackAppUsage task created")
            else:
                err = (create.stderr or create.stdout or b"").decode(errors="replace").strip()
                logger.warning(f"Could not create TimeTrackAppUsage task (rc={create.returncode}): {err}")

        # Start it once right now in EVERY case — not only when the task
        # was missing. Same rationale as _ensure_live_view_task: an
        # installer task registered under a different (elevated) account
        # queries as healthy but never fires in this session; the mutex
        # (Local\\TimeTrackAppUsageMutex) makes duplicates exit immediately.
        subprocess.Popen(
            [exe, "--mode=app-usage"],
            close_fds=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=no_window
                          | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                          | getattr(subprocess, "DETACHED_PROCESS", 0),
        )
        logger.info("Spawned TimeTrackAppUsage directly for this session")
    except Exception as e:
        logger.warning(f"TimeTrackAppUsage task self-heal failed (non-fatal): {e}")


def _ensure_ai_usage_task() -> None:
    """Self-heal the TimeTrackAiUsage scheduled task at agent boot.

    Exact analogue of _ensure_app_usage_task: the task is normally created by
    the elevated installer, but the auto-updater only swaps the binary — a
    machine that received AI-usage support via auto-update would have the code
    with nothing launching it, so the tracker would silently never run there.

    Runs as the logged-in (standard) user; the task omits /RL HIGHEST —
    reading the foreground window, enumerating this user's own processes and
    HTTPS uploads need no elevation. The process is also always spawned
    directly once, detached; the spawn is idempotent because the process holds
    its own named mutex (Local\\TimeTrackAiUsageMutex).

    Best-effort by design: daemon thread, every failure logged and swallowed —
    agent boot and tracking are never affected.
    """
    if sys.platform != "win32" or not getattr(sys, "frozen", False):
        return
    no_window = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    exe = sys.executable
    try:
        query = subprocess.run(
            ["schtasks", "/Query", "/TN", "TimeTrackAiUsage"],
            capture_output=True, stdin=subprocess.DEVNULL,
            creationflags=no_window, timeout=30,
        )
        if query.returncode != 0:
            logger.info("TimeTrackAiUsage task missing (agent likely arrived via auto-update) — creating it")
            create = subprocess.run(
                [
                    "schtasks", "/Create",
                    "/TN", "TimeTrackAiUsage",
                    "/TR", f'"{exe}" --mode=ai-usage',
                    "/SC", "MINUTE", "/MO", "1",
                    "/F",
                ],
                capture_output=True, stdin=subprocess.DEVNULL,
                creationflags=no_window, timeout=30,
            )
            if create.returncode == 0:
                logger.info("TimeTrackAiUsage task created")
            else:
                err = (create.stderr or create.stdout or b"").decode(errors="replace").strip()
                logger.warning(f"Could not create TimeTrackAiUsage task (rc={create.returncode}): {err}")

        # Start it once right now in EVERY case — not only when the task was
        # missing. Same rationale as _ensure_app_usage_task: an installer task
        # registered under a different (elevated) account queries as healthy
        # but never fires in this session; the mutex makes duplicates exit.
        subprocess.Popen(
            [exe, "--mode=ai-usage"],
            close_fds=True,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=no_window
                          | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                          | getattr(subprocess, "DETACHED_PROCESS", 0),
        )
        logger.info("Spawned TimeTrackAiUsage directly for this session")
    except Exception as e:
        logger.warning(f"TimeTrackAiUsage task self-heal failed (non-fatal): {e}")


# Use mock service in test mode (no Supabase needed)
if config.TEST_MODE:
    from services.mock_supabase import MockSupabaseService as SupabaseService
else:
    from services.supabase_client import SupabaseService

from core.activity_monitor import ActivityMonitor
from core.calendar_gate import CalendarGate, ShiftState
from core.command_handler import CommandHandler
from core.session_manager import SessionManager
from core.screenshot_capture import ScreenshotCapture
from core.version_check import VersionCheck
from core.watchdog import Watchdog, protect_process, hide_console_window
from ui.break_dialog import BreakReasonDialog
from ui.overtime_dialog import OvertimeExtensionDialog
from ui.tray_icon import TrayIcon
from ui.update_dialog import UpdateRequiredDialog
from ui.warning_toast import WarningToast

class _OffsetFormatter(logging.Formatter):
    """Local time + the PC's UTC offset, e.g. '2026-06-05 01:00:00,123 +05:30'.

    PCs run in different timezones (one employee's PC was on EDT while the
    DB/admin panel are IST), which made logs hard to match against the DB.
    We deliberately keep LOCAL time at the start of each line: the
    "Fetch logs" date filter (command_handler._read_date_range) reads the
    leading 'YYYY-MM-DD' and expects lines in chronological order. Switching
    to UTC would shift night-shift lines to the wrong day and break that
    ordering on the upgrade day. Appending the offset gives the exact UTC
    moment with none of that risk.
    """

    def formatTime(self, record, datefmt=None):
        base = super().formatTime(record, datefmt)  # 'YYYY-MM-DD HH:MM:SS,mmm'
        try:
            off = datetime.fromtimestamp(record.created).astimezone().utcoffset()
            mins = int(off.total_seconds() // 60) if off is not None else 0
            sign = "+" if mins >= 0 else "-"
            mins = abs(mins)
            return f"{base} {sign}{mins // 60:02d}:{mins % 60:02d}"
        except Exception:
            return base


# Setup logging
os.makedirs(os.path.join(agent_dir, config.LOG_DIR), exist_ok=True)
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[
        logging.FileHandler(
            os.path.join(agent_dir, config.LOG_DIR, "agent.log"),
            encoding="utf-8",
        ),
        logging.StreamHandler(),
    ],
)
for _h in logging.getLogger().handlers:
    _h.setFormatter(_OffsetFormatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s"))
logger = logging.getLogger("TimeTrackAgent")


class TimeTrackAgent:
    """Main agent orchestrator."""

    def __init__(self):
        self._supabase = SupabaseService()
        # Recover when the backend reports our session was closed server-side
        # while we still think we're tracking (see _on_session_lost).
        self._supabase.set_session_lost_callback(self._on_session_lost)
        self._session_manager = SessionManager(
            self._supabase,
            on_session_start=self._on_session_start,
            on_session_end=self._on_session_end,
            on_system_wake=self._on_system_wake,
            on_system_sleep=self._on_system_sleep,
        )
        self._activity_monitor = ActivityMonitor(
            on_idle=self._on_idle,
            on_active=self._on_active,
            on_evasion=self._on_evasion_suspected,
        )
        self._break_dialog = BreakReasonDialog()
        self._overtime_dialog = OvertimeExtensionDialog()
        self._warning_toast = WarningToast()
        self._tray_icon = TrayIcon()
        self._watchdog = Watchdog(os.path.abspath(__file__))
        self._screenshot_capture = ScreenshotCapture(
            self._supabase,
            self._session_manager,
            self._activity_monitor,
        )
        self._calendar_gate = CalendarGate()
        self._version_check = VersionCheck(config.AGENT_VERSION)
        self._update_dialog = UpdateRequiredDialog()
        # Server-queued commands (upload_logs, force_update). Reads
        # `pending_commands` from get_config and runs each on a worker
        # thread so the shift-state loop never blocks on an upload.
        self._command_handler = CommandHandler(
            self._supabase, agent_dir,
            force_update_callback=self._handle_force_update_command,
        )
        self._break_types = []
        self._heartbeat_thread = None
        self._state_thread = None
        self._running = False
        self._tracking = False  # gated by shift-state machine
        # Serializes _start_tracking/_stop_tracking. The _tracking flag alone
        # is NOT concurrency-safe: at boot the main-thread initial pass and
        # the shift-state loop thread can both enter _start_tracking and
        # double-punch (creating two active attendance rows) before either
        # sets the flag — the check-and-set straddled ~1.4s of network I/O.
        self._tracking_lock = threading.Lock()
        # Serializes the per-day injected-input warning counter (read-modify-
        # write of warning_state.json from the evasion callback thread).
        self._warning_lock = threading.Lock()
        # Guards _launch_updater from being called twice concurrently —
        # the normal blocking-modal flow (_update_modal_flow) and an
        # admin-triggered force_update command (_handle_force_update_command)
        # are on different threads and could otherwise both spawn an
        # updater subprocess against the same live install at once.
        self._update_launch_lock = threading.Lock()
        self._update_required = False  # set when local version < min_supported
        # True only while a prior update attempt for the current target is
        # 1-strike-suppressed (see _enforce_update_required). Deliberately
        # separate from _update_required: suppression must NOT pause
        # tracking/heartbeat (that's what _update_required gates), it only
        # needs to stop run()'s boot-time "clear stale update_state.json"
        # check from wiping out suppression memory that's still relevant.
        self._update_suppressed = False
        # Superadmin remote kill-switch. When True the agent is dormant: no
        # tracking/screenshots/activity, but it keeps polling get_config so it
        # auto-resumes when the superadmin re-enables. Driven by `agent_active`
        # in get_config. Distinct from _update_required (which blocks on a user
        # action) — disable resolves itself purely from server config.
        self._agent_disabled = False
        self._idle_handling = False

        # Overtime extension state — populated when the employee accepts an
        # "extend by X minutes" popup in IN_LATE_GRACE. The state loop
        # checks this on each tick to decide between IN_OVERTIME and
        # AFTER_SHIFT. Reset to None and 0 at shift_end transition.
        self._overtime_until: Optional[datetime] = None
        self._overtime_extensions_today: int = 0
        self._last_shift_state: Optional[ShiftState] = None

        # Overtime popup scheduling. The dialog must fire 5 min before
        # late_grace_end (or current overtime_until), so we use a one-shot
        # threading.Timer that's cancelled and rescheduled whenever the
        # tracked end-time changes. `_overtime_popup_open` prevents
        # double-spawning if the timer fires while a previous dialog is
        # still on screen.
        self._overtime_popup_timer: Optional[threading.Timer] = None
        self._overtime_popup_open: bool = False
        self._overtime_popup_armed_for: Optional[datetime] = None

        # Event used to wake the state loop early when something external
        # changes the relevant state (overtime granted, manual config
        # refresh, shutdown). Avoids polling for transition-driving signals.
        self._state_wake = threading.Event()

    def run(self):
        """Main entry point — start the agent."""
        logger.info("=" * 50)
        logger.info("TimeTrack Agent starting...")
        logger.info(f"Version: {config.AGENT_VERSION}")
        logger.info(f"Machine ID: {self._supabase.machine_id}")
        logger.info("=" * 50)

        # Apply tamper protections (skip in test mode)
        # Note: startup registration is handled by setup.bat (HKLM + scheduled task)
        # to avoid duplicate entries causing multiple agent instances
        if not config.TEST_MODE:
            hide_console_window()
            protect_process()
            # Self-heal the TimeTrackLiveView scheduled task (missing on
            # machines that got live-view support via auto-update — the
            # updater swaps the binary but never registers tasks). Daemon
            # thread: schtasks calls can block briefly and must never
            # delay agent boot.
            threading.Thread(target=_ensure_live_view_task, daemon=True).start()
            # Same self-heal for the app-usage tracker task. Separate daemon
            # thread so a slow schtasks call for one never delays the other
            # or agent boot. See app_usage_process.py / APP_USAGE_TRACKING_PLAN.md.
            threading.Thread(target=_ensure_app_usage_task, daemon=True).start()
            # And for the AI-usage tracker task. Same isolation rules: its own
            # process, its own mutex, its own queue. See ai_usage_process.py.
            threading.Thread(target=_ensure_ai_usage_task, daemon=True).start()
        else:
            logger.info("*** TEST MODE — skipping tamper protection & startup registration ***")
            logger.info(f"*** Idle timeout set to {config.IDLE_TIMEOUT_SECONDS}s for testing ***")

        # Start system tray
        self._tray_icon.start()

        # Load credentials (user_id + api_key)
        if not config.TEST_MODE:
            if not self._supabase.load_credentials():
                logger.error("No credentials found! Run install.py first.")
                self._tray_icon.update_status("No Credentials")
                while not self._supabase.load_credentials():
                    time.sleep(10)

        # Fetch break types and config from server
        self._break_types = self._supabase.get_break_types()
        if self._break_types:
            config.BREAK_REASONS = [bt["name"] for bt in self._break_types]
            # Always ensure "Other" is at the end
            if "Other" not in config.BREAK_REASONS:
                config.BREAK_REASONS.append("Other")
            logger.info(f"Break types loaded: {config.BREAK_REASONS}")

        server_config = self._supabase.get_config()
        self._apply_server_config(server_config)

        # If we booted and we're NOT in force-update mode (or 1-strike
        # suppressed — that state is still relevant even though it no
        # longer pauses tracking), any persisted backoff state from a
        # prior cycle is stale — clear it so the next required update
        # starts the backoff ladder fresh. This is the natural "we got
        # updated successfully" reset point. We also tell the server to
        # clear any update-failure flag (cosmetic for the admin dashboard
        # — the red icon goes away).
        if not self._update_required and not self._update_suppressed:
            had_state = bool(self._read_update_state())
            self._clear_update_state()
            if had_state:
                try:
                    self._supabase._call_api("clear_update_failure")
                except Exception as e:
                    logger.warning(f"Couldn't clear server-side update failure flag: {e}")

        # Close any orphan session from a prior unclean exit (sleep, crash,
        # hard power-off, killed mid-shutdown). Must run regardless of
        # whether we're about to punch in — with shift gates, we might
        # boot in BEFORE_SHIFT and not call start_session for hours, but
        # the orphan should still be cleaned up promptly so admin reports
        # are accurate. Server-side get_last_activity() stamps the
        # punch_out with the last evidence the user was active.
        # Safe to call unconditionally: a no-op if no active session exists.
        if not config.TEST_MODE:
            try:
                self._supabase.punch_out(reason="stale_session_cleanup")
            except Exception as e:
                logger.warning(f"Boot-time stale-session cleanup failed (non-fatal): {e}")

        self._running = True

        # Always-on infrastructure (runs regardless of working day)
        self._heartbeat_thread = threading.Thread(target=self._heartbeat_loop, daemon=True)
        self._heartbeat_thread.start()
        self._supabase.start_retry_processor()
        self._watchdog.start(target_pid=os.getpid())
        self._state_thread = threading.Thread(target=self._shift_state_loop, daemon=True)
        self._state_thread.start()

        # Initial state-machine pass — same logic as the loop body but with
        # retry_session=True so we keep trying to punch in if the network
        # is slow at PC boot. After this, the loop drives every transition.
        if self._update_required:
            logger.info("Update required — skipping tracker start until updated")
        elif self._agent_disabled:
            logger.info("Agent disabled by administrator — skipping tracker start until re-enabled")
        else:
            initial_state = self._calendar_gate.get_shift_state(
                overtime_until=self._overtime_until,
            )
            self._supabase.set_agent_state(initial_state.state.value)
            self._apply_shift_state(initial_state, retry_session=True)
            self._last_shift_state = initial_state.state

        # Main thread just stays alive
        try:
            while self._running:
                time.sleep(1)
        except (KeyboardInterrupt, SystemExit):
            logger.info("Agent shutting down...")
            self.shutdown()

    def shutdown(self):
        """Clean shutdown of all components."""
        self._running = False
        # Wake the state loop out of its Event.wait so it observes _running
        # and exits without us having to wait the full sleep interval.
        self._state_wake.set()
        self._cancel_overtime_popup()
        self._stop_tracking(reason="system_shutdown")
        self._session_manager.cleanup()
        self._watchdog.stop()
        self._tray_icon.stop()
        logger.info("Agent shutdown complete")

    def _apply_server_config(self, server_config: dict) -> None:
        """Push server settings into local config + calendar gate."""
        if not server_config:
            return
        if server_config.get("idle_threshold_seconds"):
            config.IDLE_TIMEOUT_SECONDS = int(server_config["idle_threshold_seconds"])
            logger.info(f"Idle timeout from server: {config.IDLE_TIMEOUT_SECONDS}s")
        if server_config.get("screenshot_interval_seconds"):
            config.SCREENSHOT_INTERVAL_SECONDS = int(server_config["screenshot_interval_seconds"])
            logger.info(f"Screenshot interval from server: {config.SCREENSHOT_INTERVAL_SECONDS}s")
        if "screenshots_enabled" in server_config:
            config.SCREENSHOTS_ENABLED = str(server_config["screenshots_enabled"]).lower() == "true"
            logger.info(f"Screenshots enabled (per-company): {config.SCREENSHOTS_ENABLED}")
        if "screenshot_random_enabled" in server_config:
            config.SCREENSHOT_RANDOM_ENABLED = str(server_config["screenshot_random_enabled"]).lower() == "true"
            logger.info(f"Screenshot random mode: {config.SCREENSHOT_RANDOM_ENABLED}")
        # Injected-input (mouse-jiggler) detection mode: off | shadow | enforce.
        # Unknown/missing value leaves the local default ("shadow") in place,
        # so an older backend simply runs observe-only.
        new_mode = str(server_config.get("injected_input_detection_mode") or "").lower()
        if new_mode in ("off", "shadow", "enforce") and new_mode != config.INJECTED_INPUT_DETECTION_MODE:
            logger.info(
                "Injected-input detection mode from server: %s -> %s",
                config.INJECTED_INPUT_DETECTION_MODE, new_mode,
            )
            config.INJECTED_INPUT_DETECTION_MODE = new_mode
        # Push calendar bits to the gate. Shift times drive anchor-day logic
        # for cross-midnight night shifts. Grace minutes drive the
        # time-of-day shift window. Older servers that don't return the
        # grace fields will pass None — the gate falls back to 0/0/60
        # (no time-of-day gate, behavior identical to pre-grace agents).
        self._calendar_gate.update(
            working_days=server_config.get("working_days", []),
            holidays=server_config.get("holidays", []),
            shift_start=server_config.get("shift_start_time"),
            shift_end=server_config.get("shift_end_time"),
            early_grace_minutes=server_config.get("shift_early_grace_minutes"),
            late_grace_minutes=server_config.get("shift_late_grace_minutes"),
            overtime_extension_minutes=server_config.get("shift_overtime_extension_minutes"),
        )
        # Wake the state loop so a mid-day grace change is applied
        # immediately, not on the next periodic tick.
        self._state_wake.set()

        # Version check — fed from the same payload so it costs zero new requests.
        self._version_check.update(
            latest=server_config.get("latest_agent_version"),
            min_supported=server_config.get("min_supported_agent_version"),
            download_url=server_config.get("agent_download_url"),
            download_size_bytes=server_config.get("agent_download_size_bytes"),
        )
        if self._version_check.is_force_update_required():
            self._enforce_update_required()

        # Superadmin remote kill-switch (get_config `agent_active`). When the
        # company is disabled the agent goes dormant; when re-enabled this
        # resolves on a later refresh (the config poll keeps running while
        # dormant). Missing field on older servers → defaults to active.
        active = str(server_config.get("agent_active", "true")).lower() != "false"
        if not active and not self._agent_disabled:
            self._enter_disabled(server_config.get("agent_disabled_reason"))
        elif active and self._agent_disabled:
            self._exit_disabled()

        # Pending server-queued commands (upload_logs, future ops). The
        # handler returns immediately; uploads run on a worker thread so
        # this config-refresh path never blocks. Empty list / missing
        # field is a no-op — older servers won't include it.
        pending = server_config.get("pending_commands") or []
        logger.info(f"pending_commands in config: {len(pending)}")
        if pending:
            self._command_handler.process(pending)

    def _enter_disabled(self, reason: "str | None" = None) -> None:
        """Enter dormant mode — superadmin remotely stopped this company's
        agents (e.g. trial ended). Stop all work-tracking but keep the heartbeat
        + config poll alive, so the agent stays visible as "installed, paused"
        and auto-resumes the moment it's re-enabled. Mirrors the
        _enforce_update_required stand-down, but resolves purely from server
        config (no user action required). Idempotent via the _agent_disabled
        guard at the call site."""
        self._agent_disabled = True
        logger.warning(
            f"Agent disabled by administrator (reason: {reason or 'n/a'}). "
            "Stopping tracking; staying installed and polling for re-enable."
        )
        self._stop_tracking(reason="agent_disabled")
        self._cancel_overtime_popup()
        try:
            self._supabase.set_agent_state("disabled")
        except Exception as e:
            logger.warning(f"Couldn't push disabled agent_state: {e}")
        self._tray_icon.update_status("Tracking paused")

    def _exit_disabled(self) -> None:
        """Leave dormant mode — superadmin re-enabled the company. Force a clean
        shift-state re-apply so tracking re-establishes on the next loop tick
        (reset _last_shift_state so the loop sees a transition)."""
        self._agent_disabled = False
        logger.info("Agent re-enabled by administrator. Resuming normal operation.")
        self._tray_icon.update_status("Running")
        self._last_shift_state = None
        self._state_wake.set()

    def _enforce_update_required(self) -> None:
        """Enter force-update mode: stop all tracking, show blocking modal,
        and (when the user clicks Update Now) hand off to the bundled updater.

        Idempotent — repeated calls are no-ops once the modal is already up.
        While the modal is genuinely up, the heartbeat loop, calendar loop,
        and trackers all stand down so we don't keep punching the server
        during the wait.

        1-strike suppression: if a previous update attempt for the current
        target already failed, do NOT re-show the modal — and, deliberately,
        do NOT pause tracking/heartbeat either (see the suppression branch
        below). The device is healthy on `local` (the updater already
        rolled back to it after the failed swap); refusing to collect data
        while waiting for an admin to republish would turn one failed
        update into an indefinite data blackout — for a device nobody can
        walk up to and fix, that's a far worse outcome than staying one
        version behind. Suppression flag is in update_state.json, written
        by the updater on failure paths.
        """
        if self._update_required:
            return

        local = self._version_check.local_version_str()
        # The version this device is being steered to = the company's
        # min_supported (the server serves the matching binary), NOT the
        # platform's latest. Keying suppression/display to latest caused
        # agents in companies pinned to an older stable to chase (and
        # loop on) releases their admin never applied.
        target = self._version_check.target_version_str()
        state = self._read_update_state()

        if (
            state.get("consecutive_failures", 0) > 0
            and state.get("last_attempted_version") == target
        ):
            # Previous attempt for THIS exact version failed. Don't pester
            # the user with a modal — and don't stop tracking/heartbeat
            # either. Those are gated on `_update_required`, which we
            # deliberately do NOT set here: the employee's data must keep
            # flowing on the current (known-working) version until the
            # admin republishes a different one. The dashboard's "Update
            # failed" badge (set independently via report_update_failure)
            # is how this surfaces to the admin, not a data blackout.
            if not self._update_suppressed:
                logger.warning(
                    f"Update modal suppressed — prior attempt to update v{local} → "
                    f"v{target} failed: {state.get('last_error', 'unknown')}. "
                    "Tracking continues on the current version; admin must "
                    "republish to retry."
                )
            self._update_suppressed = True
            return

        # If state references a DIFFERENT attempted_version, the target has
        # since changed (superadmin republished, or company admin applied a
        # different stable) — that "failure" is no longer relevant. Clear
        # local state + tell the server so the dashboard red icon goes away.
        if (
            state.get("consecutive_failures", 0) > 0
            and state.get("last_attempted_version") != target
        ):
            logger.info(
                f"Update target changed (last_attempted={state.get('last_attempted_version')} "
                f"→ current target={target}). Clearing prior failure state."
            )
            self._clear_update_state()
            try:
                self._supabase._call_api("clear_update_failure")
            except Exception as e:
                logger.warning(f"Couldn't clear update failure on server: {e}")

        self._update_suppressed = False
        self._update_required = True

        logger.warning(
            f"Update required: local={local}, target={target}. "
            "Stopping trackers and showing blocking modal."
        )

        # Stop work-tracking so we don't punch-in someone who hasn't updated.
        # Calendar loop and heartbeat loop both check `_update_required` and
        # skip their work when set.
        self._stop_tracking(reason="update_required")
        self._tray_icon.update_status("Update Required")

        # Spawn the blocking modal in its own thread; it's a subprocess so
        # this thread just blocks on the subprocess return code.
        threading.Thread(target=self._update_modal_flow, daemon=True).start()

    # Backoff ladder for re-showing the update modal after a dismissal or
    # update failure. Each consecutive miss pushes the next prompt out
    # further. Caps at 1 hour so a broken release doesn't loop the popup
    # every few seconds and burn down the device. Counter persists across
    # agent restarts (via update_state.json) so a watchdog respawn during
    # a failed update doesn't reset the user back to "modal every 10s".
    UPDATE_BACKOFF_SECONDS = (300, 900, 1800, 3600)  # 5m, 15m, 30m, 1h

    def _update_state_path(self) -> str:
        return os.path.join(agent_dir, "update_state.json")

    def _read_update_state(self) -> dict:
        try:
            with open(self._update_state_path(), "r", encoding="utf-8") as f:
                data = json.load(f)
                return data if isinstance(data, dict) else {}
        except (FileNotFoundError, json.JSONDecodeError, OSError):
            return {}

    def _write_update_state(self, state: dict) -> None:
        try:
            with open(self._update_state_path(), "w", encoding="utf-8") as f:
                json.dump(state, f)
        except OSError as e:
            logger.warning(f"Couldn't persist update state: {e}")

    def _clear_update_state(self) -> None:
        try:
            os.remove(self._update_state_path())
        except FileNotFoundError:
            pass
        except OSError as e:
            logger.warning(f"Couldn't clear update state: {e}")

    def _update_modal_flow(self) -> None:
        """Runs in a daemon thread. Shows the modal, triggers the updater,
        and on dismissal/failure backs off so we don't loop popups."""
        download_url = self._version_check.download_url()
        local = self._version_check.local_version_str()
        # Show + stamp the version we're actually installing (the company's
        # min_supported target), not the platform's latest.
        target = self._version_check.target_version_str()

        result = self._update_dialog.show(
            local_version=local,
            latest_version=target,
            download_url=download_url,
        )

        if result == "update" and download_url:
            # Guard against a concurrent force_update command (admin's
            # manual trigger) launching the updater at the same time —
            # both paths call _launch_updater, which must never run twice
            # against the same live install simultaneously.
            if not self._update_launch_lock.acquire(blocking=False):
                logger.warning(
                    "Update already launching via another path (force_update "
                    "command?) — skipping duplicate handoff from the modal"
                )
            else:
                try:
                    # Stamp the attempt BEFORE we hand off. If the updater
                    # fails for any reason — wrong file, network drop, crash
                    # mid-swap — the next agent boot reads this and knows
                    # the modal already had its one shot at this version.
                    # Admin republishes a different version to reset (or
                    # fixes the file at the URL and bumps the version).
                    attempt_state = self._read_update_state()
                    attempt_state["last_attempted_version"] = target
                    attempt_state["last_attempted_at"] = datetime.now().isoformat()
                    self._write_update_state(attempt_state)

                    self._launch_updater(download_url)
                finally:
                    self._update_launch_lock.release()
            # If _launch_updater succeeds it spawns a copy of ourselves
            # in --mode=updater and we exit. If we're still alive after
            # 5 s the handoff didn't take — fall through to the backoff
            # branch so we don't pop the modal again in 10 s.
            time.sleep(5)
            if not self._running:
                return

        # Dismissed, missing URL, or updater failed to take over.
        # Compute the next backoff using a persisted counter so a fresh
        # boot (via watchdog respawn) keeps the prompt cadence sane.
        state = self._read_update_state()
        count = int(state.get("dismiss_count", 0)) + 1
        idx = min(count - 1, len(self.UPDATE_BACKOFF_SECONDS) - 1)
        delay = self.UPDATE_BACKOFF_SECONDS[idx]
        state["dismiss_count"] = count
        state["last_dismissed_at"] = datetime.now().isoformat()
        state["delay_seconds"] = delay
        self._write_update_state(state)

        outcome = (
            "remind-me-later"
            if result == "remind"
            else "dismissed/failed"
        )
        logger.warning(
            f"Update modal {outcome} (count={count}); "
            f"re-showing in {delay}s ({delay // 60}m)"
        )

        # Sleep in 5 s slices so a shutdown request gets noticed quickly.
        slept = 0
        while slept < delay and self._running:
            time.sleep(5)
            slept += 5
        if not self._running:
            return

        self._update_required = False
        if self._version_check.is_force_update_required():
            self._enforce_update_required()

    def _handle_force_update_command(self) -> dict:
        """Admin-triggered forced update (the "Force update" button on
        AgentManagement, wired through the `force_update` agent_command —
        see CommandHandler). Unlike the normal flow, this shows no modal
        and bypasses _enforce_update_required's 1-strike suppression and
        the dismiss-count backoff entirely: the admin already decided this
        should happen now, for a device that's stuck (failed/suppressed
        auto-update, or just hasn't checked in with an update yet).

        Only reachable if the agent process is actually running and polling
        get_config — a fully offline device has no live process to receive
        this command, and still needs a manual reinstall on the machine.

        Returns a dict that becomes the command's `result`, shown on the
        admin dashboard.
        """
        if not self._version_check.is_force_update_required():
            return {"launched": False, "detail": "already on target version, no update needed"}

        download_url = self._version_check.download_url()
        if not download_url:
            return {"launched": False, "detail": "no download URL available from server"}

        target = self._version_check.target_version_str()

        if not self._update_launch_lock.acquire(blocking=False):
            return {"launched": False, "detail": "an update is already in progress on this device"}
        try:
            # Clear 1-strike suppression + dismiss-count backoff so this
            # forced attempt isn't immediately re-suppressed by state left
            # over from a prior failure or dismissal.
            self._clear_update_state()
            self._update_suppressed = False
            try:
                self._supabase._call_api("clear_update_failure")
            except Exception as e:
                logger.warning(f"Couldn't clear server-side update failure flag: {e}")

            self._update_required = True
            self._stop_tracking(reason="update_required")
            self._tray_icon.update_status("Update Required")

            # Stamp the attempt BEFORE handoff, same as the normal modal
            # flow — if the updater fails, the next boot's suppression
            # check has an honest record of what was tried.
            state = self._read_update_state()
            state["last_attempted_version"] = target
            state["last_attempted_at"] = datetime.now().isoformat()
            self._write_update_state(state)

            launched = self._launch_updater(download_url)
        finally:
            self._update_launch_lock.release()

        if launched:
            return {"launched": True, "detail": f"forced update to v{target} launched"}
        return {
            "launched": False,
            "detail": (
                "updater handoff failed to start on this device — the agent "
                "keeps running on the current version and will retry on the "
                "next update check"
            ),
        }

    def _launch_updater(self, download_url: str) -> bool:
        """Spawn ourselves in --mode=updater from a temp copy and exit so the
        original .exe can be replaced.

        v1.0.8+ ships a single multi-mode binary, so there's no separate
        TimeTrackUpdater.exe. Windows won't let us overwrite a running .exe,
        so we copy TimeTrackAgent.exe to %TEMP% and run THAT in updater mode —
        the live install-dir copy is then free to be swapped.

        Returns True only if the updater subprocess actually got spawned —
        in which case this process exits right after so the swap can happen.
        Returns False on ANY handoff failure (staging the temp copy, or the
        spawn itself being rejected — e.g. a policy that blocks execution
        from %TEMP%, distinct from Application Control on the install
        directory). A failed handoff must never kill a perfectly healthy,
        currently-working agent: that would trade a recoverable "couldn't
        update yet" into an unrecoverable "stopped collecting data," which
        for an unreachable device is much worse. False leaves this process
        running exactly as before; callers already have a retry/backoff
        path for that case."""
        try:
            if getattr(sys, "frozen", False):
                import shutil as _shutil
                import tempfile as _tempfile
                base_dir = os.path.dirname(sys.executable)
                target_path = sys.executable

                temp_dir = _tempfile.gettempdir()
                updater_path = os.path.join(
                    temp_dir, f"TimeTrackUpdater_{os.getpid()}.exe"
                )
                # Best-effort: if a stale copy exists from a prior failed
                # update, overwrite it. Failures here are non-fatal — we'll
                # surface them via the Popen below if the file isn't usable.
                try:
                    _shutil.copy2(sys.executable, updater_path)
                except Exception as copy_err:
                    logger.error(f"Failed to stage updater in temp: {copy_err}")
                    return False

                args = [
                    updater_path, "--mode=updater",
                    "--download-url", download_url,
                    "--target", target_path,
                    "--install-dir", base_dir,
                    "--pid", str(os.getpid()),
                ]
                expected_size = self._version_check.download_size_bytes()
                if expected_size:
                    args.extend(["--expected-size", str(expected_size)])
                # Stamp the per-company target version (what we're actually
                # installing), keeping updater-written failure state in sync
                # with _enforce_update_required's suppression key.
                target_str = self._version_check.target_version_str()
                if target_str and target_str != "unknown":
                    args.extend(["--attempted-version", target_str])
            else:
                # Dev mode: best-effort, not the intended runtime path
                base_dir = os.path.dirname(os.path.abspath(__file__))
                updater_path = os.path.join(base_dir, "updater.py")
                target_path = os.path.join(base_dir, "main.py")
                args = [
                    updater_path,
                    "--download-url", download_url,
                    "--target", target_path,
                    "--install-dir", base_dir,
                    "--pid", str(os.getpid()),
                ]
                expected_size = self._version_check.download_size_bytes()
                if expected_size:
                    args.extend(["--expected-size", str(expected_size)])
                target_str = self._version_check.target_version_str()
                if target_str and target_str != "unknown":
                    args.extend(["--attempted-version", target_str])

            startupinfo = None
            if sys.platform == "win32":
                startupinfo = subprocess.STARTUPINFO()
                startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                startupinfo.wShowWindow = 0

            # Claim the update window BEFORE spawning the updater. The updater
            # is a --onefile PyInstaller exe and takes a few seconds to
            # bootstrap before it can call its own _create_lock; the watchdog
            # scheduled task fires every minute and would otherwise win that
            # race and pop a duplicate Update modal on top of the live update.
            _write_update_lock()

            # Detach: the updater must outlive this process
            try:
                subprocess.Popen(
                    args,
                    startupinfo=startupinfo,
                    close_fds=True,
                    creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                                  | getattr(subprocess, "DETACHED_PROCESS", 0),
                )
            except Exception as e:
                # Nothing is running to honor the lock we just wrote — drop
                # it immediately rather than leaving a still-fresh lock that
                # could make an unrelated crash+respawn in the next 15 min
                # silently stand down for no reason (see _remove_update_lock).
                logger.error(f"Failed to launch updater: {e}", exc_info=True)
                _remove_update_lock()
                return False

            logger.info("Updater spawned; agent exiting so it can replace binary")
        except Exception as e:
            # Anything else that went wrong building the handoff (args,
            # version_check calls, etc.) — same rule: don't exit.
            logger.error(f"Failed to launch updater: {e}", exc_info=True)
            return False

        # Exit cleanly so the updater can replace our binary. Watchdog will
        # NOT auto-restart us because the updater starts the new exe directly.
        self._running = False
        return True

    def _start_tracking(self, retry_session: bool = False) -> None:
        """Start the work-tracking subsystems. Idempotent.

        retry_session: if True (only at agent boot), loop until session
        starts — handles "agent starts before network is up" at PC boot.
        Mid-run transitions call with False and rely on the hourly
        calendar check to retry on transient failures.
        """
        # Claim the tracking slot atomically BEFORE the blocking session
        # start, so a concurrent caller (boot initial-pass vs. shift-state
        # loop) bails here instead of double-punching. Release the lock
        # before the slow network call; roll the claim back on failure.
        with self._tracking_lock:
            if self._tracking:
                return
            self._tracking = True

        started = False
        try:
            if retry_session:
                retry_count = 0
                while not self._session_manager.start_session():
                    if not self._running:
                        return
                    retry_count += 1
                    wait = min(30 * retry_count, 300)
                    logger.warning(f"Session start failed, retrying in {wait}s (attempt {retry_count})")
                    self._tray_icon.update_status("Disconnected")
                    time.sleep(wait)
            else:
                if not self._session_manager.start_session():
                    logger.warning("Session start failed; will retry on next calendar check")
                    self._tray_icon.update_status("Disconnected")
                    return

            self._activity_monitor.start()
            if config.SCREENSHOTS_ENABLED:
                self._screenshot_capture.start()
            else:
                logger.info("Screenshot capture disabled by company feature flag")
            self._tray_icon.update_status("Running")
            started = True
            logger.info("Tracking started")
        finally:
            # If we claimed the slot but never actually started (network
            # failure, shutdown mid-retry), release it so a later attempt
            # can try again.
            if not started:
                with self._tracking_lock:
                    self._tracking = False

    def _stop_tracking(self, reason: str) -> None:
        """Stop the work-tracking subsystems. Idempotent + concurrency-safe."""
        # Claim the stop atomically (mirrors _start_tracking) so concurrent
        # stop/start callers can't interleave on the _tracking flag.
        with self._tracking_lock:
            if not self._tracking:
                return
            self._tracking = False
        self._screenshot_capture.stop()
        self._activity_monitor.stop()
        self._session_manager.end_session(reason=reason)
        logger.info(f"Tracking stopped: {reason}")

    def _shift_state_loop(self) -> None:
        """Drive the shift-state machine.

        Sleeps precisely until the next transition (e.g., shift_start -
        early_grace, shift_end, late_grace_end) rather than polling on a
        fixed schedule. Falls back to a periodic refresh ceiling so admin
        config changes (grace, shift times, holidays) plus admin-queued
        commands (upload_logs etc.) propagate within that window.

        Lowered from 300s → 60s in v1.2.4 to make the fetch-logs feature
        responsive (worst case ~1 min instead of ~5). Roughly 5× more
        get_config requests; cheap at the per-agent level (single GET)
        and well within Supabase's RPS limits at projected scale.
        """
        CONFIG_REFRESH_SECONDS = 60  # 1 min ceiling — drives both config + command pickup latency
        last_config_refresh = time.monotonic()

        # Top-level guard. Any unhandled exception inside the loop body
        # used to kill this thread silently — the agent would keep its
        # screenshot/heartbeat threads alive but stop polling get_config,
        # which means it'd never see new admin-published versions or
        # config changes. A single bad config refresh (e.g. an unexpected
        # server response, a JSON parse error, a missing dict key in new
        # code) was a one-shot kill. Catch everything here, log with
        # traceback, wait briefly, and resume. We sacrifice one iteration's
        # work in exchange for self-healing against any future regression.
        while self._running:
            try:
                # Pick the next wake-up: soonest of (state transition,
                # config refresh ceiling). Clamped to >=1s so we never
                # tight-loop on a bad transition time. The state_wake
                # event lets external triggers (overtime grant, config
                # push) jump us early without polling.
                try:
                    state_result = self._calendar_gate.get_shift_state(
                        overtime_until=self._overtime_until,
                    )
                except Exception as e:
                    logger.error(f"get_shift_state failed: {e}; retrying in 60s")
                    self._state_wake.wait(60)
                    self._state_wake.clear()
                    continue

                now = datetime.now()
                seconds_until_transition = (
                    (state_result.next_transition_at - now).total_seconds()
                    if state_result.next_transition_at
                    else CONFIG_REFRESH_SECONDS
                )
                seconds_until_config_refresh = max(
                    0,
                    CONFIG_REFRESH_SECONDS - (time.monotonic() - last_config_refresh),
                )
                sleep_for = max(
                    1.0,
                    min(
                        float(CONFIG_REFRESH_SECONDS),
                        float(seconds_until_transition),
                        float(seconds_until_config_refresh),
                    ),
                )

                # threading.Event.wait returns True if set, False on timeout.
                self._state_wake.wait(timeout=sleep_for)
                self._state_wake.clear()
                if not self._running:
                    return

                # Refresh server config if the periodic boundary passed.
                # Wrapped explicitly so we know whether the refresh itself
                # or downstream apply was the failure point.
                if (time.monotonic() - last_config_refresh) >= CONFIG_REFRESH_SECONDS:
                    try:
                        server_config = self._supabase.get_config()
                        if server_config:
                            self._apply_server_config(server_config)
                    except Exception:
                        logger.exception("Config refresh failed; loop continues")
                    last_config_refresh = time.monotonic()

                # Force-update mode pauses transitions — _apply_server_config
                # above may have triggered _enforce_update_required, and we
                # don't want to start tracking until the user updates.
                if self._update_required:
                    continue

                # Superadmin kill-switch — stay dormant. The config refresh
                # above still runs each tick, so we resume automatically when
                # the company is re-enabled (_apply_server_config clears this).
                if self._agent_disabled:
                    continue

                # Recompute state now that config may have changed, then apply.
                state_result = self._calendar_gate.get_shift_state(
                    overtime_until=self._overtime_until,
                )
                self._supabase.set_agent_state(state_result.state.value)
                if state_result.state != self._last_shift_state:
                    logger.info(
                        f"Shift state: {self._last_shift_state} → "
                        f"{state_result.state} ({state_result.reason})"
                    )
                    # Day rolled — reset per-day overtime accounting.
                    if (
                        self._last_shift_state in (ShiftState.AFTER_SHIFT, ShiftState.OFF_DAY)
                        and state_result.state == ShiftState.BEFORE_SHIFT
                    ):
                        self._overtime_extensions_today = 0
                    self._apply_shift_state(state_result, retry_session=False)
                    self._last_shift_state = state_result.state
                elif state_result.should_track and not self._tracking:
                    # Self-heal: we *should* be tracking but aren't, and the
                    # shift state hasn't changed — so the transition branch
                    # above will never re-fire to retry. This is the post-wake
                    # failure mode: the system resumes from sleep before the
                    # network is back, _on_system_wake kicks the loop, the
                    # immediate start_session() fails (get_config/check_status
                    # hit getaddrinfo), _start_tracking rolls _tracking back to
                    # False — but _last_shift_state was already set to IN_SHIFT.
                    # Without this branch the agent stays a zombie for the rest
                    # of the shift (no session, no screenshots, idle_start 400s,
                    # breaks misattaching to the pre-sleep session). Retry every
                    # tick (≤60s) so tracking re-establishes once the network
                    # comes back. _start_tracking is idempotent and rolls its
                    # own claim back on failure, so a repeated retry is safe.
                    logger.info(
                        "Tracking expected for current shift state but inactive "
                        "(likely a failed post-wake re-punch); retrying session start"
                    )
                    self._apply_shift_state(state_result, retry_session=False)
            except Exception:
                # Last-resort catch. Don't let the state loop die — log
                # the full traceback so we can see what hit, sleep
                # briefly to avoid hot-loop on a persistent problem, and
                # try again. If you see this in production logs, the
                # specific failure should be diagnosed and fixed at its
                # source — this guard exists for safety, not as the
                # primary error-handling mechanism.
                logger.exception("Shift-state loop iteration crashed; retrying in 60s")
                self._state_wake.wait(60)
                self._state_wake.clear()

    def _apply_shift_state(self, result, retry_session: bool) -> None:
        """Drive side effects for a given shift state.

        Idempotent — calling repeatedly with the same state is a no-op (the
        _tracking guard inside _start_tracking / _stop_tracking handles
        that). Splitting this out from the loop body lets `run()` reuse it
        for the initial boot pass with retry_session=True.
        """
        state = result.state

        if result.should_track:
            if not self._tracking:
                self._start_tracking(retry_session=retry_session)
            # Overtime "shift ending — extend?" popup + tray text.
            # _start_tracking already sets "Running"; we override tray only
            # for the non-default tracking states.
            if state == ShiftState.IN_SHIFT:
                # Arm the popup to fire ~5 min before the *scheduled shift
                # end* (next_transition_at == shift_end while IN_SHIFT), so
                # employees opt into overtime as the shift ends — before the
                # silent late-grace buffer runs. Idempotent: re-arming for
                # the same shift_end is a no-op, so this doesn't churn the
                # timer on every transition/wake.
                self._arm_overtime_popup(result.next_transition_at)
            elif state == ShiftState.IN_LATE_GRACE:
                # Grace is the automatic safety net. We already prompted
                # before shift end, so do NOT re-prompt here — just reflect
                # the state. (If the employee accepted overtime, the state is
                # IN_OVERTIME, handled below, not here.)
                self._tray_icon.update_status(result.reason or "Late grace")
            elif state == ShiftState.IN_OVERTIME:
                self._tray_icon.update_status(result.reason or "Overtime")
                self._arm_overtime_popup(result.next_transition_at)
            return

        # Not should_track → make sure we're stopped + show appropriate tray.
        self._cancel_overtime_popup()
        if self._tracking:
            # Pick the punch_out reason for accurate admin-side attribution.
            if self._last_shift_state == ShiftState.IN_OVERTIME:
                reason = "overtime_expired"
            elif state == ShiftState.OFF_DAY:
                # Crossed into a non-working anchor day mid-session
                # (e.g., late-grace expired into Saturday).
                reason = "shift_end_auto"
            else:
                reason = "shift_end_auto"
            self._stop_tracking(reason=reason)
            # Overtime is single-use per shift; clear once we've punched out.
            self._overtime_until = None

        if state == ShiftState.OFF_DAY:
            self._tray_icon.update_status(f"Off — {result.reason or 'Off day'}")
        elif state == ShiftState.BEFORE_SHIFT:
            self._tray_icon.update_status(result.reason or "Shift not started")
        elif state == ShiftState.AFTER_SHIFT:
            self._tray_icon.update_status("Shift ended")
        else:
            # Defensive — should never hit, but covers UNKNOWN.
            self._tray_icon.update_status(result.reason or "Idle")

    # ── Overtime popup scheduling ──────────────────────────────────────────

    def _arm_overtime_popup(self, end_at: Optional[datetime]) -> None:
        """Schedule the overtime dialog to fire 5 min before `end_at`.

        Idempotent: if the same end_at is already armed, this is a no-op.
        If end_at changed (e.g., chained extension), cancels the prior
        timer and schedules a fresh one.
        """
        if end_at is None:
            return
        if self._overtime_popup_armed_for == end_at:
            return  # already scheduled for this exact deadline

        self._cancel_overtime_popup_timer()
        self._overtime_popup_armed_for = end_at

        # 5-min warning. If we're already within 5 min of end_at (entered
        # the state late), fire immediately.
        warn_at = end_at - timedelta(minutes=5)
        delay = max(0.0, (warn_at - datetime.now()).total_seconds())
        timer = threading.Timer(delay, self._fire_overtime_popup, args=(end_at,))
        timer.daemon = True
        timer.start()
        self._overtime_popup_timer = timer
        logger.info(
            f"Overtime popup armed to fire in {int(delay)}s "
            f"(end_at={end_at.isoformat()})"
        )

    def _cancel_overtime_popup(self) -> None:
        """Cancel any pending overtime popup timer and clear armed-for state."""
        self._cancel_overtime_popup_timer()
        self._overtime_popup_armed_for = None

    def _cancel_overtime_popup_timer(self) -> None:
        if self._overtime_popup_timer:
            try:
                self._overtime_popup_timer.cancel()
            except Exception:
                pass
            self._overtime_popup_timer = None

    def _fire_overtime_popup(self, end_at: datetime) -> None:
        """Timer callback — spawn the overtime dialog in its own thread so
        the timer thread doesn't block waiting on the subprocess.

        end_at is captured so the popup's `shift_end_label` reflects the
        deadline the timer was armed for, even if state shifted underneath.
        """
        if self._overtime_popup_open:
            logger.info("Overtime popup already open; skipping duplicate fire")
            return
        if not self._tracking:
            # State machine already stopped tracking (e.g., user clicked
            # Punch out now via tray); no reason to prompt for overtime.
            return
        self._overtime_popup_open = True
        threading.Thread(
            target=self._run_overtime_popup,
            args=(end_at,),
            daemon=True,
        ).start()

    def _run_overtime_popup(self, end_at: datetime) -> None:
        """Run on a worker thread: spawn the dialog subprocess, then act
        on the result. Touching shared state is safe because the loop and
        we only mutate _overtime_until + _state_wake, both designed for
        cross-thread use."""
        try:
            ext_minutes = self._calendar_gate.overtime_extension_minutes()
            label = end_at.strftime("%I:%M %p").lstrip("0")
            result = self._overtime_dialog.show(
                shift_end_label=label,
                extension_minutes=ext_minutes,
            )
            if result == "extend":
                granted = self.grant_overtime_extension()
                if not granted:
                    logger.info("Extension rejected (cap reached) — punching out")
                    self._stop_tracking(reason="overtime_expired")
                    self._overtime_until = None
                    self._state_wake.set()
            elif result == "punchout":
                logger.info("User clicked Punch out now")
                self._stop_tracking(reason="user_logout")
                self._overtime_until = None
                self._state_wake.set()
            else:
                # Timeout / user closed window — let the state loop
                # transition to AFTER_SHIFT naturally and punch out with
                # reason='shift_end_auto' (or 'overtime_expired' if we
                # were in IN_OVERTIME).
                logger.info("Overtime popup dismissed without action")
        finally:
            self._overtime_popup_open = False

    def grant_overtime_extension(self) -> bool:
        """Called by the overtime popup when the employee clicks Extend.

        Each extension adds `overtime_extension_minutes` (configurable per
        company, default 60). Capped at 4 extensions per day to prevent
        runaway sessions on a forgotten laptop.

        The extension stacks on top of the *latest* of: now, the natural
        tracking end (shift_end + late_grace), or an existing overtime
        boundary. The grace-end term matters because the popup now fires ~5
        min before shift end — extending from `now` then would land inside
        the silent grace window and be a no-op.

        Returns True on success, False if the cap is reached.
        """
        if self._overtime_extensions_today >= 4:
            logger.warning("Overtime extension cap reached for today (4 extensions)")
            return False

        ext_minutes = self._calendar_gate.overtime_extension_minutes()
        now = datetime.now()
        base = now
        # Don't let an extension be swallowed by the automatic late-grace
        # buffer: extend from the grace end if it's still ahead of us.
        grace_end = self._calendar_gate.natural_tracking_end(now)
        if grace_end and grace_end > base:
            base = grace_end
        # Chained extensions push out from the existing overtime boundary.
        if self._overtime_until and self._overtime_until > base:
            base = self._overtime_until
        new_until = base + timedelta(minutes=ext_minutes)
        self._overtime_until = new_until
        self._overtime_extensions_today += 1
        logger.info(
            f"Overtime granted: ends {new_until.isoformat()} "
            f"({self._overtime_extensions_today}/4 today)"
        )
        # Wake the state loop so the transition takes effect immediately.
        self._state_wake.set()
        return True

    def _on_session_start(self):
        logger.info("Session started callback")
        self._tray_icon.update_status("Running")

    def _on_session_end(self):
        logger.info("Session ended callback")
        self._tray_icon.update_status("Disconnected")

    def _on_system_sleep(self):
        """Called from session_manager's power hook when Windows is about to
        suspend (sleep / lid close / low battery). Stop tracking cleanly —
        punch out for sleep, stop the monitors, and clear self._tracking — so
        the wake path can re-punch-in. Going through _stop_tracking (instead of
        session_manager.end_session directly) is what keeps self._tracking in
        sync; otherwise the agent believes it's still tracking after sleep and
        never resumes the session for the rest of the shift.
        """
        logger.info("System sleep — stopping tracking")
        self._stop_tracking(reason="system_sleep")

    def _on_system_wake(self):
        """Called from session_manager's hidden window when Windows reports
        a resume from sleep. Sleep punched us out, so force the shift-state
        loop to re-apply even though the cached state is unchanged — reset
        _last_shift_state so the loop sees a transition and calls
        _start_tracking. Without this it sees IN_SHIFT == IN_SHIFT, skips
        _apply_shift_state, and never re-punches-in for the rest of the shift.
        """
        logger.info("System wake — re-evaluating shift state (forcing re-apply)")
        self._last_shift_state = None
        self._state_wake.set()

    def _on_session_lost(self) -> None:
        """Invoked from a worker thread (screenshot/idle) when the backend
        reports no active attendance session for an action that needs one —
        i.e. our session was closed server-side while we still believe we're
        tracking. This happens on a flaky-network machine when a slow or
        timed-out punch_out lands server-side AFTER the next punch_in (a
        rapid sleep/wake burst), closing the freshly-created session. The
        agent keeps `_tracking=True` and every later screenshot/idle_start
        400s for the rest of the shift.

        Recovery funnels through the SAME path as a failed start: clear
        `_tracking` and wake the shift-state loop, whose reconcile branch
        re-establishes the session on its next tick. The reconcile is guarded
        by `should_track`, so this never punches in outside the shift window.
        Monitors are left running; `_start_tracking` restarts them
        idempotently. Cheap + thread-safe (no network here) as required by
        the callback contract.
        """
        with self._tracking_lock:
            if not self._tracking:
                return  # already stopped/recovering — nothing to do
            self._tracking = False
        logger.warning(
            "Backend reports no active attendance session while tracking "
            "(session closed server-side) — flagging for re-punch on next tick"
        )
        self._state_wake.set()

    def _on_idle(self, os_idle_seconds: float = 0.0):
        """Called from background thread when user goes idle.
        Shows break dialog as a subprocess (safe from any thread).
        Session stays active — no punch_out/punch_in, just log the break.

        os_idle_seconds: how long the user has actually been idle at the
        moment detection fired. Forwarded to log_idle_start so the
        recorded break duration reflects the real idle window, not just
        the dialog-open window.
        """
        if self._idle_handling:
            return
        self._idle_handling = True

        logger.info("User went idle — showing break reason dialog")
        self._tray_icon.update_status("Idle")

        # Stop activity monitor to prevent further callbacks
        self._activity_monitor.stop()

        # Log idle start (session stays active — no punch_out)
        self._supabase.log_idle_start(os_idle_seconds=os_idle_seconds)

        # Show dialog (runs as separate process — no threading issues)
        def _handle_break_reason(reason: str):
            logger.info(f"Break reason: {reason}")
            self._supabase.log_idle_end(break_reason=reason)
            self._tray_icon.update_status("Running")
            self._activity_monitor.start()
            self._idle_handling = False

        result = self._break_dialog.show(callback=_handle_break_reason)
        if not result:
            # Dialog failed or was closed — resume anyway
            logger.warning("No break reason selected — resuming with 'Unknown'")
            self._supabase.log_idle_end(break_reason="Unknown")
            self._tray_icon.update_status("Running")
            self._activity_monitor.start()
            self._idle_handling = False

    def _on_active(self):
        """No-op — popup is shown on idle, not on return."""
        pass

    def _warning_state_path(self) -> str:
        return os.path.join(agent_dir, "warning_state.json")

    def _claim_injected_warning_slot(self) -> "int | None":
        """Atomically reserve the next per-day warning slot for the deterrent
        popup. Returns the 1-based warning number to show (1..MAX), or None if
        today's cap is already used up (so the toast stays quiet — "3 warnings
        are enough"). The counter resets when the calendar day changes.

        Best-effort: an unreadable/corrupt state file is treated as a fresh
        day. Failure to persist still lets the current warning fire."""
        max_per_day = getattr(config, "INJECTED_INPUT_WARN_MAX_PER_DAY", 3)
        today = datetime.now().strftime("%Y-%m-%d")
        with self._warning_lock:
            state = {}
            try:
                with open(self._warning_state_path(), "r", encoding="utf-8") as f:
                    state = json.load(f)
            except Exception:
                state = {}
            count = int(state.get("count", 0)) if state.get("date") == today else 0
            if count >= max_per_day:
                return None
            count += 1
            try:
                with open(self._warning_state_path(), "w", encoding="utf-8") as f:
                    json.dump({"date": today, "count": count}, f)
            except Exception:
                pass  # persistence is best-effort; still show this warning
            return count

    def _on_evasion_suspected(self, real_idle_seconds: float = 0.0):
        """Background report: a mouse-jiggler / activity-simulator script kept
        the session 'active' with synthetic input. Flags the day's attendance
        record so it surfaces as a badge on the Activity Logs row, AND shows a
        deterrent "we noticed" toast on the employee's PC (capped per day).
        Best-effort — runs on its own thread (from the activity monitor) and
        never blocks or stops tracking, in shadow or enforce mode.
        """
        try:
            self._supabase.flag_injected_input(real_idle_seconds)
        except Exception:
            logger.debug("flag_injected_input failed (non-fatal)", exc_info=True)

        # Deterrent popup — pure nudge, never blocks. The admin badge above is
        # recorded every episode regardless; this just caps the visible noise.
        try:
            if getattr(config, "INJECTED_INPUT_WARN_USER", True):
                warning_number = self._claim_injected_warning_slot()
                if warning_number is not None:
                    self._warning_toast.show(
                        warning_number=warning_number,
                        max_warnings=getattr(config, "INJECTED_INPUT_WARN_MAX_PER_DAY", 3),
                        ttl_seconds=getattr(config, "INJECTED_INPUT_WARN_TTL_SECONDS", 10),
                    )
        except Exception:
            logger.debug("warning toast failed (non-fatal)", exc_info=True)

    def _heartbeat_loop(self):
        """Always-on heartbeat — fires every HEARTBEAT_INTERVAL_SECONDS
        regardless of tracking state. The agent_state field on each beat
        lets admins distinguish "dormant pre-shift" from "agent crashed".

        Suppressed only while a force-update modal is open; during that
        window the agent is functionally offline and pinging would just
        keep employees marked as online without them being able to work.
        """
        while self._running:
            time.sleep(config.HEARTBEAT_INTERVAL_SECONDS)
            if self._update_required:
                continue
            self._supabase.send_heartbeat()


def _extract_mode_arg(argv) -> "str | None":
    """Pop `--mode=X` (or `--mode X`) out of argv and return X.

    A single TimeTrackAgent.exe serves as the agent, the break-reason
    dialog, the update-required dialog, AND the updater — picked by
    `--mode`. This collapses 4 PyInstaller binaries (~51 MB) into one
    (~22 MB) since they no longer each carry their own copy of Python +
    tkinter. argv is mutated so the delegated main() sees only its own
    arguments."""
    for i, arg in enumerate(argv):
        if arg.startswith("--mode="):
            mode = arg.split("=", 1)[1]
            argv.pop(i)
            return mode
        if arg == "--mode" and i + 1 < len(argv):
            mode = argv[i + 1]
            argv.pop(i + 1)
            argv.pop(i)
            return mode
    return None


def _cleanup_stale_v107_binaries() -> None:
    """v1.0.8 replaces 4 separate exes with one self-dispatching exe.
    Delete the now-unused BreakDialog/UpdateDialog/TimeTrackUpdater
    binaries left behind by a v1.0.7 install. Best-effort — failures
    are harmless (the files just sit there as dead weight)."""
    if not getattr(sys, "frozen", False):
        return
    install_dir = os.path.dirname(sys.executable)
    for name in ("BreakDialog.exe", "UpdateDialog.exe", "TimeTrackUpdater.exe"):
        try:
            os.remove(os.path.join(install_dir, name))
        except (FileNotFoundError, PermissionError, OSError):
            pass


def main():
    # ── Multi-mode dispatch ─────────────────────────────────────────
    # MUST run before _ensure_single_instance: the dialog modes are
    # spawned by the running agent and would otherwise be blocked by
    # the agent's own mutex.
    mode = _extract_mode_arg(sys.argv)
    if mode == "break-dialog":
        from ui import break_dialog_process
        break_dialog_process.main()
        return
    if mode == "update-dialog":
        from ui import update_dialog_process
        update_dialog_process.main()
        return
    if mode == "overtime-dialog":
        from ui import overtime_dialog_process
        overtime_dialog_process.main()
        return
    if mode == "warning-toast":
        from ui import warning_toast_process
        warning_toast_process.main()
        return
    if mode == "live-view":
        # Completely separate process from here on — its own mutex, its own
        # poll loop, no shared state with TimeTrackAgent. See
        # live_view_process.py's module docstring and LIVE_SCREEN_VIEW_PLAN.md.
        import live_view_process
        live_view_process.main()
        return
    if mode == "app-usage":
        # Completely separate process from here on — its own mutex, its own
        # sampling loop + disk queue, no shared state with TimeTrackAgent. See
        # app_usage_process.py's module docstring and APP_USAGE_TRACKING_PLAN.md.
        import app_usage_process
        app_usage_process.main()
        return
    if mode == "ai-usage":
        # Completely separate process from here on — its own mutex, its own
        # sampling loop + disk queue, no shared state with TimeTrackAgent or
        # the app-usage tracker. See ai_usage_process.py's module docstring.
        import ai_usage_process
        ai_usage_process.main()
        return
    if mode == "updater":
        import updater
        sys.exit(updater.main())

    # ── Normal agent boot ───────────────────────────────────────────
    # If an updater is currently mid-swap, exit silently. The legitimate
    # post-update agent is launched by the updater itself; this invocation
    # is the watchdog scheduled task firing during the update window.
    if _update_in_progress():
        sys.exit(0)

    if not _ensure_single_instance():
        print("Another instance of TimeTrack Agent is already running. Exiting.")
        sys.exit(0)

    # One-shot cleanup of v1.0.7's auxiliary binaries (now unused).
    _cleanup_stale_v107_binaries()

    agent = TimeTrackAgent()
    agent.run()


if __name__ == "__main__":
    main()
