// Working-day counting for leave requests.
//
// A selected leave day only counts toward the request if the employee is
// scheduled to work that weekday (their shift's `working_days`) and it isn't a
// company holiday. Non-working weekdays and holidays that fall inside the
// selected range are excluded from the total.
//
// IMPORTANT: the server re-implements this exact logic in
// `supabase/functions/employee-api/index.ts` (`countWorkingDays`, used by
// `apply_leave`) as the source of truth for the stored `total_days`. If you
// change the rules here, change them there too.

// getUTCDay(): 0=Sun .. 6=Sat
export const WEEKDAY_TOKENS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

export interface WorkingDayBreakdown {
  /** Days that count toward the leave (working weekdays, not holidays). */
  working: number;
  /** Non-working weekdays per the shift's working_days. */
  weekendOff: number;
  /** Company holidays that fell on an otherwise-working day. */
  holiday: number;
  /** Calendar days in the inclusive range. */
  total: number;
}

/**
 * Count working days in an inclusive [start, end] range of YYYY-MM-DD strings,
 * excluding non-working weekdays and holidays. Iterates in UTC so a date never
 * rolls over due to the local timezone.
 */
export function countWorkingDays(
  start: string,
  end: string,
  workingDays: string[],
  holidays: Set<string>,
): WorkingDayBreakdown {
  const empty: WorkingDayBreakdown = { working: 0, weekendOff: 0, holiday: 0, total: 0 };
  if (!start || !end) return empty;

  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return empty;

  const work = new Set(workingDays.map((d) => d.toLowerCase()));
  const out: WorkingDayBreakdown = { working: 0, weekendOff: 0, holiday: 0, total: 0 };

  for (let d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    out.total++;
    const token = WEEKDAY_TOKENS[d.getUTCDay()];
    if (!work.has(token)) {
      out.weekendOff++;
      continue;
    }
    if (holidays.has(d.toISOString().slice(0, 10))) {
      out.holiday++;
      continue;
    }
    out.working++;
  }
  return out;
}
