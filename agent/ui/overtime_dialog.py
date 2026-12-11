"""
Overtime Extension Dialog — subprocess-based wrapper.
Pops 5 min before late_grace_end (or current overtime end). User picks
Extend / Punch out / lets it time out.

Returns one of: "extend", "punchout", or None (timeout / dialog closed).
"""

import logging
import os
import subprocess
import sys
from typing import Optional

logger = logging.getLogger(__name__)


class OvertimeExtensionDialog:
    """Shows the overtime extension prompt in a separate process."""

    def show(self, shift_end_label: str, extension_minutes: int) -> Optional[str]:
        logger.info(
            f"Showing overtime dialog (ends={shift_end_label}, ext={extension_minutes}m)"
        )
        try:
            if getattr(sys, "frozen", False):
                cmd = [
                    sys.executable, "--mode=overtime-dialog",
                    shift_end_label, str(extension_minutes),
                ]
            else:
                script = os.path.join(
                    os.path.dirname(os.path.abspath(__file__)),
                    "overtime_dialog_process.py",
                )
                cmd = [sys.executable, script, shift_end_label, str(extension_minutes)]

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

            out = (proc.stdout or "").strip()
            if proc.returncode == 0 and out:
                logger.info(f"Overtime dialog result: {out}")
                return out

            logger.info(
                f"Overtime dialog dismissed (rc={proc.returncode}, "
                f"stderr={(proc.stderr or '')[:200]})"
            )
            return None
        except Exception as e:
            logger.error(f"Overtime dialog error: {e}", exc_info=True)
            return None
