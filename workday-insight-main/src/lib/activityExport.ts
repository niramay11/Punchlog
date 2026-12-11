/**
 * Shared activity-log aggregation + Excel export.
 *
 * Extracted from ActivityLogs.tsx so the Reports page can generate the exact
 * same date-grouped .xlsx from its own filters (single source of truth — do
 * not fork this logic back into a page). The aggregation is payroll-sensitive
 * (ghost-session cleanup, per-session break clamping, shift-date grouping);
 * both the Activity table and the Reports export depend on it being identical.
 */
import { format, parseISO, differenceInMinutes } from "date-fns";
import { getShiftDate, isGhostRecheckin, getArrivalStatus } from "@/lib/shiftUtils";

/** Minimal shift window a user maps to (from their assigned shift, else the
 * global default). Only the start hour + end hour drive shift-date bucketing. */
export interface UserShift {
  hour: number;
  minute: number;
  endHour: number;
  endMinute: number;
}

export type UserShiftResolver = (userId: string) => UserShift;

/** One aggregated row per (employee, shift date). Superset of what the export
 * needs — the extra fields (attendanceIds, regularization, injected-input) are
 * consumed by the Activity table/regularize flow. */
export interface ActivityAggRow {
  user_id: string;
  date: string;
  firstPunchIn: string;
  lastPunchOut: string | null;
  totalHours: number;
  effectiveHours: number;
  hasActive: boolean;
  status: string;
  attendanceIds: string[];
  primaryAttendanceId: string;
  isRegularized: boolean;
  injectedSuspected: boolean;
  injectedSeconds: number;
  injectedCount: number;
  injectedLastAt: string | null;
}

type BreaksByAttendanceId = Record<
  string,
  { started_at: string; ended_at: string | null; status: string }[]
>;

/**
 * Aggregate raw attendance_records into one row per employee per shift date.
 * Moved verbatim from ActivityLogs.tsx — see that file's history for the
 * rationale behind the ghost-recheckin and break-clamping branches.
 */
export function aggregateActivityRows(
  records: any[],
  breaksByAttendanceId: BreaksByAttendanceId,
  getUserShift: UserShiftResolver,
): ActivityAggRow[] {
  const buckets: Record<string, { user_id: string; date: string; recs: any[] }> = {};
  (records ?? []).forEach((r) => {
    const { hour: empShiftHour, endHour: empShiftEndHour } = getUserShift(r.user_id);
    const date = getShiftDate(r.punch_in, empShiftHour, empShiftEndHour);
    const key = `${r.user_id}_${date}`;
    if (!buckets[key]) buckets[key] = { user_id: r.user_id, date, recs: [] };
    buckets[key].recs.push(r);
  });

  const todayStr = format(new Date(), "yyyy-MM-dd");

  return Object.values(buckets)
    .map(({ user_id, date, recs }) => {
      // Sort ascending and drop ghost re-check-ins before summing anything.
      const sorted = [...recs].sort((a, b) => a.punch_in.localeCompare(b.punch_in));
      const clean: typeof sorted = [];
      for (const r of sorted) {
        const prevKept = clean[clean.length - 1];
        if (prevKept && isGhostRecheckin(prevKept.punch_out, r.punch_in)) {
          const closedQuickly = !!r.punch_out && isGhostRecheckin(r.punch_in, r.punch_out);
          const staleOpenOrphan = !r.punch_out && date !== todayStr;
          if (closedQuickly || staleOpenOrphan) continue;
        }
        clean.push(r);
      }

      let lastPunchOut: string | null = null;
      let totalHours = 0;
      let effectiveHours = 0;
      let hasActive = false;
      let status = clean[0].status;
      for (const r of clean) {
        if (r.punch_out && (!lastPunchOut || r.punch_out > lastPunchOut)) lastPunchOut = r.punch_out;

        if (r.punch_out) {
          const punchInMs = new Date(r.punch_in).getTime();
          const punchOutMs = new Date(r.punch_out).getTime();
          const grossMs = punchOutMs - punchInMs;
          const boundsGraceMs = 2 * 60 * 1000;
          const breakMs = (breaksByAttendanceId[r.id] ?? [])
            .filter((b) => b.status === "completed" && b.ended_at
              && new Date(b.started_at).getTime() >= punchInMs - boundsGraceMs
              && new Date(b.ended_at).getTime() <= punchOutMs + boundsGraceMs)
            .reduce((sum, b) => sum + (new Date(b.ended_at!).getTime() - new Date(b.started_at).getTime()), 0);
          const clampedBreakMs = Math.min(breakMs, grossMs);
          totalHours += grossMs / 3600000;
          effectiveHours += Math.max(0, (grossMs - clampedBreakMs) / 3600000);
        } else {
          totalHours += Number(r.total_hours ?? 0);
          effectiveHours += Number(r.effective_hours ?? r.total_hours ?? 0);
        }

        if (r.status === "active") { hasActive = true; status = "active"; }
      }

      let isRegularized = false;
      let injectedSuspected = false;
      let injectedSeconds = 0;
      let injectedCount = 0;
      let injectedLastAt: string | null = null;
      for (const r of recs) {
        if (r.is_regularized) isRegularized = true;
        if (r.injected_input_suspected) injectedSuspected = true;
        injectedSeconds = Math.max(injectedSeconds, Number(r.injected_input_seconds ?? 0));
        injectedCount += Number(r.injected_input_count ?? 0);
        if (r.injected_input_last_at && (!injectedLastAt || r.injected_input_last_at > injectedLastAt)) {
          injectedLastAt = r.injected_input_last_at;
        }
      }

      return {
        user_id,
        date,
        firstPunchIn: clean[0].punch_in,
        lastPunchOut,
        totalHours,
        effectiveHours,
        hasActive,
        status,
        attendanceIds: recs.map((r) => r.id),
        primaryAttendanceId: clean[0].id,
        isRegularized,
        injectedSuspected,
        injectedSeconds,
        injectedCount,
        injectedLastAt,
      };
    })
    .sort((a, b) => b.firstPunchIn.localeCompare(a.firstPunchIn));
}

