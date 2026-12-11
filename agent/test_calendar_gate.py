"""Unit tests for agent.core.calendar_gate.

Two sets of tests:
  1. Legacy behavior tests — pin down day-level + anchor-day correctness
     so the night-shift logic added in feat/night-shift-anchor-day stays
     correct.
  2. Grace + shift-state tests — cover the new per-company grace windows
     (early/late/overtime) and the get_shift_state() state machine.

Run: python -m unittest agent/test_calendar_gate.py
"""

import unittest
from datetime import datetime, time

from agent.core.calendar_gate import CalendarGate, ShiftState, _parse_hhmm


def at(year, month, day, hour=0, minute=0):
    return datetime(year, month, day, hour, minute)


class ParseHHMMTests(unittest.TestCase):
    def test_basic_hhmm(self):
        self.assertEqual(_parse_hhmm("09:00"), time(9, 0))
        self.assertEqual(_parse_hhmm("23:59"), time(23, 59))
        self.assertEqual(_parse_hhmm("00:00"), time(0, 0))

    def test_hhmmss_extra_seconds_ignored(self):
        self.assertEqual(_parse_hhmm("09:00:00"), time(9, 0))

    def test_invalid_returns_none(self):
        self.assertIsNone(_parse_hhmm(""))
        self.assertIsNone(_parse_hhmm(None))
        self.assertIsNone(_parse_hhmm("not-a-time"))
        self.assertIsNone(_parse_hhmm("25:00"))  # hour out of range


class WorkingDayTests(unittest.TestCase):
    """is_working_today() — day-of-week + holiday gating."""

    def setUp(self):
        self.gate = CalendarGate()

    def test_default_is_seven_days_until_initialized(self):
        # Conservative default — keep tracking until server data arrives.
        # 2026-05-30 is a Saturday; should still be True pre-init.
        self.assertTrue(self.gate.is_working_today(at(2026, 5, 30)))

    def test_only_weekdays_when_mon_fri_configured(self):
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
        )
        # 2026-05-27 is a Wednesday
        self.assertTrue(self.gate.is_working_today(at(2026, 5, 27, 14, 0)))
        # 2026-05-30 is a Saturday
        self.assertFalse(self.gate.is_working_today(at(2026, 5, 30, 14, 0)))
        # 2026-05-31 is a Sunday
        self.assertFalse(self.gate.is_working_today(at(2026, 5, 31, 14, 0)))

    def test_holiday_returns_false_even_on_weekday(self):
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[{"date": "2026-05-27", "name": "Test Holiday"}],
        )
        self.assertFalse(self.gate.is_working_today(at(2026, 5, 27, 14, 0)))

    def test_empty_working_days_falls_back_to_default(self):
        # Empty list should NOT silently disable the agent every day.
        self.gate.update(working_days=[], holidays=[])
        self.assertTrue(self.gate.is_working_today(at(2026, 5, 30)))

    def test_off_day_reason_holiday(self):
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[{"date": "2026-05-27", "name": "Buddha Purnima"}],
        )
        reason = self.gate.off_day_reason(at(2026, 5, 27, 14, 0))
        self.assertEqual(reason, "Holiday: Buddha Purnima")

    def test_off_day_reason_weekend(self):
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
        )
        reason = self.gate.off_day_reason(at(2026, 5, 30, 14, 0))
        self.assertEqual(reason, "Off day")

    def test_off_day_reason_none_when_working(self):
        self.gate.update(working_days=["wed"], holidays=[])
        self.assertIsNone(self.gate.off_day_reason(at(2026, 5, 27, 14, 0)))


class AnchorDayDayShiftTests(unittest.TestCase):
    """For normal (non-cross-midnight) shifts, anchor day == calendar day."""

    def setUp(self):
        self.gate = CalendarGate()
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
            shift_start="09:00",
            shift_end="18:00",
        )

    def test_anchor_during_shift(self):
        # 2026-05-27 14:00 (Wed) — anchor is today
        self.assertEqual(
            self.gate._anchor_day(at(2026, 5, 27, 14, 0)).isoformat(),
            "2026-05-27",
        )

    def test_anchor_after_shift(self):
        self.assertEqual(
            self.gate._anchor_day(at(2026, 5, 27, 22, 0)).isoformat(),
            "2026-05-27",
        )

    def test_anchor_before_shift(self):
        self.assertEqual(
            self.gate._anchor_day(at(2026, 5, 27, 7, 0)).isoformat(),
            "2026-05-27",
        )


