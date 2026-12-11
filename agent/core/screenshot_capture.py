"""
Screenshot Capture
Periodically captures the primary monitor, uploads full + thumbnail JPEGs
to R2 via presigned PUT URLs, and records metadata via agent-api.

Capture is gated on:
  - session_manager.is_active   (employee is punched in)
  - not activity_monitor.is_idle  (employee is actively working)
  - workstation is NOT locked   (Windows check via ctypes)

Runs on its own daemon thread; fails are logged and don't block subsequent attempts.
"""
from __future__ import annotations

import io
import logging
import random
import sys
import threading
import time
from datetime import datetime, timezone
from typing import Optional

import mss
import requests
from PIL import Image

import config

logger = logging.getLogger(__name__)


def _workstation_is_locked() -> bool:
    """Return True if the Windows workstation is locked (Win+L or screensaver)."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes
        user32 = ctypes.windll.User32
        # OpenInputDesktop returns NULL when no desktop is accessible (= locked)
        hdesk = user32.OpenInputDesktop(0, False, 0x0001)  # DESKTOP_READOBJECTS
        if not hdesk:
            return True
        user32.CloseDesktop(hdesk)
        return False
    except Exception:
        return False


def _encode_jpeg(img: Image.Image, quality: int) -> bytes:
    """Strip alpha and encode as JPEG."""
    if img.mode != "RGB":
        img = img.convert("RGB")
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def _resize_jpeg(img: Image.Image, max_edge: int, quality: int) -> bytes:
    """Downscale image to have its longest edge = max_edge, encode as JPEG."""
    w, h = img.size
    if max(w, h) > max_edge:
        ratio = max_edge / float(max(w, h))
        img = img.resize((max(1, int(w * ratio)), max(1, int(h * ratio))), Image.LANCZOS)
    return _encode_jpeg(img, quality)


def _resize_jpeg_area(img: Image.Image, max_area: int, quality: int) -> bytes:
    """Downscale image to fit within a total-pixel-AREA budget, encode as JPEG.

    Used for the full variant so multi-monitor (wide/stitched) frames keep each
    screen readable instead of being crushed by a fixed longest-edge cap. A
    single monitor and a dual-monitor frame both land at a sane resolution
    because we scale by area, not by width.
    """
    w, h = img.size
    area = w * h
    if area > max_area:
        ratio = (max_area / float(area)) ** 0.5
        img = img.resize((max(1, int(w * ratio)), max(1, int(h * ratio))), Image.LANCZOS)
    return _encode_jpeg(img, quality)


class ScreenshotCapture:
    def __init__(self, supabase_service, session_manager, activity_monitor):
        self._supabase = supabase_service
        self._session = session_manager
        self._activity = activity_monitor
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="ScreenshotCapture", daemon=True)
        self._thread.start()
        logger.info(
            "ScreenshotCapture started (interval=%ss)",
            config.SCREENSHOT_INTERVAL_SECONDS,
        )

    def stop(self):
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=3)
        logger.info("ScreenshotCapture stopped")

    # ─── internal ─────────────────────────────────────────────────────
    def _should_capture(self) -> tuple[bool, str]:
        if not self._session.is_active:
            return False, "not punched in"
        if self._activity.is_idle:
            return False, "idle"
        if _workstation_is_locked():
            return False, "workstation locked"
        return True, "ok"

    def _capture_once(self) -> bool:
        """Do a single capture → upload → commit cycle. Returns True on success."""
        # 1. Capture the full virtual desktop (ALL monitors).
        # mss.monitors[0] is the bounding box spanning every display; [1..n] are
        # individual monitors. Employees commonly extend their laptop onto a
        # desktop monitor, so capturing only the primary missed half their work.
        try:
            with mss.mss() as sct:
                mon = sct.monitors[0]  # [0] = all monitors stitched; [1] = primary only
                raw = sct.grab(mon)
                img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        except Exception as e:
            logger.error("Screen capture failed: %s", e)
            return False

        # 2. Encode full + thumb. The full variant is capped by AREA so a wide
        # multi-monitor frame stays readable (see config.SCREENSHOT_FULL_MAX_AREA_PX).
        try:
            full_bytes = _resize_jpeg_area(
                img, config.SCREENSHOT_FULL_MAX_AREA_PX, config.SCREENSHOT_JPEG_QUALITY_FULL
            )
            thumb_bytes = _resize_jpeg(
                img, config.SCREENSHOT_THUMB_MAX_PX, config.SCREENSHOT_JPEG_QUALITY_THUMB
            )
        except Exception as e:
            logger.error("JPEG encode failed: %s", e)
            return False

        # 3. Ask the server for presigned upload URLs
        presign = self._supabase.get_screenshot_presign()
        if not presign or "full" not in presign or "thumb" not in presign:
            logger.warning("No presign response; skipping this capture")
            return False

        # 4. PUT both objects to R2
        try:
            r1 = requests.put(
                presign["full"]["url"],
                data=full_bytes,
                headers={"Content-Type": "image/jpeg"},
                timeout=30,
            )
            r2 = requests.put(
                presign["thumb"]["url"],
                data=thumb_bytes,
                headers={"Content-Type": "image/jpeg"},
                timeout=30,
            )
            if r1.status_code not in (200, 204) or r2.status_code not in (200, 204):
                logger.error(
                    "R2 upload failed (full=%s thumb=%s)", r1.status_code, r2.status_code
                )
                return False
        except Exception as e:
            logger.error("R2 upload exception: %s", e)
            return False

        # 5. Record metadata row (agent-api)
        captured_at = datetime.now(timezone.utc).isoformat()
        ok = self._supabase.log_screenshot(presign["full"]["key"], captured_at)
        if not ok:
            logger.warning("Metadata commit failed (R2 objects still exist)")
            return False

        logger.info(
            "Screenshot captured: %s (full=%dB, thumb=%dB)",
            presign["full"]["key"],
            len(full_bytes),
            len(thumb_bytes),
        )
        return True

    def _refresh_config_from_server(self):
        """Pick up admin-changed screenshot_interval_seconds from app_settings,
        and honor the per-company screenshots_enabled flag (live disable)."""
        try:
            server_config = self._supabase.get_config() or {}
            new_interval = server_config.get("screenshot_interval_seconds")
            if new_interval:
                new_interval = int(new_interval)
                if new_interval != config.SCREENSHOT_INTERVAL_SECONDS:
                    logger.info(
                        "Screenshot interval updated by admin: %ss -> %ss",
                        config.SCREENSHOT_INTERVAL_SECONDS,
                        new_interval,
                    )
                    config.SCREENSHOT_INTERVAL_SECONDS = new_interval

            if "screenshot_random_enabled" in server_config:
                new_random = str(server_config["screenshot_random_enabled"]).lower() == "true"
                if new_random != config.SCREENSHOT_RANDOM_ENABLED:
                    logger.info(
                        "Screenshot random mode flipped: %s -> %s",
                        config.SCREENSHOT_RANDOM_ENABLED,
                        new_random,
                    )
                    config.SCREENSHOT_RANDOM_ENABLED = new_random

            if "screenshots_enabled" in server_config:
                new_enabled = str(server_config["screenshots_enabled"]).lower() == "true"
                if new_enabled != config.SCREENSHOTS_ENABLED:
                    logger.info(
                        "Screenshots feature flag flipped: %s -> %s",
                        config.SCREENSHOTS_ENABLED,
                        new_enabled,
                    )
                    config.SCREENSHOTS_ENABLED = new_enabled
                if not config.SCREENSHOTS_ENABLED:
                    # Superadmin disabled mid-run — stop cleanly.
                    # Stop is idempotent; signalling _stop lets the main loop exit.
                    self._stop.set()
        except Exception as e:
            logger.debug("Config refresh failed (non-fatal): %s", e)

    def _run(self):
        # Sleep in short slices so stop() is responsive
        sleep_step = 2.0
        while not self._stop.is_set():
            # Refresh config from server once per loop iteration so admin
            # changes to "Screenshot Interval" propagate without restart.
            self._refresh_config_from_server()
            interval = config.SCREENSHOT_INTERVAL_SECONDS

            ok, reason = self._should_capture()
            if ok:
                try:
                    self._capture_once()
                except Exception as e:
                    logger.exception("Unhandled error during capture: %s", e)
            else:
                logger.debug("Skipping capture: %s", reason)

            # In random mode, jitter the wait ±50% so employees can't anticipate
            # the next screenshot. Average rate stays at one capture per interval.
            if config.SCREENSHOT_RANDOM_ENABLED:
                wait = random.uniform(0.5 * interval, 1.5 * interval)
                logger.debug("Next capture in %.0fs (random mode)", wait)
            else:
                wait = float(interval)

            # Wait `wait` seconds, respecting stop
            elapsed = 0.0
            while elapsed < wait and not self._stop.is_set():
                time.sleep(sleep_step)
                elapsed += sleep_step