// ── Excel export ────────────────────────────────────────────────────────

const getGrossHours = (punchIn: string, punchOut: string | null) => {
  if (!punchOut) return null;
  return differenceInMinutes(parseISO(punchOut), parseISO(punchIn)) / 60;
};

const hoursToHhMm = (hours: number | null) => {
  if (hours == null) return "—";
  const totalMins = Math.max(0, Math.round(hours * 60));
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")} Hrs`;
};

/**
 * Overtime minutes for a completed shift-day — time worked past the scheduled
 * shift end (includes late-grace + accepted extensions). Mirrors
 * ActivityLogs.getOvertimeMinutes; night shifts roll the end forward a day.
 */
function getOvertimeMinutes(row: ActivityAggRow, shift: UserShift): number {
  if (row.hasActive || !row.lastPunchOut) return 0;
  const end = new Date(`${row.date}T00:00:00`);
  end.setHours(shift.endHour, shift.endMinute ?? 0, 0, 0);
  if (shift.endHour < shift.hour) end.setDate(end.getDate() + 1);
  return Math.max(0, differenceInMinutes(parseISO(row.lastPunchOut), end));
}

/** Per-employee roll-up across the whole export window (the Employee Summary
 * sheet). Averages are over the days that actually have the relevant value:
 * work/break averages skip active/open days; on-time % is over every day the
 * employee punched in. */
export interface EmployeeSummaryRow {
  name: string;
  department: string;
  daysPresent: number;
  avgWorkHours: number | null;
  totalOvertimeHours: number;
  onTimePct: number | null;
  avgBreakHours: number | null;
}

export function buildEmployeeSummary(
  rows: ActivityAggRow[],
  profileMap: Record<string, ExportProfile>,
  deptMap: Record<string, string>,
  getUserShift: UserShiftResolver,
): EmployeeSummaryRow[] {
  const byUser = new Map<string, ActivityAggRow[]>();
  for (const r of rows) {
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, []);
    byUser.get(r.user_id)!.push(r);
  }

  const out: EmployeeSummaryRow[] = [];
  byUser.forEach((urows, user_id) => {
    const profile = profileMap[user_id];
    const shift = getUserShift(user_id);
    let workSum = 0, workDays = 0, breakSum = 0, breakDays = 0, otMin = 0, onTime = 0;
    for (const r of urows) {
      const completed = !r.hasActive && !!r.lastPunchOut;
      if (completed && r.effectiveHours > 0) { workSum += r.effectiveHours; workDays++; }
      if (completed) { breakSum += Math.max(0, r.totalHours - r.effectiveHours); breakDays++; }
      otMin += getOvertimeMinutes(r, shift);
      // Every aggregated row has a firstPunchIn → arrival is always defined.
      // getArrivalStatus buckets "early" as on_time, which is what we want.
      const arr = getArrivalStatus(r.firstPunchIn, shift.hour, shift.minute, shift.endHour);
      if (arr.status === "on_time") onTime++;
    }
    out.push({
      name: profile?.full_name ?? "Unknown",
      department: profile?.department_id ? deptMap[profile.department_id] ?? "" : "",
      daysPresent: urows.length,
      avgWorkHours: workDays > 0 ? workSum / workDays : null,
      totalOvertimeHours: otMin / 60,
      onTimePct: urows.length > 0 ? Math.round((onTime / urows.length) * 100) : null,
      avgBreakHours: breakDays > 0 ? breakSum / breakDays : null,
    });
  });

  return out.sort((a, b) => a.name.localeCompare(b.name));
}

