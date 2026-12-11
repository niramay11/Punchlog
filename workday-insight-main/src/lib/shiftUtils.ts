import { parseISO, format } from "date-fns";

/**
 * A shift "wraps" past midnight when its end time is earlier in the day
 * than its start time (e.g., 22:00 → 06:00). Day and afternoon shifts
 * (e.g., 09:00 → 18:00 or 13:00 → 21:00) do not wrap.
 *
 * When end is unknown we conservatively treat the shift as non-wrapping,
 * which is correct for the common 9–5 case and avoids the legacy bug
 * where any shift starting >= 12:00 was assumed to be overnight.
 */
function isWrappingShift(shiftStartHour: number, shiftEndHour?: number): boolean {
  if (shiftEndHour === undefined) return false;
  return shiftEndHour < shiftStartHour;
}

/**
 * Determines which "shift date" a punch-in belongs to.
 * For wrapping (overnight) shifts, a punch-in in the early morning
 * (e.g., 1 AM) belongs to the previous calendar day's shift.
 */
export function getShiftDate(
  punchInISO: string,
  shiftStartHour: number,
  shiftEndHour?: number,
): string {
  const dt = parseISO(punchInISO);
  const hour = dt.getHours();

  if (
    isWrappingShift(shiftStartHour, shiftEndHour) &&
    hour < shiftStartHour &&
    hour < 12
  ) {
    const prevDay = new Date(dt);
    prevDay.setDate(prevDay.getDate() - 1);
    return format(prevDay, "yyyy-MM-dd");
  }
  return format(dt, "yyyy-MM-dd");
}

/**
 * Returns the lower bound for queries that mean "records belonging to
 * the current shift window."
 *
 * Non-wrapping shifts (e.g., 09:00–18:00, 13:00–21:00): use start of
 * today's calendar day. This way an early arrival who punches in before
 * the configured shift start is still counted as present today.
 *
 * Wrapping shifts (e.g., 22:00–06:00): use the configured shift start
 * time today, or yesterday if we're currently in the morning
 * continuation of yesterday's shift.
 */
export function getShiftBoundary(
  shiftStartHour: number,
  shiftStartMinute = 0,
  shiftEndHour?: number,
): Date {
  const wrapping = isWrappingShift(shiftStartHour, shiftEndHour);

  if (!wrapping) {
    const boundary = new Date();
    boundary.setHours(0, 0, 0, 0);
    return boundary;
  }

  const now = new Date();
  const boundary = new Date();
  boundary.setHours(shiftStartHour, shiftStartMinute, 0, 0);

  if (now.getHours() < shiftStartHour && now.getHours() < 12) {
    boundary.setDate(boundary.getDate() - 1);
  }

  return boundary;
}

export interface ArrivalInfo {
  status: "on_time" | "late" | "very_late";
  /** Positive = late, negative = early, 0 = exact */
  diffMinutes: number;
  label: string;
}

/**
 * Calculates arrival status based on configurable shift start time.
 * Returns status, exact diff in minutes, and a human-readable label.
 */
export function getArrivalStatus(
  punchInISO: string,
  shiftStartHour: number,
  shiftStartMinute: number,
  shiftEndHour?: number,
): ArrivalInfo {
  const dt = parseISO(punchInISO);
  const punchMin = dt.getHours() * 60 + dt.getMinutes();
  const expectedMin = shiftStartHour * 60 + shiftStartMinute;

  let diff = punchMin - expectedMin;

  // Wrapping (overnight) shift: an early-morning punch is a continuation,
  // not a late arrival.
  if (isWrappingShift(shiftStartHour, shiftEndHour) && dt.getHours() < 12) {
    diff = 0;
  }

  const absDiff = Math.abs(diff);
  const h = Math.floor(absDiff / 60);
  const m = absDiff % 60;
  const timeStr = h > 0 ? `${h}h ${m}m` : `${m}m`;

  let status: "on_time" | "late" | "very_late";
  let label: string;

  if (diff <= 5) {
    status = "on_time";
    label = diff < -5 ? `${timeStr} early` : "On Time";
  } else if (diff <= 30) {
    status = "late";
    label = `${timeStr} late`;
  } else {
    status = "very_late";
    label = `${timeStr} late`;
  }

  return { status, diffMinutes: diff, label };
}

/**
 * Parse "HH:MM" shift time string into hour and minute.
 */
export function parseShiftTime(timeStr: string): { hour: number; minute: number } {
  const [h, m] = timeStr.split(":").map(Number);
  return { hour: h || 0, minute: m || 0 };
}

/**
 * A punch-in landing within this many ms of the previous punch-out (same
 * person) is a duplicate re-check-in artifact — e.g. an agent restart racing
 * a manual check-out — not a genuine new session. Attendance data feeds
 * payroll directly, so both the Activity Logs table and its drill-down
 * timeline treat such a session as noise rather than showing it as "Active"
 * or a real gap. Frontend-only: nothing in the agent's punch flow changes.
 */
export const GHOST_RECHECKIN_MS = 2 * 60 * 1000;

export function isGhostRecheckin(prevPunchOutISO: string | null | undefined, punchInISO: string): boolean {
  if (!prevPunchOutISO) return false;
  return new Date(punchInISO).getTime() - new Date(prevPunchOutISO).getTime() <= GHOST_RECHECKIN_MS;
}
