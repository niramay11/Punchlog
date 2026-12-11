import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { format, subDays, parseISO } from "date-fns";
import { AppLayout } from "@/components/layout/AppLayout";
import { useReportData } from "@/hooks/useReportData";
import { useActivityExport } from "@/hooks/useActivityExport";
import { ReportFilters } from "@/components/reports/ReportFilters";
import { Button } from "@/components/ui/button";
import { StatDelta, type StatDeltaProps } from "@/components/reports/StatDelta";
import { AttendanceTrendChart } from "@/components/reports/AttendanceTrendChart";
import { HoursDistributionChart } from "@/components/reports/HoursDistributionChart";
import { ProductivityChart } from "@/components/reports/ProductivityChart";
import { ActivityHeatmap } from "@/components/reports/ActivityHeatmap";
import { TopEmployeesChart } from "@/components/reports/TopEmployeesChart";
import { PunctualityChart } from "@/components/reports/PunctualityChart";
import { EmployeeHoursChart } from "@/components/reports/EmployeeHoursChart";
import { TimeBreakdownChart } from "@/components/reports/TimeBreakdownChart";
import { InsightStrip } from "@/components/reports/InsightStrip";
import { EmployeeSummaryTable } from "@/components/reports/EmployeeSummaryTable";
import { EmployeeDailyTable } from "@/components/reports/EmployeeDailyTable";
import { Card, CardContent } from "@/components/ui/card";
import { Clock, Calendar, Timer, AlertTriangle, TrendingUp, Users, CalendarCheck, Download } from "lucide-react";
import { computeInsights } from "@/lib/reportInsights";

/** Format an hours figure for the stat cards. Once it exceeds a single day
 * (24h) it reads more naturally as days, e.g. 53.5 → "2d 5.5h", 48 → "2d".
 * At or below 24h it stays as plain hours ("18.5h"). */
function formatHoursValue(hours: number): string {
  const total = Math.round((Number(hours) || 0) * 10) / 10; // 1-decimal precision
  const trim = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  if (total <= 24) return `${trim(total)}h`;
  const days = Math.floor(total / 24);
  const rem = Math.round((total - days * 24) * 10) / 10;
  return rem > 0 ? `${days}d ${trim(rem)}h` : `${days}d`;
}

