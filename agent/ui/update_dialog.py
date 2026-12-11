"""
Update Required Dialog — subprocess-based, modelled on BreakReasonDialog.
Always-on-top, fullscreen, non-dismissable. Single "Update Now" button.

When frozen (exe): launches UpdateDialog.exe alongside TimeTrackAgent.exe.
When dev mode: launches update_dialog_process.py with the current Python.

Returns the string "update" if the user clicked Update Now, otherwise
empty/None (which the caller should treat as a no-op and re-show).
"""

import logging
import os
import subprocess
import sys
from typing import Optional

logger = logging.getLogger(__name__)


class UpdateRequiredDialog:
    """Blocking modal that prompts the user to update."""

    def show(
        self,
        local_version: str,
        latest_version: str,
        download_url: Optional[str],
    ) -> Optional[str]:
        logger.info(
            f"Showing update-required dialog (local={local_version}, latest={latest_version})"
        )

        try:
            if getattr(sys, "frozen", False):
                # v1.0.8+: multi-mode TimeTrackAgent.exe replaces UpdateDialog.exe.
                cmd = [
                    sys.executable, "--mode=update-dialog",
                    local_version, latest_version, download_url or "",
                ]
            else:
                script = os.path.join(
                    os.path.dirname(os.path.abspath(__file__)), "update_dialog_process.py"
                )
                cmd = [sys.executable, script, local_version, latest_version, download_url or ""]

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
                logger.info(f"Update dialog result: {out}")
                return out

            logger.warning(
                f"Update dialog closed without action (rc={proc.returncode}, stderr={proc.stderr[:200] if proc.stderr else ''})"
            )
            return None
        except Exception as e:
            logger.error(f"Update dialog error: {e}", exc_info=True)
            return None
