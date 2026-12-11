import { useMemo, useState } from "react";
import { eachDayOfInterval, format, parseISO, subDays } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import { AppLayout } from "@/components/layout/AppLayout";
import { supabase } from "@/integrations/supabase/client";
import { useAppUsageData, type AppTotal } from "@/hooks/useAppUsageData";
import { ReportFilters } from "@/components/reports/ReportFilters";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { BarChart, Bar, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts";
// Aliased — `Tooltip` above is recharts' chart tooltip; this is the shadcn
// hover-tooltip used to show full (untruncated) app names / page titles.
import { Tooltip as UiTooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { purpleIntensity } from "@/lib/reportSequentialPurple";
import { AppWindow, Clock, Users, ChevronRight, MonitorSmartphone, CalendarDays } from "lucide-react";
import { useIsMobile } from "@/hooks/use-mobile";

/** Seconds → compact human duration: "4h 12m", "58m", "3h", "0m". */
function fmtDuration(seconds: number): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return s > 0 ? `${s}s` : "0m";
}

/** Trim a window title / app name so it never blows out a table cell. */
function ellipsize(text: string, max = 48): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Wraps truncated text in a hover tooltip showing the full string —
 * reused for both app names and page/window titles, which are the two
 * spots long text otherwise disappears behind an ellipsis with no way
 * to read the rest of it. */
function TruncatedText({ text, max, className }: { text: string; max: number; className: string }) {
  const truncated = ellipsize(text, max);
  if (truncated === text) return <span className={className}>{text}</span>;
  return (
    <UiTooltip>
      <TooltipTrigger asChild>
        <span className={`${className} cursor-default`}>{truncated}</span>
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-sm whitespace-normal break-words">
        {text}
      </TooltipContent>
    </UiTooltip>
  );
}

/** One app's bar + duration + (optionally) its page/window titles.
 * `groupSeconds` scales the bar width (% of that group's — total or a
 * single day's — combined time); `topSeconds` scales the color intensity
 * against the busiest app in that same group. Shared between the "whole
 * period" list and each per-day list so they render identically. */
function AppRow({
  app,
  groupSeconds,
  topSeconds,
}: {
  app: AppTotal;
  groupSeconds: number;
  topSeconds: number;
}) {
  const pct = groupSeconds > 0 ? (app.seconds / groupSeconds) * 100 : 0;
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 sm:flex-nowrap">
        <TruncatedText
          text={app.app}
          max={22}
          className="order-1 min-w-0 flex-1 truncate text-sm font-medium sm:order-none sm:w-40 sm:flex-none sm:shrink-0"
        />
        <div className="order-3 relative h-2 w-full rounded-full bg-muted overflow-hidden sm:order-none sm:w-auto sm:flex-1">
          <div
            className="absolute inset-y-0 left-0 rounded-full"
            style={{ width: `${pct}%`, backgroundColor: purpleIntensity(app.seconds, topSeconds) }}
          />
        </div>
        <span className="order-2 w-16 shrink-0 text-right tabular-nums text-xs text-muted-foreground sm:order-none">
          {fmtDuration(app.seconds)}
        </span>
      </div>
      {/* Window / page titles for this app — for browsers these are the
          pages/sites visited. Full text always shown (wraps, never
          truncated) — these are often the whole point of looking, e.g.
          a specific task description, so hiding them behind an ellipsis
          (even with a hover tooltip) defeats the purpose. */}
      {app.titles.length > 0 && (
        <ul className="ml-1 space-y-1.5 border-l border-border pl-3 sm:ml-40">
          {app.titles.slice(0, 6).map((t) => (
            <li key={t.title} className="flex items-start justify-between gap-3 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1 whitespace-normal break-words">{t.title}</span>
              <span className="shrink-0 tabular-nums pt-px">{fmtDuration(t.seconds)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const AppUsage = () => {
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
    featureEnabled,
    appTotals,
    employeeTotals,
    totalSeconds,
    dailyTotals,
    employeeDayCount,
    isLoading,
  } = useAppUsageData(filters);

  // Per-employee view selector — defaults to today's date so expanding a
  // row shows "what did they do today" first, not a whole-period total.
  // "total" switches to the whole selected-range total; any other value
  // is a specific "YYYY-MM-DD" picked from that employee's own days.
  const todayStr = format(new Date(), "yyyy-MM-dd");
  const [employeeView, setEmployeeView] = useState<Record<string, string>>({});
  const getEmployeeView = (userId: string) => employeeView[userId] ?? todayStr;

  // Names for the per-employee table.
  const userIds = employeeTotals.map((e) => e.userId);
  const { data: profiles } = useQuery({
    queryKey: ["app_usage_profile_names", userIds],
    enabled: userIds.length > 0,
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("user_id, full_name")
        .in("user_id", userIds);
      return data ?? [];
    },
  });
  const nameOf = useMemo(() => {
    const map: Record<string, string> = {};
    (profiles ?? []).forEach((p) => { map[p.user_id] = p.full_name ?? "Unknown"; });
    return (id: string) => map[id] ?? `${id.slice(0, 6)}…`;
  }, [profiles]);

  const isMobile = useIsMobile();

  // Top Apps chart: top 10 as shares of the whole, remainder folded into
  // "Other" so the long tail doesn't stretch the chart (or mislead by absence).
  const topApps: AppTotal[] = appTotals.slice(0, 10);
  const otherSeconds = appTotals.slice(10).reduce((s, a) => s + a.seconds, 0);
  const maxAppSeconds = Math.max(1, ...topApps.map((a) => a.seconds));
  // Shorter labels + narrower axis on phones so the bars keep most of the width.
  const chartData = [
    ...topApps.map((a) => ({ name: ellipsize(a.app, isMobile ? 10 : 16), seconds: a.seconds, isOther: false })),
    ...(otherSeconds > 0 ? [{ name: `Other (${appTotals.length - 10})`, seconds: otherSeconds, isOther: true }] : []),
  ];
  const pctOfTotal = (seconds: number) => (totalSeconds > 0 ? Math.round((seconds / totalSeconds) * 100) : 0);

  // Per-day trend, with zero-filled gaps so quiet days are visible as gaps
  // rather than silently skipped.
  const trendData = useMemo(() => {
    const byDay = new Map(dailyTotals.map((d) => [d.day, d.seconds]));
    try {
      const days = eachDayOfInterval({
        start: parseISO(filters.startDate.slice(0, 10)),
        end: parseISO(filters.endDate.slice(0, 10)),
      });
      return days.map((d) => {
        const key = format(d, "yyyy-MM-dd");
        return { day: key, label: format(d, "d MMM"), seconds: byDay.get(key) ?? 0 };
      });
    } catch {
      return dailyTotals.map((d) => ({ ...d, label: d.day.slice(5) }));
    }
  }, [dailyTotals, filters.startDate, filters.endDate]);
  const maxDaySeconds = Math.max(1, ...trendData.map((d) => d.seconds));

  // "Avg per employee per day" over days that actually have data — the one
  // number that stays meaningful at any team size or window length.
  const avgPerEmployeeDay = employeeDayCount > 0 ? totalSeconds / employeeDayCount : 0;
  const topApp = appTotals[0];
  const maxEmployeeSeconds = Math.max(1, ...employeeTotals.map((e) => e.seconds));

  const statCards = [
    { label: "Total Tracked Time", value: fmtDuration(totalSeconds), sub: null as string | null, icon: Clock },
    { label: "Avg / Employee / Day", value: fmtDuration(avgPerEmployeeDay), sub: null, icon: AppWindow },
    {
      label: "Top App",
      value: topApp ? ellipsize(topApp.app, 14) : "—",
      sub: topApp ? `${pctOfTotal(topApp.seconds)}% of all time` : null,
      icon: MonitorSmartphone,
    },
    { label: "Employees Tracked", value: String(employeeTotals.length), sub: null, icon: Users },
  ];

  return (
    <AppLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              App Usage
            </h1>
            <p className="text-muted-foreground mt-1">
              Which apps and sites employees used during their shift
            </p>
          </div>
          <ReportFilters onFilterChange={setFilters} />
        </div>

        {featureEnabled === false ? (
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <MonitorSmartphone className="h-10 w-10 text-muted-foreground" />
              <div>
                <p className="font-medium">App &amp; website usage tracking is off for your company.</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-md">
                  This is an opt-in feature. Ask your PunchLog administrator to enable
                  “App &amp; Website Usage” for your account to start collecting data.
                </p>
              </div>
            </CardContent>
          </Card>
        ) : isLoading || featureEnabled === undefined ? (
          <div className="flex justify-center py-12">
            <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : totalSeconds === 0 ? (
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardContent className="flex flex-col items-center justify-center gap-2 py-16 text-center text-muted-foreground">
              <AppWindow className="h-10 w-10" />
              <p className="font-medium text-foreground">No app usage recorded in this period.</p>
              <p className="text-sm max-w-md">
                Data appears once agents on the latest version have run during a shift. New
                captures upload roughly every 5 minutes.
              </p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {/* Stat cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
              {statCards.map((s) => (
                <Card key={s.label} className="border border-primary/30 shadow-sm dark:border-0">
                  <CardContent className="pt-5 pb-4">
                    <s.icon className="h-4 w-4 text-primary mb-2" />
                    <p className="text-2xl font-bold truncate" title={s.value}>{s.value}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {s.label}
                      {s.sub ? <span className="text-primary/80"> · {s.sub}</span> : null}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Per-day trend — shows gaps, ramp-ups and week rhythm at a glance */}
            <Card className="border border-primary/30 shadow-sm dark:border-0">
              <CardHeader>
                <CardTitle className="text-base">Tracked Time per Day</CardTitle>
              </CardHeader>
              <CardContent className="px-2 sm:px-6">
                <div className="h-[140px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={trendData} margin={{ top: 4, left: 0, right: 8 }}>
                      <XAxis
                        dataKey="label"
                        tick={{ fontSize: 10 }}
                        interval="preserveStartEnd"
                        minTickGap={24}
                        tickLine={false}
                      />
                      <YAxis hide domain={[0, maxDaySeconds]} />
                      <Tooltip
                        formatter={(v: number) => [fmtDuration(v), "Tracked"]}
                        labelFormatter={(label: string) => label}
                      />
                      <Bar dataKey="seconds" radius={[3, 3, 0, 0]} maxBarSize={22}>
                        {trendData.map((d) => (
                          <Cell key={d.day} fill={purpleIntensity(d.seconds, maxDaySeconds)} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* Top apps company-wide */}
            <Card className="border border-primary/30 shadow-sm dark:border-0">
              <CardHeader>
                <CardTitle className="text-base">Top Apps &amp; Sites</CardTitle>
              </CardHeader>
              <CardContent className="px-2 sm:px-6">
                <div className="h-[360px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} layout="vertical" margin={{ left: isMobile ? 0 : 10, right: isMobile ? 12 : 24 }}>
                      <XAxis
                        type="number"
                        tick={{ fontSize: 11 }}
                        tickFormatter={(v: number) => fmtDuration(v)}
                      />
                      <YAxis dataKey="name" type="category" tick={{ fontSize: 11 }} width={isMobile ? 72 : 110} />
                      <Tooltip
                        formatter={(v: number) => [`${fmtDuration(v)} · ${pctOfTotal(v)}% of all time`, "Time"]}
                      />
                      <Bar dataKey="seconds" radius={[0, 4, 4, 0]} barSize={18}>
                        {chartData.map((entry) => (
                          <Cell
                            key={entry.name}
                            // "Other" is a residual, not a real app — neutral gray
                            // so it doesn't compete with the sequential ramp.
                            fill={entry.isOther ? "hsl(var(--muted-foreground) / 0.3)" : purpleIntensity(entry.seconds, maxAppSeconds)}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            {/* Per-employee breakdown */}
            <Card className="border border-primary/30 shadow-sm dark:border-0">
              <CardHeader>
                <CardTitle className="text-base">By Employee</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 px-3 sm:px-6">
                {employeeTotals.map((emp) => (
                  <Collapsible key={emp.userId}>
                    <CollapsibleTrigger className="group flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left hover:bg-accent/60 transition-colors">
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
                      <span className="min-w-0 flex-1 truncate font-medium">{nameOf(emp.userId)}</span>
                      {emp.topApp && (
                        <span className="hidden md:inline text-xs text-muted-foreground truncate max-w-[30%]">
                          mostly {ellipsize(emp.topApp, 24)}
                        </span>
                      )}
                      {/* Relative bar (scaled to the busiest employee) so high and
                          low outliers pop without expanding any rows. */}
                      <span className="relative hidden h-2 w-24 shrink-0 overflow-hidden rounded-full bg-muted sm:block lg:w-36">
                        <span
                          className="absolute inset-y-0 left-0 rounded-full"
                          style={{
                            width: `${Math.max(2, (emp.seconds / maxEmployeeSeconds) * 100)}%`,
                            backgroundColor: purpleIntensity(emp.seconds, maxEmployeeSeconds),
                          }}
                        />
                      </span>
                      <span className="w-16 shrink-0 text-right tabular-nums text-sm font-semibold">
                        {fmtDuration(emp.seconds)}
                      </span>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <div className="pl-4 pr-1 pb-3 pt-1 space-y-2.5 sm:pl-9 sm:pr-2">
                        {(() => {
                          const view = getEmployeeView(emp.userId);
                          const otherDays = emp.days.filter((d) => d.day !== todayStr);
                          const viewData =
                            view === "total"
                              ? { seconds: emp.seconds, apps: emp.apps }
                              : (emp.days.find((d) => d.day === view) ?? null);

                          return (
                            <>
                              <div className="flex items-center justify-between gap-3">
                                <Select
                                  value={view}
                                  onValueChange={(v) => setEmployeeView((prev) => ({ ...prev, [emp.userId]: v }))}
                                >
                                  <SelectTrigger className="h-7 w-auto min-w-[9rem] gap-1.5 text-xs">
                                    <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" />
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={todayStr}>Today</SelectItem>
                                    <SelectItem value="total">Whole period</SelectItem>
                                    {otherDays.map((d) => (
                                      <SelectItem key={d.day} value={d.day}>
                                        {format(parseISO(d.day), "EEE, d MMM")}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                                {viewData && (
                                  <span className="shrink-0 text-xs font-semibold tabular-nums text-muted-foreground">
                                    {fmtDuration(viewData.seconds)}
                                  </span>
                                )}
                              </div>

                              {viewData ? (
                                viewData.apps
                                  .slice(0, 15)
                                  .map((a) => (
                                    <AppRow
                                      key={a.app}
                                      app={a}
                                      groupSeconds={viewData.seconds}
                                      topSeconds={viewData.apps[0]?.seconds ?? 1}
                                    />
                                  ))
                              ) : (
                                <p className="py-2 text-xs text-muted-foreground">
                                  No activity recorded {view === todayStr ? "today" : "on this day"}.
                                </p>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </CollapsibleContent>
                  </Collapsible>
                ))}
              </CardContent>
            </Card>
          </div>
        )}
      </div>
    </AppLayout>
  );
};

export default AppUsage;
