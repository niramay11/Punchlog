import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

/** Filters mirror the Reports page (date window + optional department /
 * employee). `day` on app_usage_logs is a plain DATE, so the window is
 * compared against date strings, not timestamps. */
interface AppUsageFilters {
  startDate: string; // ISO — only the date part is used
  endDate: string;
  departmentId?: string;
  employeeId?: string;
}

export interface AppUsageRow {
  user_id: string;
  day: string;
  hour: number;
  app_name: string;
  seconds: number;
  titles: { title: string; seconds: number }[] | null;
}

export interface AppTotal {
  app: string;
  seconds: number;
  titles: { title: string; seconds: number }[];
}

export interface EmployeeDayTotal {
  day: string;
  seconds: number;
  apps: AppTotal[];
}

export interface EmployeeAppTotal {
  userId: string;
  seconds: number;
  topApp: string | null;
  apps: AppTotal[];
  /** Same per-app totals, split out per calendar day — most recent day
   * first — so "how much did this employee use app Y on day Z" is
   * answerable without narrowing the page's date filter to a single day. */
  days: EmployeeDayTotal[];
}

const toDay = (iso: string) => iso.slice(0, 10);

/** Merge a list of {title,seconds} arrays, summing per title, top N by seconds. */
function mergeTitles(
  lists: ({ title: string; seconds: number }[] | null)[],
  topN = 8,
): { title: string; seconds: number }[] {
  const acc: Record<string, number> = {};
  for (const list of lists) {
    for (const t of list ?? []) {
      if (!t?.title) continue;
      acc[t.title] = (acc[t.title] ?? 0) + (Number(t.seconds) || 0);
    }
  }
  return Object.entries(acc)
    .map(([title, seconds]) => ({ title, seconds }))
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, topN);
}

