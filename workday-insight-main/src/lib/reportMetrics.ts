import { getShiftDate, getArrivalStatus } from "@/lib/shiftUtils";

export type ShiftResolver = (userId: string) => { hour: number; minute: number; endHour: number };

export interface AttendanceRecordRow {
  user_id: string;
  punch_in: string;
  punch_out?: string | null;
  total_hours?: number | null;
  effective_hours?: number | null;
}

export interface IdleEventRow {
  duration_minutes?: number | null;
  /** Present on rows fetched with select("*") — needed to attribute idle
   * time to an employee in the per-employee summary. */
  user_id?: string;
}

export interface ComputedStats {
  totalHours: number;
  avgHoursPerDay: number;
  attendanceDays: number;
  totalIdleMinutes: number;
}

export interface PunctualityCounts {
  onTime: number;
  late: number;
  veryLate: number;
}

export interface ArrivalRow {
  userId: string;
  date: string;
  status: "on_time" | "late" | "very_late";
}

/** Percent change with safe zero-baseline handling: `null` when there's
 * nothing to compare (both zero), `"new"` when there's no prior baseline
 * to compare against (previous was zero, current isn't) — callers render
 * these as "no change" and "New" respectively instead of ±Infinity%. */
export type PercentChange = number | "new" | null;

export function safePercentChange(current: number, previous: number): PercentChange {
  if (previous === 0) return current === 0 ? null : "new";
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/** Same aggregation as the original inline `stats` IIFE in useReportData —
 * extracted so it can run once for the current window and once for the
 * prior window without duplicating the logic. */
export function computeStats(
  records: AttendanceRecordRow[],
  idleEvents: IdleEventRow[],
  getShift: ShiftResolver,
): ComputedStats {
  const completed = records.filter((r) => r.total_hours);
  const totalHours = completed.reduce((s, r) => s + Number(r.effective_hours ?? r.total_hours), 0);

  const uniqueDays = new Set(records.map((r) => {
    const { hour, endHour } = getShift(r.user_id);
    return getShiftDate(r.punch_in, hour, endHour);
  })).size;

  // Distinct (employee, shift-date) pairs — correct denominator for an
  // "average per employee per day" figure (see useReportData for why this
  // matters: dividing by uniqueDays alone conflates every employee's hours
  // into a single day).
  const personDays = new Set(records.map((r) => {
    const { hour, endHour } = getShift(r.user_id);
    return `${r.user_id}|${getShiftDate(r.punch_in, hour, endHour)}`;
  })).size;

  const totalIdleMin = idleEvents.reduce((s, e) => s + Number(e.duration_minutes ?? 0), 0);

  return {
    totalHours: Math.round(totalHours * 10) / 10,
    avgHoursPerDay: personDays > 0 ? Math.round((totalHours / personDays) * 10) / 10 : 0,
    attendanceDays: uniqueDays,
    totalIdleMinutes: Math.round(totalIdleMin),
  };
}

export function computePunctuality(records: AttendanceRecordRow[], getShift: ShiftResolver): PunctualityCounts {
  let onTime = 0, late = 0, veryLate = 0;
  records.forEach((r) => {
    const { hour, minute, endHour } = getShift(r.user_id);
    const { status } = getArrivalStatus(r.punch_in, hour, minute, endHour);
    if (status === "on_time") onTime++;
    else if (status === "late") late++;
    else veryLate++;
  });
  return { onTime, late, veryLate };
}

/** One row per employee: the payroll-ready aggregate for the report window.
 * Days are distinct shift-dates (same grouping as everywhere else), so night
 * shifts and sleep/resume row fragmentation don't inflate the counts. */
export interface EmployeeSummaryRow {
  userId: string;
  daysPresent: number;
  daysOnTime: number;
  daysLate: number;
  punctualityPercent: number;
  /** Mean first-punch clock time across present days, e.g. "09:42 AM". */
  avgPunchInLabel: string;
  grossHours: number;
  effectiveHours: number;
  breakHours: number;
  idleMinutes: number;
}

function formatMinutesOfDay(totalMinutes: number): string {
  const h24 = Math.floor(totalMinutes / 60) % 24;
  const m = totalMinutes % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${period}`;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function computeEmployeeSummary(
  records: AttendanceRecordRow[],
  idleEvents: IdleEventRow[],
  getShift: ShiftResolver,
): EmployeeSummaryRow[] {
  const perUser: Record<
    string,
    { gross: number; effective: number; idleMinutes: number; days: Record<string, { firstPunch: string }> }
  > = {};

  records.forEach((r) => {
    const { hour, endHour } = getShift(r.user_id);
    const day = getShiftDate(r.punch_in, hour, endHour);
    const u = (perUser[r.user_id] ??= { gross: 0, effective: 0, idleMinutes: 0, days: {} });
    u.gross += Number(r.total_hours ?? 0);
    u.effective += Number(r.effective_hours ?? r.total_hours ?? 0);
    const d = u.days[day];
    if (!d || r.punch_in < d.firstPunch) u.days[day] = { firstPunch: r.punch_in };
  });

  idleEvents.forEach((e) => {
    if (!e.user_id) return;
    const u = perUser[e.user_id];
    if (u) u.idleMinutes += Number(e.duration_minutes ?? 0);
  });

  return Object.entries(perUser)
    .map(([userId, u]): EmployeeSummaryRow => {
      const { hour, minute, endHour } = getShift(userId);
      let onTime = 0;
      let punchMinutesSum = 0;
      const dayEntries = Object.values(u.days);
      dayEntries.forEach((d) => {
        const { status } = getArrivalStatus(d.firstPunch, hour, minute, endHour);
        if (status === "on_time") onTime++;
        const dt = new Date(d.firstPunch);
        punchMinutesSum += dt.getHours() * 60 + dt.getMinutes();
      });
      const daysPresent = dayEntries.length;
      return {
        userId,
        daysPresent,
        daysOnTime: onTime,
        daysLate: daysPresent - onTime,
        punctualityPercent: daysPresent > 0 ? Math.round((onTime / daysPresent) * 100) : 0,
        avgPunchInLabel: daysPresent > 0 ? formatMinutesOfDay(Math.round(punchMinutesSum / daysPresent)) : "—",
        grossHours: round1(u.gross),
        effectiveHours: round1(u.effective),
        breakHours: round1(Math.max(0, u.gross - u.effective)),
        idleMinutes: Math.round(u.idleMinutes),
      };
    })
    .sort((a, b) => b.effectiveHours - a.effectiveHours);
}

/** One arrival-status row per (employee, shift-date) — generalizes the
 * single-employee dedup in useReportData's `employeeDaily` to every
 * employee, so overview-mode insights can find "who" is repeatedly late. */
export function computePerEmployeeArrival(records: AttendanceRecordRow[], getShift: ShiftResolver): ArrivalRow[] {
  const byKey: Record<string, { userId: string; date: string; firstPunch: string }> = {};

  records.forEach((r) => {
    const { hour, endHour } = getShift(r.user_id);
    const day = getShiftDate(r.punch_in, hour, endHour);
    const key = `${r.user_id}|${day}`;
    const existing = byKey[key];
    if (!existing) {
      byKey[key] = { userId: r.user_id, date: day, firstPunch: r.punch_in };
    } else if (r.punch_in < existing.firstPunch) {
      existing.firstPunch = r.punch_in;
    }
  });

  return Object.values(byKey).map((g) => {
    const { hour, minute, endHour } = getShift(g.userId);
    const { status } = getArrivalStatus(g.firstPunch, hour, minute, endHour);
    return { userId: g.userId, date: g.date, status };
  });
}
