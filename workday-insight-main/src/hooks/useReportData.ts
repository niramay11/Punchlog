import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { getShiftDate, getArrivalStatus, parseShiftTime } from "@/lib/shiftUtils";
import { getPreviousPeriod } from "@/lib/reportPeriods";
import {
  computeStats,
  computePunctuality,
  computePerEmployeeArrival,
  computeEmployeeSummary,
  type AttendanceRecordRow,
  type IdleEventRow,
} from "@/lib/reportMetrics";

interface ReportFilters {
  startDate: string;
  endDate: string;
  departmentId?: string;
  employeeId?: string;
}

export interface EmployeeDailyRow {
  date: string;
  punchIn: string;
  punchOut: string | null;
  grossHours: number;
  effectiveHours: number;
  breakHours: number;
  idleMinutes: number;
  status: "on_time" | "late" | "very_late";
  statusLabel: string;
}

/** user_ids that still have a profile in this company (optionally narrowed
 * to one department). Deleting an employee removes their profile but keeps
 * their attendance/idle history — reports must drop those orphaned rows or
 * they surface as extra "Unknown" employees. */
async function fetchKnownUserIds(companyId: string, departmentId?: string): Promise<Set<string>> {
  let q = supabase.from("profiles").select("user_id").eq("company_id", companyId);
  if (departmentId) q = q.eq("department_id", departmentId);
  const { data, error } = await q;
  if (error) throw error;
  return new Set((data ?? []).map((p) => p.user_id));
}

/** Paginated attendance fetch for a single window (Supabase caps at 1000
 * rows/request). Shared by the current-window and previous-window queries
 * so the pagination + department-filter logic isn't duplicated between them. */
async function fetchAttendanceWindow(
  companyId: string,
  startDate: string,
  endDate: string,
  employeeId?: string,
  departmentId?: string,
): Promise<AttendanceRecordRow[]> {
  const allRecords: AttendanceRecordRow[] = [];
  const pageSize = 1000;
  let from = 0;
  while (true) {
    let q = supabase
      .from("attendance_records")
      .select("*")
      .eq("company_id", companyId)
      .gte("punch_in", startDate)
      .lte("punch_in", endDate)
      .order("punch_in", { ascending: true })
      .range(from, from + pageSize - 1);

    if (employeeId) q = q.eq("user_id", employeeId);

    const { data, error } = await q;
    if (error) throw error;
    allRecords.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
    from += pageSize;
  }

  const knownUserIds = await fetchKnownUserIds(companyId, departmentId);
  return allRecords.filter((r) => knownUserIds.has(r.user_id));
}

async function fetchIdleWindow(
  companyId: string,
  startDate: string,
  endDate: string,
  employeeId?: string,
): Promise<IdleEventRow[]> {
  let q = supabase
    .from("idle_events")
    .select("*")
    .eq("company_id", companyId)
    .gte("idle_start", startDate)
    .lte("idle_start", endDate);

  if (employeeId) q = q.eq("user_id", employeeId);

  const { data, error } = await q;
  if (error) throw error;
  const knownUserIds = await fetchKnownUserIds(companyId);
  return (data ?? []).filter((e) => knownUserIds.has(e.user_id));
}

