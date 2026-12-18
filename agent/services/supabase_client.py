"""
Supabase Client Service
Communicates with the admin panel via the agent-api Edge Function.
All writes go through the API which uses service_role key server-side,
so RLS is handled properly.
"""

import logging
import socket
import platform
import json
import urllib.request
import urllib.error
from datetime import datetime, timedelta, timezone
from typing import Optional

import config
from services.retry_queue import RetryQueue, SENT, RETRY, DROP

logger = logging.getLogger(__name__)

# Actions that should be queued and retried on network failure
# (data-preserving actions — heartbeats and status checks are excluded
# since they're ephemeral and re-sent frequently)
RETRYABLE_ACTIONS = {"idle_start", "idle_end", "log_break"}

# HTTP statuses that mean "this request itself is invalid" — sending the
# exact same payload again can never succeed, so the retry queue drops it.
# Everything else (5xx, 429, 401/403 during a key rotation, etc.) is kept
# and retried, which is the conservative choice.
TERMINAL_HTTP_CODES = {400, 404, 409, 422}

# Result kinds from _send()
_OK = "ok"
_NETWORK = "network"        # no response at all (offline, DNS, timeout)
_HTTP_RETRY = "http_retry"  # server answered with a retryable error
_HTTP_TERMINAL = "http_terminal"
_API_ERROR = "api_error"    # 200 but success=false


