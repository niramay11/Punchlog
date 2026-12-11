import { useState } from "react";
import { format, subDays } from "date-fns";
import { AppLayout } from "@/components/layout/AppLayout";
import { ReportFilters } from "@/components/reports/ReportFilters";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer,
  AreaChart, Area, CartesianGrid,
} from "recharts";
import { purpleIntensity } from "@/lib/reportSequentialPurple";
import {
  Sparkles, Users, IndianRupee, ShieldAlert, TrendingUp,
  CheckCircle2,
  Lightbulb, ArrowRight, AlertTriangle, Clock, Rocket,
} from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import { useAiUsageData, DORMANT_AFTER_DAYS, type EmployeeDetail } from "@/hooks/useAiUsageData";
import { AiUsageHeatmap } from "@/components/ai/AiUsageHeatmap";
import { EmployeeAiUsagePanel } from "@/components/ai/EmployeeAiUsagePanel";
import { AiUsageTrackingSettings } from "@/components/AiUsageTrackingSettings";

const PURPLE = "rgba(168, 85, 247, 0.95)";
const AMBER = "#f59e0b";

/** Seconds → compact human duration: "4h 12m", "58m", "0m". */
function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

function fmtINR(amount: number): string {
  return `₹${Math.round(amount).toLocaleString("en-IN")}`;
}

