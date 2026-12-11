"""
Mock Supabase Service
Drop-in replacement that stores everything locally in JSON.
Used for testing without Supabase credentials.
"""

import logging
import json
import os
import socket
import uuid
from datetime import datetime, timezone
from typing import Optional

import config

logger = logging.getLogger(__name__)

DATA_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "logs", "mock_data.json")


class MockSupabaseService:
    def __init__(self):
        self._user_id = "test-employee-001"
        self._api_key = "mock-api-key"
        self._attendance_id: Optional[str] = None
        self._idle_start_id: Optional[str] = None
        self._hostname = socket.gethostname()
        self._agent_version = config.AGENT_VERSION
        self._data = {"attendance_records": [], "activity_logs": [], "idle_events": [], "break_logs": [], "heartbeats": 0}
        self._load_data()

    def _load_data(self):
        try:
            if os.path.exists(DATA_FILE):
                with open(DATA_FILE, "r") as f:
                    self._data = json.load(f)
        except Exception:
            pass

    def _save_data(self):
        os.makedirs(os.path.dirname(DATA_FILE), exist_ok=True)
        with open(DATA_FILE, "w") as f:
            json.dump(self._data, f, indent=2, default=str)

    def connect(self) -> bool:
        logger.info("[MOCK] Connected to local storage")
        return True

    def set_credentials(self, user_id: str, api_key: str):
        self._user_id = user_id
        self._api_key = api_key

    def load_credentials(self) -> bool:
        logger.info(f"[MOCK] Using test credentials: {self._user_id}")
        return True

    def register_agent(self) -> bool:
        logger.info(f"[MOCK] Agent registered: {self._hostname}")
        return True

    def lookup_employee(self) -> Optional[str]:
        logger.info(f"[MOCK] Employee: {self._user_id}")
        return self._user_id

    def punch_in(self) -> Optional[str]:
        self._attendance_id = str(uuid.uuid4())
        record = {
            "id": self._attendance_id,
            "user_id": self._user_id,
            "punch_in": datetime.now(timezone.utc).isoformat(),
            "punch_out": None,
            "status": "active",
            "total_hours": None,
        }
        self._data["attendance_records"].append(record)
        self._save_data()
        logger.info(f"[MOCK] Punched IN — attendance: {self._attendance_id[:8]}...")
        return self._attendance_id

    def punch_out(self, reason: str = "system_shutdown") -> bool:
        if not self._attendance_id:
            return False
        for r in self._data["attendance_records"]:
            if r["id"] == self._attendance_id:
                punch_in = datetime.fromisoformat(r["punch_in"])
                now = datetime.now(timezone.utc)
                r["punch_out"] = now.isoformat()
                r["status"] = "completed"
                r["total_hours"] = round((now - punch_in).total_seconds() / 3600, 2)
                break
        self._data["activity_logs"].append({
            "user_id": self._user_id,
            "action": "punch_out",
            "details": {"source": "agent", "reason": reason},
            "created_at": datetime.now(timezone.utc).isoformat(),
        })
        self._save_data()
        logger.info(f"[MOCK] Punched OUT — reason: {reason}")
        self._attendance_id = None
        return True

    def send_heartbeat(self) -> bool:
        self._data["heartbeats"] = self._data.get("heartbeats", 0) + 1
        self._save_data()
        return True

    def log_idle_start(self) -> bool:
        self._idle_start_id = str(uuid.uuid4())
        self._data["idle_events"].append({
            "id": self._idle_start_id,
            "user_id": self._user_id,
            "attendance_id": self._attendance_id,
            "idle_start": datetime.now(timezone.utc).isoformat(),
            "idle_end": None,
            "duration_minutes": None,
        })
        self._data["activity_logs"].append({
            "user_id": self._user_id,
            "action": "idle_start",
            "details": {"source": "agent"},
            "created_at": datetime.now(timezone.utc).isoformat(),
        })
        self._save_data()
        logger.info(f"[MOCK] Idle START — {self._idle_start_id[:8]}...")
        return True

    def flag_injected_input(self, seconds: float = 0.0) -> bool:
        logger.info("[MOCK] Injected-input activity flagged (%.0fs)", seconds)
        return True

    def log_idle_end(self, break_reason: str) -> bool:
        # Close idle event
        for evt in self._data["idle_events"]:
            if evt["id"] == self._idle_start_id:
                now = datetime.now(timezone.utc)
                idle_start = datetime.fromisoformat(evt["idle_start"])
                evt["idle_end"] = now.isoformat()
                evt["duration_minutes"] = round((now - idle_start).total_seconds() / 60, 2)
                break

        # Log break
        self._data["break_logs"].append({
            "id": str(uuid.uuid4()),
            "user_id": self._user_id,
            "attendance_id": self._attendance_id,
            "custom_reason": break_reason,
            "status": "completed",
            "started_at": datetime.now(timezone.utc).isoformat(),
            "ended_at": datetime.now(timezone.utc).isoformat(),
        })
        self._data["activity_logs"].append({
            "user_id": self._user_id,
            "action": "idle_end",
            "details": {"source": "agent", "break_reason": break_reason},
            "created_at": datetime.now(timezone.utc).isoformat(),
        })
        self._save_data()
        logger.info(f"[MOCK] Idle END — break reason: {break_reason}")
        return True

    def log_activity(self, keyboard_count: int, mouse_count: int) -> bool:
        self._data["activity_logs"].append({
            "user_id": self._user_id,
            "action": "activity_summary",
            "details": {"keyboard": keyboard_count, "mouse": mouse_count, "source": "agent"},
            "created_at": datetime.now(timezone.utc).isoformat(),
        })
        self._save_data()
        return True

    def get_break_types(self) -> list:
        return [{"id": "mock-1", "name": bt} for bt in config.BREAK_REASONS]

    def get_config(self) -> dict:
        return {"idle_threshold_seconds": str(config.IDLE_TIMEOUT_SECONDS)}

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
        return True
