"""
Calendar Gate
Decides whether the agent should be tracking *right now* based on the
employee's working days, the company holiday list, the shift start/end
time, and the per-company grace windows (early/late/overtime).

Three layers of gating:
  1. Day-level — is today a working day for this employee? (working_days,
     holidays). Returned by is_working_today().
  2. Anchor day — for cross-midnight night shifts, the date whose
     working_days entry governs *this moment*. So at 02:00 on Saturday
     for a 22:00-06:00 shift, the anchor is Friday — meaning if Friday
     is a working day, the agent keeps tracking through the early-morning
     hours even though "today" by the calendar is Saturday.
  3. Shift window — within a working day, is the current time inside the
     tracking window [shift_start - early_grace, shift_end + late_grace]?
     With an overtime extension, the window can extend further. Returned
     by get_shift_state().

Pure logic, no I/O. The server pushes working_days + holidays + shift
times + grace minutes via get_config; main.py calls update() after each
fetch and consults get_shift_state() to drive the state machine.
"""

import logging
import threading
from datetime import date, datetime, time, timedelta
from enum import Enum
from typing import NamedTuple, Optional

logger = logging.getLogger(__name__)

# Index matches Python's date.weekday() (Mon=0 … Sun=6)
_DOW_NAMES = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")

# Conservative default — keeps the agent running daily if the server
# hasn't pushed real data yet (first call before get_config completes).
_DEFAULT_WORKING_DAYS = frozenset(_DOW_NAMES)


class ShiftState(str, Enum):
    """The agent's current position relative to the configured shift window.

    Used by main.py to drive the tracking state machine. Mapped to string
    values so they're easy to log and ship via the agent_state heartbeat
    field.
    """
    OFF_DAY = "off_day"                  # holiday or non-working day
    BEFORE_SHIFT = "before_shift"        # working day, pre-early-grace
    IN_SHIFT = "in_shift"                # within [start-early, end]
    IN_LATE_GRACE = "in_late_grace"      # within [end, end+late_grace]
    IN_OVERTIME = "in_overtime"          # employee accepted extension
    AFTER_SHIFT = "after_shift"          # past all windows
    UNKNOWN = "unknown"                  # gate not yet initialized


class ShiftStateResult(NamedTuple):
    """Snapshot of the gate's current decision plus the next time it will change."""
    state: ShiftState
    next_transition_at: Optional[datetime]
    reason: Optional[str]  # human-readable label for tray/logs

    @property
    def should_track(self) -> bool:
        return self.state in (ShiftState.IN_SHIFT, ShiftState.IN_LATE_GRACE, ShiftState.IN_OVERTIME)


def _parse_hhmm(s) -> Optional[time]:
    """Parse 'HH:MM' or 'HH:MM:SS' → datetime.time. Returns None on bad input."""
    if not isinstance(s, str) or not s:
        return None
    try:
        parts = s.split(":")
        h = int(parts[0])
        m = int(parts[1]) if len(parts) > 1 else 0
        return time(h, m)
    except (ValueError, IndexError):
        return None


def _shift_time(t: time, ref: date) -> datetime:
    """Combine a time-of-day with a calendar date into a datetime."""
    return datetime.combine(ref, t)


