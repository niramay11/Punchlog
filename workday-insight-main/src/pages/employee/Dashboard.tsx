import { useEffect, useMemo, useState } from "react";
import { format, parseISO, subDays, addDays, startOfWeek, differenceInMinutes } from "date-fns";
import { Clock, CalendarDays, Plus, TrendingUp, Timer, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { callEmployeeApi } from "@/lib/employeeApi";
import { getArrivalStatus, parseShiftTime, getShiftDate } from "@/lib/shiftUtils";
import { aggregateAttendance, formatHours, EXPECTED_HOURS_PER_DAY, type AttendanceRecord } from "@/lib/attendanceUtils";
import { LeavesSheet } from "@/components/employee/LeavesSheet";
import { ApplyLeaveSheet } from "@/components/employee/ApplyLeaveSheet";

interface ShiftConfig { startHour: number; startMinute: number; endHour: number }

interface LeaveBalance {
  id: string;
  total_allocated: number;
  total_used: number;
  leave_types: { id: string; name: string };
}

const DEFAULT_SHIFT: ShiftConfig = { startHour: 9, startMinute: 0, endHour: 18 };

const greeting = () => {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
};

const formatTime = (iso: string | null) => (iso ? format(parseISO(iso), "hh:mm a") : "—");

/** "2h 23m" from a minute count. */
const formatElapsed = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}h ${m}m`;
};

/** Break duration: "45 min", "1h 5m", or "0 min". */
const formatBreak = (minutes: number) => {
  if (!minutes || minutes <= 0) return "0 min";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h > 0 ? `${h}h ${m}m` : `${m} min`;
};

export default function EmployeeDashboard() {
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [profile, setProfile] = useState<{ full_name: string } | null>(null);
  const [shift, setShift] = useState<ShiftConfig>(DEFAULT_SHIFT);
  const [loading, setLoading] = useState(true);

  // Slide-overs
  const [leavesOpen, setLeavesOpen] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);

  // Ticks every 30s so the live "working" timer stays current.
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const load = async () => {
    const start = format(subDays(new Date(), 30), "yyyy-MM-dd");
    const end = format(new Date(), "yyyy-MM-dd");
    const [profileRes, balanceRes, attendanceRes] = await Promise.all([
      callEmployeeApi("get_my_profile"),
      callEmployeeApi("get_my_leave_balance"),
      callEmployeeApi("get_my_attendance", { start_date: start, end_date: end }),
    ]);

    setProfile(profileRes?.data ?? null);
    const sh = profileRes?.data?.shifts;
    if (sh?.start_time) {
      const s = parseShiftTime(sh.start_time);
      const e = parseShiftTime(sh.end_time ?? "18:00");
      setShift({ startHour: s.hour, startMinute: s.minute, endHour: e.hour });
    }
    setBalances(balanceRes?.data ?? []);
    setRecords(attendanceRes?.data ?? []);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const rows = useMemo(() => aggregateAttendance(records, shift.startHour, shift.endHour), [records, shift]);

  // "Today" = the current SHIFT day, not the calendar day. For a night shift
  // (e.g. 7 PM–4 AM) that runs past midnight, the early-morning hours still
  // belong to the previous calendar day's shift — getShiftDate maps them back.
  const now = new Date();
  const todayKey = getShiftDate(now.toISOString(), shift.startHour, shift.endHour);
  // Prefer an in-progress session so an active overnight shift always shows.
  const todayRow = useMemo(
    () => rows.find((r) => r.hasActive) ?? rows.find((r) => r.date === todayKey) ?? null,
    [rows, todayKey],
  );

  // Live "today" derived values.
  const todayActive = !!todayRow?.hasActive;
  const liveMinutes = todayRow
    ? differenceInMinutes(now, parseISO(todayRow.firstPunchIn))
    : 0;
  // Productive = elapsed since punch-in minus break time (so "worked so far"
  // reflects real work, not time spent on break).
  const liveProductiveMinutes = todayRow ? Math.max(0, liveMinutes - todayRow.breakMinutes) : 0;
  const todayArrival = todayRow
    ? getArrivalStatus(todayRow.firstPunchIn, shift.startHour, shift.startMinute, shift.endHour)
    : null;

  // Current calendar week, Monday → Sunday. Today shows a live (in-progress)
  // bar, completed days use effective hours, future days stay empty. Stats are
  // scoped strictly to this week (not a rolling window) so "this week" is true.
  // Anchor the week to the current shift day so it always contains "today",
  // even when a night shift pushes the shift day behind the calendar day.
  const weekStart = startOfWeek(parseISO(todayKey), { weekStartsOn: 1 });
  const week = (() => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const day = addDays(weekStart, i);
      const key = format(day, "yyyy-MM-dd");
      const row = rows.find((r) => r.date === key);
      const isToday = key === todayKey;
      const worked = row ? (row.hasActive ? liveProductiveMinutes / 60 : row.effectiveHours) : 0;
      const arrival = row ? getArrivalStatus(row.firstPunchIn, shift.startHour, shift.startMinute, shift.endHour) : null;
      // Shift-day aware: days after the current shift day are "future" (dimmed).
      return { key, day, row, isToday, isFuture: key > todayKey, worked, arrival };
    });
    const workedDays = days.filter((d) => d.worked > 0);
    const avg = workedDays.length ? workedDays.reduce((s, d) => s + d.worked, 0) / workedDays.length : 0;
    const punched = days.filter((d) => d.arrival);
    const onTime = punched.filter((d) => d.arrival!.status === "on_time").length;
    const onTimePct = punched.length ? Math.round((onTime / punched.length) * 100) : null;
    return { days, avg, onTimePct, onTime, punchedCount: punched.length };
  })();

  const maxBar = Math.max(EXPECTED_HOURS_PER_DAY, ...week.days.map((d) => d.worked));

  // No-attendance copy adapts to where "now" falls relative to the shift:
  // before it (relax, nothing's wrong), otherwise a nudge (get on the work PC /
  // agent might be down). Weekends and holidays aren't known client-side, so
  // there's no special off-day copy.
  const fmtShiftTime = (hour: number, minute = 0) => format(new Date(2000, 0, 1, hour, minute), "h:mm a");
  const notClockedIn = (() => {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const startMin = shift.startHour * 60 + shift.startMinute;
    const endMin = shift.endHour * 60;
    const overnight = endMin <= startMin;
    const inShift = overnight
      ? nowMin >= startMin || nowMin < endMin
      : nowMin >= startMin && nowMin < endMin;
    const beforeShift = !inShift && (overnight ? nowMin >= endMin && nowMin < startMin : nowMin < startMin);
    const startLabel = fmtShiftTime(shift.startHour, shift.startMinute);
    if (beforeShift) {
      return {
        headline: "You're early ☀️",
        body: `Your shift starts at ${startLabel}. Attendance begins automatically when you log in to your work PC — no manual punch-in needed.`,
      };
    }
    return {
      headline: "Not clocked in yet",
      body: `Your shift started at ${startLabel}. Log in to your work PC and you'll be punched in automatically. Already at your PC? The desktop agent may not be running — please contact your admin.`,
    };
  })();

  const firstName = profile?.full_name?.split(" ")[0] ?? "there";

  if (loading) return <DashboardSkeleton firstName={firstName} />;

  return (
    <div className="px-3 pt-4 pb-4 sm:px-6 sm:pb-6 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">{greeting()}, {firstName} 👋</h1>
        <p className="text-muted-foreground text-sm mt-1">
          {new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
        </p>
      </div>

      {/* Bento grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:auto-rows-min">
        {/* TODAY — hero tile */}
        <section className="lg:col-span-2 rounded-2xl border bg-gradient-to-br from-primary/10 via-card to-card p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Clock className="h-4 w-4 text-primary" /> Today
            </div>
            {todayRow && (
              <Badge variant={todayActive ? "default" : "secondary"} className="gap-1.5">
                {todayActive && <span className="h-1.5 w-1.5 rounded-full bg-current animate-pulse" />}
                {todayActive ? "Working" : "Done"}
              </Badge>
            )}
          </div>

          {todayRow ? (
            <>
              <div className="flex flex-wrap items-end gap-x-6 gap-y-4 sm:gap-x-10">
                <div>
                  <p className="text-xs text-muted-foreground">{todayActive ? "Worked so far" : "Effective hours"}</p>
                  <p className="text-4xl font-bold tracking-tight tabular-nums">
                    {todayActive
                      ? formatElapsed(liveProductiveMinutes)
                      : formatHours(todayRow.effectiveHours)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Punch In</p>
                  <p className="text-lg font-semibold">{formatTime(todayRow.firstPunchIn)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Break</p>
                  <p className="text-lg font-semibold">{formatBreak(todayRow.breakMinutes)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Punch Out</p>
                  <p className="text-lg font-semibold">{formatTime(todayActive ? null : todayRow.lastPunchOut)}</p>
                </div>
                {todayArrival && (
                  <div>
                    <p className="text-xs text-muted-foreground">Arrival</p>
                    <p className={cn(
                      "text-lg font-semibold",
                      todayArrival.status === "on_time" ? "text-[hsl(var(--success))]" : "text-primary",
                    )}>
                      {todayArrival.label}
                    </p>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="py-2">
              <p className="text-3xl font-bold tracking-tight text-muted-foreground">{notClockedIn.headline}</p>
              <p className="text-sm text-muted-foreground mt-2 max-w-md">{notClockedIn.body}</p>
            </div>
          )}
        </section>

        {/* LEAVE BALANCE — tall tile */}
        <section className="lg:col-span-1 lg:row-span-2 rounded-2xl border bg-card p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <CalendarDays className="h-4 w-4 text-primary" /> Leave Balance
            </div>
            <span className="text-xs text-muted-foreground">{new Date().getFullYear()}</span>
          </div>

          <div className="space-y-4 flex-1">
            {balances.length === 0 && (
              <p className="text-sm text-muted-foreground">No leave balances found. Contact your admin.</p>
            )}
            {balances.map((b) => {
              const remaining = b.total_allocated - b.total_used;
              const pct = b.total_allocated > 0 ? (b.total_used / b.total_allocated) * 100 : 0;
              return (
                <div key={b.id}>
                  <div className="flex items-baseline justify-between mb-1.5">
                    <span className="flex items-center gap-2 text-sm font-medium truncate">
                      {b.leave_types.name}
                    </span>
                    <span className="text-sm tabular-nums">
                      <span className="font-semibold">{remaining}</span>
                      <span className="text-muted-foreground">/{b.total_allocated}</span>
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-muted overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary transition-all"
                      style={{ width: `${Math.min(pct, 100)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex gap-2 mt-5">
            <Button size="sm" className="flex-1" onClick={() => setApplyOpen(true)}>
              <Plus className="h-4 w-4 mr-1.5" /> Apply for Leave
            </Button>
            <Button size="sm" variant="outline" className="flex-1" onClick={() => setLeavesOpen(true)}>
              My leaves
            </Button>
          </div>
        </section>

        {/* THIS WEEK — avg + sparkline */}
        <section className="lg:col-span-1 rounded-2xl border bg-card p-5">
          <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground mb-3">
            <TrendingUp className="h-4 w-4 text-primary" /> This Week
          </div>
          <p className="text-2xl font-bold tracking-tight">
            {formatHours(week.avg)}
          </p>
          <p className="text-xs text-muted-foreground">Avg hours done this week</p>
          <div className="flex items-end gap-2 mt-4">
            {week.days.map((d) => {
              const pct = maxBar > 0 ? Math.min((d.worked / maxBar) * 100, 100) : 0;
              return (
                <div
                  key={d.key}
                  className="flex-1 flex flex-col items-center gap-2"
                  title={`${format(d.day, "EEE, dd MMM")}: ${d.isFuture ? "—" : formatHours(d.worked)}`}
                >
                  {/* Fixed-height track so the percentage bar actually renders. */}
                  <div className="w-full h-16 rounded-md bg-muted/60 flex items-end overflow-hidden">
                    {d.worked > 0 && (
                      <div
                        className={cn("w-full rounded-md transition-all", d.isToday ? "bg-primary" : "bg-primary/45")}
                        style={{ height: `${Math.max(pct, 8)}%` }}
                      />
                    )}
                  </div>
                  {d.isToday ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                      {format(d.day, "EEEEE")}
                    </span>
                  ) : (
                    <span className={cn("flex h-5 w-5 items-center justify-center text-[10px]", d.isFuture ? "text-muted-foreground/40" : "text-muted-foreground")}>
                      {format(d.day, "EEEEE")}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* ON-TIME — per-day status strip, mirroring the week view */}
        <section className="lg:col-span-1 rounded-2xl border bg-card p-5">
          <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground mb-3">
            <Timer className="h-4 w-4 text-primary" /> On-time Arrival
          </div>
          <p className="text-2xl font-bold tracking-tight tabular-nums">
            {week.onTimePct == null ? "0%" : `${week.onTimePct}%`}
          </p>
          <p className="text-xs text-muted-foreground">
            {week.punchedCount > 0
              ? `${week.onTime} of ${week.punchedCount} day${week.punchedCount > 1 ? "s" : ""} on time`
              : "no punches yet this week"}
          </p>
          <div className="flex items-end gap-2 mt-4">
            {week.days.map((d) => {
              const status = d.arrival?.status ?? null;
              const cellClass =
                status == null ? (d.isFuture ? "bg-muted/30" : "bg-muted/60")
                : status === "on_time" ? "bg-[hsl(var(--success))]"
                : status === "late" ? "bg-[hsl(var(--warning))]"
                : "bg-destructive";
              return (
                <div
                  key={d.key}
                  className="flex-1 flex flex-col items-center gap-2"
                  title={`${format(d.day, "EEE, dd MMM")}: ${d.arrival ? d.arrival.label : "—"}`}
                >
                  <div className={cn("w-full h-16 rounded-md flex items-center justify-center transition-colors", cellClass)}>
                    {status === "on_time" && <Check className="h-4 w-4 text-white" />}
                    {(status === "late" || status === "very_late") && <Clock className="h-4 w-4 text-white" />}
                  </div>
                  {d.isToday ? (
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                      {format(d.day, "EEEEE")}
                    </span>
                  ) : (
                    <span className={cn("flex h-5 w-5 items-center justify-center text-[10px]", d.isFuture ? "text-muted-foreground/40" : "text-muted-foreground")}>
                      {format(d.day, "EEEEE")}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>

      {/* Slide-overs */}
      <LeavesSheet
        open={leavesOpen}
        onOpenChange={setLeavesOpen}
        onChanged={load}
        onApply={() => { setLeavesOpen(false); setApplyOpen(true); }}
      />
      <ApplyLeaveSheet open={applyOpen} onOpenChange={setApplyOpen} onApplied={load} />
    </div>
  );
}

/* ── Loading skeleton ──────────────────────────────────────── */

function DashboardSkeleton({ firstName }: { firstName: string }) {
  return (
    <div className="px-3 pt-4 pb-4 sm:px-6 sm:pb-6 space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">{greeting()}, {firstName} 👋</h1>
        <Skeleton className="h-4 w-48 mt-2" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:auto-rows-min">
        <Skeleton className="lg:col-span-2 h-44 rounded-2xl" />
        <Skeleton className="lg:col-span-1 lg:row-span-2 h-full min-h-[280px] rounded-2xl" />
        <Skeleton className="lg:col-span-1 h-36 rounded-2xl" />
        <Skeleton className="lg:col-span-1 h-36 rounded-2xl" />
      </div>
    </div>
  );
}