class SupabaseService:
    def __init__(self):
        self._user_id: Optional[str] = None
        self._api_key: Optional[str] = None
        self._attendance_id: Optional[str] = None
        self._hostname = socket.gethostname()
        self._agent_version = config.AGENT_VERSION
        self._idle_start_id: Optional[str] = None
        # Most recent shift-state value, updated by main.py whenever the
        # CalendarGate state machine transitions. Sent on every API call so
        # the server-side heartbeat upsert (in agent-api/index.ts) carries
        # it without us threading the value through each method.
        self._agent_state: Optional[str] = None
        # Base URL for the edge function
        self._api_url = f"{config.SUPABASE_URL}/functions/v1/agent-api"
        # Retry queue for failed API calls (network outages)
        self._retry_queue = RetryQueue()
        # Optional callback invoked when the backend reports there is no
        # active attendance session for an action that requires one
        # (screenshot/idle_start). Lets the agent recover a session that was
        # closed server-side while it still believed it was tracking.
        self._on_session_lost = None

    def set_session_lost_callback(self, callback) -> None:
        """Register the 'session closed underneath us' recovery callback.

        Called from main.py. Invoked from whatever thread made the failing
        API call, so the callback must be cheap and thread-safe (it just
        flags state + wakes the shift-state loop — no network in it).
        """
        self._on_session_lost = callback

    def set_agent_state(self, state: Optional[str]) -> None:
        """Record the agent's shift-state so subsequent API calls include it.

        Called by main.py from the state machine. The value flows to the
        server via the standard `data` block on every API call — the
        heartbeat upsert (and only the heartbeat upsert) reads it.
        """
        self._agent_state = state

    def connect(self) -> bool:
        """Load config — actual connection happens on first API call."""
        if not config.SUPABASE_URL or "YOUR_PROJECT" in config.SUPABASE_URL:
            logger.error("Supabase URL not configured")
            return False
        logger.info(f"Agent API URL: {self._api_url}")
        return True

    def set_credentials(self, user_id: str, api_key: str):
        """Set the user_id and agent API key (from config file written by installer)."""
        self._user_id = user_id
        self._api_key = api_key
        logger.info(f"Credentials set for user: {user_id}")

    def load_credentials(self) -> bool:
        """Load user_id and api_key from the local agent_credentials file."""
        import os
        import sys
        # When running as PyInstaller exe, use the exe's directory
        if getattr(sys, "frozen", False):
            base_dir = os.path.dirname(sys.executable)
        else:
            base_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        cred_path = os.path.join(base_dir, "agent_credentials.json")
        try:
            with open(cred_path, "r") as f:
                creds = json.load(f)
            self._user_id = creds["user_id"]
            self._api_key = creds["api_key"]
            logger.info(f"Credentials loaded for user: {self._user_id}")
            return True
        except FileNotFoundError:
            logger.error(f"Credentials file not found: {cred_path}")
            return False
        except Exception as e:
            logger.error(f"Failed to load credentials: {e}")
            return False

    def _call_api(self, action: str, data: dict = None, timeout: int = 15, _is_retry: bool = False) -> Optional[dict]:
        """Call the agent-api edge function.
        If the call fails due to a network error, the action is queued for retry
        (only for data-preserving actions listed in RETRYABLE_ACTIONS).

        Ordering guard: if older idle/break events are still waiting in the
        retry queue, a new one is queued BEHIND them instead of being sent
        directly. Otherwise an idle_end could reach the server before its
        own idle_start and get paired with an old orphan idle event — the
        fake 5h+ break bug. The queued copy carries event_time, so the
        server still records the real time; nothing is lost, it just
        arrives in the right order.
        """
        if (
            not _is_retry
            and action in RETRYABLE_ACTIONS
            and self._retry_queue.size() > 0
        ):
            logger.info(
                f"{action}: earlier events still queued — queuing behind them to keep order"
            )
            self._retry_queue.add(action, data or {})
            self._retry_queue.kick()
            return None

        kind, result = self._send(action, data, timeout)
        if kind == _NETWORK and not _is_retry and action in RETRYABLE_ACTIONS:
            # Queue retryable actions on network failure (only if not already a retry)
            self._retry_queue.add(action, data or {})
        return result if kind == _OK else None

    def _call_api_from_queue(self, action: str, data: dict) -> str:
        """Used by the retry queue: same request, but reports SENT/RETRY/DROP."""
        kind, _ = self._send(action, data, 15)
        if kind == _OK:
            return SENT
        if kind == _HTTP_TERMINAL:
            return DROP
        return RETRY

    def _send(self, action: str, data: Optional[dict], timeout: int):
        """Do one HTTP request. Returns (kind, result) — see _OK/_NETWORK/..."""
        payload = {
            "action": action,
            "user_id": self._user_id,
            "data": {
                "hostname": self._hostname,
                "agent_version": self._agent_version,
                # Only include agent_state once it's been set — older
                # servers ignore unknown fields, but sending None on every
                # call would clobber the column unnecessarily.
                **({"agent_state": self._agent_state} if self._agent_state else {}),
                **(data or {}),
            },
        }

        body = json.dumps(payload).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self._api_key}",
            "apikey": config.SUPABASE_KEY,
        }

        req = urllib.request.Request(self._api_url, data=body, headers=headers, method="POST")

        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                result = json.loads(resp.read().decode("utf-8"))
                if result.get("success"):
                    # Distinguish "API succeeded with no data" from "API failed":
                    # both used to collapse to None, which made successful
                    # punch_outs look silent in the log when the server had
                    # nothing to close. Empty dict is truthy enough for the
                    # `if result is not None` guards, and `{}.get(k)` still
                    # returns None for callers that need a specific field.
                    data = result.get("data")
                    return _OK, (data if data is not None else {})
                else:
                    logger.error(f"API error ({action}): {result.get('error')}")
                    return _API_ERROR, None
        except urllib.error.HTTPError as e:
            error_body = e.read().decode("utf-8") if e.fp else str(e)
            logger.error(f"API HTTP error ({action}): {e.code} - {error_body}")
            # The server reports no open attendance row while the agent still
            # believes it's tracking — the session was closed server-side
            # underneath us (a slow/timed-out punch_out landing after our
            # punch_in, or a rapid sleep/wake burst). Without reacting, every
            # later screenshot/idle_start 400s for the rest of the shift
            # (zombie). Signal the agent so it can re-establish the session.
            # The callback is guarded agent-side (only acts while it thinks
            # it's tracking) so a stray 400 can't spawn a spurious session.
            if (
                e.code == 400
                and "No active attendance session" in error_body
                and self._on_session_lost is not None
            ):
                try:
                    self._on_session_lost()
                except Exception as cb_err:
                    logger.error(f"on_session_lost callback failed: {cb_err}")
            kind = _HTTP_TERMINAL if e.code in TERMINAL_HTTP_CODES else _HTTP_RETRY
            return kind, None
        except Exception as e:
            logger.error(f"API call failed ({action}): {e}")
            return _NETWORK, None

    def start_retry_processor(self):
        """Start background thread that retries queued API calls when network returns."""
        self._retry_queue.start_background(
            api_caller=self._call_api_from_queue,
            interval_seconds=60,
        )

    def register_agent(self) -> bool:
        """Send initial heartbeat to register the agent."""
        result = self._call_api("check_status")
        if result is not None:
            logger.info("Agent registered (heartbeat sent)")
            # If already punched in, resume that session
            if result.get("punched_in") and result.get("record"):
                self._attendance_id = result["record"]["id"]
                logger.info(f"Resuming existing session: {self._attendance_id}")
            return True
        return False

    def lookup_employee(self) -> Optional[str]:
        """Verify user_id is valid by checking status."""
        if not self._user_id:
            logger.error("No user_id configured")
            return None
        # check_status will succeed if user exists
        result = self._call_api("check_status")
        if result is not None:
            logger.info(f"Employee verified: {self._user_id}")
            return self._user_id
        return None

    def punch_in(self) -> Optional[str]:
        """Record punch-in via API."""
        result = self._call_api("punch_in")
        if result and result.get("id"):
            self._attendance_id = result["id"]
            logger.info(f"Punched in: attendance {self._attendance_id}")
            return self._attendance_id
        return None

    def punch_out(self, reason: str = "system_shutdown") -> bool:
        """Record punch-out via API. Uses a short timeout for shutdown scenarios."""
        # Use a shorter timeout during shutdown so the call completes before
        # Windows kills the process (~5 seconds grace period)
        timeout = 5 if reason in ("system_shutdown", "user_logoff", "process_exit") else 15
        result = self._call_api("punch_out", {"reason": reason}, timeout=timeout)
        if result is not None:
            logger.info(f"Punched out, reason: {reason}")
            self._attendance_id = None
            return True
        # Even if API fails, clear local state
        self._attendance_id = None
        return False

    def send_heartbeat(self) -> bool:
        """Send heartbeat — any API call updates the heartbeat server-side."""
        result = self._call_api("check_status")
        return result is not None

    def complete_command(
        self,
        command_id: str,
        status: str,
        result: Optional[dict] = None,
        error: Optional[str] = None,
    ) -> bool:
        """Report completion of a server-queued command (upload_logs etc.).

        Server transitions the row from 'running' to 'done'/'failed'.
        Returns True if the API call succeeded (regardless of whether
        the row actually transitioned — server may have already
        expired it). False on network/HTTP error.
        """
        payload: dict = {"command_id": command_id, "status": status}
        if result is not None:
            payload["result"] = result
        if error is not None:
            payload["error"] = error
        resp = self._call_api("complete_command", payload)
        return resp is not None

    def log_idle_start(self, os_idle_seconds: float = 0.0) -> bool:
        """Log idle start via API. Stores the idle event ID for later update.

        os_idle_seconds: how long the user had been idle when detection
        fired. Used to back-date the locally-stored idle-start timestamp
        so the break duration computed at log_idle_end reflects the real
        idle window, not just the time spent in the dialog.
        """
        # Back-date to when the user actually went idle, not when the
        # agent noticed. Floors at 0 in case of clock weirdness.
        back = max(float(os_idle_seconds or 0.0), 0.0)
        self._idle_start_time = datetime.now(timezone.utc) - timedelta(seconds=back)
        result = self._call_api("idle_start")
        if result and result.get("id"):
            self._idle_start_id = result["id"]
            logger.info(
                f"Idle start logged: {self._idle_start_id} "
                f"(backdated {back:.1f}s)"
            )
            return True
        return False

    def flag_injected_input(self, seconds: float = 0.0) -> bool:
        """Report suspected mouse-jiggler / activity-simulator use.

        The backend flags the active attendance record so it surfaces as a
        badge on the Activity Logs row. Best-effort and fire-and-forget — not
        queued for retry (the next detection episode re-reports naturally).
        """
        result = self._call_api("flag_injected_input", {"seconds": int(max(0.0, seconds))})
        if result is not None:
            logger.warning("Reported suspected injected-input activity (%.0fs)", seconds)
            return True
        return False

    def log_idle_end(self, break_reason: str) -> bool:
        """Log idle end via API, then log the break with reason."""
        # Close the idle event
        result = self._call_api("idle_end")

        # Compute duration locally from stored idle_start_time (reliable even
        # if the API call failed or was queued for retry)
        idle_duration = 0
        if getattr(self, "_idle_start_time", None):
            elapsed = (datetime.now(timezone.utc) - self._idle_start_time).total_seconds() / 60
            idle_duration = round(elapsed, 2)
            logger.info(f"Idle duration (local): {idle_duration} min")
        elif result and result.get("duration_minutes"):
            idle_duration = result["duration_minutes"]
            logger.info(f"Idle end logged, duration: {idle_duration} min")

        # Log the break with reason
        break_result = self._call_api("log_break", {
            "custom_reason": break_reason,
            "duration_minutes": idle_duration,
        })
        if break_result:
            logger.info(f"Break logged: {break_reason}")
            return True
        return False

    def get_screenshot_presign(self) -> Optional[dict]:
        """Call presign-screenshot edge function to get presigned R2 PUT URLs.
        Returns {id, full: {url, key}, thumb: {url, key}, expires_at} or None.
        """
        if not self._user_id or not self._api_key:
            return None
        url = f"{config.SUPABASE_URL}/functions/v1/presign-screenshot"
        body = json.dumps({"user_id": self._user_id}).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self._api_key}",
            "apikey": config.SUPABASE_KEY,
        }
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            logger.error(f"presign-screenshot failed: {e}")
            return None

    def log_screenshot(self, r2_key: str, captured_at: str) -> bool:
        """Record the screenshot metadata row after a successful R2 upload."""
        result = self._call_api("screenshot", {"r2_key": r2_key, "captured_at": captured_at})
        return result is not None

    def get_break_types(self) -> list:
        """Fetch available break types from admin config."""
        result = self._call_api("get_break_types")
        if result:
            return result
        return []

    def get_config(self) -> dict:
        """Fetch agent config from admin settings."""
        result = self._call_api("get_config")
        if result:
            return result
        return {}

    @property
    def employee_id(self):
        return self._user_id

    @property
    def session_id(self):
        return self._attendance_id

    @property
    def machine_id(self):
        return self._hostname

    @property
    def is_connected(self):
        return self._user_id is not None and self._api_key is not None
