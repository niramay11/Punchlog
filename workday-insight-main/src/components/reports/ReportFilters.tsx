import { useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { format, subDays, parseISO, isValid } from "date-fns";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/useAuth";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { CalendarDays, Building2, Users } from "lucide-react";

interface ReportFiltersProps {
  onFilterChange: (filters: { startDate: string; endDate: string; departmentId?: string; employeeId?: string }) => void;
}

// Sales-demo tenant: its Reports/App Usage data is a small, hand-seeded
// window that isn't tied to "today" and won't keep growing on its own — a
// date filter would eventually leave it showing nothing. Skip the date
// filter entirely for this company (department/employee filters still work).
const DEMO_COMPANY_ID = "2e7b3f6c-662a-4ef7-b83d-b382c466bb03";

/** yyyy-MM-dd, with a fallback when the URL carries garbage. */
function safeDay(value: string | null, fallback: string): string {
  if (!value) return fallback;
  return isValid(parseISO(value)) ? value : fallback;
}

export function ReportFilters({ onFilterChange }: ReportFiltersProps) {
  const { role, companyId } = useAuth();
  const isDemoCompany = companyId === DEMO_COMPANY_ID;

  // Filters live in the URL (?range=&dept=&employee=&from=&to=) so a report
  // view is shareable/bookmarkable, survives refresh, and other parts of the
  // page (the Employee Summary table's row drill-down) can drive the filters
  // by just writing search params.
  const [searchParams, setSearchParams] = useSearchParams();
  const range = searchParams.get("range") ?? "30";
  const departmentId = searchParams.get("dept") ?? "all";
  const employeeId = searchParams.get("employee") ?? "all";
  const today = format(new Date(), "yyyy-MM-dd");
  const customFrom = safeDay(searchParams.get("from"), format(subDays(new Date(), 30), "yyyy-MM-dd"));
  const customTo = safeDay(searchParams.get("to"), today);

  const setParam = (key: string, value: string, defaultValue: string) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === defaultValue) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );
  };

  const { data: departments } = useQuery({
    queryKey: ["departments", companyId],
    queryFn: async () => {
      const { data } = await supabase.from("departments").select("*").eq("company_id", companyId).order("name");
      return data ?? [];
    },
    enabled: role === "admin" && !!companyId,
  });

  const { data: employees } = useQuery({
    queryKey: ["employees-list-filtered", companyId],
    queryFn: async () => {
      const { data: profs } = await supabase.from("profiles").select("user_id, full_name").eq("company_id", companyId).eq("status", "active").order("full_name");
      const { data: roles } = await supabase.from("user_roles").select("user_id, role");
      const adminIds = new Set((roles ?? []).filter((r) => r.role === "admin").map((r) => r.user_id));
      return (profs ?? []).filter((p) => !adminIds.has(p.user_id));
    },
    enabled: (role === "admin" || role === "manager") && !!companyId,
  });

  // Push the computed window + filters up to the parent whenever a filter
  // changes — also on mount, so the parent gets the default window right away.
  useEffect(() => {
    let start: string;
    let end: string;
    if (isDemoCompany) {
      // Wide enough to cover any hand-seeded demo data regardless of when
      // it was generated, so this tenant's reports never come up empty.
      start = "2020-01-01T00:00:00";
      end = format(new Date(), "yyyy-MM-dd'T'23:59:59");
    } else if (range === "custom") {
      // Swap if the user picked them backwards — a reversed window would
      // silently return zero rows.
      const [from, to] = customFrom <= customTo ? [customFrom, customTo] : [customTo, customFrom];
      start = `${from}T00:00:00`;
      end = `${to}T23:59:59`;
    } else {
      // NaN-guard only — `|| 30` would break "Today", since parseInt("0") is falsy.
      const parsed = parseInt(range);
      const days = Number.isNaN(parsed) ? 30 : parsed;
      end = format(new Date(), "yyyy-MM-dd'T'23:59:59");
      start = format(subDays(new Date(), days), "yyyy-MM-dd'T'00:00:00");
    }
    onFilterChange({
      startDate: start,
      endDate: end,
      departmentId: departmentId !== "all" ? departmentId : undefined,
      employeeId: employeeId !== "all" ? employeeId : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, departmentId, employeeId, customFrom, customTo]);

  const showDept = role === "admin" && !!departments;
  const showEmp = (role === "admin" || role === "manager") && !!employees;

  return (
    <div className="flex flex-col gap-2 sm:items-end">
      <div className="flex items-center justify-center gap-2 flex-wrap sm:justify-start sm:gap-3">
        {/* Demo tenant always shows its full hand-seeded window — a date
            filter that doesn't filter anything would just be confusing. */}
        {!isDemoCompany && (
          <>
            <Select value={range} onValueChange={(v) => setParam("range", v, "30")}>
              {/* With custom active, the date inputs next door already show the
                  range — the trigger collapses to just the chevron. */}
              <SelectTrigger
                className={
                  range === "custom"
                    ? "w-10 justify-center px-0"
                    : "w-10 px-0 justify-center gap-1 sm:w-[150px] sm:px-3 sm:justify-between sm:gap-2"
                }
              >
                <CalendarDays
                  className={`h-4 w-4 shrink-0 text-muted-foreground ${range === "custom" ? "hidden" : "sm:hidden"}`}
                />
                <span className={range === "custom" ? "!hidden" : "!hidden sm:!inline-flex sm:min-w-0 sm:flex-1"}>
                  <SelectValue />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Today</SelectItem>
                <SelectItem value="7">Last 7 days</SelectItem>
                <SelectItem value="30">Last 30 days</SelectItem>
                <SelectItem value="90">Last 90 days</SelectItem>
                <SelectItem value="custom">Custom</SelectItem>
              </SelectContent>
            </Select>

            {/* Custom from–to, inline with the other filters — payroll months
                don't fit "last N days" presets */}
            {range === "custom" && (
              <div className="flex items-center gap-2">
                <Input
                  type="date"
                  value={customFrom}
                  max={customTo}
                  onChange={(e) => setParam("from", e.target.value, "")}
                  className="h-9 w-[145px]"
                  aria-label="From date"
                />
                <span className="text-sm text-muted-foreground">to</span>
                <Input
                  type="date"
                  value={customTo}
                  min={customFrom}
                  max={today}
                  onChange={(e) => setParam("to", e.target.value, "")}
                  className="h-9 w-[145px]"
                  aria-label="To date"
                />
              </div>
            )}
          </>
        )}

        {showDept && (
          <Select value={departmentId} onValueChange={(v) => setParam("dept", v, "all")}>
            <SelectTrigger className="w-10 px-0 justify-center gap-1 sm:w-[180px] sm:px-3 sm:justify-between sm:gap-2">
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
              <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                <SelectValue placeholder="All Departments" />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {departments!.map((d) => (
                <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        {showEmp && (
          <Select value={employeeId} onValueChange={(v) => setParam("employee", v, "all")}>
            <SelectTrigger className="w-10 px-0 justify-center gap-1 sm:w-[200px] sm:px-3 sm:justify-between sm:gap-2">
              <Users className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
              <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                <SelectValue placeholder="All Employees" />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Employees</SelectItem>
              {employees!.map((e) => (
                <SelectItem key={e.user_id} value={e.user_id}>{e.full_name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
    </div>
  );
}
