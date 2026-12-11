"""
TimeTrackLiveView — standalone live screen view process.

Dispatched via `TimeTrackAgent.exe --mode=live-view` (see main.py's mode
dispatch), but from here on it is a COMPLETELY SEPARATE process from the
main agent: its own mutex (Local\\TimeTrackLiveViewMutex), its own polling
loop, its own credentials load, its own HTTP calls. It does not import
`main.py`, `TimeTrackAgent`, or any of the main agent's runtime modules
(heartbeat loop, shift-state loop, watchdog, session manager) — the only
main-agent-adjacent code it touches is a couple of pure/stateless helper
functions from core.screenshot_capture (JPEG encode/resize, lock check),
which have no side effects at import time.

Started by its own Scheduled Task (TimeTrackLiveView), not spawned by the
main agent. If this process crashes, hangs, or misbehaves, punch-in/out,
heartbeat, idle detection, and tamper protection are completely unaffected.

See LIVE_SCREEN_VIEW_PLAN.md at the repo root for full design context.
"""

from __future__ import annotations

import asyncio
import base64
import ctypes
import json
import logging
import os
import sys
import time
import urllib.error
import urllib.request
from typing import Optional

import mss
from PIL import Image

import config
from core.screenshot_capture import _resize_jpeg_area, _workstation_is_locked

logger = logging.getLogger("TimeTrackLiveView")

_AGENT_API_URL = f"{config.SUPABASE_URL}/functions/v1/agent-api"
_PRESIGN_URL = f"{config.SUPABASE_URL}/functions/v1/presign-screenshot"

_mutex_handle = None  # keep a ref for process lifetime, mirrors main.py's pattern


def _ensure_single_instance() -> bool:
    """Own named mutex, distinct from the main agent's Local\\TimeTrackAgentMutex.
    Deliberately duplicated (not imported from main.py) to keep this process
    fully self-contained — see module docstring."""
    global _mutex_handle
    if sys.platform != "win32":
        return True
    try:
        kernel32 = ctypes.windll.kernel32
        mutex = kernel32.CreateMutexW(None, True, "Local\\TimeTrackLiveViewMutex")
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
    """Force our own root handlers even though this module is loaded from
    inside TimeTrackAgent.exe's shared main.py, which already ran its own
    `logging.basicConfig(...)` at import time (module-level, before mode
    dispatch runs) pointed at agent.log. Without `force=True`,
    basicConfig() is a documented no-op once the root logger has handlers,
    which would silently mix this process's log lines into agent.log —
    confusing for anyone debugging either process, and exactly the kind of
    incidental coupling this process is supposed to avoid."""
    log_path = os.path.join(_base_dir(), "logs", "live_view.log")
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


def _stand_down_if_updating() -> None:
    """Exit immediately if an agent update is mid-swap.

    This process runs the same TimeTrackAgent.exe image as the main agent.
    A running process pins the file: the updater can rename it aside, but a
    later update can neither delete nor overwrite the still-mapped .bak —
    so a long-lived live-view process would eventually make updates fail.
    The main agent + watchdog already coordinate through `.update_lock`
    (written before the updater spawns, heartbeated through the download);
    honoring it here means we're always gone before the swap, and the
    minute-interval task restarts us on the NEW binary afterwards.

    Deliberately duplicated from main.py (not imported) per this module's
    self-containment rule. Stale locks (updater died) are ignored, not
    deleted — cleanup is the main agent's job.
    """
    lockpath = os.path.join(_base_dir(), _UPDATE_LOCKFILE_NAME)
    try:
        if not os.path.exists(lockpath):
            return
        with open(lockpath, "r", encoding="utf-8") as f:
            ts = float(f.read().strip())
        if time.time() - ts < _UPDATE_LOCKFILE_FRESH_SECONDS:
            logger.info("Agent update in progress — exiting so the binary can be swapped.")
            sys.exit(0)
    except SystemExit:
        raise
    except Exception:
        # Unreadable/corrupt lock → don't block on it; the updater's
        # kill-by-rename path still works for everything except the .bak.
        return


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


