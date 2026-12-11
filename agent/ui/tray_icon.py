"""
System Tray Icon
Provides a minimal system tray presence for the agent.
Auto-restarts if the icon is lost (e.g., explorer restart during lock/unlock).
No quit option — agent can only be stopped via admin or service manager.
"""

import logging
import threading
import time
from typing import Optional

from PIL import Image, ImageDraw
import pystray

import config

logger = logging.getLogger(__name__)


def _create_icon_image(color: str = "#6366f1") -> Image.Image:
    """Create a simple colored circle icon."""
    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.ellipse([4, 4, size - 4, size - 4], fill=color)
    draw.text((22, 14), "T", fill="white")
    return img


class TrayIcon:
    def __init__(self, status_text: str = "Running"):
        self._icon: Optional[pystray.Icon] = None
        self._status_text = status_text
        self._running = False
        self._color = "#6366f1"

    def start(self):
        """Start the system tray icon with auto-restart on failure."""
        self._running = True
        self._thread = threading.Thread(target=self._run_loop, daemon=True)
        self._thread.start()
        logger.info("Tray icon started")

    def _run_loop(self):
        """Keep restarting the tray icon if it dies (explorer restart, etc.)."""
        while self._running:
            try:
                menu = pystray.Menu(
                    pystray.MenuItem(
                        f"TimeTrack Agent v{config.AGENT_VERSION}", None, enabled=False
                    ),
                    pystray.MenuItem(
                        lambda item: f"Status: {self._status_text}", None, enabled=False
                    ),
                )

                self._icon = pystray.Icon(
                    config.APP_NAME,
                    icon=_create_icon_image(self._color),
                    title=f"{config.APP_DISPLAY_NAME} - {self._status_text}",
                    menu=menu,
                )
                self._icon.run()
            except Exception as e:
                logger.warning(f"Tray icon died: {e}")

            # If we get here, the icon stopped — wait and restart
            self._icon = None
            if self._running:
                logger.info("Tray icon lost — restarting in 5 seconds...")
                time.sleep(5)

    def update_status(self, status: str):
        """Update the status text shown in tray.

        Color picks first on prefix (for status lines with time suffixes
        like "Shift starts at 11:30 AM"), then on exact match. Falls back
        to the default indigo for any string that isn't recognized.
        """
        self._status_text = status
        exact_color = {
            "Running": "#22c55e",      # in-shift, tracking
            "Idle": "#f59e0b",         # user idle (break)
            "Disconnected": "#ef4444", # network / session failure
            "Working": "#22c55e",      # synonym used by shift-state machine
            "Shift ended": "#94a3b8",  # AFTER_SHIFT, dormant
            "No Credentials": "#ef4444",
            "Update Required": "#ef4444",
        }
        prefix_color = (
            ("Off", "#94a3b8"),              # holiday / non-working day, dormant
            ("Shift starts", "#94a3b8"),     # BEFORE_SHIFT, dormant pre-shift
            ("Working", "#22c55e"),          # "Working — shift ends at 8 PM"
            ("Late grace", "#f59e0b"),       # IN_LATE_GRACE, warning territory
            ("Overtime", "#a855f7"),         # IN_OVERTIME, distinct purple
        )

        color = exact_color.get(status)
        if color is None:
            for prefix, c in prefix_color:
                if status.startswith(prefix):
                    color = c
                    break
        self._color = color or "#6366f1"

        if self._icon:
            try:
                self._icon.title = f"{config.APP_DISPLAY_NAME} - {status}"
                self._icon.icon = _create_icon_image(self._color)
            except Exception:
                pass  # Icon may be dead — will be recreated by _run_loop

    def stop(self):
        """Stop the tray icon."""
        self._running = False
        if self._icon:
            try:
                self._icon.stop()
            except Exception:
                pass
        logger.info("Tray icon stopped")