class CalendarGate:
    def __init__(self):
        self._working_days: frozenset = _DEFAULT_WORKING_DAYS
        self._holidays: dict = {}  # 'YYYY-MM-DD' -> holiday name
        self._shift_start: Optional[time] = None
        self._shift_end: Optional[time] = None
        self._early_grace_minutes: int = 0
        self._late_grace_minutes: int = 0
        self._overtime_extension_minutes: int = 60
        self._lock = threading.Lock()
        self._initialized = False

    def update(self, working_days, holidays,
               shift_start=None, shift_end=None,
               early_grace_minutes=None,
               late_grace_minutes=None,
               overtime_extension_minutes=None) -> None:
        """Replace the cached calendar from a fresh get_config response.

        working_days: list of lowercase 3-letter day codes like ['mon','tue',…]
        holidays: list of {'date': 'YYYY-MM-DD', 'name': str}
        shift_start / shift_end: 'HH:MM' strings (or None to keep current behavior).
        early_grace_minutes / late_grace_minutes / overtime_extension_minutes:
            per-company grace settings; agents talking to older servers that
            don't send these get 0/0/60 (current behavior — no grace gate).
        """
        normalized_days = frozenset(
            d.lower() for d in (working_days or []) if isinstance(d, str)
        )
        if not normalized_days:
            logger.warning("Empty working_days from server, using default Mon-Sun")
            normalized_days = _DEFAULT_WORKING_DAYS

        normalized_holidays = {}
        for h in holidays or []:
            d = h.get("date") if isinstance(h, dict) else None
            n = h.get("name") if isinstance(h, dict) else None
            if isinstance(d, str) and d:
                normalized_holidays[d] = n or "Holiday"

        parsed_start = _parse_hhmm(shift_start)
        parsed_end = _parse_hhmm(shift_end)

        # Coerce grace values defensively — server might send strings, None,
        # or out-of-range numbers. We clamp to the same ranges as the DB
        # CHECK constraints so the agent never trusts a bad value.
        def _coerce(v, default, lo, hi):
            try:
                n = int(v) if v is not None else default
            except (TypeError, ValueError):
                n = default
            return max(lo, min(hi, n))

        early = _coerce(early_grace_minutes, 0, 0, 180)
        late = _coerce(late_grace_minutes, 0, 0, 180)
        overtime = _coerce(overtime_extension_minutes, 60, 15, 240)

        with self._lock:
            self._working_days = normalized_days
            self._holidays = normalized_holidays
            self._shift_start = parsed_start
            self._shift_end = parsed_end
            self._early_grace_minutes = early
            self._late_grace_minutes = late
            self._overtime_extension_minutes = overtime
            self._initialized = True

        cross = (
            parsed_start is not None
            and parsed_end is not None
            and parsed_start > parsed_end
        )
        logger.info(
            f"Calendar updated: working_days={sorted(normalized_days)}, "
            f"holidays={len(normalized_holidays)}, "
            f"shift={shift_start}-{shift_end}"
            + (" (crosses midnight)" if cross else "")
            + f", grace=[-{early}m,+{late}m], ot_chunk={overtime}m"
        )
        # Diagnostic snapshot — captures the values most useful for
        # debugging "agent thinks shift hasn't started yet" reports.
        # Specifically the device's tz offset, which is the most common
        # silent cause of a state-machine mismatch (admin sets shift in
        # IST, employee's laptop drifted to UTC, agent compares local
        # time to a naive `HH:MM` and lands BEFORE_SHIFT).
        now = datetime.now()
        try:
            tz_offset = now.astimezone().strftime("%z") or "naive"
        except Exception:
            tz_offset = "unknown"
        logger.info(
            f"Calendar diagnostics: now={now.isoformat()} "
            f"tz_offset={tz_offset} "
            f"parsed_start={parsed_start} parsed_end={parsed_end} "
            f"crosses_midnight={cross}"
        )

    # ── Anchor-day / day-level helpers ──────────────────────────────────────

    def _anchor_day(self, ref: datetime) -> date:
        """Pick the date whose working_days entry governs *this* moment.

        For a normal day shift (start <= end), or when shift times are
        unknown, the anchor is always the calendar date.

        For a cross-midnight shift (start > end), if we're in the
        early-morning window [00:00, shift_end + late_grace] we still
        belong to yesterday's shift instance — so the anchor is yesterday.
        The late_grace inclusion is what makes the gate not cut off
        night-shift employees one minute before their grace window ends.
        """
        with self._lock:
            s = self._shift_start
            e = self._shift_end
            late_grace = self._late_grace_minutes
        if s is None or e is None or s <= e:
            return ref.date()

        # Compute shift_end + late_grace as a time-of-day, clamped to 23:59
        # so we never wrap back into the shift_start region. In practice
        # late_grace never pushes past the shift_start of the same instance
        # (would require a >23h shift), so this clamp is purely defensive.
        e_minutes = e.hour * 60 + e.minute + late_grace
        if e_minutes >= 24 * 60:
            e_minutes = 24 * 60 - 1
        e_plus_grace = time(e_minutes // 60, e_minutes % 60)

        if ref.time() < e_plus_grace:
            return ref.date() - timedelta(days=1)
        return ref.date()

    def is_working_today(self, now: Optional[datetime] = None) -> bool:
        """True if the agent should be tracking right now.

        Despite the name, this evaluates the anchor day (see _anchor_day),
        so for night-shift employees it correctly returns True during the
        early-morning hours of a shift that started the previous day.

        Note: this is a day-level gate only. It does NOT consult the
        time-of-day shift window. Use get_shift_state() if you need the
        full state machine.
        """
        ref = now or datetime.now()
        anchor = self._anchor_day(ref)
        anchor_str = anchor.isoformat()
        dow = _DOW_NAMES[anchor.weekday()]
        with self._lock:
            if anchor_str in self._holidays:
                return False
            return dow in self._working_days

    def off_day_reason(self, now: Optional[datetime] = None) -> Optional[str]:
        """Human-readable reason if today is off, else None.

        Examples: "Holiday: Diwali", "Off day". None means "today is a working day".
        """
        ref = now or datetime.now()
        anchor = self._anchor_day(ref)
        anchor_str = anchor.isoformat()
        dow = _DOW_NAMES[anchor.weekday()]
        with self._lock:
            if anchor_str in self._holidays:
                return f"Holiday: {self._holidays[anchor_str]}"
            if dow not in self._working_days:
                return "Off day"
            return None

    def is_initialized(self) -> bool:
        """False until the first server fetch lands."""
        with self._lock:
            return self._initialized

    # ── Shift state machine ────────────────────────────────────────────────

    def get_shift_state(
        self,
        now: Optional[datetime] = None,
        overtime_until: Optional[datetime] = None,
    ) -> ShiftStateResult:
        """Compute the agent's position in the shift window state machine.

        Returns (state, next_transition_at, reason).
        next_transition_at is the wall-clock time when the state will next
        change — main.py uses this to sleep precisely until the next
        transition instead of polling.

        overtime_until: if the employee accepted an extension, the moment
        when the extension expires. If now < overtime_until, the gate
        reports IN_OVERTIME regardless of where we are vs. late_grace_end.
        """
        ref = now or datetime.now()
        anchor = self._anchor_day(ref)

        with self._lock:
            s = self._shift_start
            e = self._shift_end
            early = self._early_grace_minutes
            late = self._late_grace_minutes
            holiday_name = self._holidays.get(anchor.isoformat())
            dow = _DOW_NAMES[anchor.weekday()]
            is_working_dow = dow in self._working_days

        # Off-day gate first — overrides everything else.
        if holiday_name:
            return ShiftStateResult(
                state=ShiftState.OFF_DAY,
                next_transition_at=_next_midnight(ref),
                reason=f"Holiday: {holiday_name}",
            )
        if not is_working_dow:
            return ShiftStateResult(
                state=ShiftState.OFF_DAY,
                next_transition_at=_next_midnight(ref),
                reason="Off day",
            )

        # Without configured shift times we fall back to "track all day on
        # working days" — the pre-grace behavior. This keeps older tenants
        # who haven't filled in shift times from suddenly going dark.
        if s is None or e is None:
            return ShiftStateResult(
                state=ShiftState.IN_SHIFT,
                next_transition_at=_next_midnight(ref),
                reason=None,
            )

        # Build today's (or this instance's) shift boundaries as concrete
        # datetimes so we can compare against `ref` directly.
        if s <= e:
            # Normal day shift, all on the same calendar date.
            shift_start_dt = _shift_time(s, ref.date())
            shift_end_dt = _shift_time(e, ref.date())
        else:
            # Cross-midnight shift. _anchor_day already told us which
            # calendar date the shift_start lives on; the end is on the
            # following calendar date.
            shift_start_dt = _shift_time(s, anchor)
            shift_end_dt = _shift_time(e, anchor + timedelta(days=1))

        early_start_dt = shift_start_dt - timedelta(minutes=early)
        late_end_dt = shift_end_dt + timedelta(minutes=late)

        # Overtime takes precedence over late_grace / after_shift while
        # active. Caller is responsible for clearing overtime_until when
        # the extension lapses (or for granting a new one).
        if overtime_until is not None and ref < overtime_until:
            return ShiftStateResult(
                state=ShiftState.IN_OVERTIME,
                next_transition_at=overtime_until,
                reason=f"Overtime — ends at {overtime_until.strftime('%I:%M %p').lstrip('0')}",
            )

        if ref < early_start_dt:
            # Self-healing sanity check: with early_grace_minutes ≥ 0,
            # `early_start_dt ≤ shift_start_dt` always — so `ref <
            # early_start_dt` implies `ref < shift_start_dt`. If this
            # invariant is violated (config drift, stale cache, weird
            # tz on the device, future bug in this file), don't block
            # an employee whose shift has clearly started — log it
            # loudly and treat as IN_SHIFT. The log line carries all
            # inputs so admins can pin the root cause without
            # waiting for a repro.
            if ref >= shift_start_dt:
                logger.error(
                    "BEFORE_SHIFT impossibility detected — overriding to IN_SHIFT. "
                    f"ref={ref.isoformat()} "
                    f"shift_start_dt={shift_start_dt.isoformat()} "
                    f"shift_end_dt={shift_end_dt.isoformat()} "
                    f"early_grace={early}m late_grace={late}m "
                    f"anchor={anchor.isoformat()}"
                )
                return ShiftStateResult(
                    state=ShiftState.IN_SHIFT,
                    next_transition_at=shift_end_dt,
                    reason=f"Working — shift ends at {shift_end_dt.strftime('%I:%M %p').lstrip('0')}",
                )
            return ShiftStateResult(
                state=ShiftState.BEFORE_SHIFT,
                next_transition_at=early_start_dt,
                reason=f"Shift starts at {shift_start_dt.strftime('%I:%M %p').lstrip('0')}",
            )
        if ref < shift_end_dt:
            return ShiftStateResult(
                state=ShiftState.IN_SHIFT,
                next_transition_at=shift_end_dt,
                reason=f"Working — shift ends at {shift_end_dt.strftime('%I:%M %p').lstrip('0')}",
            )
        if ref < late_end_dt:
            return ShiftStateResult(
                state=ShiftState.IN_LATE_GRACE,
                next_transition_at=late_end_dt,
                reason=f"Late grace — ends at {late_end_dt.strftime('%I:%M %p').lstrip('0')}",
            )
        return ShiftStateResult(
            state=ShiftState.AFTER_SHIFT,
            next_transition_at=_next_midnight(ref),
            reason="Shift ended",
        )

    def natural_tracking_end(self, now: Optional[datetime] = None) -> Optional[datetime]:
        """Wall-clock end of the *automatic* tracking window for the current
        shift instance: shift_end + late_grace.

        Returns None when shift times aren't configured (the track-all-day
        fallback) — callers treat that as "no fixed end".

        Used by main.py's overtime grant: now that the "shift ending — extend?"
        popup fires ~5 min *before* shift end (while still IN_SHIFT), an
        extension measured from `now` would land inside the silent late-grace
        window and be a no-op. Extending from this value instead stacks the
        overtime on top of the grace. Mirrors the boundary math in
        get_shift_state exactly; deliberately a separate read so the core
        state path stays untouched.
        """
        ref = now or datetime.now()
        anchor = self._anchor_day(ref)
        with self._lock:
            s = self._shift_start
            e = self._shift_end
            late = self._late_grace_minutes
        if s is None or e is None:
            return None
        if s <= e:
            shift_end_dt = _shift_time(e, ref.date())
        else:
            shift_end_dt = _shift_time(e, anchor + timedelta(days=1))
        return shift_end_dt + timedelta(minutes=late)

    def overtime_extension_minutes(self) -> int:
        """How long each accepted extension lasts (admin-configurable)."""
        with self._lock:
            return self._overtime_extension_minutes

    # ── Wake-up scheduling helpers ─────────────────────────────────────────

    @staticmethod
    def seconds_until_next_midnight(now: Optional[datetime] = None) -> int:
        """Used by main.py to schedule the day-boundary re-check."""
        ref = now or datetime.now()
        return int((_next_midnight(ref) - ref).total_seconds())


def _next_midnight(ref: datetime) -> datetime:
    """Datetime of the next 00:00:05 boundary (5s past midnight buffer)."""
    tomorrow = (ref + timedelta(days=1)).replace(
        hour=0, minute=0, second=5, microsecond=0
    )
    return tomorrow