class AnchorDayNightShiftTests(unittest.TestCase):
    """For cross-midnight shifts, early-morning hours belong to yesterday."""

    def setUp(self):
        self.gate = CalendarGate()
        # 22:00–06:00 night shift, Mon–Fri working days
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
            shift_start="22:00",
            shift_end="06:00",
        )

    def test_evening_belongs_to_today(self):
        # 2026-05-27 23:30 (Wed evening) — anchor is Wed
        self.assertEqual(
            self.gate._anchor_day(at(2026, 5, 27, 23, 30)).isoformat(),
            "2026-05-27",
        )

    def test_early_morning_belongs_to_yesterday(self):
        # 2026-05-28 02:00 (Thu early morning) — anchor is Wed
        self.assertEqual(
            self.gate._anchor_day(at(2026, 5, 28, 2, 0)).isoformat(),
            "2026-05-27",
        )

    def test_exactly_shift_end_belongs_to_today(self):
        # At 06:00 exactly, we're past the shift_end check (< vs <=) — today.
        # This pins current behavior; the upcoming grace-aware change will
        # need to revisit this exact boundary.
        self.assertEqual(
            self.gate._anchor_day(at(2026, 5, 28, 6, 0)).isoformat(),
            "2026-05-28",
        )

    def test_friday_night_into_saturday_morning_still_friday(self):
        # 2026-05-29 is Friday. 2026-05-30 02:00 should anchor to Friday and
        # be a working day — even though the calendar date is Saturday.
        self.assertEqual(
            self.gate._anchor_day(at(2026, 5, 30, 2, 0)).isoformat(),
            "2026-05-29",
        )
        self.assertTrue(self.gate.is_working_today(at(2026, 5, 30, 2, 0)))

    def test_saturday_evening_is_off(self):
        # Saturday 23:00 — calendar Saturday, no anchor adjustment (post
        # shift_end check fails because shift_start is 22:00 < 23:00 anyway).
        # is_working_today() should return False since Saturday is not in
        # working_days.
        self.assertFalse(self.gate.is_working_today(at(2026, 5, 30, 23, 0)))


class UpdateRobustnessTests(unittest.TestCase):
    """update() should never crash on malformed server data."""

    def test_missing_shift_times_preserves_normal_behavior(self):
        gate = CalendarGate()
        gate.update(working_days=["mon"], holidays=[])
        # No shift configured — anchor is always the calendar day.
        self.assertEqual(
            gate._anchor_day(at(2026, 5, 27, 14, 0)).isoformat(),
            "2026-05-27",
        )

    def test_malformed_holiday_entries_skipped(self):
        gate = CalendarGate()
        gate.update(
            working_days=["mon"],
            holidays=[
                {"date": "2026-05-27", "name": "Good"},
                {"date": None, "name": "Bad"},
                "not-a-dict",
                {"name": "missing date"},
            ],
        )
        # Good holiday still registers; bad ones are silently dropped.
        self.assertEqual(
            gate.off_day_reason(at(2026, 5, 27, 14, 0)),
            "Holiday: Good",
        )

    def test_initialized_flag_flips(self):
        gate = CalendarGate()
        self.assertFalse(gate.is_initialized())
        gate.update(working_days=["mon"], holidays=[])
        self.assertTrue(gate.is_initialized())


class GraceAwareAnchorTests(unittest.TestCase):
    """When late_grace is set, the cross-midnight anchor-day boundary moves."""

    def test_night_shift_with_grace_extends_anchor_window(self):
        gate = CalendarGate()
        gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
            shift_start="22:00",
            shift_end="06:00",
            late_grace_minutes=30,
        )
        # 06:15 Sat — within grace window, anchor should still be Friday
        # (current behavior pre-grace would have flipped to Saturday at 06:00).
        self.assertEqual(
            gate._anchor_day(at(2026, 5, 30, 6, 15)).isoformat(),
            "2026-05-29",
        )
        self.assertTrue(gate.is_working_today(at(2026, 5, 30, 6, 15)))

    def test_night_shift_past_grace_flips_anchor(self):
        gate = CalendarGate()
        gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
            shift_start="22:00",
            shift_end="06:00",
            late_grace_minutes=30,
        )
        # 06:31 Sat — just past the grace window, anchor flips to Saturday
        self.assertEqual(
            gate._anchor_day(at(2026, 5, 30, 6, 31)).isoformat(),
            "2026-05-30",
        )

    def test_grace_clamped_so_it_never_wraps_past_midnight(self):
        # Pathological config: shift_end=23:30 with 60-min late grace would
        # naively wrap to 00:30 next day. The gate clamps to 23:59.
        gate = CalendarGate()
        gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
            shift_start="22:30",  # very short cross-midnight-ish shift
            shift_end="23:30",     # actually not cross-midnight; tests clamp path
            late_grace_minutes=180,
        )
        # Normal shift (22:30-23:30), anchor is always today regardless of grace
        self.assertEqual(
            gate._anchor_day(at(2026, 5, 28, 2, 0)).isoformat(),
            "2026-05-28",
        )


