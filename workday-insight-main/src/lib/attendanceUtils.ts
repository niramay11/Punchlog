import { getShiftDate } from "@/lib/shiftUtils";

export interface BreakLog {
  started_at: string;
  ended_at: string | null;
}

export interface AttendanceRecord {
  id: string;
  punch_in: string;
  punch_out: string | null;
  total_hours: number | null;
  effective_hours: number | null;
  total_break_minutes: number | null;
  status: string;
  is_regularized: boolean | null;
  /** Individual break sessions (from break_logs) — the source of truth for break time. */
  break_logs?: BreakLog[] | null;
}

/**
 * Total break minutes for a record, summed from its actual break_logs (what the
 * activity timeline shows) rather than the `total_break_minutes` column, which is
 * only finalized at punch-out. An in-progress break counts up to now.
 */
export function recordBreakMinutes(r: AttendanceRecord): number {
  let total = 0;
  for (const b of r.break_logs ?? []) {
    const start = new Date(b.started_at).getTime();
    const end = b.ended_at ? new Date(b.ended_at).getTime() : Date.now();
    if (end > start) total += (end - start) / 60000;
  }
  return total;
}

/** One aggregated row per shift-day (mirrors the admin Activity Logs view). */
export interface DayRow {
  date: string;
  firstPunchIn: string;
  lastPunchOut: string | null;
  totalHours: number;
  effectiveHours: number;
  breakMinutes: number;
  hasActive: boolean;
  attendanceIds: string[];
  primaryAttendanceId: string;
  isRegularized: boolean;
}

/**
 * Collapse raw attendance records into one row per shift-day. Multiple
 * punch sessions in the same shift are merged: earliest punch-in, latest
 * punch-out, summed hours, "active" if any session is still open.
 */
export function aggregateAttendance(
  records: AttendanceRecord[],
  shiftStartHour: number,
  shiftEndHour: number,
): DayRow[] {
  const map: Record<string, DayRow> = {};
  for (const r of records) {
    const date = getShiftDate(r.punch_in, shiftStartHour, shiftEndHour);
    if (!map[date]) {
      map[date] = {
        date,
        firstPunchIn: r.punch_in,
        lastPunchOut: r.punch_out,
        totalHours: Number(r.total_hours ?? 0),
        effectiveHours: Number(r.effective_hours ?? r.total_hours ?? 0),
        breakMinutes: recordBreakMinutes(r),
        hasActive: r.status === "active",
        attendanceIds: [r.id],
        primaryAttendanceId: r.id,
        isRegularized: !!r.is_regularized,
      };
    } else {
      const e = map[date];
      if (r.punch_in < e.firstPunchIn) {
        e.firstPunchIn = r.punch_in;
        e.primaryAttendanceId = r.id;
      }
      if (r.punch_out && (!e.lastPunchOut || r.punch_out > e.lastPunchOut)) e.lastPunchOut = r.punch_out;
      e.totalHours += Number(r.total_hours ?? 0);
      e.effectiveHours += Number(r.effective_hours ?? r.total_hours ?? 0);
      e.breakMinutes += recordBreakMinutes(r);
      if (r.status === "active") e.hasActive = true;
      e.attendanceIds.push(r.id);
      if (r.is_regularized) e.isRegularized = true;
    }
  }
  return Object.values(map).sort((a, b) => b.firstPunchIn.localeCompare(a.firstPunchIn));
}

export const formatHours = (hours: number | null) => {
  if (hours == null) return "—";
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${h}h ${m}m`;
};

export const EXPECTED_HOURS_PER_DAY = 8;
