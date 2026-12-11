import { safePercentChange, type ComputedStats, type PunctualityCounts, type ArrivalRow } from "@/lib/reportMetrics";

export type InsightSeverity = "critical" | "warning" | "info";

export interface Insight {
  id: string;
  severity: InsightSeverity;
  message: string;
}

/** Default flag thresholds. Isolated here (not scattered through the rule
 * logic below) so a future per-company "admin picks what gets flagged"
 * setting can swap this object out without touching computeInsights. There's
 * no per-company settings table to hang that off yet (app_settings is a
 * legacy global key/value table — see the project's CLAUDE.md), so these are
 * fixed defaults for now, not user-configurable. */
export const INSIGHT_THRESHOLDS = {
  idleIncreasePctWarning: 20,
  idleIncreasePctCritical: 40,
  onTimeChangePtsWarning: 10,
  onTimeChangePtsCritical: 15,
  idleShareOfHoursPctWarning: 15,
  idleShareOfHoursPctCritical: 25,
  lateCountWarning: 3,
  lateCountCritical: 5,
  lateEmployeeCountCritical: 5,
  absentRatioIgnoreAbove: 0.5,
  absentRatioWarning: 0.25,
  maxInsights: 5,
};

export interface InsightInput {
  isEmployeeMode: boolean;
  stats: ComputedStats;
  previousStats: ComputedStats;
  punctuality: PunctualityCounts;
  previousPunctuality: PunctualityCounts;
  perEmployeeArrival: ArrivalRow[];
  rosterUserIds: string[];
  /** True while the previous-period queries are still loading — rules that
   * need a prior-period baseline are skipped rather than comparing against
   * incomplete data. */
  previousPeriodLoading: boolean;
}

const SEVERITY_RANK: Record<InsightSeverity, number> = { critical: 0, warning: 1, info: 2 };

function onTimePercentOf(counts: PunctualityCounts): number | null {
  const total = counts.onTime + counts.late + counts.veryLate;
  return total > 0 ? Math.round((counts.onTime / total) * 100) : null;
}

export function computeInsights(input: InsightInput): Insight[] {
  const {
    isEmployeeMode, stats, previousStats, punctuality, previousPunctuality,
    perEmployeeArrival, rosterUserIds, previousPeriodLoading,
  } = input;
  const insights: Insight[] = [];

  if (!previousPeriodLoading) {
    const idleChange = safePercentChange(stats.totalIdleMinutes, previousStats.totalIdleMinutes);
    if (typeof idleChange === "number" && idleChange >= INSIGHT_THRESHOLDS.idleIncreasePctWarning) {
      insights.push({
        id: "idle-increase",
        severity: idleChange >= INSIGHT_THRESHOLDS.idleIncreasePctCritical ? "critical" : "warning",
        message: `Idle time up ${Math.round(idleChange)}% vs. last period`,
      });
    }

    const onTimePercent = onTimePercentOf(punctuality);
    const previousOnTimePercent = onTimePercentOf(previousPunctuality);
    if (onTimePercent != null && previousOnTimePercent != null) {
      const delta = onTimePercent - previousOnTimePercent; // positive = improved
      if (delta <= -INSIGHT_THRESHOLDS.onTimeChangePtsWarning) {
        insights.push({
          id: "on-time-drop",
          severity: delta <= -INSIGHT_THRESHOLDS.onTimeChangePtsCritical ? "critical" : "warning",
          message: `On-time rate down ${Math.abs(delta)} pts vs. last period`,
        });
      } else if (delta >= INSIGHT_THRESHOLDS.onTimeChangePtsWarning) {
        insights.push({ id: "on-time-up", severity: "info", message: `On-time rate up ${delta} pts vs. last period` });
      }
    }
  }

  // Fires even with no prior-period baseline — a pure absolute-threshold check.
  const idleHours = stats.totalIdleMinutes / 60;
  const idleShare = stats.totalHours > 0 ? (idleHours / stats.totalHours) * 100 : 0;
  if (idleShare >= INSIGHT_THRESHOLDS.idleShareOfHoursPctWarning) {
    insights.push({
      id: "idle-share",
      severity: idleShare >= INSIGHT_THRESHOLDS.idleShareOfHoursPctCritical ? "critical" : "warning",
      message: `Idle time is ${Math.round(idleShare)}% of total logged hours`,
    });
  }

  if (isEmployeeMode) {
    const lateDays = perEmployeeArrival.filter((a) => a.status !== "on_time").length;
    if (lateDays >= INSIGHT_THRESHOLDS.lateCountWarning) {
      insights.push({
        id: "employee-late-streak",
        severity: lateDays >= INSIGHT_THRESHOLDS.lateCountCritical ? "critical" : "warning",
        message: `Late on ${lateDays} of the last ${perEmployeeArrival.length} working days`,
      });
    }
  } else {
    const lateCountByUser = new Map<string, number>();
    perEmployeeArrival.forEach((a) => {
      if (a.status !== "on_time") lateCountByUser.set(a.userId, (lateCountByUser.get(a.userId) ?? 0) + 1);
    });
    const chronicallyLate = [...lateCountByUser.values()].filter((count) => count >= INSIGHT_THRESHOLDS.lateCountWarning);
    if (chronicallyLate.length > 0) {
      insights.push({
        id: "chronic-late",
        severity: chronicallyLate.length >= INSIGHT_THRESHOLDS.lateEmployeeCountCritical ? "critical" : "warning",
        message: `${chronicallyLate.length} employee${chronicallyLate.length > 1 ? "s" : ""} late ${INSIGHT_THRESHOLDS.lateCountWarning}+ times this period`,
      });
    }

    // Guarded against a holiday/short-window false alarm where most of the
    // roster is legitimately out — only fires when a minority are absent.
    const presentUserIds = new Set(perEmployeeArrival.map((a) => a.userId));
    const absentUserIds = rosterUserIds.filter((id) => !presentUserIds.has(id));
    const absentRatio = rosterUserIds.length > 0 ? absentUserIds.length / rosterUserIds.length : 0;
    if (absentUserIds.length > 0 && absentRatio <= INSIGHT_THRESHOLDS.absentRatioIgnoreAbove) {
      insights.push({
        id: "absent-employees",
        severity: absentRatio >= INSIGHT_THRESHOLDS.absentRatioWarning ? "warning" : "info",
        message: `${absentUserIds.length} employee${absentUserIds.length > 1 ? "s" : ""} had no attendance this period`,
      });
    }
  }

  if (insights.length === 0) {
    insights.push({ id: "all-clear", severity: "info", message: "All clear — nothing unusual this period" });
  }

  return insights
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
    .slice(0, INSIGHT_THRESHOLDS.maxInsights);
}