class GraceCoercionTests(unittest.TestCase):
    """update() should defensively clamp/coerce server-provided grace values."""

    def test_string_values_coerced_to_int(self):
        gate = CalendarGate()
        gate.update(
            working_days=["mon"],
            holidays=[],
            early_grace_minutes="45",
            late_grace_minutes="90",
            overtime_extension_minutes="120",
        )
        self.assertEqual(gate.overtime_extension_minutes(), 120)

    def test_out_of_range_clamped(self):
        gate = CalendarGate()
        gate.update(
            working_days=["mon"],
            holidays=[],
            early_grace_minutes=9999,
            late_grace_minutes=-10,
            overtime_extension_minutes=10000,
        )
        # Internal state isn't directly observable, but get_shift_state must
        # still produce reasonable results — i.e., no overflow exceptions.
        state = gate.get_shift_state(at(2026, 5, 27, 14, 0))
        self.assertIsNotNone(state)
        # overtime_extension clamped to 240
        self.assertEqual(gate.overtime_extension_minutes(), 240)

    def test_garbage_values_use_defaults(self):
        gate = CalendarGate()
        gate.update(
            working_days=["mon"],
            holidays=[],
            early_grace_minutes="not-a-number",
            late_grace_minutes=None,
            overtime_extension_minutes={},
        )
        # Defaults: early=0, late=0, overtime=60
        self.assertEqual(gate.overtime_extension_minutes(), 60)


