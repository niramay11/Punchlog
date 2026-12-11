"""
Session Manager
Handles auto-login on boot, auto-logout on shutdown, and session lifecycle.
Registers Windows shutdown hooks to ensure clean logout.

Shutdown detection uses a hidden window that listens for WM_QUERYENDSESSION
and WM_ENDSESSION messages — the only reliable way to catch shutdown/logoff
when the process has no visible console (PyInstaller --noconsole / hidden window).
"""

import logging
import threading
import time
import sys
import signal
import atexit
from typing import Optional, Callable

import config

logger = logging.getLogger(__name__)

# Windows-specific imports
if sys.platform == "win32":
    import ctypes
    import ctypes.wintypes
    import win32api
    import win32con
    import win32ts
    import win32gui


class SessionManager:
    def __init__(
        self,
        supabase_service,
        on_session_start=None,
        on_session_end=None,
        on_system_wake=None,
        on_system_sleep=None,
    ):
        self._supabase = supabase_service
        self._on_session_start = on_session_start
        self._on_session_end = on_session_end
        # Fired when Windows reports the system resuming from sleep. Main
        # uses this to wake the shift-state loop so tracking resumes
        # immediately (rather than waiting for the next config-refresh tick).
        self._on_system_wake = on_system_wake
        # Fired when Windows is about to suspend. Main routes this through
        # _stop_tracking so self._tracking stays in sync and the wake path
        # can re-punch-in. Falls back to a direct punch-out if unset.
        self._on_system_sleep = on_system_sleep
        self._is_active = False
        self._shutdown_registered = False
        self._shutdown_hwnd = None
        self._shutdown_thread = None

    def start_session(self) -> bool:
        """Auto-login: register agent and punch in."""
        logger.info("Starting session (auto-login)...")

        # Connect to Supabase
        if not self._supabase.connect():
            logger.error("Cannot start session - Supabase connection failed")
            return False

        # Register agent
        self._supabase.register_agent()

        # Find linked employee
        employee = self._supabase.lookup_employee()
        if not employee:
            logger.error("No employee linked to this machine")
            return False

        # Close any stale session from previous run (unclean shutdown/sleep)
        self._supabase.punch_out(reason="stale_session_cleanup")

        # Punch in fresh
        session_id = self._supabase.punch_in()
        if not session_id:
            logger.error("Failed to punch in")
            return False

        self._is_active = True
        self._register_shutdown_hooks()

        if self._on_session_start:
            self._on_session_start()

        logger.info(f"Session started: {session_id}")
        return True

    def end_session(self, reason: str = "system_shutdown") -> bool:
        """Auto-logout: punch out and cleanup."""
        if not self._is_active:
            return True

        logger.info(f"Ending session (reason: {reason})...")
        self._is_active = False

        success = self._supabase.punch_out(reason=reason)

        if self._on_session_end:
            self._on_session_end()

        return success

    def _register_shutdown_hooks(self):
        """Register hooks to detect system shutdown/logoff.

        Callable from any thread. When invoked from outside the main
        thread — which happens when `_start_tracking` fires from the
        shift-state loop (BEFORE_SHIFT → IN_SHIFT transition mid-day,
        sleep/wake recovery into shift, etc.) — Python's signal.signal
        raises `ValueError: signal only works in main thread of the
        main interpreter`. That ValueError used to propagate up and
        silently kill the state-loop thread, leaving the agent unable
        to poll get_config.

        Fix: try signal registration but degrade gracefully on the
        non-main-thread path. On Windows the meaningful shutdown
        events (system shutdown, user logoff, session lock) are
        captured by the Win32 WM_QUERYENDSESSION / WM_WTSSESSION_CHANGE
        hook below — the signal handlers are belt-and-braces for the
        rare cases where someone sends SIGTERM/SIGINT to the process.
        """
        if self._shutdown_registered:
            return

        # Python atexit handler — thread-safe.
        atexit.register(self._on_exit)

        # Signal handlers — main-thread only. Skip silently when called
        # from a worker thread; the Win32 hook below covers what matters.
        try:
            signal.signal(signal.SIGTERM, self._signal_handler)
            signal.signal(signal.SIGINT, self._signal_handler)
        except ValueError:
            logger.info(
                "Signal handlers skipped (not in main thread); "
                "Win32 shutdown hook will handle session-end events"
            )

        if sys.platform == "win32":
            self._register_windows_shutdown_hook()

        self._shutdown_registered = True
        logger.info("Shutdown hooks registered")

    def _register_windows_shutdown_hook(self):
        """Register for Windows shutdown/logoff/session-end notifications.

        Uses three layers for maximum reliability:
        1. Hidden window with WM_QUERYENDSESSION/WM_ENDSESSION — the most
           reliable way to detect shutdown/logoff for GUI-less processes.
        2. Console control handler — catches CTRL_CLOSE, CTRL_LOGOFF,
           CTRL_SHUTDOWN when a console is attached.
        3. SystemEvents session switch — catches lock/logoff events.
        """
        # Layer 1: Hidden window for WM_ENDSESSION (most reliable)
        try:
            self._shutdown_thread = threading.Thread(
                target=self._run_shutdown_window, daemon=False  # non-daemon so it stays alive
            )
            self._shutdown_thread.start()
            logger.info("Windows shutdown message window started")
        except Exception as e:
            logger.error(f"Failed to start shutdown window: {e}")

        # Layer 2: Console control handler (backup for console processes)
        try:
            win32api.SetConsoleCtrlHandler(self._windows_ctrl_handler, True)
            logger.info("Windows console control handler registered")
        except Exception as e:
            logger.warning(f"Console control handler not available (expected for GUI apps): {e}")

    def _run_shutdown_window(self):
        """Create a hidden window that receives WM_QUERYENDSESSION and
        WM_ENDSESSION messages from Windows during shutdown/logoff.
        This is the ONLY reliable method for hidden/GUI processes."""

        WM_QUERYENDSESSION = 0x0011
        WM_ENDSESSION = 0x0016
        WM_WTSSESSION_CHANGE = 0x02B1
        WM_POWERBROADCAST = 0x0218
        # Power-broadcast wparam values (winuser.h)
        PBT_APMSUSPEND = 0x0004
        PBT_APMRESUMESUSPEND = 0x0007
        PBT_APMRESUMEAUTOMATIC = 0x0012
        WTS_SESSION_LOGOFF = 0x6
        WTS_SESSION_LOCK = 0x7
        NOTIFY_FOR_THIS_SESSION = 0

        def wnd_proc(hwnd, msg, wparam, lparam):
            if msg == WM_QUERYENDSESSION:
                # Windows is asking if we can shut down — punch out NOW
                # because WM_ENDSESSION may not give enough time
                logger.info("WM_QUERYENDSESSION received — punching out preemptively")
                self.end_session(reason="system_shutdown")
                return True  # Allow shutdown to proceed

            elif msg == WM_ENDSESSION:
                if wparam:  # Session is actually ending
                    logger.info("WM_ENDSESSION received — ensuring punch out")
                    self.end_session(reason="system_shutdown")
                return 0

            elif msg == WM_POWERBROADCAST:
                # Laptop lid close / OS suspend / wake. Without this handler
                # a lid-close leaves the session "active" until the next
                # heartbeat times out — server-side stamps with `now()`
                # hours later. Catching the event lets us punch out cleanly
                # with reason='system_sleep'; the server clamps the
                # timestamp via get_last_activity().
                if wparam == PBT_APMSUSPEND:
                    logger.info("PBT_APMSUSPEND received — punching out for sleep")
                    # Prefer the agent's stop-tracking path (keeps _tracking in
                    # sync so the wake path re-punches). Fall back to a direct
                    # punch-out if no callback is wired.
                    if self._on_system_sleep:
                        try:
                            self._on_system_sleep()
                        except Exception as e:
                            logger.error(f"on_system_sleep callback failed: {e}")
                            self.end_session(reason="system_sleep")
                    else:
                        self.end_session(reason="system_sleep")
                elif wparam in (PBT_APMRESUMESUSPEND, PBT_APMRESUMEAUTOMATIC):
                    logger.info(
                        f"Power resume detected (wparam=0x{wparam:04X}) — "
                        "waking shift-state loop"
                    )
                    if self._on_system_wake:
                        try:
                            self._on_system_wake()
                        except Exception as e:
                            logger.error(f"on_system_wake callback failed: {e}")
                return True

            elif msg == WM_WTSSESSION_CHANGE:
                if wparam == WTS_SESSION_LOGOFF:
                    logger.info("WTS session logoff detected — punching out")
                    self.end_session(reason="user_logoff")
                elif wparam == WTS_SESSION_LOCK:
                    logger.info("WTS session lock detected")

            return win32gui.DefWindowProc(hwnd, msg, wparam, lparam)

        # Register window class
        wc = win32gui.WNDCLASS()
        wc.lpfnWndProc = wnd_proc
        wc.lpszClassName = "TimeTrackShutdownListener"
        wc.hInstance = win32api.GetModuleHandle(None)

        try:
            class_atom = win32gui.RegisterClass(wc)
        except Exception:
            # Class may already be registered from a previous run
            class_atom = None

        # Create hidden message-only window
        self._shutdown_hwnd = win32gui.CreateWindowEx(
            0,
            "TimeTrackShutdownListener",
            "TimeTrack Shutdown Listener",
            0,  # No style — invisible
            0, 0, 0, 0,
            0,  # No parent (use 0 instead of HWND_MESSAGE for broader msg delivery)
            0, wc.hInstance, None,
        )

        # Register for session change notifications (logoff, lock)
        try:
            win32ts.WTSRegisterSessionNotification(
                self._shutdown_hwnd, NOTIFY_FOR_THIS_SESSION
            )
            logger.info("WTS session notifications registered")
        except Exception as e:
            logger.warning(f"WTS registration failed: {e}")

        logger.info(f"Shutdown listener window created (hwnd={self._shutdown_hwnd})")

        # Message pump — runs until window is destroyed
        win32gui.PumpMessages()

    def _windows_ctrl_handler(self, ctrl_type):
        """Handle Windows console control events (backup handler)."""
        if ctrl_type in (
            win32con.CTRL_CLOSE_EVENT,
            win32con.CTRL_LOGOFF_EVENT,
            win32con.CTRL_SHUTDOWN_EVENT,
        ):
            logger.info(f"Windows control event received: {ctrl_type}")
            self.end_session(reason="system_shutdown")
            return True
        return False

    def _signal_handler(self, signum, frame):
        """Handle OS signals."""
        logger.info(f"Signal received: {signum}")
        self.end_session(reason="signal_received")

    def _on_exit(self):
        """Called on Python exit."""
        self.end_session(reason="process_exit")

    def cleanup(self):
        """Destroy the shutdown listener window."""
        if self._shutdown_hwnd:
            try:
                win32ts.WTSUnRegisterSessionNotification(self._shutdown_hwnd)
            except Exception:
                pass
            try:
                win32gui.DestroyWindow(self._shutdown_hwnd)
            except Exception:
                pass
            self._shutdown_hwnd = None

    @property
    def is_active(self) -> bool:
        return self._is_active
