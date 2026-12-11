"""
Break Reason Dialog — Subprocess-based implementation.
Launches a separate process for the dialog.
- When frozen (exe): launches BreakDialog.exe (no Python needed)
- When dev mode: launches break_dialog_process.py with Python
"""

import logging
import os
import subprocess
import sys
from typing import Optional, Callable

import config

logger = logging.getLogger(__name__)


class BreakReasonDialog:
    """Shows break reason dialog in a separate process."""

    def __init__(self):
        self._result: Optional[str] = None

    def show(self, callback: Optional[Callable[[str], None]] = None) -> Optional[str]:
        self._result = None

        logger.info("Showing break reason dialog...")

        try:
            if getattr(sys, "frozen", False):
                # v1.0.8+: TimeTrackAgent.exe is multi-mode — invoke ourselves
                # with --mode=break-dialog instead of a separate BreakDialog.exe.
                # The dispatch in main.py runs before the agent's single-
                # instance mutex check, so this spawn isn't blocked.
                cmd = [sys.executable, "--mode=break-dialog"] + config.BREAK_REASONS
            else:
                # Dev mode: launch the .py script with current Python
                script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "break_dialog_process.py")
                cmd = [sys.executable, script] + config.BREAK_REASONS

            # Hide console window for the subprocess
            startupinfo = None
            if sys.platform == "win32":
                startupinfo = subprocess.STARTUPINFO()
                startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW
                startupinfo.wShowWindow = 0  # SW_HIDE

            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                startupinfo=startupinfo,
            )

            if proc.returncode == 0 and proc.stdout.strip():
                self._result = proc.stdout.strip()
                logger.info(f"Break reason selected: {self._result}")
            else:
                logger.warning(f"Dialog closed without selection (rc={proc.returncode})")
                if proc.stderr:
                    logger.warning(f"Dialog stderr: {proc.stderr[:500]}")

        except Exception as e:
            logger.error(f"Dialog error: {e}", exc_info=True)

        if callback and self._result:
            callback(self._result)

        return self._result