class ShiftStateMachineTests(unittest.TestCase):
    """get_shift_state() produces the right state across the working day."""

    def setUp(self):
        self.gate = CalendarGate()
        # 12:00–20:00 day shift on Mon-Fri, 30-min early grace, 60-min late.
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
            shift_start="12:00",
            shift_end="20:00",
            early_grace_minutes=30,
            late_grace_minutes=60,
        )

    def test_off_day_on_holiday(self):
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[{"date": "2026-05-27", "name": "Buddha Purnima"}],
            shift_start="12:00",
            shift_end="20:00",
            early_grace_minutes=30,
            late_grace_minutes=60,
        )
        result = self.gate.get_shift_state(at(2026, 5, 27, 14, 0))
        self.assertEqual(result.state, ShiftState.OFF_DAY)
        self.assertFalse(result.should_track)
        self.assertIn("Buddha Purnima", result.reason or "")

    def test_off_day_on_weekend(self):
        result = self.gate.get_shift_state(at(2026, 5, 30, 14, 0))
        self.assertEqual(result.state, ShiftState.OFF_DAY)
        self.assertFalse(result.should_track)

    def test_before_shift_pre_grace(self):
        # 2026-05-27 (Wed) at 09:00 — well before 11:30 early-grace start
        result = self.gate.get_shift_state(at(2026, 5, 27, 9, 0))
        self.assertEqual(result.state, ShiftState.BEFORE_SHIFT)
        self.assertFalse(result.should_track)
        # Next transition: 11:30 today
        self.assertEqual(
            result.next_transition_at,
            at(2026, 5, 27, 11, 30),
        )

    def test_in_shift_during_early_grace(self):
        # 11:45 — within early-grace [11:30, 12:00]
        result = self.gate.get_shift_state(at(2026, 5, 27, 11, 45))
        self.assertEqual(result.state, ShiftState.IN_SHIFT)
        self.assertTrue(result.should_track)
        # Next transition: 20:00 (shift_end)
        self.assertEqual(
            result.next_transition_at,
            at(2026, 5, 27, 20, 0),
        )

    def test_in_shift_during_main_window(self):
        result = self.gate.get_shift_state(at(2026, 5, 27, 14, 0))
        self.assertEqual(result.state, ShiftState.IN_SHIFT)
        self.assertTrue(result.should_track)

    def test_in_late_grace_after_shift_end(self):
        # 20:30 — within late-grace [20:00, 21:00]
        result = self.gate.get_shift_state(at(2026, 5, 27, 20, 30))
        self.assertEqual(result.state, ShiftState.IN_LATE_GRACE)
        self.assertTrue(result.should_track)
        self.assertEqual(
            result.next_transition_at,
            at(2026, 5, 27, 21, 0),
        )

    def test_in_overtime_when_extension_active(self):
        # 21:30 — past late_grace_end (21:00), but overtime_until 22:00 active
        result = self.gate.get_shift_state(
            at(2026, 5, 27, 21, 30),
            overtime_until=at(2026, 5, 27, 22, 0),
        )
        self.assertEqual(result.state, ShiftState.IN_OVERTIME)
        self.assertTrue(result.should_track)
        self.assertEqual(result.next_transition_at, at(2026, 5, 27, 22, 0))

    def test_after_shift_past_all_windows(self):
        result = self.gate.get_shift_state(at(2026, 5, 27, 22, 0))
        self.assertEqual(result.state, ShiftState.AFTER_SHIFT)
        self.assertFalse(result.should_track)

    def test_after_shift_when_overtime_expired(self):
        # overtime ended at 21:30; now is 22:00 → AFTER_SHIFT, not IN_OVERTIME
        result = self.gate.get_shift_state(
            at(2026, 5, 27, 22, 0),
            overtime_until=at(2026, 5, 27, 21, 30),
        )
        self.assertEqual(result.state, ShiftState.AFTER_SHIFT)

    def test_no_shift_configured_tracks_all_day(self):
        # Older tenant without shift_start/end → fall back to IN_SHIFT all day
        gate = CalendarGate()
        gate.update(working_days=["wed"], holidays=[])
        result = gate.get_shift_state(at(2026, 5, 27, 14, 0))
        self.assertEqual(result.state, ShiftState.IN_SHIFT)
        self.assertTrue(result.should_track)


class NightShiftStateMachineTests(unittest.TestCase):
    """Cross-midnight shifts: state transitions span two calendar days."""

    def setUp(self):
        self.gate = CalendarGate()
        # 22:00–06:00 Mon-Fri shift, 30/30 grace
        self.gate.update(
            working_days=["mon", "tue", "wed", "thu", "fri"],
            holidays=[],
            shift_start="22:00",
            shift_end="06:00",
            early_grace_minutes=30,
            late_grace_minutes=30,
        )

    def test_pre_shift_evening(self):
        # 2026-05-27 (Wed) at 20:00 — before 21:30 early-grace start
        result = self.gate.get_shift_state(at(2026, 5, 27, 20, 0))
        self.assertEqual(result.state, ShiftState.BEFORE_SHIFT)
        self.assertEqual(result.next_transition_at, at(2026, 5, 27, 21, 30))

    def test_in_shift_just_after_midnight(self):
        # 2026-05-28 (Thu) 02:00 — middle of the Wed-night shift
        # Anchor day is Wed (working day), shift end is 06:00 Thu.
        result = self.gate.get_shift_state(at(2026, 5, 28, 2, 0))
        self.assertEqual(result.state, ShiftState.IN_SHIFT)
        self.assertEqual(result.next_transition_at, at(2026, 5, 28, 6, 0))

    def test_late_grace_into_thursday_morning(self):
        # 2026-05-28 06:15 — within late-grace [06:00, 06:30] of Wed's shift
        result = self.gate.get_shift_state(at(2026, 5, 28, 6, 15))
        self.assertEqual(result.state, ShiftState.IN_LATE_GRACE)
        self.assertEqual(result.next_transition_at, at(2026, 5, 28, 6, 30))

    def test_friday_night_into_saturday_still_tracks(self):
        # Friday 2026-05-29 night shift, Sat 02:00 should still be IN_SHIFT
        # because the anchor day is Friday (a working day).
        result = self.gate.get_shift_state(at(2026, 5, 30, 2, 0))
        self.assertEqual(result.state, ShiftState.IN_SHIFT)
        self.assertTrue(result.should_track)


if __name__ == "__main__":
    unittest.main()