interface ExportProfile { full_name: string; department_id: string | null }

export interface ExportActivityExcelInput {
  rows: ActivityAggRow[];
  profileMap: Record<string, ExportProfile>;
  deptMap: Record<string, string>;
  /** Resolves each user's shift window — needed for the Overtime column and
   * the on-time % on the Employee Summary sheet. */
  getUserShift: UserShiftResolver;
  /** Date-range label used in the file name: report(<label>).xlsx. Defaults to today. */
  dateRangeLabel?: string;
  /** Everyone expected in the report (active, non-admin, filter-scoped).
   * Roster members with no logs on a day get an "Absent" row in that day's
   * section. Omitted/empty → no absent rows (old behaviour). */
  rosterUserIds?: string[];
}

/**
 * Build + download the date-grouped activity .xlsx. Moved verbatim from
 * ActivityLogs.tsx handleExport so the Reports export is byte-for-byte identical.
 */
export async function exportActivityExcel({ rows, profileMap, deptMap, getUserShift, dateRangeLabel, rosterUserIds }: ExportActivityExcelInput): Promise<void> {
  if (!rows.length) return;

  // Lazy-import exceljs to keep the initial bundle small.
  const ExcelJS = (await import("exceljs")).default;

  // Group by date (desc), employees sorted alphabetically inside each group.
  const groups = new Map<string, ActivityAggRow[]>();
  for (const r of rows) {
    if (!groups.has(r.date)) groups.set(r.date, []);
    groups.get(r.date)!.push(r);
  }
  const sortedDates = [...groups.keys()].sort((a, b) => b.localeCompare(a));
  for (const d of sortedDates) {
    groups.get(d)!.sort((a, b) => {
      const an = profileMap[a.user_id]?.full_name ?? "";
      const bn = profileMap[b.user_id]?.full_name ?? "";
      return an.localeCompare(bn);
    });
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PunchLog";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Day Wise", {
    views: [{ state: "frozen", ySplit: 0 }],
  });

  const columns = [
    { header: "Name", key: "name", width: 22 },
    { header: "Department", key: "dept", width: 16 },
    { header: "Entry Time", key: "entry", width: 12 },
    { header: "Exit Time", key: "exit", width: 12 },
    { header: "Total Break Time", key: "break", width: 16 },
    { header: "Total Offline Time", key: "offline", width: 16 },
    { header: "Total Hours in Office", key: "gross", width: 20 },
    { header: "Overtime", key: "overtime", width: 14 },
    { header: "Total Work Hours", key: "work", width: 18 },
  ];
  const colCount = columns.length;
  const lastColLetter = String.fromCharCode("A".charCodeAt(0) + colCount - 1);
  const workColNumber = 9; // 1-based index of "Total Work Hours" (the highlighted column)

  const dateHeaderFill: any = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2A6B" } };
  const colHeaderFill: any = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE6E9F5" } };
  const workHoursFill: any = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2A6B" } };
  const thinBorder: any = {
    top: { style: "thin", color: { argb: "FFBFBFBF" } },
    left: { style: "thin", color: { argb: "FFBFBFBF" } },
    bottom: { style: "thin", color: { argb: "FFBFBFBF" } },
    right: { style: "thin", color: { argb: "FFBFBFBF" } },
  };

  sheet.columns = columns.map((c) => ({ width: c.width }));

  for (const date of sortedDates) {
    const dateLabel = (() => {
      try {
        return `Date: ${format(parseISO(date), "dd/MM/yyyy EEEE")}`;
      } catch {
        return `Date: ${date}`;
      }
    })();

    const headerRow = sheet.addRow([dateLabel]);
    sheet.mergeCells(`A${headerRow.number}:${lastColLetter}${headerRow.number}`);
    headerRow.height = 24;
    const headerCell = sheet.getCell(`A${headerRow.number}`);
    headerCell.fill = dateHeaderFill;
    headerCell.font = { color: { argb: "FFFFFFFF" }, bold: true, size: 12 };
    headerCell.alignment = { horizontal: "center", vertical: "middle" };
    headerCell.border = thinBorder;

    const colRow = sheet.addRow(columns.map((c) => c.header));
    colRow.height = 20;
    colRow.eachCell((cell) => {
      cell.fill = colHeaderFill;
      cell.font = { bold: true, color: { argb: "FF1F2A6B" } };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = thinBorder;
    });

    for (const r of groups.get(date)!) {
      const profile = profileMap[r.user_id];
      const deptName = profile?.department_id ? deptMap[profile.department_id] ?? "" : "";
      const entry = format(parseISO(r.firstPunchIn), "hh:mm a");
      const exit = r.hasActive || !r.lastPunchOut
        ? (r.hasActive ? "Active" : "—")
        : format(parseISO(r.lastPunchOut), "hh:mm a");
      const gross = r.hasActive ? null : getGrossHours(r.firstPunchIn, r.lastPunchOut);
      const effective = !r.hasActive && r.effectiveHours > 0 ? r.effectiveHours : null;
      const breakHours = gross != null ? Math.max(0, r.totalHours - r.effectiveHours) : null;
      const offlineHours = gross != null ? Math.max(0, gross - r.totalHours) : null;
      // Only shown when there is overtime — a "00:00 Hrs" on every ordinary
      // day would just be noise.
      const overtimeHours = getOvertimeMinutes(r, getUserShift(r.user_id)) / 60;

      const dataRow = sheet.addRow([
        profile?.full_name ?? "Unknown",
        deptName,
        entry,
        exit,
        hoursToHhMm(breakHours),
        hoursToHhMm(offlineHours),
        hoursToHhMm(gross),
        overtimeHours > 0 ? hoursToHhMm(overtimeHours) : "—",
        hoursToHhMm(effective),
      ]);
      dataRow.height = 18;
      dataRow.eachCell((cell, colNumber) => {
        cell.border = thinBorder;
        cell.alignment = { vertical: "middle", horizontal: colNumber === 1 || colNumber === 2 ? "left" : "center" };
        if (colNumber === workColNumber) {
          cell.fill = workHoursFill;
          cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        }
      });
    }

    // Roster members with no logs this day → one "Absent" row each, after the
    // present rows. Only days that appear in the data get a section at all, so
    // fully-idle days (weekends/holidays) don't produce all-absent blocks.
    const presentIds = new Set(groups.get(date)!.map((r) => r.user_id));
    const absentees = (rosterUserIds ?? [])
      .filter((id) => !presentIds.has(id))
      .sort((a, b) => (profileMap[a]?.full_name ?? "").localeCompare(profileMap[b]?.full_name ?? ""));
    for (const id of absentees) {
      const profile = profileMap[id];
      const deptName = profile?.department_id ? deptMap[profile.department_id] ?? "" : "";
      const absentRow = sheet.addRow([profile?.full_name ?? "Unknown", deptName, "Absent"]);
      absentRow.height = 18;
      sheet.mergeCells(`C${absentRow.number}:${lastColLetter}${absentRow.number}`);
      absentRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        cell.border = thinBorder;
        cell.alignment = { vertical: "middle", horizontal: colNumber === 1 || colNumber === 2 ? "left" : "center" };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFDECEC" } };
        if (colNumber >= 3) cell.font = { bold: true, color: { argb: "FFB91C1C" } };
      });
    }

    sheet.addRow([]);
  }

  // ── Sheet 2: Employee Summary ───────────────────────────────────────────
  // Per-employee roll-up across the whole window: the "clear idea" view for HR.
  const summary = buildEmployeeSummary(rows, profileMap, deptMap, getUserShift);
  const sumSheet = workbook.addWorksheet("Average Wise", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  const sumColumns = [
    { header: "Name", width: 22 },
    { header: "Department", width: 16 },
    { header: "Days Present", width: 14 },
    { header: "Avg Work Hrs/Day", width: 18 },
    { header: "Total Overtime", width: 16 },
    { header: "On-Time %", width: 12 },
    { header: "Avg Break/Day", width: 16 },
  ];
  sumSheet.columns = sumColumns.map((c) => ({ width: c.width }));

  const sumHeader = sumSheet.addRow(sumColumns.map((c) => c.header));
  sumHeader.height = 22;
  sumHeader.eachCell((cell) => {
    cell.fill = dateHeaderFill;
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    cell.border = thinBorder;
  });

  for (const s of summary) {
    const row = sumSheet.addRow([
      s.name,
      s.department,
      s.daysPresent,
      hoursToHhMm(s.avgWorkHours),
      s.totalOvertimeHours > 0 ? hoursToHhMm(s.totalOvertimeHours) : "—",
      s.onTimePct == null ? "—" : `${s.onTimePct}%`,
      hoursToHhMm(s.avgBreakHours),
    ]);
    row.height = 18;
    row.eachCell((cell, colNumber) => {
      cell.border = thinBorder;
      cell.alignment = { vertical: "middle", horizontal: colNumber === 1 || colNumber === 2 ? "left" : "center" };
    });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `report(${dateRangeLabel ?? format(new Date(), "yyyy-MM-dd")}).xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
