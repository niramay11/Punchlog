import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

/** Filters mirror the Reports page (date window + optional department /
 * employee). `day` on ai_usage_logs is a plain DATE, so the window is compared
 * against date strings, not timestamps. */
interface AiUsageFilters {
  startDate: string; // ISO — only the date part is used
  endDate: string;
  departmentId?: string;
  employeeId?: string;
}

/** A seat counts as dormant after this many days with no usage of that tool. */
export const DORMANT_AFTER_DAYS = 30;

/** Minimum average daily AI time (active + background) for an employee to count
 * as a "regular AI user" in the effective-hours comparison. */
const REGULAR_USER_DAILY_SECONDS = 3600;

export interface AiUsageRow {
  user_id: string;
  day: string;
  hour: number;
  tool: string;
  active_seconds: number;
  background_seconds: number;
  present_seconds: number;
}

export interface SeatRow {
  id: string;
  user_id: string;
  tool: string;
  plan: string | null;
  plan_type: "single" | "team";
  monthly_cost_inr: number;
  created_at: string;
}

export interface ToolTotal {
  tool: string;
  /** active + background — the only two tiers that are real usage. */
  usageSeconds: number;
  activeSeconds: number;
  backgroundSeconds: number;
  /** Process alive but idle — AI-ENABLED time, never counted as usage. */
  presentSeconds: number;
  /** No employee holds a paid seat for this tool. */
  unapproved: boolean;
  users: number;
}

export interface SeatUtilization extends SeatRow {
  employeeName: string;
  /** Days since this employee last used THIS tool; null = never in window. */
  lastUsedDaysAgo: number | null;
  dormant: boolean;
}

export interface DeptAdoption {
  department: string;
  activeUsers: number;
  trackedUsers: number;
}

export interface TrendPoint {
  week: string;
  adoptionPct: number;
}

/** One row (a weekday) of the usage heatmap: 24 hourly cells of REAL AI time
 * (active + background seconds). Monday-first to match the reports heatmap. */
export interface HeatmapDayRow {
  day: string;
  hours: { hour: number; seconds: number }[];
}

export type DepthBand = "power" | "regular" | "light" | "inactive";

/** How deeply one tracked employee uses AI. `avgSecondsPerActiveDay` measures
 * depth (how much, on days they do use it) and drives the band; `consistencyPct`
 * measures breadth-over-time (on what fraction of the days they worked did they
 * reach for AI). The two are kept separate so "deep but rare" and "shallow but
 * daily" don't collapse into one misleading average. */
export interface UserDepth {
  userId: string;
  name: string;
  realSeconds: number;
  aiActiveDays: number;
  workedDays: number;
  avgSecondsPerActiveDay: number;
  consistencyPct: number | null;
  band: DepthBand;
}

export interface IntensityBand {
  key: DepthBand;
  label: string;
  users: number;
}

/** How a seat ramped from allocation to first real use.
 *  - "activated": has been used. daysToFirstUse is the gap from allocation to
 *    first use, or null when unknowable (the seat was allocated before AI
 *    collection began, so we can't see when it was first touched).
 *  - "never": allocated >= NEVER_ACTIVATED_GRACE_DAYS ago and never used —
 *    the classic "bought and forgotten" seat.
 *  - "too_early": allocated too recently to judge (excluded from the alarm). */
export interface RampSeat {
  id: string;
  userId: string;
  employeeName: string;
  tool: string;
  monthlyCostInr: number;
  allocatedDaysAgo: number;
  firstUseDay: string | null;
  daysToFirstUse: number | null;
  status: "activated" | "never" | "too_early";
}

export interface EmployeeToolBreakdown {
  tool: string;
  usageSeconds: number;      // active + background
  activeSeconds: number;
  backgroundSeconds: number;
  presentSeconds: number;
  hasSeat: boolean;          // false = shadow tool (used, no paid seat)
}

/** Everything the per-employee drill-down panel needs, computed from data the
 * hook already holds — no extra fetch. Tiers stay separate here too. */
export interface EmployeeDetail {
  userId: string;
  name: string;
  department: string | null;
  seats: SeatRow[];
  monthlyCostInr: number;
  totals: { active: number; background: number; present: number };
  usageSeconds: number;
  tools: EmployeeToolBreakdown[];
  activeDays: number;
  workedDays: number;
  consistencyPct: number | null;
  band: DepthBand;
  avgSecondsPerActiveDay: number;
  heatmap: HeatmapDayRow[];
  heatmapMaxSeconds: number;
  ramp: RampSeat[];
}

