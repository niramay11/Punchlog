"""
Version Check
Compares the local agent version to the server-published
`min_supported_agent_version` and `latest_agent_version`.

Pure logic — no I/O. main.py calls update() after each get_config and
queries the resulting state.
"""

import logging
import threading
from typing import Optional, Tuple

logger = logging.getLogger(__name__)


def _parse(v) -> Optional[Tuple[int, int, int]]:
    """Parse 'X.Y.Z' into a comparable tuple. Returns None on bad input."""
    if not isinstance(v, str) or not v.strip():
        return None
    parts = v.strip().split(".")
    try:
        # Pad to 3 components so "1.1" -> (1, 1, 0)
        nums = [int(p) for p in parts] + [0, 0, 0]
        return (nums[0], nums[1], nums[2])
    except (ValueError, TypeError):
        return None


class VersionCheck:
    def __init__(self, local_version: str):
        self._local = _parse(local_version)
        self._min_supported: Optional[Tuple[int, int, int]] = None
        self._latest: Optional[Tuple[int, int, int]] = None
        self._download_url: Optional[str] = None
        # Expected file size for the published download — captured by the
        # superadmin publish flow via HEAD. Updater compares against the
        # downloaded byte count before swapping the live binary; mismatch
        # = "wrong file uploaded" and we abort without touching the
        # working install.
        self._download_size_bytes: Optional[int] = None
        self._lock = threading.Lock()

    def update(self, latest, min_supported, download_url, download_size_bytes=None) -> None:
        """Push fresh values from a get_config response."""
        with self._lock:
            self._latest = _parse(latest)
            self._min_supported = _parse(min_supported)
            self._download_url = (
                download_url.strip() if isinstance(download_url, str) and download_url.strip() else None
            )
            try:
                self._download_size_bytes = (
                    int(download_size_bytes) if download_size_bytes is not None else None
                )
            except (TypeError, ValueError):
                self._download_size_bytes = None

    def is_force_update_required(self) -> bool:
        """True if local version differs from min_supported_agent_version.

        Force-update is gated entirely by `min_supported_agent_version` —
        the per-company knob the admin controls via the "Apply latest"
        button on the Agent Updates settings page. The platform team's
        published `latest_version` is informational only at the agent
        level; it never forces an update by itself.

        Why `!=` instead of `<`:
          * local < min_supported → upgrade (the original behavior)
          * local > min_supported → downgrade (when admin rolls back to
            a stable version after a bad release — Apply latest pulls
            min_supported DOWN to the new stable, and any device still
            on the bad newer version hits the force path).

        Returns False if either side is unknown — defensive so we never
        block users because of a missing config response.
        """
        with self._lock:
            if not self._local or not self._min_supported:
                return False
            return self._local != self._min_supported

    def is_outdated(self) -> bool:
        """True if a newer version exists but we're still above min_supported.
        Reserved for a soft-notification flow (not used in force-update mode)."""
        with self._lock:
            if not self._local or not self._latest:
                return False
            return self._local < self._latest

    def download_url(self) -> Optional[str]:
        with self._lock:
            return self._download_url

    def download_size_bytes(self) -> Optional[int]:
        with self._lock:
            return self._download_size_bytes

    def local_version_str(self) -> str:
        with self._lock:
            if not self._local:
                return "unknown"
            return ".".join(str(n) for n in self._local)

    def latest_version_str(self) -> str:
        with self._lock:
            if not self._latest:
                return "unknown"
            return ".".join(str(n) for n in self._latest)

    def target_version_str(self) -> str:
        """The version the force-update path is steering this device to —
        the company's min_supported_agent_version, NOT the platform's
        latest. The server serves the matching binary at agent_download_url,
        so modal text and update_state stamps must use this value."""
        with self._lock:
            if not self._min_supported:
                return "unknown"
            return ".".join(str(n) for n in self._min_supported)