export function useAppUsageData(filters: AppUsageFilters) {
  const { companyId, role } = useAuth();

  // Whether the company has the app_usage feature enabled — the page shows a
  // gated empty state when off, matching how the agent gates capture.
  const featureQuery = useQuery({
    queryKey: ["company_app_usage_feature", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      // `features` isn't in the generated Supabase types (same as
      // live_view handling) — cast the builder, matching useAdminOverview.ts.
      const { data } = await (supabase.from("companies") as any)
        .select("features")
        .eq("id", companyId)
        .maybeSingle();
      return ((data?.features as string[] | null) ?? []).includes("app_usage");
    },
  });

  // Department → user_id set, resolved only when a department filter is active
  // (same approach as useReportData's department narrowing).
  const deptUsersQuery = useQuery({
    queryKey: ["app_usage_dept_users", companyId, filters.departmentId],
    enabled: !!companyId && !!filters.departmentId,
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("user_id")
        .eq("company_id", companyId)
        .eq("department_id", filters.departmentId);
      return new Set((data ?? []).map((p) => p.user_id));
    },
  });

  const rowsQuery = useQuery({
    queryKey: ["app_usage_rows", companyId, filters.startDate, filters.endDate, filters.employeeId],
    enabled: !!companyId && featureQuery.data === true,
    queryFn: async (): Promise<AppUsageRow[]> => {
      const all: AppUsageRow[] = [];
      const pageSize = 1000;
      let from = 0;
      // Aggregate rows are bounded (hundreds/user/day) but a 90-day, whole-
      // company window can still exceed Supabase's 1000-row cap — paginate.
      while (true) {
        // app_usage_logs is not in the generated Supabase types yet — cast
        // the builder (same convention as live_view / agent_release reads).
        let q = (supabase.from("app_usage_logs") as any)
          .select("user_id, day, hour, app_name, seconds, titles")
          .eq("company_id", companyId)
          .gte("day", toDay(filters.startDate))
          .lte("day", toDay(filters.endDate))
          .order("day", { ascending: true })
          .range(from, from + pageSize - 1);
        if (filters.employeeId) q = q.eq("user_id", filters.employeeId);

        const { data, error } = await q;
        if (error) throw error;
        all.push(...((data ?? []) as AppUsageRow[]));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      return all;
    },
  });

  // Apply the department filter client-side (RLS already scoped to company).
  const rows: AppUsageRow[] = (() => {
    const base = rowsQuery.data ?? [];
    if (!filters.departmentId) return base;
    const users = deptUsersQuery.data;
    if (!users) return [];
    return base.filter((r) => users.has(r.user_id));
  })();

  // Company-wide totals per app (the main bar chart) with merged top titles.
  const appTotals: AppTotal[] = (() => {
    const secondsByApp: Record<string, number> = {};
    const titlesByApp: Record<string, ({ title: string; seconds: number }[] | null)[]> = {};
    for (const r of rows) {
      secondsByApp[r.app_name] = (secondsByApp[r.app_name] ?? 0) + Number(r.seconds);
      (titlesByApp[r.app_name] ??= []).push(r.titles);
    }
    return Object.entries(secondsByApp)
      .map(([app, seconds]) => ({ app, seconds, titles: mergeTitles(titlesByApp[app]) }))
      .sort((a, b) => b.seconds - a.seconds);
  })();

  // Per-employee totals + their own app breakdown (the roster table), with the
  // per-app window/page titles merged in — for browsers these titles are the
  // Phase-1 "which sites" view (e.g. "YouTube – …", "Gmail – Inbox"). Also
  // splits the same totals out per calendar day (`days`) so the page can
  // answer "how much did employee X use app Y on day Z" without the admin
  // having to narrow the top date filter to a single day.
  const employeeTotals: EmployeeAppTotal[] = (() => {
    type AppAcc = { seconds: number; titleLists: ({ title: string; seconds: number }[] | null)[] };
    type DayAcc = { seconds: number; apps: Record<string, AppAcc> };
    const byUser: Record<
      string,
      { seconds: number; apps: Record<string, AppAcc>; days: Record<string, DayAcc> }
    > = {};
    for (const r of rows) {
      const u = (byUser[r.user_id] ??= { seconds: 0, apps: {}, days: {} });
      u.seconds += Number(r.seconds);
      const a = (u.apps[r.app_name] ??= { seconds: 0, titleLists: [] });
      a.seconds += Number(r.seconds);
      a.titleLists.push(r.titles);

      const day = (u.days[r.day] ??= { seconds: 0, apps: {} });
      day.seconds += Number(r.seconds);
      const da = (day.apps[r.app_name] ??= { seconds: 0, titleLists: [] });
      da.seconds += Number(r.seconds);
      da.titleLists.push(r.titles);
    }
    return Object.entries(byUser)
      .map(([userId, v]) => {
        const apps = Object.entries(v.apps)
          .map(([app, d]) => ({ app, seconds: d.seconds, titles: mergeTitles(d.titleLists) }))
          .sort((a, b) => b.seconds - a.seconds);
        const days = Object.entries(v.days)
          .map(([day, d]) => ({
            day,
            seconds: d.seconds,
            apps: Object.entries(d.apps)
              .map(([app, da]) => ({ app, seconds: da.seconds, titles: mergeTitles(da.titleLists) }))
              .sort((a, b) => b.seconds - a.seconds),
          }))
          .sort((a, b) => b.day.localeCompare(a.day)); // most recent day first
        return { userId, seconds: v.seconds, topApp: apps[0]?.app ?? null, apps, days };
      })
      .sort((a, b) => b.seconds - a.seconds);
  })();

  const totalSeconds = rows.reduce((s, r) => s + Number(r.seconds), 0);

  // Per-day totals across the window (the trend strip). Sorted ascending;
  // missing days are filled in by the page so gaps are visible.
  const dailyTotals: { day: string; seconds: number }[] = (() => {
    const byDay: Record<string, number> = {};
    for (const r of rows) byDay[r.day] = (byDay[r.day] ?? 0) + Number(r.seconds);
    return Object.entries(byDay)
      .map(([day, seconds]) => ({ day, seconds }))
      .sort((a, b) => a.day.localeCompare(b.day));
  })();

  // Distinct (employee, day) pairs with data — the denominator for the
  // "avg per employee per day" stat, so idle days don't dilute the average.
  const employeeDayCount = new Set(rows.map((r) => `${r.user_id}|${r.day}`)).size;

  return {
    featureEnabled: featureQuery.data ?? undefined, // undefined while loading
    appTotals,
    employeeTotals,
    totalSeconds,
    dailyTotals,
    employeeDayCount,
    distinctApps: appTotals.length,
    isLoading:
      featureQuery.isLoading ||
      (featureQuery.data === true && (rowsQuery.isLoading || (!!filters.departmentId && deptUsersQuery.isLoading))),
    isAdmin: role === "admin",
  };
}