/** Per-tool value: what the company pays vs how much the tool is actually used.
 * costPerActiveHourInr is null when the tool has seats but zero real usage —
 * i.e. pure waste, which the UI renders distinctly from a merely-expensive
 * hourly rate. Usage is normalized to a 30-day month so the number is stable
 * regardless of the selected date-window length. */
export interface ToolEfficiency {
  tool: string;
  monthlyCostInr: number;
  seats: number;
  monthlyUsageHours: number;
  costPerActiveHourInr: number | null;
}

/** A concrete cost-saving the admin can act on.
 *  - "consolidate": a dormant seat whose holder actively uses a DIFFERENT AI
 *    tool — strong signal the seat is genuinely redundant (they have a working
 *    alternative), so cancelling it loses nothing.
 *  - "review": a dormant seat with no active alternative — could be real waste
 *    or just someone away this period, so it's flagged for a human to check. */
export interface SavingsAction {
  kind: "consolidate" | "review";
  seatId: string;
  userId: string;
  employeeName: string;
  tool: string;
  monthlyCostInr: number;
  lastUsedDaysAgo: number | null;
  /** For "consolidate": a tool this employee DOES actively use. */
  alternativeTool: string | null;
}

const toDay = (iso: string) => iso.slice(0, 10);

/** Whole days between a yyyy-MM-dd day and today (UTC-safe enough for day math). */
function daysAgo(day: string): number {
  const then = new Date(`${day}T00:00:00`);
  const now = new Date();
  const diff = now.setHours(0, 0, 0, 0) - then.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round(diff / 86_400_000));
}

/** Whole days from one yyyy-MM-dd day to another (toDay - fromDay). */
function dayDiff(fromDay: string, toDay: string): number {
  return Math.round(
    (new Date(`${toDay}T00:00:00`).getTime() - new Date(`${fromDay}T00:00:00`).getTime()) / 86_400_000,
  );
}

/** Monday-anchored week key, e.g. "14 Jul". */
function weekLabel(day: string): { key: string; label: string } {
  const d = new Date(`${day}T00:00:00`);
  const dow = (d.getDay() + 6) % 7; // Mon = 0
  d.setDate(d.getDate() - dow);
  const key = d.toISOString().slice(0, 10);
  const label = d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return { key, label };
}

/**
 * Real AI-usage data for the /ai-usage page.
 *
 * The three second-counters from the agent are kept separate all the way to the
 * UI — see the ai_usage_logs migration. "Usage" everywhere in this hook means
 * active + background. `presentSeconds` (process alive but idle: a resident
 * Copilot language server, an open editor) is surfaced on its own and is NEVER
 * folded into usage, adoption, or seat-waste maths. That is the accuracy
 * contract the whole feature rests on.
 *
 * Tracking is seat-driven: an employee is tracked iff they hold at least one
 * ai_seat_allocations row, so "tracked employees" is the seat-holder set, not
 * the whole company.
 */