def _call_agent_api(action: str, user_id: str, api_key: str, data: dict = None, timeout: int = 10) -> Optional[dict]:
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


def _get_live_presign(user_id: str, api_key: str) -> Optional[dict]:
    """One presigned PUT url for the session's fixed frame key. Requested
    once per session (TTL covers the whole session), not once per frame."""
    body = json.dumps({"user_id": user_id, "live": True}).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key}",
        "apikey": config.SUPABASE_KEY,
    }
    req = urllib.request.Request(_PRESIGN_URL, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception as e:
        logger.error("presign-screenshot (live) failed: %s", e)
        return None


def _capture_frame_bytes(
    max_area: int = config.LIVE_VIEW_MAX_AREA_PX,
    quality: int = config.LIVE_VIEW_JPEG_QUALITY,
) -> Optional[bytes]:
    try:
        with mss.mss() as sct:
            mon = sct.monitors[0]  # all monitors stitched, same as periodic screenshots
            raw = sct.grab(mon)
            img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        return _resize_jpeg_area(img, max_area, quality)
    except Exception as e:
        logger.error("Live-view frame capture/encode failed: %s", e)
        return None


def _upload_frame(put_url: str, frame_bytes: bytes) -> bool:
    import requests  # already a dependency of the main agent (screenshot_capture.py)
    try:
        r = requests.put(put_url, data=frame_bytes, headers={"Content-Type": "image/jpeg"}, timeout=10)
        return r.status_code in (200, 204)
    except Exception as e:
        logger.warning("Live-view frame upload failed: %s", e)
        return False


def _run_session(user_id: str, api_key: str, session_id: str) -> None:
    presign = _get_live_presign(user_id, api_key)
    if not presign or "live" not in presign:
        logger.error("Could not get a presign url for session %s; aborting", session_id)
        return

    put_url = presign["live"]["url"]
    deadline = time.monotonic() + config.LIVE_VIEW_SESSION_MAX_SECONDS
    logger.info("Live view session %s starting", _sid(session_id))

    # Primary transport: Supabase Realtime broadcast ("live CCTV" — frames
    # reach the admin's browser in a few hundred ms). The R2 presigned-PUT
    # path stays alive underneath at a slow cadence as the fallback for
    # transport failures and for admin panels that only poll R2. Any WS
    # setup/streaming failure degrades to the original R2-only loop for the
    # remainder of the session — never a dead session.
    try:
        asyncio.run(_stream_session_ws(user_id, api_key, session_id, put_url, deadline))
    except SystemExit:
        raise
    except Exception as e:
        logger.warning("Realtime streaming unavailable (%s: %s) — R2-only fallback", type(e).__name__, e)
        _stream_session_r2(user_id, api_key, session_id, put_url, deadline)

    logger.info("Live view session %s finished", _sid(session_id))


def _sid(session_id: Optional[str]) -> str:
    """Truncate a session id for logging. The full UUID is a bearer
    capability for the broadcast channel, and live_view.log is readable by
    the (standard-user) employee — never write the whole id to disk."""
    return (session_id or "?")[:8]


def _ack_session(user_id: str, api_key: str, session_id: str) -> None:
    """Tell the backend this session's first frame actually went out — flips
    the row from 'requested' to 'active' so the admin panel can distinguish
    "agent is streaming" from "agent never showed up". Best-effort: a failed
    ack only costs the panel that distinction, never the stream itself."""
    _call_agent_api("live_view_ack", user_id, api_key, {"session_id": session_id})


def _session_ended(user_id: str, api_key: str, session_id: str) -> bool:
    """Shared end-of-session check for both transports: honor an in-flight
    agent update (exits the process), then ask the server whether this
    session is still the active one. A None response (network blip) does NOT
    end the session — only an explicit active=False / session_id mismatch."""
    _stand_down_if_updating()
    status = _call_agent_api("check_live_view", user_id, api_key)
    if status is None:
        logger.warning("check_live_view failed during session %s; continuing", _sid(session_id))
        return False
    if not status.get("active") or status.get("session_id") != session_id:
        logger.info("Live view session %s ended (admin stop or expiry)", _sid(session_id))
        return True
    return False


async def _stream_session_ws(
    user_id: str, api_key: str, session_id: str, put_url: str, deadline: float,
) -> None:
    """Websocket streaming loop. Raises on connect/join failure so the caller
    falls back to R2; once streaming, socket-level send errors are tolerated
    briefly and only repeated failures abort to the fallback.

    NOTE realtime-py semantics (verified against 2.28 source): subscribe()
    reports join success/failure ONLY through its callback — it does not
    raise — and send_broadcast() is fire-and-forget (a server-side payload
    rejection never raises locally). Hence the explicit join confirmation
    below and the client-side payload-size guard instead of trusting
    exceptions."""
    from realtime import AsyncRealtimeClient

    ws_url = config.SUPABASE_URL.replace("https://", "wss://") + "/realtime/v1"
    client = AsyncRealtimeClient(ws_url, config.SUPABASE_KEY, auto_reconnect=True)
    await client.connect()
    channel = client.channel(f"live_view:{session_id}")

    # Join confirmation: wait for the server to actually accept the join.
    # Without this, a rejected/timed-out join looks "healthy" and the whole
    # session streams into the void with the R2 fallback never engaged.
    join_done = asyncio.Event()
    join_state: dict = {"ok": False, "error": None}

    def _on_join(state, err):  # runs on the client's listen task (same loop)
        name = getattr(state, "name", str(state)).upper()
        if "SUBSCRIBED" in name:
            join_state["ok"] = True
            join_done.set()
        elif any(k in name for k in ("ERROR", "TIMED", "CLOSED")):
            join_state["error"] = err
            join_done.set()

    await channel.subscribe(_on_join)
    await asyncio.wait_for(join_done.wait(), timeout=15)  # TimeoutError → R2 fallback
    if not join_state["ok"]:
        raise RuntimeError(f"Realtime join failed: {join_state['error']}")
    logger.info("Realtime channel joined for session %s", _sid(session_id))

    next_status_check = time.monotonic()
    next_r2_upload = time.monotonic()
    consecutive_send_failures = 0
    oversize_logged = False
    r2_task = None  # keep-warm upload runs off-loop so a slow PUT never stalls frames
    frames_sent = 0
    locked_logged = False
    ack_task = None  # hold a ref — an unreferenced asyncio task can be GC'd mid-flight

    try:
        while time.monotonic() < deadline:
            if time.monotonic() >= next_status_check:
                next_status_check = time.monotonic() + config.LIVE_VIEW_POLL_INTERVAL_SECONDS
                if await asyncio.to_thread(_session_ended, user_id, api_key, session_id):
                    return

            if await asyncio.to_thread(_workstation_is_locked):
                # Logged (once per locked stretch) because this is the ONE
                # silent no-frames path: OpenInputDesktop also returns NULL
                # when this process runs in a non-interactive context (e.g.
                # a scheduled task registered under a different account), in
                # which case every frame is skipped with nothing in the log.
                if not locked_logged:
                    logger.warning(
                        "Session %s: input desktop not accessible (locked, or "
                        "non-interactive process context) — skipping frames",
                        _sid(session_id),
                    )
                    locked_logged = True
                await asyncio.sleep(config.LIVE_VIEW_WS_FRAME_INTERVAL_SECONDS)
                continue
            locked_logged = False

            frame = await asyncio.to_thread(
                _capture_frame_bytes,
                config.LIVE_VIEW_WS_MAX_AREA_PX,
                config.LIVE_VIEW_WS_JPEG_QUALITY,
            )
            if frame is None:
                await asyncio.sleep(config.LIVE_VIEW_WS_FRAME_INTERVAL_SECONDS)
                continue

            # Payload-size guard: Supabase Realtime silently drops messages
            # over its cap (fire-and-forget send — no local error), so an
            # oversized frame must be caught HERE. High-entropy screens can
            # blow past the average budget; re-capture smaller once, then
            # skip the frame if it's still too large (the next frame gets
            # another chance — busy content varies frame to frame).
            b64 = base64.b64encode(frame).decode("ascii")
            if len(b64) > config.LIVE_VIEW_WS_MAX_B64_CHARS:
                frame = await asyncio.to_thread(
                    _capture_frame_bytes, config.LIVE_VIEW_WS_MAX_AREA_PX // 2, 40,
                )
                b64 = base64.b64encode(frame).decode("ascii") if frame else ""
                if not b64 or len(b64) > config.LIVE_VIEW_WS_MAX_B64_CHARS:
                    if not oversize_logged:
                        logger.warning("Frames exceed WS payload budget even after shrink; skipping oversized frames")
                        oversize_logged = True
                    await asyncio.sleep(config.LIVE_VIEW_WS_FRAME_INTERVAL_SECONDS)
                    continue

            try:
                await channel.send_broadcast("frame", {"b64": b64})
                consecutive_send_failures = 0
                frames_sent += 1
                if frames_sent == 1:
                    logger.info(
                        "Session %s: first frame broadcast (%d b64 chars)",
                        _sid(session_id), len(b64),
                    )
                    ack_task = asyncio.create_task(
                        asyncio.to_thread(_ack_session, user_id, api_key, session_id)
                    )
                elif frames_sent % 100 == 0:
                    logger.info("Session %s: %d frames broadcast", _sid(session_id), frames_sent)
            except Exception as e:
                consecutive_send_failures += 1
                logger.warning("Broadcast send failed (%s/5): %s", consecutive_send_failures, e)
                if consecutive_send_failures >= 5:
                    # Hand the remainder of the session to the R2 loop.
                    raise

            # Slow keep-warm R2 upload so URL-polling viewers still work.
            # Fire-and-forget with an in-flight guard: a slow PUT (up to its
            # 10s timeout) must never block the 0.4s frame cadence or delay
            # the admin-stop check above.
            if frame is not None and time.monotonic() >= next_r2_upload and (r2_task is None or r2_task.done()):
                r2_task = asyncio.create_task(asyncio.to_thread(_upload_frame, put_url, frame))
                next_r2_upload = time.monotonic() + config.LIVE_VIEW_R2_FALLBACK_INTERVAL_SECONDS

            await asyncio.sleep(config.LIVE_VIEW_WS_FRAME_INTERVAL_SECONDS)
    finally:
        try:
            await client.close()
        except Exception:
            pass


def _stream_session_r2(
    user_id: str, api_key: str, session_id: str, put_url: str, deadline: float,
) -> None:
    """Original polling transport — R2 PUT per frame. Used when the websocket
    path is unavailable (network policy, Realtime quota, library failure)."""
    next_status_check = time.monotonic()
    frames_uploaded = 0
    locked_logged = False

    while time.monotonic() < deadline:
        if time.monotonic() >= next_status_check:
            next_status_check = time.monotonic() + config.LIVE_VIEW_POLL_INTERVAL_SECONDS
            if _session_ended(user_id, api_key, session_id):
                return

        if _workstation_is_locked():
            # See the twin comment in _stream_session_ws — this is the one
            # silent no-frames path, so it must leave a trace in the log.
            if not locked_logged:
                logger.warning(
                    "Session %s: input desktop not accessible (locked, or "
                    "non-interactive process context) — skipping frames",
                    _sid(session_id),
                )
                locked_logged = True
            time.sleep(config.LIVE_VIEW_FRAME_INTERVAL_SECONDS)
            continue
        locked_logged = False

        frame = _capture_frame_bytes()
        if frame is not None and _upload_frame(put_url, frame):
            frames_uploaded += 1
            if frames_uploaded == 1:
                logger.info("Session %s: first frame uploaded to R2", _sid(session_id))
                _ack_session(user_id, api_key, session_id)
            elif frames_uploaded % 100 == 0:
                logger.info("Session %s: %d frames uploaded", _sid(session_id), frames_uploaded)

        time.sleep(config.LIVE_VIEW_FRAME_INTERVAL_SECONDS)


def _poll_loop(user_id: str, api_key: str) -> None:
    """Active-mode loop (feature on): watch for sessions every
    ~LIVE_VIEW_IDLE_POLL_INTERVAL_SECONDS.

    Returns (instead of running forever) when the server explicitly reports
    the feature has been turned OFF — the caller then drops back to the slow
    dormant cadence. A missing feature_enabled field (older backend, or the
    in-session response which never carries it) keeps the loop running,
    matching the pre-flag behavior exactly.
    """
    while True:
        _stand_down_if_updating()
        try:
            status = _call_agent_api("check_live_view", user_id, api_key)
            if status and status.get("active"):
                _run_session(user_id, api_key, status.get("session_id"))
            elif status is not None and status.get("feature_enabled") is False:
                logger.info("live_view feature turned off for this company; going dormant.")
                return
        except Exception:
            logger.exception("Unhandled error in live-view poll loop")
        time.sleep(config.LIVE_VIEW_IDLE_POLL_INTERVAL_SECONDS)


def _feature_enabled(user_id: str, api_key: str) -> Optional[bool]:
    """Resolve the live_view feature flag without get_config.

    get_config is OFF LIMITS for recurring use from this process: on the
    backend it atomically claims pending agent_commands (upload_logs etc.)
    for whoever calls it, so polling it here would steal commands from the
    main agent. check_live_view is side-effect free and now carries
    feature_enabled on its no-session branch.

    Returns True/False, or None when it can't tell (network failure, or an
    older backend that doesn't send the field yet).
    """
    status = _call_agent_api("check_live_view", user_id, api_key)
    if status is None:
        return None
    if status.get("active"):
        # An open session can only exist when the feature is on.
        return True
    fe = status.get("feature_enabled")
    return bool(fe) if fe is not None else None


def main() -> None:
    _setup_logging()

    if not _ensure_single_instance():
        logger.info("Another TimeTrackLiveView instance is already running. Exiting.")
        return

    user_id, api_key = _load_credentials()
    if not user_id or not api_key:
        logger.error("No credentials found; exiting.")
        return

    logger.info("TimeTrackLiveView started for user=%s", user_id)

    # Feature gate — previously checked ONCE at boot (via get_config) with a
    # permanent exit when off, relying on the minute-interval Scheduled Task
    # to re-spawn and re-check. Now a dormant loop: the process stays alive
    # and re-checks every LIVE_VIEW_DORMANT_RECHECK_SECONDS, so toggling the
    # feature on takes effect within ~5 minutes even where the task never
    # re-fires (e.g. machines where the process was spawned directly by the
    # main agent because the task was missing). Also kills the per-minute
    # boot-check-exit process churn on feature-off machines.
    checked_once = False
    while True:
        enabled = _feature_enabled(user_id, api_key)
        if enabled is None and not checked_once:
            # Old backend without feature_enabled (or a boot-time network
            # blip): fall back to the original one-shot get_config check.
            # Deliberately once, not recurring — see _feature_enabled on why
            # get_config must not be polled from this process.
            cfg = _call_agent_api("get_config", user_id, api_key, timeout=15)
            if cfg is not None:
                enabled = str(cfg.get("live_view_enabled", "false")).lower() == "true"
        checked_once = True

        if enabled:
            _poll_loop(user_id, api_key)  # returns only if the feature is turned off
        else:
            # Dormant sleep in short slices so a mid-sleep agent update
            # never waits behind us — see _stand_down_if_updating.
            slept = 0.0
            while slept < config.LIVE_VIEW_DORMANT_RECHECK_SECONDS:
                _stand_down_if_updating()
                time.sleep(15)
                slept += 15


if __name__ == "__main__":
    main()