function lastUsedLabel(daysAgo: number | null): string {
  if (daysAgo === null) return "Never";
  if (daysAgo === 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  return `${daysAgo} days ago`;
}

const AiUsage = () => {
  const isMobile = useIsMobile();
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
    featureEnabled, isLoading, hasSeats, hasUsage,
    trackedUsers, activeUsers, adoptionPct, avgDailySecondsPerActiveUser,
    toolTotals, unapprovedTools, seatUtilization, dormantSeats, paidSeats,
    wastedInrPerMonth, totalSpendInrPerMonth,
    deptAdoption, trend, effectiveHours, totals,
    toolEfficiency, savingsActions, consolidateSavingsInr, reviewSavingsInr,
    usageHeatmap, heatmapMaxSeconds,
    intensityBands, avgConsistencyPct,
    rampReady, neverActivatedSeats, neverActivatedCostInr, medianDaysToFirstUse,
    getEmployeeDetail,
  } = useAiUsageData(filters);

  // Per-employee drill-down panel (Workstream E)
  const [selectedEmployee, setSelectedEmployee] = useState<EmployeeDetail | null>(null);
  const openEmployee = (userId: string) => setSelectedEmployee(getEmployeeDetail(userId));

  // Fixed band colors: darker purple = deeper use, muted = not using.
  const BAND_COLORS: Record<string, string> = {
    power: "rgba(168, 85, 247, 0.9)",
    regular: "rgba(168, 85, 247, 0.55)",
    light: "rgba(168, 85, 247, 0.25)",
    inactive: "hsl(var(--muted))",
  };

  const header = (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
          AI Usage
        </h1>
        <p className="text-muted-foreground mt-1">
          Are the AI tools you pay for actually being used?
        </p>
      </div>
      {featureEnabled && hasSeats && <ReportFilters onFilterChange={setFilters} />}
    </div>
  );

  // ── Gated / empty states ──
  if (featureEnabled === false) {
    return (
      <AppLayout>
        <div className="space-y-6">
          {header}
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <Sparkles className="h-10 w-10 text-muted-foreground" />
              <div>
                <p className="font-medium">AI usage tracking is off for your company.</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-md">
                  This is an opt-in feature. Ask your PunchLog administrator to enable
                  “AI Usage Insights” for your account.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </AppLayout>
    );
  }

  if (isLoading || featureEnabled === undefined) {
    return (
      <AppLayout>
        <div className="space-y-6">
          {header}
          <div className="flex justify-center py-12">
            <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        </div>
      </AppLayout>
    );
  }

  // No seats recorded → nothing is tracked, and seat-waste maths is impossible.
  // Send the admin to the one place that fixes both.
  if (!hasSeats) {
    return (
      <AppLayout>
        <div className="space-y-6">
          {header}
          {/* No seats yet: the tracking card is the empty state — add your first
              seat right here, and the usage analytics appear once seats exist. */}
          <AiUsageTrackingSettings />
        </div>
      </AppLayout>
    );
  }

  const maxToolSeconds = Math.max(1, ...toolTotals.map((t) => t.usageSeconds));
  const toolChartData = toolTotals
    .filter((t) => t.usageSeconds > 0)
    .slice(0, 12)
    .map((t) => ({
      name: t.unapproved ? `${t.tool} *` : t.tool,
      seconds: t.usageSeconds,
    }));

  const deptChartData = deptAdoption.map((d) => ({
    name: d.department,
    pct: d.trackedUsers ? Math.round((d.activeUsers / d.trackedUsers) * 100) : 0,
    detail: `${d.activeUsers} of ${d.trackedUsers} tracked`,
  }));
  const maxDeptPct = Math.max(1, ...deptChartData.map((d) => d.pct));

  const effMax = effectiveHours
    ? Math.max(effectiveHours.regularAvg, effectiveHours.otherAvg)
    : 0;
  const effLiftPct = effectiveHours && effectiveHours.otherAvg > 0
    ? Math.round(((effectiveHours.regularAvg - effectiveHours.otherAvg) / effectiveHours.otherAvg) * 100)
    : 0;

  // 1 square per paid seat, dormant ones in amber. Capped so a 300-seat company
  // doesn't render a wall of dots.
  const GRID_CAP = 60;
  const shownSeats = Math.min(paidSeats, GRID_CAP);
  const shownDormant = Math.round((dormantSeats / Math.max(paidSeats, 1)) * shownSeats);
  const seatCells = [
    ...Array.from({ length: shownSeats - shownDormant }, () => "active" as const),
    ...Array.from({ length: shownDormant }, () => "dormant" as const),
  ];

  return (
    <AppLayout>
      <div className="space-y-6">
        {header}

        {!hasUsage && (
          <Card className="border border-primary/30 shadow-sm dark:border-0 bg-primary/5">
            <CardContent className="flex items-start gap-3 py-3.5">
              <Sparkles className="h-4 w-4 text-primary mt-0.5 shrink-0" />
              <p className="text-sm text-muted-foreground">
                No AI usage recorded in this period yet. Data appears once agents on a version with
                AI tracking have run during a shift — captures upload roughly every 5 minutes.
                Seat costs below come from your Settings.
              </p>
            </CardContent>
          </Card>
        )}

        {/* ─── The one-look story ─── */}
        <div className="grid md:grid-cols-3 gap-4">
          {/* 1. Money being wasted */}
          <Card className="border border-[#a855f7]/40 shadow-sm dark:border-[#a855f7]/25">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-center gap-2 mb-1">
                <IndianRupee className="h-4 w-4 text-[#a855f7]" />
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Seat money wasted</p>
              </div>
              <p className="text-3xl font-bold text-[#a855f7]">
                {fmtINR(wastedInrPerMonth)}
                <span className="text-base font-semibold text-muted-foreground">/mo</span>
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                {dormantSeats} of {paidSeats} paid AI seats unused for {DORMANT_AFTER_DAYS}+ days
              </p>
              {paidSeats > 0 && (
                <>
                  <div className="grid grid-cols-10 gap-1.5 mt-3 max-w-[220px]">
                    {seatCells.map((state, i) => (
                      <div
                        key={i}
                        className={cn(
                          "aspect-square rounded-[3px]",
                          state === "active" ? "bg-primary/30" : "bg-[#f59e0b]",
                        )}
                      />
                    ))}
                  </div>
                  <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-[2px] bg-primary/30 inline-block" /> in use
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-[2px] bg-[#f59e0b] inline-block" /> idle
                    </span>
                    {paidSeats > GRID_CAP && <span>(showing {GRID_CAP} of {paidSeats})</span>}
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* 2. Adoption */}
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-center gap-2 mb-1">
                <Users className="h-4 w-4 text-primary" />
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">AI adoption</p>
              </div>
              <p className="text-3xl font-bold">{adoptionPct}%</p>
              <p className="text-sm text-muted-foreground mt-1">
                {activeUsers} of {trackedUsers} tracked employees used AI in this period
              </p>
              <div className="relative h-2.5 w-full rounded-full bg-muted overflow-hidden mt-3">
                <div className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${adoptionPct}%` }} />
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                Avg {fmtDuration(avgDailySecondsPerActiveUser)} of real AI time per active day
              </p>
            </CardContent>
          </Card>

          {/* 3. AI spend */}
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-center gap-2 mb-1">
                <Sparkles className="h-4 w-4 text-primary" />
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Monthly AI spend</p>
              </div>
              <p className="text-3xl font-bold">
                {fmtINR(totalSpendInrPerMonth)}
                <span className="text-base font-semibold text-muted-foreground">/mo</span>
              </p>
              <p className="text-sm text-muted-foreground mt-1">
                across {paidSeats} {paidSeats === 1 ? "seat" : "seats"} in {toolTotals.filter((t) => !t.unapproved).length || new Set(seatUtilization.map((s) => s.tool)).size} tools
              </p>
              <p className="text-xs text-muted-foreground mt-3">
                Real AI time this period:{" "}
                <span className="font-medium text-foreground">
                  {fmtDuration(totals.active + totals.background)}
                </span>
                {totals.present > 0 && (
                  <> · {fmtDuration(totals.present)} AI-enabled (idle)</>
                )}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* ─── Recommended actions (Workstream A) ─── */}
        {/* Only when usage data exists: with no data every seat looks "never
            used", which is a no-data state (banner above), not idle spend. */}
        {hasUsage && savingsActions.length > 0 ? (
          <Card className="border border-[#a855f7]/40 shadow-sm dark:border-[#a855f7]/25">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <Lightbulb className="h-4 w-4 text-[#a855f7]" />
                  Recommended Actions
                </CardTitle>
                <Badge className="bg-[#a855f7] hover:bg-[#a855f7] text-white tabular-nums">
                  Save up to {fmtINR(wastedInrPerMonth)}/mo
                </Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                Idle paid seats in the selected period, ranked by how safe they are to drop. Manage
                seats in the AI Usage Tracking card below.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Consolidate — high confidence: holder actively uses another tool */}
              {savingsActions.some((a) => a.kind === "consolidate") && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold flex items-center gap-1.5">
                      <ArrowRight className="h-3.5 w-3.5 text-[hsl(var(--success))]" />
                      Safe to cancel — using another tool instead
                    </p>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {fmtINR(consolidateSavingsInr)}/mo
                    </span>
                  </div>
                  <div className="rounded-lg border divide-y">
                    {savingsActions.filter((a) => a.kind === "consolidate").map((a) => (
                      <div key={a.seatId} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <div className="min-w-0">
                          <span className="font-medium">{a.employeeName}</span>
                          <span className="text-muted-foreground"> · {a.tool}</span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Uses <span className="font-medium text-foreground">{a.alternativeTool}</span> instead
                            {" · "}{a.tool} {lastUsedLabel(a.lastUsedDaysAgo).toLowerCase()}
                          </p>
                        </div>
                        <span className="shrink-0 tabular-nums font-semibold">{fmtINR(a.monthlyCostInr)}/mo</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Review — dormant but no active alternative */}
              {savingsActions.some((a) => a.kind === "review") && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="h-3.5 w-3.5 text-[#f59e0b]" />
                      Review — idle, no active alternative
                    </p>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {fmtINR(reviewSavingsInr)}/mo
                    </span>
                  </div>
                  <div className="rounded-lg border divide-y">
                    {savingsActions.filter((a) => a.kind === "review").map((a) => (
                      <div key={a.seatId} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <div className="min-w-0">
                          <span className="font-medium">{a.employeeName}</span>
                          <span className="text-muted-foreground"> · {a.tool}</span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Last used {lastUsedLabel(a.lastUsedDaysAgo).toLowerCase()} — could be on leave, so check before cancelling
                          </p>
                        </div>
                        <span className="shrink-0 tabular-nums font-semibold">{fmtINR(a.monthlyCostInr)}/mo</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        ) : hasUsage && hasSeats ? (
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardContent className="flex items-center gap-2.5 py-4">
              <CheckCircle2 className="h-4 w-4 text-[hsl(var(--success))] shrink-0" />
              <p className="text-sm text-muted-foreground">
                No idle seats in this period — every paid AI seat is being used. Nothing to reclaim.
              </p>
            </CardContent>
          </Card>
        ) : null}

        {/* ─── Tool value: cost per hour of real use ─── */}
        {hasUsage && toolEfficiency.length > 0 && (
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">Which Tools Earn Their Keep</CardTitle>
              <p className="text-sm text-muted-foreground">
                What you pay per hour of real use, per tool (normalized to a month). Lower is better
                value; a tool with spend but no use is pure waste.
              </p>
            </CardHeader>
            <CardContent className="px-3 sm:px-6">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Tool</th>
                      <th className="py-2 pr-3 font-medium hidden sm:table-cell">Seats</th>
                      <th className="py-2 pr-3 font-medium">Spend / mo</th>
                      <th className="py-2 pr-3 font-medium hidden sm:table-cell">Real use / mo</th>
                      <th className="py-2 font-medium">Cost / hour</th>
                    </tr>
                  </thead>
                  <tbody>
                    {toolEfficiency.map((t) => (
                      <tr key={t.tool} className="border-b last:border-0">
                        <td className="py-2.5 pr-3 font-medium whitespace-nowrap">{t.tool}</td>
                        <td className="py-2.5 pr-3 tabular-nums hidden sm:table-cell">{t.seats}</td>
                        <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{fmtINR(t.monthlyCostInr)}</td>
                        <td className="py-2.5 pr-3 tabular-nums hidden sm:table-cell">
                          {t.monthlyUsageHours >= 1
                            ? `${Math.round(t.monthlyUsageHours)}h`
                            : t.monthlyUsageHours > 0 ? "<1h" : "—"}
                        </td>
                        <td className="py-2.5">
                          {t.costPerActiveHourInr === null ? (
                            <Badge variant="destructive" className="font-normal">Unused</Badge>
                          ) : t.monthlyUsageHours < 1 ? (
                            // Below ~1h/month the per-hour rate is astronomically
                            // high and swings with every minute — meaningless
                            // precision. Report the state, not a volatile number.
                            <Badge variant="outline" className="font-normal border-[#f59e0b]/50 text-[#b45309] dark:text-[#f59e0b]">
                              Barely used
                            </Badge>
                          ) : (
                            <span className="tabular-nums font-semibold">{fmtINR(t.costPerActiveHourInr)}/hr</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ─── Onboarding & ramp (Workstream D) ─── */}
        {hasUsage && rampReady && (neverActivatedSeats.length > 0 || medianDaysToFirstUse !== null) && (
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Rocket className="h-4 w-4 text-primary" />
                Onboarding &amp; Ramp
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                How quickly a new AI seat turns into real use — and which were handed out but never
                picked up.
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Headline stats */}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border px-3 py-2.5">
                  <p className="text-2xl font-bold tabular-nums">
                    {medianDaysToFirstUse !== null ? `${medianDaysToFirstUse}d` : "—"}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">Typical time to first use</p>
                </div>
                <div className="rounded-lg border px-3 py-2.5">
                  <p className="text-2xl font-bold tabular-nums">{neverActivatedSeats.length}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Never activated{neverActivatedCostInr > 0 ? ` · ${fmtINR(neverActivatedCostInr)}/mo` : ""}
                  </p>
                </div>
              </div>

              {neverActivatedSeats.length > 0 ? (
                <div className="space-y-2">
                  <p className="text-sm font-semibold">Seats handed out but never used</p>
                  <div className="rounded-lg border divide-y">
                    {neverActivatedSeats.slice(0, 10).map((s) => (
                      <div key={s.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <div className="min-w-0">
                          <span className="font-medium">{s.employeeName}</span>
                          <span className="text-muted-foreground"> · {s.tool}</span>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Allocated {s.allocatedDaysAgo} day{s.allocatedDaysAgo === 1 ? "" : "s"} ago · never used
                          </p>
                        </div>
                        <span className="shrink-0 tabular-nums font-semibold">{fmtINR(s.monthlyCostInr)}/mo</span>
                      </div>
                    ))}
                  </div>
                  {neverActivatedSeats.length > 10 && (
                    <p className="text-xs text-muted-foreground">
                      +{neverActivatedSeats.length - 10} more.
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground border-t pt-3">
                    These employees have a seat but never started — a nudge or a short demo usually
                    fixes it. If it's the wrong person, cancel the seat via Recommended Actions above.
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 text-sm">
                  <CheckCircle2 className="h-4 w-4 text-[hsl(var(--success))] shrink-0" />
                  <span className="text-muted-foreground">
                    Every allocated seat has been picked up — good onboarding.
                  </span>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Tool time + department adoption */}
        <div className="grid lg:grid-cols-2 gap-6">
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardHeader>
              <CardTitle className="text-base">Where AI Time Goes</CardTitle>
            </CardHeader>
            <CardContent className="px-2 sm:px-6">
              {toolChartData.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-16">
                  No AI tool usage recorded in this period.
                </p>
              ) : (
                <>
                  <div className="h-[280px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={toolChartData} layout="vertical" margin={{ left: isMobile ? 0 : 10, right: isMobile ? 12 : 24 }}>
                        <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v: number) => fmtDuration(v)} />
                        <YAxis dataKey="name" type="category" tick={{ fontSize: 11 }} width={isMobile ? 84 : 110} />
                        <Tooltip formatter={(v: number) => [fmtDuration(v), "Real AI time"]} />
                        <Bar dataKey="seconds" radius={[0, 4, 4, 0]} barSize={18}>
                          {toolChartData.map((entry) => (
                            <Cell key={entry.name} fill={purpleIntensity(entry.seconds, maxToolSeconds)} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2 px-2 sm:px-0">
                    Active + background time. * = no paid seat recorded for this tool.
                  </p>
                </>
              )}
            </CardContent>
          </Card>

          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardHeader>
              <CardTitle className="text-base">Adoption by Department</CardTitle>
            </CardHeader>
            <CardContent className="px-2 sm:px-6">
              {deptChartData.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-16">
                  No tracked employees in this scope.
                </p>
              ) : (
                <div className="h-[280px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={deptChartData} margin={{ right: 12, top: 8 }}>
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => `${v}%`} domain={[0, 100]} />
                      <Tooltip
                        formatter={(v: number, _n, item) => [
                          `${v}% — ${(item?.payload as { detail?: string })?.detail ?? ""}`,
                          "Active",
                        ]}
                      />
                      <Bar dataKey="pct" radius={[4, 4, 0, 0]} barSize={40}>
                        {deptChartData.map((entry) => (
                          <Cell key={entry.name} fill={purpleIntensity(entry.pct, maxDeptPct)} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* ─── Depth of adoption (Workstream B) ─── */}
        {hasUsage && (() => {
          const totalBanded = intensityBands.reduce((s, b) => s + b.users, 0);
          if (totalBanded === 0) return null;
          const deepUsers = intensityBands
            .filter((b) => b.key === "power" || b.key === "regular")
            .reduce((s, b) => s + b.users, 0);
          return (
            <Card className="border border-primary/30 shadow-sm dark:border-0">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Depth of Adoption</CardTitle>
                <p className="text-sm text-muted-foreground">
                  Adoption shows who <em>touched</em> AI. This shows how deeply — by average real
                  AI time on the days they used it.
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Segmented distribution bar */}
                <div className="flex h-3 w-full overflow-hidden rounded-full">
                  {intensityBands.filter((b) => b.users > 0).map((b) => (
                    <div
                      key={b.key}
                      style={{ width: `${(b.users / totalBanded) * 100}%`, backgroundColor: BAND_COLORS[b.key] }}
                      title={`${b.label}: ${b.users}`}
                    />
                  ))}
                </div>
                {/* Legend + counts */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {intensityBands.map((b) => (
                    <div key={b.key} className="flex items-center gap-2">
                      <span className="h-3 w-3 rounded-[3px] shrink-0" style={{ backgroundColor: BAND_COLORS[b.key] }} />
                      <div className="min-w-0">
                        <p className="text-lg font-bold leading-none tabular-nums">{b.users}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{b.label}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-sm text-muted-foreground border-t pt-3">
                  <span className="font-semibold text-foreground">{deepUsers} of {totalBanded}</span> tracked
                  employees use AI an hour or more on an active day.
                  {avgConsistencyPct !== null && (
                    <> Active users reached for AI on about{" "}
                      <span className="font-semibold text-foreground">{avgConsistencyPct}%</span> of the days they worked.</>
                  )}
                </p>
              </CardContent>
            </Card>
          );
        })()}

        {/* Adoption trend */}
        {trend.length > 1 && (
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-primary" />
                AI Adoption Trend (weekly active %)
              </CardTitle>
            </CardHeader>
            <CardContent className="px-2 sm:px-6">
              <div className="h-[240px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trend} margin={{ right: 16, top: 8 }}>
                    <defs>
                      <linearGradient id="aiAdoptionFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="rgba(168, 85, 247, 0.35)" />
                        <stop offset="100%" stopColor="rgba(168, 85, 247, 0.02)" />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                    <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} tickFormatter={(v: number) => `${v}%`} domain={[0, 100]} />
                    <Tooltip formatter={(v: number) => [`${v}%`, "Weekly active"]} />
                    <Area
                      type="monotone"
                      dataKey="adoptionPct"
                      stroke={PURPLE}
                      strokeWidth={2}
                      fill="url(#aiAdoptionFill)"
                      dot={{ r: 3, fill: PURPLE, strokeWidth: 0 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ─── When AI is used (Workstream C) ─── */}
        {hasUsage && heatmapMaxSeconds > 0 && (
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <Clock className="h-4 w-4 text-primary" />
                When AI Is Used
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Real AI time by weekday and hour — shows whether AI is part of the core workday or
                occasional. Idle "enabled" time is excluded.
              </p>
            </CardHeader>
            <CardContent>
              <AiUsageHeatmap data={usageHeatmap} maxSeconds={heatmapMaxSeconds} />
            </CardContent>
          </Card>
        )}

        {/* Effective hours + shadow AI */}
        <div className="grid lg:grid-cols-2 gap-6">
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardHeader>
              <CardTitle className="text-base">Do AI Users Get More Done?</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              {!effectiveHours ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  Not enough data to compare yet — this needs both regular AI users and non-users
                  with attendance in the selected period.
                </p>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground">
                    Effective hours per day (from attendance), comparing employees averaging over an
                    hour of real AI time a day with everyone else.
                  </p>
                  {[
                    { label: `Regular AI users (${effectiveHours.regularUsers})`, hours: effectiveHours.regularAvg },
                    { label: `Everyone else (${effectiveHours.otherUsers})`, hours: effectiveHours.otherAvg },
                  ].map((row) => (
                    <div key={row.label} className="space-y-1">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium">{row.label}</span>
                        <span className="tabular-nums font-semibold">{row.hours.toFixed(1)}h</span>
                      </div>
                      <div className="relative h-2.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="absolute inset-y-0 left-0 rounded-full"
                          style={{
                            width: `${effMax > 0 ? (row.hours / effMax) * 100 : 0}%`,
                            backgroundColor: purpleIntensity(row.hours, effMax || 1),
                          }}
                        />
                      </div>
                    </div>
                  ))}
                  <p className="text-sm">
                    <span className={cn("font-semibold", effLiftPct >= 0 ? "text-primary" : "text-muted-foreground")}>
                      {effLiftPct >= 0 ? "+" : ""}{effLiftPct}% effective hours
                    </span>{" "}
                    <span className="text-muted-foreground">
                      for regular AI users — a view only PunchLog can draw, because attendance and
                      AI usage come from the same agent.
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground border-t pt-3">
                    A directional signal, not a causal ROI claim — we show usage and cost honestly;
                    the productivity judgement stays with you.
                  </p>
                </>
              )}
            </CardContent>
          </Card>

          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[#b45309] dark:text-[#f59e0b]" />
                Unapproved AI Tools Detected
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                AI tools employees actually used that no one holds a paid seat for — useful for
                client-data compliance and NDAs.
              </p>
              {unapprovedTools.length === 0 ? (
                <div className="flex items-center gap-2.5 rounded-lg border border-border px-3 py-3 text-sm">
                  <CheckCircle2 className="h-4 w-4 text-[hsl(var(--success))] shrink-0" />
                  <span className="text-muted-foreground">
                    None detected — every AI tool in use has a recorded seat.
                  </span>
                </div>
              ) : (
                unapprovedTools.map((t) => (
                  <div key={t.tool} className="flex items-start justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{t.tool}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {fmtDuration(t.usageSeconds)} used · no paid seat recorded
                      </p>
                    </div>
                    <Badge variant="secondary" className="shrink-0 tabular-nums">
                      {t.users} {t.users === 1 ? "user" : "users"}
                    </Badge>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>

        {/* Paid seat utilization */}
        <Card className="border border-primary/30 shadow-sm dark:border-0">
          <CardHeader>
            <CardTitle className="text-base">Paid Seat Utilization</CardTitle>
          </CardHeader>
          <CardContent className="px-3 sm:px-6">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Employee</th>
                    <th className="py-2 pr-3 font-medium">Tool</th>
                    <th className="py-2 pr-3 font-medium hidden sm:table-cell">Plan</th>
                    <th className="py-2 pr-3 font-medium">Last used</th>
                    <th className="py-2 pr-3 font-medium hidden sm:table-cell">Cost / month</th>
                    <th className="py-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {seatUtilization.map((seat) => (
                    <tr key={seat.id} className="border-b last:border-0">
                      <td className="py-2.5 pr-3 font-medium whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEmployee(seat.user_id)}
                          className="text-left hover:text-primary hover:underline underline-offset-2 transition-colors"
                        >
                          {seat.employeeName}
                        </button>
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {seat.tool}
                        {seat.plan_type === "team" && (
                          <Badge variant="outline" className="ml-2 text-xs font-normal">Team</Badge>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-muted-foreground hidden sm:table-cell">{seat.plan ?? "—"}</td>
                      <td className="py-2.5 pr-3 tabular-nums whitespace-nowrap">{lastUsedLabel(seat.lastUsedDaysAgo)}</td>
                      <td className="py-2.5 pr-3 tabular-nums hidden sm:table-cell">{fmtINR(seat.monthly_cost_inr)}</td>
                      <td className="py-2.5">
                        {seat.dormant ? (
                          <Badge variant="destructive" className="font-normal">Dormant</Badge>
                        ) : (
                          <Badge variant="secondary" className="font-normal">Active</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm mt-4 text-muted-foreground">
              Click an employee for their full breakdown. “Last used” is within the selected period;
              a seat counts as dormant after {DORMANT_AFTER_DAYS} days with no recorded use of that
              tool — widen the date range to confirm before cancelling a seat.
            </p>
          </CardContent>
        </Card>

        {/* Seat management lives on this page now (moved from Settings). */}
        <AiUsageTrackingSettings />
      </div>

      {/* Per-employee drill-down (Workstream E) */}
      <EmployeeAiUsagePanel
        detail={selectedEmployee}
        open={selectedEmployee !== null}
        onOpenChange={(o) => { if (!o) setSelectedEmployee(null); }}
      />
    </AppLayout>
  );
};

export default AiUsage;