const Reports = () => {
  const [filters, setFilters] = useState<{
    startDate: string;
    endDate: string;
    departmentId?: string;
    employeeId?: string;
  }>({
    startDate: format(subDays(new Date(), 30), "yyyy-MM-dd'T'00:00:00"),
    endDate: format(new Date(), "yyyy-MM-dd'T'23:59:59"),
  });

  const {
    isEmployeeMode, employeeName,
    attendanceTrend, hoursByDayOfWeek, productivity, activityHeatmap,
    topEmployees, punctuality, previousPunctuality, employeeDaily, employeeDailyHours, employeeBreakdown,
    stats, previousStats, isLoading, isLoadingDelta, attendanceData, previousAttendanceData,
    perEmployeeArrival, employeeSummary, rosterUserIds, userIdToName,
  } = useReportData(filters);

  // Filters live in the URL (see ReportFilters). Drilling into an employee is
  // therefore just a search-param write — pushed (not replaced) so the browser
  // Back button returns to the company overview.
  const [, setSearchParams] = useSearchParams();
  const drillToEmployee = (userId: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("employee", userId);
      return next;
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Export = the date-grouped activity-log .xlsx (moved here from the Activity
  // page), scoped to the same filters this page is showing.
  const activityExport = useActivityExport(filters);

  const onTimePercent = (() => {
    const total = punctuality.onTime + punctuality.late + punctuality.veryLate;
    return total > 0 ? Math.round((punctuality.onTime / total) * 100) : 0;
  })();
  const previousOnTimePercent = (() => {
    const total = previousPunctuality.onTime + previousPunctuality.late + previousPunctuality.veryLate;
    return total > 0 ? Math.round((previousPunctuality.onTime / total) * 100) : 0;
  })();

  const totalEmployees = (() => {
    const userIds = new Set((attendanceData.data ?? []).map((r) => r.user_id));
    return userIds.size;
  })();
  const previousTotalEmployees = (() => {
    const userIds = new Set((previousAttendanceData.data ?? []).map((r) => r.user_id));
    return userIds.size;
  })();

  const idleLabel = (() => {
    const mins = stats.totalIdleMinutes;
    // Once idle exceeds a full day it reads more naturally in days.
    if (mins > 24 * 60) {
      const days = Math.floor(mins / (24 * 60));
      const remH = Math.floor((mins % (24 * 60)) / 60);
      return remH > 0 ? `${days}d ${remH}h` : `${days}d`;
    }
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  })();

  // Scope subtitle so every number has a denominator: who and over what range.
  const rangeLabel = `${format(parseISO(filters.startDate), "d MMM")} – ${format(parseISO(filters.endDate), "d MMM")}`;
  const scopeLabel = isEmployeeMode
    ? `${employeeName ?? "Employee"} · ${rangeLabel}`
    : `${totalEmployees} employee${totalEmployees === 1 ? "" : "s"} · ${rangeLabel}`;

  type StatCard = { label: string; value: string; icon: typeof Clock; color: string; delta: StatDeltaProps };

  const statCards: StatCard[] = isEmployeeMode
    ? [
        { label: "Total Hours", value: formatHoursValue(stats.totalHours), icon: Clock, color: "text-primary",
          delta: { current: stats.totalHours, previous: previousStats.totalHours, direction: "higher-is-better", mode: "percent" } },
        { label: "Avg Hours / Day", value: formatHoursValue(stats.avgHoursPerDay), icon: Timer, color: "text-[hsl(var(--success))]",
          delta: { current: stats.avgHoursPerDay, previous: previousStats.avgHoursPerDay, direction: "higher-is-better", mode: "points", suffix: "h" } },
        { label: "Days Present", value: String(stats.attendanceDays), icon: CalendarCheck, color: "text-primary",
          delta: { current: stats.attendanceDays, previous: previousStats.attendanceDays, direction: "higher-is-better", mode: "points" } },
        { label: "On-Time Rate", value: `${onTimePercent}%`, icon: TrendingUp, color: "text-[hsl(var(--success))]",
          delta: { current: onTimePercent, previous: previousOnTimePercent, direction: "higher-is-better", mode: "points", suffix: "pts" } },
        { label: "Total Idle", value: idleLabel, icon: AlertTriangle, color: "text-[hsl(var(--warning))]",
          delta: { current: stats.totalIdleMinutes, previous: previousStats.totalIdleMinutes, direction: "lower-is-better", mode: "percent" } },
      ]
    : [
        { label: "Active Employees", value: String(totalEmployees), icon: Users, color: "text-primary",
          delta: { current: totalEmployees, previous: previousTotalEmployees, direction: "higher-is-better", mode: "points" } },
        { label: "Avg Hours / Employee·Day", value: formatHoursValue(stats.avgHoursPerDay), icon: Timer, color: "text-[hsl(var(--success))]",
          delta: { current: stats.avgHoursPerDay, previous: previousStats.avgHoursPerDay, direction: "higher-is-better", mode: "points", suffix: "h" } },
        { label: "On-Time Rate", value: `${onTimePercent}%`, icon: TrendingUp, color: "text-[hsl(var(--success))]",
          delta: { current: onTimePercent, previous: previousOnTimePercent, direction: "higher-is-better", mode: "points", suffix: "pts" } },
        { label: "Total Idle", value: idleLabel, icon: AlertTriangle, color: "text-[hsl(var(--warning))]",
          delta: { current: stats.totalIdleMinutes, previous: previousStats.totalIdleMinutes, direction: "lower-is-better", mode: "percent" } },
        { label: "Total Hours", value: formatHoursValue(stats.totalHours), icon: Clock, color: "text-primary",
          delta: { current: stats.totalHours, previous: previousStats.totalHours, direction: "higher-is-better", mode: "percent" } },
      ];

  const insights = computeInsights({
    isEmployeeMode,
    stats,
    previousStats,
    punctuality,
    previousPunctuality,
    perEmployeeArrival,
    rosterUserIds,
    previousPeriodLoading: isLoadingDelta,
  });

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>Reports</h1>
            <p className="text-muted-foreground mt-1">{scopeLabel}</p>
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <ReportFilters onFilterChange={setFilters} />
            <Button
              onClick={activityExport.download}
              disabled={activityExport.isLoading || activityExport.isExporting || !activityExport.hasData}
              className="bg-[#a855f7] text-white hover:bg-[#9333ea]"
            >
              <Download className="mr-2 h-4 w-4" />
              {activityExport.isExporting ? "Exporting…" : "Export"}
            </Button>
          </div>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-12">
            <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          // Dim (rather than blank) while a filter change refetches — the
          // previous window stays readable thanks to keepPreviousData.
          <div className={`space-y-6 transition-opacity ${attendanceData.isFetching ? "opacity-60" : ""}`}>
            {/* Stats Cards */}
            <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-5">
              {statCards.map((s) => (
                <Card key={s.label} className="border border-primary/30 shadow-sm dark:border-0">
                  <CardContent className="pt-5 pb-4">
                    <div className="flex items-center justify-between mb-2">
                      <s.icon className={`h-4 w-4 ${s.color}`} />
                      {!isLoadingDelta && <StatDelta {...s.delta} />}
                    </div>
                    <p className="text-2xl font-bold">{s.value}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{s.label}</p>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* "Today's Read" — the computed insight lines (previously export-only) */}
            <InsightStrip insights={insights} />

            {isEmployeeMode ? (
              <>
                {/* Row 1: this employee's daily hours + weekday pattern */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <EmployeeHoursChart data={employeeDailyHours} />
                  <HoursDistributionChart data={hoursByDayOfWeek} />
                </div>

                {/* Row 2: where their time went + how punctual */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <TimeBreakdownChart {...employeeBreakdown} />
                  <PunctualityChart {...punctuality} />
                </div>

                {/* Row 3: when in the day they're active */}
                <ActivityHeatmap data={activityHeatmap} />

                {/* Row 4: the per-day breakdown, previously export-only */}
                <EmployeeDailyTable rows={employeeDaily} />
              </>
            ) : (
              <>
                {/* Row 1: headcount trend + weekday pattern */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <AttendanceTrendChart data={attendanceTrend} />
                  <HoursDistributionChart data={hoursByDayOfWeek} />
                </div>

                {/* Row 2: Top Employees + Worked/Break + Punctuality */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <TopEmployeesChart data={topEmployees} />
                  <ProductivityChart workedHours={productivity.workedHours} breakHours={productivity.breakHours} />
                  <PunctualityChart {...punctuality} />
                </div>

                {/* Row 3: Activity Heatmap (full width) */}
                <ActivityHeatmap data={activityHeatmap} />

                {/* Row 4: per-employee payroll table + absentees, click to drill in */}
                <EmployeeSummaryTable
                  rows={employeeSummary}
                  userIdToName={userIdToName}
                  rosterUserIds={rosterUserIds}
                  onSelectEmployee={drillToEmployee}
                />
              </>
            )}
          </div>
        )}
      </div>
    </AppLayout>
  );
};

export default Reports;