export function useReportData(filters: ReportFilters) {
  const { role, companyId } = useAuth();
  const { settings } = useSettings();
  const shiftStartTime = settings.data?.shift_start_time || "09:00";
  const shiftEndTime = settings.data?.shift_end_time || "18:00";
  const { hour: shiftStartHour, minute: shiftStartMinute } = parseShiftTime(shiftStartTime);
  const { hour: shiftEndHour } = parseShiftTime(shiftEndTime);

  // The whole page operates in one of two modes. When a single employee is
  // selected we surface their personal attendance detail; otherwise we show
  // company-wide aggregates. attendanceData is already scoped by employeeId
  // in the query below, so every derived metric auto-narrows in this mode.
  const isEmployeeMode = !!filters.employeeId;

  const previousFilters = getPreviousPeriod(filters.startDate, filters.endDate);

  const profilesQuery = useQuery({
    queryKey: ["report_profiles", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("user_id, shift_id, department_id, full_name, status")
        .eq("company_id", companyId);
      return data ?? [];
    },
  });

  const rolesQuery = useQuery({
    queryKey: ["report_roles", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase.from("user_roles").select("user_id, role");
      return data ?? [];
    },
  });

  const shiftsQuery = useQuery({
    queryKey: ["report_shifts", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase.from("shifts").select("id, start_time, end_time").eq("company_id", companyId);
      return data ?? [];
    },
  });

  // Name of the selected employee, for the page header / CSV file name.
  const employeeNameQuery = useQuery({
    queryKey: ["report_employee_name", filters.employeeId],
    enabled: isEmployeeMode,
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("user_id", filters.employeeId)
        .maybeSingle();
      return data?.full_name ?? null;
    },
  });

  // Resolve shift start/end for a given user (employee shift > global fallback)
  const getUserShiftStart = (userId: string) => {
    const profile = profilesQuery.data?.find((p) => p.user_id === userId);
    if (profile?.shift_id) {
      const shift = shiftsQuery.data?.find((s) => s.id === profile.shift_id);
      if (shift) {
        const start = parseShiftTime(shift.start_time);
        const end = parseShiftTime(shift.end_time);
        return { hour: start.hour, minute: start.minute, endHour: end.hour };
      }
    }
    return { hour: shiftStartHour, minute: shiftStartMinute, endHour: shiftEndHour };
  };

  // placeholderData: keepPreviousData → switching filters keeps the previous
  // report visible (dimmed by the page) instead of blanking to a spinner.
  const attendanceData = useQuery({
    queryKey: ["report_attendance", filters, companyId],
    enabled: !!companyId,
    placeholderData: keepPreviousData,
    queryFn: () => fetchAttendanceWindow(companyId!, filters.startDate, filters.endDate, filters.employeeId, filters.departmentId),
  });

  const idleData = useQuery({
    queryKey: ["report_idle", filters, companyId],
    enabled: !!companyId,
    placeholderData: keepPreviousData,
    queryFn: () => fetchIdleWindow(companyId!, filters.startDate, filters.endDate, filters.employeeId),
  });

  // Immediately-preceding window of equal length, for period-over-period
  // deltas and insight thresholds. Kept as separate queries (rather than
  // widening the main window and splitting client-side) so the two windows
  // can be cached/invalidated independently and the page never has to fetch
  // more rows than the previous behavior did for the current window alone.
  const previousAttendanceData = useQuery({
    queryKey: ["report_attendance_previous", filters, companyId],
    enabled: !!companyId,
    placeholderData: keepPreviousData,
    queryFn: () => fetchAttendanceWindow(companyId!, previousFilters.startDate, previousFilters.endDate, filters.employeeId, filters.departmentId),
  });

  const previousIdleData = useQuery({
    queryKey: ["report_idle_previous", filters, companyId],
    enabled: !!companyId,
    placeholderData: keepPreviousData,
    queryFn: () => fetchIdleWindow(companyId!, previousFilters.startDate, previousFilters.endDate, filters.employeeId),
  });

  // Compute daily attendance trend (headcount of distinct employees per day).
  // Only meaningful in overview mode — in employee mode it would be a flat
  // line at 1, so the page swaps it for the per-day hours chart instead.
  const attendanceTrend = (() => {
    if (!attendanceData.data) return [];
    const dayMap: Record<string, Set<string>> = {};
    attendanceData.data.forEach((r) => {
      const { hour, endHour } = getUserShiftStart(r.user_id);
      const day = getShiftDate(r.punch_in, hour, endHour);
      if (!dayMap[day]) dayMap[day] = new Set();
      dayMap[day].add(r.user_id);
    });
    return Object.entries(dayMap)
      .map(([date, users]) => ({ date, count: users.size }))
      .sort((a, b) => a.date.localeCompare(b.date));
  })();

  // Hours by day of week (avg per record on that weekday)
  const hoursByDayOfWeek = (() => {
    if (!attendanceData.data) return [];
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const sums: Record<string, { total: number; count: number }> = {};
    days.forEach((d) => (sums[d] = { total: 0, count: 0 }));
    attendanceData.data.forEach((r) => {
      if (!r.total_hours && !r.effective_hours) return;
      const dow = days[new Date(r.punch_in).getDay()];
      sums[dow].total += Number(r.effective_hours ?? r.total_hours);
      sums[dow].count += 1;
    });
    return days.map((d) => ({
      day: d,
      avgHours: sums[d].count > 0 ? Math.round((sums[d].total / sums[d].count) * 10) / 10 : 0,
    }));
  })();

  // Time split: worked (effective) vs break. break = gross − effective, which
  // per the hours model (Gross = Effective + Break + Offline, within a single
  // record there is no Offline) is logged break time — NOT idle. Detected
  // idle is reported separately via idle_events (see `stats.totalIdleMinutes`)
  // so the two never get conflated on the page.
  const productivity = (() => {
    const totalGrossHours = (attendanceData.data ?? []).reduce(
      (s, r) => s + Number(r.total_hours ?? 0), 0
    );
    const totalEffectiveHours = (attendanceData.data ?? []).reduce(
      (s, r) => s + Number(r.effective_hours ?? r.total_hours ?? 0), 0
    );
    const breakHours = Math.max(0, totalGrossHours - totalEffectiveHours);
    return {
      workedHours: Math.round(totalEffectiveHours * 10) / 10,
      breakHours: Math.round(breakHours * 10) / 10,
    };
  })();

  // Activity intensity heatmap: rows = days of week, cols = time slots (hours)
  const activityHeatmap = (() => {
    if (!attendanceData.data) return [];
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const dayIndex: Record<number, string> = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 0: "Sun" };
    // Build a grid: day → hour → count of active sessions
    const grid: Record<string, Record<number, number>> = {};
    days.forEach((d) => {
      grid[d] = {};
      for (let h = 0; h < 24; h++) grid[d][h] = 0;
    });
    attendanceData.data.forEach((r) => {
      const punchIn = new Date(r.punch_in);
      const punchOut = r.punch_out ? new Date(r.punch_out) : null;
      const startHour = punchIn.getHours();
      const endHour = punchOut ? punchOut.getHours() : startHour;
      const startDay = dayIndex[punchIn.getDay()];

      if (!punchOut || punchIn.toDateString() === punchOut.toDateString()) {
        // Same day: fill from startHour to endHour
        for (let h = startHour; h <= Math.min(endHour, 23); h++) {
          grid[startDay][h] += 1;
        }
      } else {
        // Cross-midnight: fill startHour→23 on punch-in day, 0→endHour on punch-out day
        for (let h = startHour; h <= 23; h++) {
          grid[startDay][h] += 1;
        }
        const endDay = dayIndex[punchOut.getDay()];
        for (let h = 0; h <= endHour; h++) {
          grid[endDay][h] += 1;
        }
      }
    });
    return days.map((day) => ({
      day,
      hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, value: grid[day][h] })),
    }));
  })();

  // Top employees by total hours
  const topEmployees = (() => {
    if (!attendanceData.data) return [];
    const userHours: Record<string, number> = {};
    attendanceData.data.forEach((r) => {
      if (!r.total_hours && !r.effective_hours) return;
      userHours[r.user_id] = (userHours[r.user_id] ?? 0) + Number(r.effective_hours ?? r.total_hours);
    });
    return Object.entries(userHours)
      .map(([userId, hours]) => ({ userId, hours: Math.round(hours * 10) / 10 }))
      .sort((a, b) => b.hours - a.hours)
      .slice(0, 10);
  })();

  // Punctuality breakdown (per-employee shift-aware)
  const punctuality = computePunctuality(attendanceData.data ?? [], getUserShiftStart);
  const previousPunctuality = computePunctuality(previousAttendanceData.data ?? [], getUserShiftStart);

  // Per (employee, shift-date) arrival status across the whole roster —
  // overview-mode insights use this to spot who's repeatedly late; employee
  // mode already has the richer `employeeDaily` breakdown below.
  const perEmployeeArrival = computePerEmployeeArrival(attendanceData.data ?? [], getUserShiftStart);

  // One payroll-ready row per employee (hours, punctuality, idle) — the
  // company-mode export's main table.
  const employeeSummary = computeEmployeeSummary(attendanceData.data ?? [], idleData.data ?? [], getUserShiftStart);

  // Active, non-admin user IDs — optionally narrowed to the selected
  // department — used by the insight strip's "N employees didn't show up"
  // rule. There's no per-company config for this yet (see reportInsights.ts);
  // this is just "who's expected to be on the roster."
  const rosterUserIds = (() => {
    const adminIds = new Set((rolesQuery.data ?? []).filter((r) => r.role === "admin").map((r) => r.user_id));
    return (profilesQuery.data ?? [])
      .filter((p) => p.status === "active" && !adminIds.has(p.user_id))
      .filter((p) => !filters.departmentId || p.department_id === filters.departmentId)
      .map((p) => p.user_id);
  })();

  const userIdToName: Record<string, string> = Object.fromEntries(
    (profilesQuery.data ?? []).map((p) => [p.user_id, p.full_name ?? "Unknown"]),
  );

  // ── Employee-mode detail ────────────────────────────────────────────────
  // Per-day breakdown for the selected employee. Records are grouped by their
  // shift date (handles night shifts that wrap past midnight, and sleep/resume
  // fragmentation that can split one day into several rows). Idle minutes from
  // idle_events are bucketed onto the same shift date.
  const employeeDaily = ((): EmployeeDailyRow[] => {
    if (!isEmployeeMode || !attendanceData.data) return [];
    const { hour, minute, endHour } = getUserShiftStart(filters.employeeId!);

    type Acc = {
      date: string;
      punchIn: string;
      punchOut: string | null;
      gross: number;
      effective: number;
      idleMinutes: number;
      firstPunch: string;
    };
    const byDay: Record<string, Acc> = {};

    attendanceData.data.forEach((r) => {
      const day = getShiftDate(r.punch_in, hour, endHour);
      const g = (byDay[day] ??= {
        date: day,
        punchIn: r.punch_in,
        punchOut: r.punch_out ?? null,
        gross: 0,
        effective: 0,
        idleMinutes: 0,
        firstPunch: r.punch_in,
      });
      g.gross += Number(r.total_hours ?? 0);
      g.effective += Number(r.effective_hours ?? r.total_hours ?? 0);
      if (r.punch_in < g.punchIn) g.punchIn = r.punch_in;
      if (r.punch_in < g.firstPunch) g.firstPunch = r.punch_in;
      if (r.punch_out && (!g.punchOut || r.punch_out > g.punchOut)) g.punchOut = r.punch_out;
    });

    (idleData.data ?? []).forEach((e) => {
      const day = getShiftDate(e.idle_start, hour, endHour);
      if (byDay[day]) byDay[day].idleMinutes += Number(e.duration_minutes ?? 0);
    });

    return Object.values(byDay)
      .map((g): EmployeeDailyRow => {
        const breakHours = Math.max(0, g.gross - g.effective);
        const { status, label } = getArrivalStatus(g.firstPunch, hour, minute, endHour);
        return {
          date: g.date,
          punchIn: g.punchIn,
          punchOut: g.punchOut,
          grossHours: Math.round(g.gross * 10) / 10,
          effectiveHours: Math.round(g.effective * 10) / 10,
          breakHours: Math.round(breakHours * 10) / 10,
          idleMinutes: Math.round(g.idleMinutes),
          status,
          statusLabel: label,
        };
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  })();

  // Per-day worked hours, oldest→newest, for the employee hours chart.
  const employeeDailyHours = employeeDaily
    .map((d) => ({ date: d.date, hours: d.effectiveHours }))
    .sort((a, b) => a.date.localeCompare(b.date));

  // Effective / Break / Idle totals for the selected employee's donut.
  const employeeBreakdown = (() => {
    const gross = (attendanceData.data ?? []).reduce((s, r) => s + Number(r.total_hours ?? 0), 0);
    const effective = (attendanceData.data ?? []).reduce(
      (s, r) => s + Number(r.effective_hours ?? r.total_hours ?? 0), 0
    );
    const idleHours = (idleData.data ?? []).reduce((s, e) => s + Number(e.duration_minutes ?? 0), 0) / 60;
    return {
      effectiveHours: Math.round(effective * 10) / 10,
      breakHours: Math.round(Math.max(0, gross - effective) * 10) / 10,
      idleHours: Math.round(idleHours * 10) / 10,
    };
  })();

  // Summary stats (use effective_hours when available, shift-aware date grouping)
  const stats = computeStats(attendanceData.data ?? [], idleData.data ?? [], getUserShiftStart);
  const previousStats = computeStats(previousAttendanceData.data ?? [], previousIdleData.data ?? [], getUserShiftStart);

  return {
    isEmployeeMode,
    employeeName: employeeNameQuery.data ?? null,
    attendanceData,
    idleData,
    previousAttendanceData,
    previousIdleData,
    attendanceTrend,
    hoursByDayOfWeek,
    productivity,
    activityHeatmap,
    topEmployees,
    punctuality,
    previousPunctuality,
    perEmployeeArrival,
    employeeSummary,
    rosterUserIds,
    userIdToName,
    employeeDaily,
    employeeDailyHours,
    employeeBreakdown,
    stats,
    previousStats,
    isLoading: attendanceData.isLoading || idleData.isLoading,
    isLoadingDelta: previousAttendanceData.isLoading || previousIdleData.isLoading,
  };
}
