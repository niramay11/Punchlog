"""
Deterrent warning toast — subprocess-based wrapper (fire-and-forget).

Spawns the bottom-right "Activity check" popup when injected/simulated input
is detected. Unlike the break/overtime dialogs we don't care about a result,
so this uses Popen (non-blocking) and returns immediately.

When frozen (exe): re-launches TimeTrackAgent.exe with --mode=warning-toast.
When run from source: launches warning_toast_process.py with the interpreter.
"""

import logging
import os
import subprocess
import sys

logger = logging.getLogger(__name__)


class WarningToast:
    """Shows the deterrent warning popup in a separate process."""

    def show(self, warning_number: int, max_warnings: int, ttl_seconds: int = 10) -> None:
        try:
            args = [str(int(warning_number)), str(int(max_warnings)), str(int(ttl_seconds))]
            if getattr(sys, "frozen", False):
                cmd = [sys.executable, "--mode=warning-toast"] + args
            else:
                script = os.path.join(
                    os.path.dirname(os.path.abspath(__file__)),
                    "warning_toast_process.py",
                )
                cmd = [sys.executable, script] + args

            startupinfo = None
            creationflags = 0
            if sys.platform == "win32":
                startupinfo = subprocess.STARTUPINFO()
                startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                startupinfo.wShowWindow = 0  # SW_HIDE — hides the spawned console, not the toast
                creationflags = getattr(subprocess, "DETACHED_PROCESS", 0)

            # Fire-and-forget: don't block the caller for the toast's lifetime.
            subprocess.Popen(cmd, startupinfo=startupinfo, creationflags=creationflags)
            logger.info("Warning toast shown (%s of %s)", warning_number, max_warnings)
        except Exception as e:
            logger.error("Warning toast error: %s", e, exc_info=True)