export function useAiUsageData(filters: AiUsageFilters) {
  const { companyId, role } = useAuth();

  const featureQuery = useQuery({
    queryKey: ["company_ai_usage_feature", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await (supabase.from("companies") as any)
        .select("features")
        .eq("id", companyId)
        .maybeSingle();
      return ((data?.features as string[] | null) ?? []).includes("ai_usage");
    },
  });

  const enabled = !!companyId && featureQuery.data === true;

  // Employees + their departments — for names, the department breakdown, and
  // the department filter.
  const peopleQuery = useQuery({
    queryKey: ["ai_usage_people", companyId],
    enabled,
    queryFn: async () => {
      const [{ data: profiles }, { data: departments }] = await Promise.all([
        supabase
          .from("profiles")
          .select("user_id, full_name, email, department_id")
          .eq("company_id", companyId)
          .eq("status", "active"),
        supabase.from("departments").select("id, name").eq("company_id", companyId),
      ]);
      const deptName: Record<string, string> = {};
      (departments ?? []).forEach((d) => { deptName[d.id] = d.name; });
      return { profiles: profiles ?? [], deptName };
    },
  });

  const seatsQuery = useQuery({
    queryKey: ["ai_usage_seats", companyId],
    enabled,
    queryFn: async (): Promise<SeatRow[]> => {
      const { data, error } = await (supabase as any)
        .from("ai_seat_allocations")
        .select("id, user_id, tool, plan, plan_type, monthly_cost_inr, created_at")
        .eq("company_id", companyId);
      if (error) throw error;
      return (data ?? []) as SeatRow[];
    },
  });

  // First-EVER real use per (user, tool), across ALL collected data (not the
  // selected window) — needed for time-to-first-use, which is about a seat's
  // lifetime, not the current window. Bounded by the 90-day retention on
  // ai_usage_logs. Only rows with real usage (active or background > 0) and
  // only the three columns needed, ordered oldest-first so the first time we
  // see a (user, tool) key IS its first-use day.
  const firstUseQuery = useQuery({
    queryKey: ["ai_usage_first_use", companyId],
    enabled,
    queryFn: async (): Promise<Record<string, string>> => {
      const firstUse: Record<string, string> = {};
      const pageSize = 1000;
      let from = 0;
      while (true) {
        const { data, error } = await (supabase as any)
          .from("ai_usage_logs")
          .select("user_id, tool, day")
          .eq("company_id", companyId)
          .or("active_seconds.gt.0,background_seconds.gt.0")
          .order("day", { ascending: true })
          .range(from, from + pageSize - 1);
        if (error) throw error;
        for (const r of (data ?? []) as { user_id: string; tool: string; day: string }[]) {
          const key = `${r.user_id}|${r.tool}`;
          if (!firstUse[key]) firstUse[key] = r.day; // first seen = earliest (asc order)
        }
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      return firstUse;
    },
  });

  const rowsQuery = useQuery({
    queryKey: ["ai_usage_rows", companyId, filters.startDate, filters.endDate, filters.employeeId],
    enabled,
    queryFn: async (): Promise<AiUsageRow[]> => {
      const all: AiUsageRow[] = [];
      const pageSize = 1000;
      let from = 0;
      // Aggregate rows are bounded (a handful per tool per hour) but a 90-day
      // whole-company window can still exceed Supabase's 1000-row cap.
      while (true) {
        let q = (supabase as any)
          .from("ai_usage_logs")
          .select("user_id, day, hour, tool, active_seconds, background_seconds, present_seconds")
          .eq("company_id", companyId)
          .gte("day", toDay(filters.startDate))
          .lte("day", toDay(filters.endDate))
          .order("day", { ascending: true })
          .range(from, from + pageSize - 1);
        if (filters.employeeId) q = q.eq("user_id", filters.employeeId);

        const { data, error } = await q;
        if (error) throw error;
        all.push(...((data ?? []) as AiUsageRow[]));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      return all;
    },
  });

  // Attendance in the same window, for the "do AI users get more done?" panel.
  // This is the one view only PunchLog can draw — attendance and AI usage come
  // from the same agent.
  const attendanceQuery = useQuery({
    queryKey: ["ai_usage_attendance", companyId, filters.startDate, filters.endDate],
    enabled,
    queryFn: async () => {
      const { data } = await supabase
        .from("attendance_records")
        .select("user_id, punch_in, total_hours, effective_hours")
        .eq("company_id", companyId)
        .gte("punch_in", filters.startDate)
        .lte("punch_in", filters.endDate);
      return data ?? [];
    },
  });

  const profiles = peopleQuery.data?.profiles ?? [];
  const deptName = peopleQuery.data?.deptName ?? {};
  const allSeats = seatsQuery.data ?? [];

  // ── Scope: department / employee filters (RLS already scoped to company) ──
  const deptOf: Record<string, string | null> = {};
  const nameOf: Record<string, string> = {};
  profiles.forEach((p) => {
    deptOf[p.user_id] = p.department_id;
    nameOf[p.user_id] = p.full_name ?? p.email ?? "Unknown";
  });

  const inScope = (userId: string) => {
    if (filters.employeeId && userId !== filters.employeeId) return false;
    if (filters.departmentId && deptOf[userId] !== filters.departmentId) return false;
    return true;
  };

  const rows = (rowsQuery.data ?? []).filter((r) => inScope(r.user_id));
  const seats = allSeats.filter((s) => inScope(s.user_id));

  // Tracked = holds at least one seat. Allocation IS the tracking opt-in.
  const trackedUserIds = new Set(seats.map((s) => s.user_id));

  const usageOf = (r: AiUsageRow) => Number(r.active_seconds) + Number(r.background_seconds);

  // ── Tool totals (the "where AI time goes" chart) ──
  const seatToolsByUser: Record<string, Set<string>> = {};
  seats.forEach((s) => { (seatToolsByUser[s.user_id] ??= new Set()).add(s.tool); });
  const paidTools = new Set(seats.map((s) => s.tool));

  const toolTotals: ToolTotal[] = (() => {
    const acc: Record<string, { a: number; b: number; p: number; users: Set<string> }> = {};
    for (const r of rows) {
      const t = (acc[r.tool] ??= { a: 0, b: 0, p: 0, users: new Set() });
      t.a += Number(r.active_seconds);
      t.b += Number(r.background_seconds);
      t.p += Number(r.present_seconds);
      if (usageOf(r) > 0) t.users.add(r.user_id);
    }
    return Object.entries(acc)
      .map(([tool, v]) => ({
        tool,
        usageSeconds: v.a + v.b,
        activeSeconds: v.a,
        backgroundSeconds: v.b,
        presentSeconds: v.p,
        unapproved: !paidTools.has(tool),
        users: v.users.size,
      }))
      .sort((x, y) => y.usageSeconds - x.usageSeconds);
  })();

  // Shadow AI: a tool someone actually used but for which nobody holds a seat.
  const unapprovedTools = toolTotals.filter((t) => t.unapproved && t.usageSeconds > 0);

  // ── Adoption ──
  const activeUserIds = new Set(rows.filter((r) => usageOf(r) > 0).map((r) => r.user_id));
  const activeTrackedUsers = [...activeUserIds].filter((u) => trackedUserIds.has(u));
  const adoptionPct = trackedUserIds.size
    ? Math.round((activeTrackedUsers.length / trackedUserIds.size) * 100)
    : 0;

  // ── Seat utilization + waste ──
  const lastUsed: Record<string, string> = {}; // `${user}|${tool}` -> latest day
  for (const r of rows) {
    if (usageOf(r) <= 0) continue;
    const key = `${r.user_id}|${r.tool}`;
    if (!lastUsed[key] || r.day > lastUsed[key]) lastUsed[key] = r.day;
  }

  const seatUtilization: SeatUtilization[] = seats
    .map((s) => {
      const day = lastUsed[`${s.user_id}|${s.tool}`];
      const ago = day ? daysAgo(day) : null;
      return {
        ...s,
        employeeName: nameOf[s.user_id] ?? "Former employee",
        lastUsedDaysAgo: ago,
        dormant: ago === null || ago >= DORMANT_AFTER_DAYS,
      };
    })
    .sort((a, b) => {
      // Dormant first (that's the story), then longest-unused.
      if (a.dormant !== b.dormant) return a.dormant ? -1 : 1;
      return (b.lastUsedDaysAgo ?? 9999) - (a.lastUsedDaysAgo ?? 9999);
    });

  const dormantSeats = seatUtilization.filter((s) => s.dormant);
  const wastedInrPerMonth = dormantSeats.reduce((sum, s) => sum + Number(s.monthly_cost_inr || 0), 0);
  const totalSpendInrPerMonth = seats.reduce((sum, s) => sum + Number(s.monthly_cost_inr || 0), 0);

  // ── Actionable savings (Workstream A) ──
  // Length of the selected window in days, so per-window usage can be
  // normalized to a stable "per month" basis for cost-per-hour.
  const windowDays = Math.max(
    1,
    Math.round(
      (new Date(`${toDay(filters.endDate)}T00:00:00`).getTime() -
        new Date(`${toDay(filters.startDate)}T00:00:00`).getTime()) / 86_400_000,
    ) + 1,
  );

  // Cost-per-active-hour, per PAID tool. Only tools with seats appear — a
  // cost-efficiency number is meaningless for a tool nobody pays for.
  const toolEfficiency: ToolEfficiency[] = (() => {
    const costByTool: Record<string, number> = {};
    const seatsByTool: Record<string, number> = {};
    for (const s of seats) {
      costByTool[s.tool] = (costByTool[s.tool] ?? 0) + Number(s.monthly_cost_inr || 0);
      seatsByTool[s.tool] = (seatsByTool[s.tool] ?? 0) + 1;
    }
    const usageSecondsByTool: Record<string, number> = {};
    toolTotals.forEach((t) => { usageSecondsByTool[t.tool] = t.usageSeconds; });

    return Object.keys(costByTool)
      .map((tool) => {
        const monthlyUsageHours = ((usageSecondsByTool[tool] ?? 0) / 3600) * (30 / windowDays);
        const monthlyCostInr = costByTool[tool];
        return {
          tool,
          monthlyCostInr,
          seats: seatsByTool[tool],
          monthlyUsageHours,
          costPerActiveHourInr: monthlyUsageHours > 0 ? monthlyCostInr / monthlyUsageHours : null,
        };
      })
      // Worst value first (that's the story): unused tools (null) top, then
      // highest cost-per-hour, then by spend.
      .sort((a, b) => {
        if (a.costPerActiveHourInr === null && b.costPerActiveHourInr === null) {
          return b.monthlyCostInr - a.monthlyCostInr;
        }
        if (a.costPerActiveHourInr === null) return -1;
        if (b.costPerActiveHourInr === null) return 1;
        return b.costPerActiveHourInr - a.costPerActiveHourInr;
      });
  })();

  // For each employee, the tools they ACTIVELY use (a non-dormant seat). Used
  // to tell a genuinely-redundant seat (holder prefers another tool) from a
  // seat that's merely idle this period.
  const activeToolsByUser: Record<string, string[]> = {};
  for (const s of seatUtilization) {
    if (!s.dormant) (activeToolsByUser[s.user_id] ??= []).push(s.tool);
  }

  // Every dormant seat is a savings candidate; classify each as consolidate
  // (holder actively uses another tool → safe to cancel) or review (no active
  // alternative → a human should check). consolidate + review == wastedInrPerMonth,
  // so nothing is double-counted.
  const savingsActions: SavingsAction[] = dormantSeats
    .map((s) => {
      const alts = (activeToolsByUser[s.user_id] ?? []).filter((t) => t !== s.tool);
      return {
        kind: alts.length ? ("consolidate" as const) : ("review" as const),
        seatId: s.id,
        userId: s.user_id,
        employeeName: s.employeeName,
        tool: s.tool,
        monthlyCostInr: Number(s.monthly_cost_inr || 0),
        lastUsedDaysAgo: s.lastUsedDaysAgo,
        alternativeTool: alts[0] ?? null,
      };
    })
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "consolidate" ? -1 : 1;
      return b.monthlyCostInr - a.monthlyCostInr;
    });

  const consolidateSavingsInr = savingsActions
    .filter((a) => a.kind === "consolidate")
    .reduce((sum, a) => sum + a.monthlyCostInr, 0);
  const reviewSavingsInr = savingsActions
    .filter((a) => a.kind === "review")
    .reduce((sum, a) => sum + a.monthlyCostInr, 0);

  // ── Usage heatmap (Workstream C): hour-of-day × day-of-week ──
  // Real AI time (active + background) bucketed by weekday and hour, so the
  // owner can see whether AI is woven into core working hours or sporadic.
  // Uses the `hour` column the agent already writes; present (idle) time is
  // excluded — this is a "when is it actually used" view.
  const HEATMAP_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const usageHeatmap: HeatmapDayRow[] = (() => {
    const grid: number[][] = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (const r of rows) {
      const u = usageOf(r);
      if (u <= 0) continue;
      const dow = (new Date(`${r.day}T00:00:00`).getDay() + 6) % 7; // Mon = 0
      const h = Math.min(23, Math.max(0, Number(r.hour) || 0));
      grid[dow][h] += u;
    }
    return HEATMAP_DAYS.map((day, dow) => ({
      day,
      hours: grid[dow].map((seconds, hour) => ({ hour, seconds })),
    }));
  })();
  const heatmapMaxSeconds = Math.max(
    0,
    ...usageHeatmap.flatMap((r) => r.hours.map((h) => h.seconds)),
  );

  // ── Depth of adoption (Workstream B): intensity + consistency ──
  // Adoption % says who touched AI; this says how deeply. Band is by average
  // real AI time on days the person actually used it (depth); consistency is
  // how many of their worked days had any AI use (breadth over time).
  const POWER_SECONDS_PER_DAY = 7200;   // >= 2h/active-day
  const REGULAR_SECONDS_PER_DAY = 3600; // >= 1h/active-day

  const depthByUser: UserDepth[] = (() => {
    const secByUser: Record<string, number> = {};
    const aiDaysByUser: Record<string, Set<string>> = {};
    for (const r of rows) {
      const u = usageOf(r);
      if (u <= 0) continue;
      secByUser[r.user_id] = (secByUser[r.user_id] ?? 0) + u;
      (aiDaysByUser[r.user_id] ??= new Set()).add(r.day);
    }
    const workedByUser: Record<string, Set<string>> = {};
    for (const a of attendanceQuery.data ?? []) {
      if (!inScope(a.user_id)) continue;
      (workedByUser[a.user_id] ??= new Set()).add(String(a.punch_in).slice(0, 10));
    }

    return [...trackedUserIds]
      .map((userId): UserDepth => {
        const realSeconds = secByUser[userId] ?? 0;
        const aiActiveDays = aiDaysByUser[userId]?.size ?? 0;
        const workedDays = workedByUser[userId]?.size ?? 0;
        const avgSecondsPerActiveDay = aiActiveDays ? realSeconds / aiActiveDays : 0;
        const band: DepthBand =
          aiActiveDays === 0 ? "inactive"
            : avgSecondsPerActiveDay >= POWER_SECONDS_PER_DAY ? "power"
              : avgSecondsPerActiveDay >= REGULAR_SECONDS_PER_DAY ? "regular"
                : "light";
        // aiActiveDays can exceed workedDays (e.g. attendance gaps, night-shift
        // date rollover), so clamp — "used AI on 120% of worked days" is noise.
        const consistencyPct = workedDays
          ? Math.min(100, Math.round((aiActiveDays / workedDays) * 100))
          : null;
        return { userId, name: nameOf[userId] ?? "Unknown", realSeconds, aiActiveDays, workedDays, avgSecondsPerActiveDay, consistencyPct, band };
      })
      .sort((a, b) => b.realSeconds - a.realSeconds);
  })();

  const BAND_LABELS: Record<DepthBand, string> = {
    power: "Power (2h+/day)",
    regular: "Regular (1–2h/day)",
    light: "Light (under 1h/day)",
    inactive: "Not using",
  };
  const intensityBands: IntensityBand[] = (["power", "regular", "light", "inactive"] as const).map((key) => ({
    key,
    label: BAND_LABELS[key],
    users: depthByUser.filter((u) => u.band === key).length,
  }));

  // Average consistency across users who actually used AI and have attendance —
  // "when they're at work, how often do they reach for AI".
  const consistencyCohort = depthByUser.filter((u) => u.band !== "inactive" && u.consistencyPct !== null);
  const avgConsistencyPct = consistencyCohort.length
    ? Math.round(consistencyCohort.reduce((sum, u) => sum + (u.consistencyPct ?? 0), 0) / consistencyCohort.length)
    : null;

  // ── Onboarding / ramp (Workstream D): time from allocation to first use ──
  // A seat allocated <7 days ago hasn't had a fair chance yet, so it's excluded
  // from the "never activated" alarm.
  const NEVER_ACTIVATED_GRACE_DAYS = 7;
  const firstUseMap = firstUseQuery.data ?? {};
  // Earliest day we have ANY AI data for the company — a proxy for "collection
  // started". A seat allocated before this can't have a trustworthy ramp
  // number (we couldn't see its first use), so daysToFirstUse stays null.
  const earliestDataDay = Object.values(firstUseMap).reduce<string | null>(
    (min, d) => (min === null || d < min ? d : min),
    null,
  );

  const rampSeats: RampSeat[] = seats
    .map((s): RampSeat => {
      const createdDay = toDay(s.created_at);
      const allocatedDaysAgo = daysAgo(createdDay);
      const firstUseDay = firstUseMap[`${s.user_id}|${s.tool}`] ?? null;
      let status: RampSeat["status"];
      let daysToFirstUse: number | null = null;
      if (firstUseDay) {
        status = "activated";
        daysToFirstUse =
          earliestDataDay && createdDay >= earliestDataDay
            ? Math.max(0, dayDiff(createdDay, firstUseDay))
            : null; // allocated before we had visibility — unknowable
      } else {
        status = allocatedDaysAgo >= NEVER_ACTIVATED_GRACE_DAYS ? "never" : "too_early";
      }
      return {
        id: s.id,
        userId: s.user_id,
        employeeName: nameOf[s.user_id] ?? "Former employee",
        tool: s.tool,
        monthlyCostInr: Number(s.monthly_cost_inr || 0),
        allocatedDaysAgo,
        firstUseDay,
        daysToFirstUse,
        status,
      };
    })
    .sort((a, b) => b.allocatedDaysAgo - a.allocatedDaysAgo);

  const neverActivatedSeats = rampSeats
    .filter((s) => s.status === "never")
    .sort((a, b) => b.monthlyCostInr - a.monthlyCostInr);
  const neverActivatedCostInr = neverActivatedSeats.reduce((sum, s) => sum + s.monthlyCostInr, 0);

  const knownRampDays = rampSeats
    .filter((s) => s.status === "activated" && s.daysToFirstUse !== null)
    .map((s) => s.daysToFirstUse as number)
    .sort((a, b) => a - b);
  const medianDaysToFirstUse = knownRampDays.length
    ? knownRampDays[Math.floor((knownRampDays.length - 1) / 2)]
    : null;

  // ── Department adoption ──
  const deptAdoption: DeptAdoption[] = (() => {
    const acc: Record<string, { active: Set<string>; tracked: Set<string> }> = {};
    trackedUserIds.forEach((u) => {
      const dept = deptOf[u] ? (deptName[deptOf[u]!] ?? "Unassigned") : "Unassigned";
      const slot = (acc[dept] ??= { active: new Set(), tracked: new Set() });
      slot.tracked.add(u);
      if (activeUserIds.has(u)) slot.active.add(u);
    });
    return Object.entries(acc)
      .map(([department, v]) => ({
        department,
        activeUsers: v.active.size,
        trackedUsers: v.tracked.size,
      }))
      .sort((a, b) => {
        const pa = a.trackedUsers ? a.activeUsers / a.trackedUsers : 0;
        const pb = b.trackedUsers ? b.activeUsers / b.trackedUsers : 0;
        return pb - pa;
      });
  })();

  // ── Weekly adoption trend ──
  const trend: TrendPoint[] = (() => {
    if (!trackedUserIds.size) return [];
    const byWeek: Record<string, { label: string; users: Set<string> }> = {};
    for (const r of rows) {
      if (usageOf(r) <= 0 || !trackedUserIds.has(r.user_id)) continue;
      const { key, label } = weekLabel(r.day);
      (byWeek[key] ??= { label, users: new Set() }).users.add(r.user_id);
    }
    return Object.entries(byWeek)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => ({
        week: v.label,
        adoptionPct: Math.round((v.users.size / trackedUserIds.size) * 100),
      }));
  })();

  // ── Usage vs effective hours ──
  // Cohorts: employees averaging >= 1h/day of real AI usage vs everyone else
  // (tracked employees only — an employee with no seat isn't being measured).
  const effectiveHours = (() => {
    const attendance = (attendanceQuery.data ?? []).filter((a) => inScope(a.user_id));
    if (!attendance.length || !trackedUserIds.size) return null;

    const aiSecondsByUser: Record<string, number> = {};
    const aiDaysByUser: Record<string, Set<string>> = {};
    for (const r of rows) {
      const u = usageOf(r);
      if (u <= 0) continue;
      aiSecondsByUser[r.user_id] = (aiSecondsByUser[r.user_id] ?? 0) + u;
      (aiDaysByUser[r.user_id] ??= new Set()).add(r.day);
    }

    const hoursByUser: Record<string, { hours: number; days: number }> = {};
    for (const a of attendance) {
      const h = Number(a.effective_hours ?? a.total_hours ?? 0);
      if (!h) continue;
      const slot = (hoursByUser[a.user_id] ??= { hours: 0, days: 0 });
      slot.hours += h;
      slot.days += 1;
    }

    let regularHours = 0, regularDays = 0, otherHours = 0, otherDays = 0;
    let regularUsers = 0, otherUsers = 0;
    for (const userId of trackedUserIds) {
      const att = hoursByUser[userId];
      if (!att || !att.days) continue;
      const aiDays = aiDaysByUser[userId]?.size ?? 0;
      const avgDailyAi = aiDays ? (aiSecondsByUser[userId] ?? 0) / aiDays : 0;
      if (avgDailyAi >= REGULAR_USER_DAILY_SECONDS) {
        regularHours += att.hours; regularDays += att.days; regularUsers += 1;
      } else {
        otherHours += att.hours; otherDays += att.days; otherUsers += 1;
      }
    }

    // Both cohorts must be non-empty — a comparison against nothing is noise,
    // not a finding, and this panel must never invent one.
    if (!regularDays || !otherDays) return null;
    return {
      regularAvg: regularHours / regularDays,
      otherAvg: otherHours / otherDays,
      regularUsers,
      otherUsers,
    };
  })();

  const totals = rows.reduce(
    (acc, r) => {
      acc.active += Number(r.active_seconds);
      acc.background += Number(r.background_seconds);
      acc.present += Number(r.present_seconds);
      return acc;
    },
    { active: 0, background: 0, present: 0 },
  );

  // Average real AI time per active user per tracked day — the headline
  // "how much are they actually using it" number.
  const activeDays = new Set(rows.filter((r) => usageOf(r) > 0).map((r) => `${r.user_id}|${r.day}`)).size;
  const avgDailySecondsPerActiveUser = activeDays
    ? Math.round((totals.active + totals.background) / activeDays)
    : 0;

  // Per-employee drill-down (Workstream E). Computed on demand from in-memory
  // rows/seats/depth/ramp — no extra query. Returns null for someone outside
  // the current scope or with no seat.
  const getEmployeeDetail = (userId: string): EmployeeDetail | null => {
    if (!trackedUserIds.has(userId)) return null;
    const userRows = rows.filter((r) => r.user_id === userId);
    const userSeats = seats.filter((s) => s.user_id === userId);
    const depth = depthByUser.find((u) => u.userId === userId);

    const tierTotals = userRows.reduce(
      (acc, r) => {
        acc.active += Number(r.active_seconds);
        acc.background += Number(r.background_seconds);
        acc.present += Number(r.present_seconds);
        return acc;
      },
      { active: 0, background: 0, present: 0 },
    );

    const seatTools = new Set(userSeats.map((s) => s.tool));
    const toolAcc: Record<string, { a: number; b: number; p: number }> = {};
    for (const r of userRows) {
      const t = (toolAcc[r.tool] ??= { a: 0, b: 0, p: 0 });
      t.a += Number(r.active_seconds);
      t.b += Number(r.background_seconds);
      t.p += Number(r.present_seconds);
    }
    const tools: EmployeeToolBreakdown[] = Object.entries(toolAcc)
      .map(([tool, v]) => ({
        tool,
        usageSeconds: v.a + v.b,
        activeSeconds: v.a,
        backgroundSeconds: v.b,
        presentSeconds: v.p,
        hasSeat: seatTools.has(tool),
      }))
      .sort((x, y) => y.usageSeconds - x.usageSeconds);

    const grid: number[][] = Array.from({ length: 7 }, () => new Array(24).fill(0));
    for (const r of userRows) {
      const u = usageOf(r);
      if (u <= 0) continue;
      const dow = (new Date(`${r.day}T00:00:00`).getDay() + 6) % 7;
      const h = Math.min(23, Math.max(0, Number(r.hour) || 0));
      grid[dow][h] += u;
    }
    const heatmap: HeatmapDayRow[] = HEATMAP_DAYS.map((day, dow) => ({
      day,
      hours: grid[dow].map((seconds, hour) => ({ hour, seconds })),
    }));
    const empHeatmapMax = Math.max(0, ...heatmap.flatMap((r) => r.hours.map((h) => h.seconds)));

    return {
      userId,
      name: nameOf[userId] ?? "Unknown",
      department: deptOf[userId] ? (deptName[deptOf[userId]!] ?? null) : null,
      seats: userSeats,
      monthlyCostInr: userSeats.reduce((sum, s) => sum + Number(s.monthly_cost_inr || 0), 0),
      totals: tierTotals,
      usageSeconds: tierTotals.active + tierTotals.background,
      tools,
      activeDays: depth?.aiActiveDays ?? 0,
      workedDays: depth?.workedDays ?? 0,
      consistencyPct: depth?.consistencyPct ?? null,
      band: depth?.band ?? "inactive",
      avgSecondsPerActiveDay: depth?.avgSecondsPerActiveDay ?? 0,
      heatmap,
      heatmapMaxSeconds: empHeatmapMax,
      ramp: rampSeats.filter((s) => s.userId === userId),
    };
  };

  return {
    featureEnabled: featureQuery.data ?? undefined, // undefined while loading
    isLoading:
      featureQuery.isLoading ||
      (enabled && (rowsQuery.isLoading || seatsQuery.isLoading || peopleQuery.isLoading)),
    isAdmin: role === "admin",

    hasSeats: allSeats.length > 0,
    hasUsage: rows.length > 0,

    trackedUsers: trackedUserIds.size,
    activeUsers: activeTrackedUsers.length,
    adoptionPct,
    avgDailySecondsPerActiveUser,

    toolTotals,
    unapprovedTools,
    seatUtilization,
    dormantSeats: dormantSeats.length,
    paidSeats: seats.length,
    wastedInrPerMonth,
    totalSpendInrPerMonth,

    // Workstream A — actionable savings
    toolEfficiency,
    savingsActions,
    consolidateSavingsInr,
    reviewSavingsInr,

    // Workstream C — usage timing
    usageHeatmap,
    heatmapMaxSeconds,

    // Workstream B — depth of adoption
    depthByUser,
    intensityBands,
    avgConsistencyPct,

    // Workstream D — onboarding / ramp. rampReady guards the UI so it doesn't
    // flash "never activated" while the all-time first-use query is still
    // loading (firstUseMap is empty until then → every seat looks unused).
    rampReady: enabled && !firstUseQuery.isLoading,
    rampSeats,
    neverActivatedSeats,
    neverActivatedCostInr,
    medianDaysToFirstUse,

    // Workstream E — per-employee drill-down (on-demand selector)
    getEmployeeDetail,

    deptAdoption,
    trend,
    effectiveHours,
    totals,
  };
}
