import { useState, useEffect, useMemo } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { useAuth } from "@/hooks/useAuth";
import { AppLayout } from "@/components/layout/AppLayout";
import { HRLayout } from "@/components/layout/HRLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { format, subDays, differenceInMinutes, parseISO } from "date-fns";
import { Clock, CalendarDays, Users, Building2, Activity, Wrench, Image as ImageIcon, AlertTriangle, CheckCircle2, MonitorOff, Coffee, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "@/hooks/use-toast";
import { useSettings } from "@/hooks/useSettings";
import { getShiftDate, getArrivalStatus, parseShiftTime, isGhostRecheckin } from "@/lib/shiftUtils";
import { aggregateActivityRows } from "@/lib/activityExport";
import { VisitTimeline } from "@/components/monitoring/VisitTimeline";
import { EmployeeCombobox } from "@/components/EmployeeCombobox";

const PAGE_SIZE = 25;

// Sales-demo tenant: its activity history is a small, hand-seeded window
// that isn't tied to "today" and won't keep growing on its own — a date
// filter would eventually leave it showing nothing. Skip it for this company.
const DEMO_COMPANY_ID = "2e7b3f6c-662a-4ef7-b83d-b382c466bb03";

const ActivityLogs = ({ portal = "admin" }: { portal?: "admin" | "hr" } = {}) => {
  const navigate = useNavigate();
  // HR shares the admin Activity view. HR gets a read-only Actions column with
  // only the activity-timeline icon — the same view employees see (screenshots
  // hidden). The editing/inspection actions (regularize, screenshots, the
  // injected-input badge) stay admin-only; `hideActions` gates those. Renders
  // in the HR layout.
  const hideActions = portal === "hr";
  const Layout = portal === "hr" ? HRLayout : AppLayout;
  const { companyId } = useAuth();
  const isDemoCompany = companyId === DEMO_COMPANY_ID;
  const { settings } = useSettings();
  const shiftStartTime = settings.data?.shift_start_time || "09:00";
  const shiftEndTime = settings.data?.shift_end_time || "18:00";
  const { hour: shiftStartHour, minute: shiftStartMinute } = parseShiftTime(shiftStartTime);
  const { hour: shiftEndHour, minute: shiftEndMinute } = parseShiftTime(shiftEndTime);
  const expectedHoursPerDay = Number(settings.data?.expected_hours_per_day || "8");
  const breakAllowanceMinutes = Number(settings.data?.daily_break_allowance_minutes || "75");
  // Plain in-memory filters — same simple pattern as the Live Monitoring page.
  // The employee filter can be SEEDED from an `?employee=<user_id>` query param
  // (e.g. "View activity" on the employee profile deep-links here pre-filtered);
  // after mount it's plain in-memory state like the others.
  const [searchParams] = useSearchParams();
  const [filterEmployee, setFilterEmployee] = useState(() => searchParams.get("employee") || "all");
  const [range, setRange] = useState("30"); // default: last 30 days ("0" = today)
  const [filterDept, setFilterDept] = useState("all");
  // Custom from–to window (used when range === "custom") — payroll months
  // don't fit "last N days" presets. Same UX as the Reports page filters.
  const [customFrom, setCustomFrom] = useState(format(subDays(new Date(), 30), "yyyy-MM-dd"));
  const [customTo, setCustomTo] = useState(format(new Date(), "yyyy-MM-dd"));
  const [page, setPage] = useState(1);

  // Reset to page 1 whenever a filter narrows/widens the result set.
  useEffect(() => {
    setPage(1);
  }, [filterEmployee, filterDept, range, customFrom, customTo]);
  const [activeTimeline, setActiveTimeline] = useState<{ userId: string; fullName: string; date: string; shiftStartHour: number; shiftEndHour: number } | null>(null);

  const { data: departments } = useQuery({
    queryKey: ["departments", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase.from("departments").select("*").eq("company_id", companyId).order("name");
      return data ?? [];
    },
  });

  const { data: profiles } = useQuery({
    queryKey: ["profiles_map", companyId, portal],
    enabled: !!companyId,
    queryFn: async () => {
      const { data: profs } = await supabase.from("profiles").select("user_id, full_name, email, department_id, shift_id").eq("company_id", companyId).eq("status", "active");
      const { data: roles } = await supabase.from("user_roles").select("user_id, role");
      // Admins never appear; the HR portal additionally hides fellow HR users
      // (rows are keyed off this map, so filtering here drops their rows and
      // their entries in the employee filter in one place).
      const excludedRoles = new Set(portal === "hr" ? ["admin", "hr"] : ["admin"]);
      const excludedIds = new Set((roles ?? []).filter((r) => excludedRoles.has(r.role)).map((r) => r.user_id));
      return (profs ?? []).filter((p) => !excludedIds.has(p.user_id));
    },
  });

  const { data: shiftsData } = useQuery({
    queryKey: ["shifts", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase.from("shifts").select("*").eq("is_active", true).eq("company_id", companyId);
      return data ?? [];
    },
  });

  const { data: companyFeatures } = useQuery({
    queryKey: ["company_features", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase.from("companies").select("features").eq("id", companyId).single();
      return (data?.features ?? []) as string[];
    },
  });
  const screenshotsEnabled = companyFeatures?.includes("screenshots") ?? false;

  // Date window — presets count back from today; "custom" uses the inline
  // from/to inputs (swapped if picked backwards so the window is never empty).
  const [windowFrom, windowTo] = isDemoCompany
    // Wide enough to cover any hand-seeded demo data regardless of when it
    // was generated, so this tenant's Activity Logs never come up empty.
    ? ["2020-01-01", format(new Date(), "yyyy-MM-dd")]
    : range === "custom"
      ? customFrom <= customTo
        ? [customFrom, customTo]
        : [customTo, customFrom]
      : [format(subDays(new Date(), parseInt(range) || 0), "yyyy-MM-dd"), format(new Date(), "yyyy-MM-dd")];
  const startDate = `${windowFrom}T00:00:00`;
  const endDate = `${windowTo}T23:59:59`;

  const { data: records, isLoading } = useQuery({
    queryKey: ["activity_attendance", startDate, endDate, companyId],
    enabled: !!companyId,
    queryFn: async () => {
      // Supabase caps at 1000 rows per request — paginate to get all
      const allRecords: any[] = [];
      const pageSize = 1000;
      let from = 0;
      while (true) {
        let q = supabase
          .from("attendance_records")
          .select("*")
          .gte("punch_in", startDate)
          .lte("punch_in", endDate)
          .order("punch_in", { ascending: false })
          .range(from, from + pageSize - 1);
        if (companyId) q = q.eq("company_id", companyId);
        const { data, error } = await q;
        if (error) throw error;
        allRecords.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      return allRecords;
    },
  });

  // The punch_out handler (agent-api) sums break_logs for a session purely by
  // attendance_id, with no check that the break actually falls inside that
  // session's own punch_in/punch_out span. A break_logs row mis-attributed to
  // the wrong session (or backdated — see 20260619010000_regularize_manual_break.sql)
  // can inflate the cached total_break_minutes enough to zero out
  // effective_hours for the whole day. Recompute break/effective hours here
  // from the underlying break_logs rows instead of trusting those cached
  // fields, discarding anything outside [punch_in, punch_out].
  const recordIds = useMemo(() => (records ?? []).map((r) => r.id as string), [records]);

  type BreakLogRow = Pick<Tables<"break_logs">, "attendance_id" | "started_at" | "ended_at" | "status">;

  const { data: breakLogs } = useQuery({
    queryKey: ["activity_attendance_breaks", recordIds],
    enabled: recordIds.length > 0,
    queryFn: async () => {
      const all: BreakLogRow[] = [];
      const chunkSize = 500;
      for (let i = 0; i < recordIds.length; i += chunkSize) {
        const chunk = recordIds.slice(i, i + chunkSize);
        const { data, error } = await supabase
          .from("break_logs")
          .select("attendance_id, started_at, ended_at, status")
          .in("attendance_id", chunk);
        if (error) throw error;
        all.push(...(data ?? []));
      }
      return all;
    },
  });

  const breaksByAttendanceId = useMemo(() => {
    const map: Record<string, { started_at: string; ended_at: string | null; status: string }[]> = {};
    (breakLogs ?? []).forEach((b) => {
      (map[b.attendance_id] ??= []).push(b);
    });
    return map;
  }, [breakLogs]);

  const profileMap = useMemo(() => {
    const map: Record<string, { full_name: string; email: string; department_id: string | null; shift_id: string | null }> = {};
    (profiles ?? []).forEach((p) => {
      map[p.user_id] = { full_name: p.full_name, email: p.email, department_id: p.department_id, shift_id: p.shift_id };
    });
    return map;
  }, [profiles]);

  const shiftMap = useMemo(() => {
    const map: Record<string, { start_time: string; end_time: string; name: string }> = {};
    (shiftsData ?? []).forEach((s) => {
      map[s.id] = { start_time: s.start_time, end_time: s.end_time, name: s.name };
    });
    return map;
  }, [shiftsData]);

  const deptMap = useMemo(() => {
    const map: Record<string, string> = {};
    (departments ?? []).forEach((d) => { map[d.id] = d.name; });
    return map;
  }, [departments]);

  // ─── Regularize state + mutation ─────────────────────────────────────────
  const queryClient = useQueryClient();
  const [regularizeTarget, setRegularizeTarget] = useState<{
    attendanceId: string;
    mergeIds: string[];
    employeeName: string;
    date: string;
    currentPunchIn: string;
    currentPunchOut: string | null;
    multiRecord: boolean;
    currentBreakMinutes: number;
  } | null>(null);
  const [newPunchIn, setNewPunchIn] = useState("");
  const [newPunchOut, setNewPunchOut] = useState("");
  const [newBreakMinutes, setNewBreakMinutes] = useState("");
  const [reasonCategory, setReasonCategory] = useState("forgot_to_punch");
  const [reasonNote, setReasonNote] = useState("");

  const openRegularize = (r: typeof aggregated[number]) => {
    // Current break = clocked span minus effective. This is what the row shows;
    // for a corrupted row it's the bad value the admin will overwrite.
    const currentBreakMinutes = Math.round(Math.max(0, r.totalHours - r.effectiveHours) * 60);
    setRegularizeTarget({
      attendanceId: r.primaryAttendanceId,
      mergeIds: r.attendanceIds,
      employeeName: profileMap[r.user_id]?.full_name ?? "Unknown",
      date: r.date,
      currentPunchIn: r.firstPunchIn,
      currentPunchOut: r.lastPunchOut,
      multiRecord: r.attendanceIds.length > 1,
      currentBreakMinutes,
    });
    // datetime-local expects "yyyy-MM-ddTHH:mm" (local time, no seconds)
    setNewPunchIn(format(parseISO(r.firstPunchIn), "yyyy-MM-dd'T'HH:mm"));
    setNewPunchOut(r.lastPunchOut ? format(parseISO(r.lastPunchOut), "yyyy-MM-dd'T'HH:mm") : "");
    setNewBreakMinutes(String(currentBreakMinutes));
    setReasonCategory("forgot_to_punch");
    setReasonNote("");
  };

  const closeRegularize = () => setRegularizeTarget(null);

  const openScreenshots = (r: typeof aggregated[number]) => {
    const employeeName = profileMap[r.user_id]?.full_name ?? "Unknown";
    const params = new URLSearchParams({
      ids: r.attendanceIds.join(","),
      employee: employeeName,
      date: r.date,
      // Carries the user_id forward so Screenshots.tsx can link to the
      // employee's full profile page without re-querying the DB.
      user_id: r.user_id,
    });
    navigate(`/screenshots?${params.toString()}`);
  };

  const regularizeMutation = useMutation({
    mutationFn: async () => {
      if (!regularizeTarget) throw new Error("No record selected");
      if (!newPunchIn) throw new Error("Punch In is required");
      if (!reasonNote.trim()) throw new Error("Reason note is required");

      const newInISO = new Date(newPunchIn).toISOString();
      const newOutISO = newPunchOut ? new Date(newPunchOut).toISOString() : null;

      if (newOutISO && new Date(newOutISO) <= new Date(newInISO)) {
        throw new Error("Punch Out must be after Punch In");
      }

      // Optional break override. Blank → leave null so the RPC re-sums break_logs
      // (unchanged behavior). A number → authoritative break for this shift-day.
      const breakRaw = newBreakMinutes.trim();
      let breakMinutes: number | null = null;
      if (breakRaw !== "") {
        breakMinutes = Number(breakRaw);
        if (!Number.isFinite(breakMinutes) || breakMinutes < 0) {
          throw new Error("Total break must be a non-negative number of minutes");
        }
        if (newOutISO) {
          const grossMin = (new Date(newOutISO).getTime() - new Date(newInISO).getTime()) / 60000;
          if (breakMinutes > grossMin) {
            throw new Error("Break cannot exceed the total time between punch in and punch out");
          }
        }
      }

      const { error } = await supabase.rpc("regularize_attendance", {
        _attendance_id: regularizeTarget.attendanceId,
        _new_punch_in: newInISO,
        _new_punch_out: newOutISO,
        _reason_category: reasonCategory,
        _reason_note: reasonNote.trim(),
        _merge_ids: regularizeTarget.mergeIds,
        _total_break_minutes: breakMinutes,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast({ title: "Attendance regularized" });
      queryClient.invalidateQueries({ queryKey: ["activity_attendance"] });
      closeRegularize();
    },
    onError: (err: any) => toast({
      title: "Could not regularize",
      description: err.message,
      variant: "destructive",
    }),
  });

  const getUserShift = (userId: string) => {
    const profile = profileMap[userId];
    if (profile?.shift_id && shiftMap[profile.shift_id]) {
      const s = shiftMap[profile.shift_id];
      const start = parseShiftTime(s.start_time);
      const end = parseShiftTime(s.end_time);
      return { hour: start.hour, minute: start.minute, endHour: end.hour, endMinute: end.minute };
    }
    return { hour: shiftStartHour, minute: shiftStartMinute, endHour: shiftEndHour, endMinute: shiftEndMinute };
  };

  const getArrival = (punchIn: string, userId: string) => {
    const { hour, minute, endHour } = getUserShift(userId);
    return getArrivalStatus(punchIn, hour, minute, endHour);
  };

  // Aggregate records by user + shift date (one row per employee per shift).
  // The heavy lifting lives in the shared aggregateActivityRows so the Reports
  // page's export produces identical numbers — see src/lib/activityExport.ts.
  const aggregated = useMemo(
    () => aggregateActivityRows(records ?? [], breaksByAttendanceId, getUserShift),
    // getUserShift derives from profileMap/shiftMap/global shift hours, which
    // are the real inputs listed here (same deps as the previous inline memo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records, shiftStartHour, profileMap, shiftMap, breaksByAttendanceId],
  );

  const filtered = useMemo(() => {
    return aggregated.filter((r) => {
      const profile = profileMap[r.user_id];
      if (!profile) return false;
      const matchesEmployee = filterEmployee === "all" || r.user_id === filterEmployee;
      const matchesDept =
        filterDept === "all" ||
        profile.department_id === filterDept ||
        (filterDept === "none" && !profile.department_id);
      return matchesEmployee && matchesDept;
    });
  }, [aggregated, profileMap, filterEmployee, filterDept]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  // Clamped directly (rather than only via the filter-change effect) so a
  // shrinking dataset — e.g. background refetch after a regularize — can't
  // strand the user on a now-empty page.
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage]
  );

  // Day-wise row number: a 1-based sequence that restarts for each shift date.
  // Because `filtered` is sorted newest-first, same-date rows are contiguous and
  // the largest number shown for a date equals how many employee rows exist for
  // that day — a quick "is everyone's log present?" check.
  const dayRowNumber = useMemo(() => {
    const counters: Record<string, number> = {};
    const out: Record<string, number> = {};
    for (const r of filtered) {
      counters[r.date] = (counters[r.date] ?? 0) + 1;
      out[`${r.user_id}_${r.date}`] = counters[r.date];
    }
    return out;
  }, [filtered]);

  const formatHours = (hours: number | null) => {
    if (hours == null) return "—";
    const h = Math.floor(hours);
    const m = Math.round((hours - h) * 60);
    return `${h}h ${m}m`;
  };

  const getGrossHours = (punchIn: string, punchOut: string | null) => {
    if (!punchOut) return null;
    const mins = differenceInMinutes(parseISO(punchOut), parseISO(punchIn));
    return mins / 60;
  };

  // Overtime = time worked past the employee's scheduled shift end (includes
  // the late-grace buffer and any accepted overtime extensions — anything
  // after the scheduled end counts as extra time from the admin's viewpoint).
  // Night shifts: the scheduled end lands on the day after the shift-date
  // anchor, so roll it forward before comparing.
  const getOvertimeMinutes = (record: typeof filtered[number]): number => {
    if (record.hasActive || !record.lastPunchOut) return 0;
    const sh = getUserShift(record.user_id);
    const end = new Date(`${record.date}T00:00:00`);
    end.setHours(sh.endHour, sh.endMinute ?? 0, 0, 0);
    if (sh.endHour < sh.hour) end.setDate(end.getDate() + 1);
    return Math.max(0, differenceInMinutes(parseISO(record.lastPunchOut), end));
  };

  const formatOvertime = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return h > 0 ? `+${h}h ${m}m` : `+${m}m`;
  };

  // Per-row derived values shared by the desktop table and the mobile card list.
  const getRowMeta = (record: typeof filtered[number]) => {
    const gross = record.hasActive ? null : getGrossHours(record.firstPunchIn, record.lastPunchOut);
    const arrival = getArrival(record.firstPunchIn, record.user_id);
    const effectiveHours = !record.hasActive && record.effectiveHours > 0 ? record.effectiveHours : null;
    const breakMinutes = gross != null ? Math.round(Math.max(0, record.totalHours - record.effectiveHours) * 60) : 0;
    const overBreak = breakMinutes > breakAllowanceMinutes;
    const breakHours = gross != null ? Math.max(0, record.totalHours - record.effectiveHours) : 0;
    const offlineHours = gross != null ? Math.max(0, gross - record.totalHours) : 0;
    const injectedStoppedGraceMs = 15 * 60 * 1000;
    const injectedLastMs = record.injectedLastAt ? parseISO(record.injectedLastAt).getTime() : null;
    const injectedRefEndMs = record.hasActive
      ? Date.now()
      : (record.lastPunchOut ? parseISO(record.lastPunchOut).getTime() : Date.now());
    const injectedStopped = injectedLastMs != null && (injectedRefEndMs - injectedLastMs) > injectedStoppedGraceMs;
    const overtimeMinutes = getOvertimeMinutes(record);
    return { gross, arrival, effectiveHours, breakMinutes, overBreak, breakHours, offlineHours, injectedStopped, overtimeMinutes };
  };

  return (
    <Layout>
      <div className={`space-y-6 ${portal === "hr" ? "px-6 pt-4 pb-6" : ""}`}>
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              Activity Logs
            </h1>
            <p className="text-muted-foreground mt-1">Daily attendance and work hour records</p>
          </div>
          <div className="flex items-center justify-center gap-2 flex-wrap sm:justify-start sm:gap-3">
            <EmployeeCombobox
              options={profiles ?? []}
              value={filterEmployee}
              onChange={setFilterEmployee}
              icon={Users}
              className="w-10 px-0 justify-center gap-1 sm:w-[200px] sm:px-4 sm:justify-between sm:gap-2"
            />
            <Select value={filterDept} onValueChange={setFilterDept}>
              <SelectTrigger className="w-10 px-0 justify-center gap-1 sm:w-[180px] sm:px-3 sm:justify-between sm:gap-2">
                <Building2 className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
                <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                  <SelectValue placeholder="All Departments" />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Departments</SelectItem>
                <SelectItem value="none">Unassigned</SelectItem>
                {departments?.map((d) => (
                  <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {/* Demo tenant always shows its full hand-seeded window — a date
                filter that doesn't filter anything would just be confusing. */}
            {!isDemoCompany && (
              <>
                <Select value={range} onValueChange={setRange}>
                  {/* With custom active, the date inputs next door already show
                      the range — the trigger collapses to just the chevron. */}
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
                {range === "custom" && (
                  <div className="flex items-center gap-2">
                    <Input
                      type="date"
                      value={customFrom}
                      max={customTo}
                      onChange={(e) => e.target.value && setCustomFrom(e.target.value)}
                      className="h-9 w-[145px]"
                      aria-label="From date"
                    />
                    <span className="text-sm text-muted-foreground">to</span>
                    <Input
                      type="date"
                      value={customTo}
                      min={customFrom}
                      max={format(new Date(), "yyyy-MM-dd")}
                      onChange={(e) => e.target.value && setCustomTo(e.target.value)}
                      className="h-9 w-[145px]"
                      aria-label="To date"
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Table */}
        {isLoading ? (
          <div className="flex justify-center py-12">
            <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : filtered.length === 0 ? (
          <Card className="border-dashed border-2">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <CalendarDays className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="text-muted-foreground text-lg font-medium">No attendance records found</p>
              <p className="text-muted-foreground text-sm mt-1">Try adjusting your filters</p>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Mobile — compact card list instead of a 10-column scrolling table */}
            <div className="space-y-2 sm:hidden">
              {paginated.map((record) => {
                const profile = profileMap[record.user_id];
                const meta = getRowMeta(record);
                const openTimeline = () => {
                  const sh = getUserShift(record.user_id);
                  setActiveTimeline({ userId: record.user_id, fullName: profile?.full_name ?? "Unknown", date: record.date, shiftStartHour: sh.hour, shiftEndHour: sh.endHour });
                };
                return (
                  <Card
                    key={`${record.user_id}_${record.date}`}
                    className="border shadow-sm dark:border-0 cursor-pointer"
                    onClick={openTimeline}
                  >
                    <CardContent className="p-3 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="h-9 w-9 shrink-0 rounded-full bg-primary flex items-center justify-center text-xs font-semibold text-primary-foreground">
                            {profile?.full_name?.charAt(0) ?? "?"}
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-sm truncate">{profile?.full_name ?? "Unknown"}</p>
                            <p className="text-xs text-muted-foreground truncate">
                              {profile?.department_id ? deptMap[profile.department_id] ?? "—" : "Unassigned"}
                            </p>
                          </div>
                        </div>
                        <span className="shrink-0 text-xs font-medium text-muted-foreground">
                          {format(parseISO(record.firstPunchIn), "EEE, dd MMM")}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center text-xs">
                        <div>
                          <p className="font-medium text-sm">{format(parseISO(record.firstPunchIn), "hh:mm a")}</p>
                          <p className="text-muted-foreground">In</p>
                        </div>
                        <div>
                          <p className="font-medium text-sm">
                            {record.hasActive || !record.lastPunchOut ? "—" : format(parseISO(record.lastPunchOut), "hh:mm a")}
                          </p>
                          <p className="text-muted-foreground">Out</p>
                        </div>
                        <div>
                          <p className="font-medium text-sm">{formatHours(meta.effectiveHours)}</p>
                          <p className="text-muted-foreground">Hours</p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`text-xs font-medium ${meta.arrival.status === "on_time" ? "text-[hsl(var(--success))]" : "text-primary"}`}>
                          {meta.arrival.label}
                        </span>
                        {meta.breakHours > 0 && (
                          <span className="text-xs text-muted-foreground">· Break {formatHours(meta.breakHours)}</span>
                        )}
                        {meta.offlineHours > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
                            <MonitorOff className="h-3 w-3" /> {Math.round(meta.offlineHours * 60)}m offline
                          </span>
                        )}
                        {meta.overBreak && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2 py-0.5 text-[11px] font-medium text-destructive">
                            <Coffee className="h-3 w-3" /> Over break
                          </span>
                        )}
                        {meta.overtimeMinutes > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                            <Clock className="h-3 w-3" /> OT {formatOvertime(meta.overtimeMinutes)}
                          </span>
                        )}
                        {!hideActions && record.injectedSuspected && (
                          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium text-destructive dark:text-purple-300 ${meta.injectedStopped ? "opacity-40" : ""}`}>
                            <AlertTriangle className="h-3 w-3" /> Suspected{record.injectedCount > 0 ? ` ×${record.injectedCount}` : ""}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-end gap-1 border-t pt-2" onClick={(e) => e.stopPropagation()}>
                        <Button variant="ghost" size="icon" className="h-9 w-9" title="Activity timeline" onClick={openTimeline}>
                          <Activity className="h-4 w-4" />
                        </Button>
                        {!hideActions && screenshotsEnabled && (
                          <Button variant="ghost" size="icon" className="h-9 w-9" title="View screenshots" onClick={() => openScreenshots(record)}>
                            <ImageIcon className="h-4 w-4" />
                          </Button>
                        )}
                        {!hideActions && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className={`h-9 w-9 ${record.isRegularized ? "text-primary" : ""}`}
                            title={record.isRegularized ? "Regularized — tap to edit" : "Regularize punch times"}
                            onClick={() => openRegularize(record)}
                          >
                            {record.isRegularized ? <CheckCircle2 className="h-4 w-4" /> : <Wrench className="h-3.5 w-3.5" />}
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            {/* Desktop / tablet — full table + timeline sidebar, unchanged */}
            <div className="hidden gap-6 sm:flex">
          <Card className="border shadow-sm flex-1 min-w-0 overflow-hidden dark:border-0">
            {/* Light-mode data grid: subtle grey outer border + column/row
                separators for readability. Dark mode keeps its flat look. */}
            <Table className="min-w-[1000px] [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0 dark:[&_td]:border-r-0 dark:[&_th]:border-r-0">
              <TableHeader>
                <TableRow className="bg-muted/50 dark:bg-transparent">
                  <TableHead className="w-12">#</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>Punch In</TableHead>
                  <TableHead>Punch Out</TableHead>
                  <TableHead>Effective Hours</TableHead>
                  <TableHead>Gross Hours</TableHead>
                  <TableHead>Overtime</TableHead>
                  <TableHead>Arrival</TableHead>
                  <TableHead>Break</TableHead>
                  <TableHead className="w-32">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginated.map((record) => {
                  const profile = profileMap[record.user_id];
                  // If session is still active, gross hours can't be calculated yet
                  const gross = record.hasActive ? null : getGrossHours(record.firstPunchIn, record.lastPunchOut);
                  const arrival = getArrival(record.firstPunchIn, record.user_id);
                  const isCompleted = record.status === "completed";
                  const isActive = record.hasActive;
                  const effectiveHours = !record.hasActive && record.effectiveHours > 0 ? record.effectiveHours : null;
                  const isPartial = effectiveHours != null && effectiveHours < expectedHoursPerDay;
                  const overtimeMinutes = getOvertimeMinutes(record);
                  // Fake-activity badge: the employee "stopped" the script if no
                  // injected input was detected for a while before the session
                  // ended (completed) or up to now (still active).
                  const injectedStoppedGraceMs = 15 * 60 * 1000;
                  const injectedLastMs = record.injectedLastAt ? parseISO(record.injectedLastAt).getTime() : null;
                  const injectedRefEndMs = record.hasActive
                    ? Date.now()
                    : (record.lastPunchOut ? parseISO(record.lastPunchOut).getTime() : Date.now());
                  const injectedStopped = injectedLastMs != null && (injectedRefEndMs - injectedLastMs) > injectedStoppedGraceMs;

                  return (
                    <TableRow
                      key={`${record.user_id}_${record.date}`}
                      className={`group hover:bg-muted/50 cursor-pointer ${
                        !hideActions && record.injectedSuspected ? "outline outline-2 -outline-offset-2 outline-red-500" : ""
                      }`}
                      onClick={() => { const sh = getUserShift(record.user_id); setActiveTimeline({ userId: record.user_id, fullName: profile?.full_name ?? "Unknown", date: record.date, shiftStartHour: sh.hour, shiftEndHour: sh.endHour }); }}
                    >
                      <TableCell className="relative text-sm text-muted-foreground tabular-nums">
                        {/* Fake-activity badge — pinned to the row's top-left
                            corner, sitting over the red outline. Absolutely
                            positioned so flagged rows stay the same height
                            as every other row. */}
                        {!hideActions && record.injectedSuspected && (
                          <span
                            className={`absolute top-0 left-0 z-10 inline-flex items-center gap-0.5 h-4 min-w-4 px-1 rounded-br-md bg-red-500 text-white text-[10px] font-semibold leading-none shadow ${injectedStopped ? "opacity-40 saturate-50" : ""}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            {record.injectedCount}
                          </span>
                        )}
                        {dayRowNumber[`${record.user_id}_${record.date}`]}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        <span className="font-medium text-sm">
                          {format(parseISO(record.firstPunchIn), "EEE, dd MMM")}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="h-8 w-8 shrink-0 rounded-full bg-primary flex items-center justify-center text-xs font-semibold text-primary-foreground">
                            {profile?.full_name?.charAt(0) ?? "?"}
                          </div>
                          <div className="min-w-0">
                            <p className="font-medium text-sm truncate">{profile?.full_name ?? "Unknown"}</p>
                            <p className="text-xs text-muted-foreground">
                              {profile?.department_id ? deptMap[profile.department_id] ?? "—" : "Unassigned"}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">
                        {format(parseISO(record.firstPunchIn), "hh:mm a")}
                      </TableCell>
                      <TableCell className="text-sm">
                        {record.hasActive || !record.lastPunchOut
                          ? <span className="text-muted-foreground">—</span>
                          : format(parseISO(record.lastPunchOut), "hh:mm a")}
                      </TableCell>
                      <TableCell>
                        {effectiveHours == null ? (
                          <span className="text-sm text-muted-foreground">—</span>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <span className={`h-2.5 w-2.5 rounded-full flex-shrink-0 ${
                              effectiveHours >= expectedHoursPerDay
                                ? "bg-[hsl(var(--success))]"
                                : "bg-[hsl(var(--warning))]"
                            }`} />
                            <span className="text-sm font-medium">{formatHours(effectiveHours)}</span>
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-sm font-medium">
                        {gross != null ? formatHours(gross) : "—"}
                      </TableCell>
                      <TableCell>
                        {overtimeMinutes > 0 ? (
                          <span className="text-sm font-medium text-primary">{formatOvertime(overtimeMinutes)}</span>
                        ) : (
                          <span className="text-sm text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {/* nowrap + xs so values like "4h 48m late" stay on one line */}
                        <span className={`whitespace-nowrap text-xs font-medium ${
                          arrival.status === "on_time"
                            ? "text-[hsl(var(--success))]"
                            : "text-primary"
                        }`}>
                          {arrival.label}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs font-medium">
                        {(() => {
                          if (gross == null) return "—";
                          // Break   = within-session breaks (Σspans − Σeffective)
                          // Offline = gaps between sessions, i.e. PC shut down / off mid-shift
                          const breakHours = Math.max(0, record.totalHours - record.effectiveHours);
                          const offlineHours = Math.max(0, gross - record.totalHours);
                          if (breakHours <= 0 && offlineHours <= 0) return "—";
                          return (
                            <div className="flex flex-col gap-0.5">
                              {breakHours > 0 && <span className="whitespace-nowrap">{formatHours(breakHours)}</span>}
                              {offlineHours > 0 && (
                                <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-normal text-muted-foreground">
                                  <MonitorOff className="h-3 w-3 shrink-0" /> {Math.round(offlineHours * 60)}m
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-0.5">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => { const sh = getUserShift(record.user_id); setActiveTimeline({ userId: record.user_id, fullName: profile?.full_name ?? "Unknown", date: record.date, shiftStartHour: sh.hour, shiftEndHour: sh.endHour }); }}
                          >
                            <Activity className="h-4 w-4" />
                          </Button>
                          {!hideActions && screenshotsEnabled && (
                            <TooltipProvider delayDuration={300}>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openScreenshots(record);
                                    }}
                                  >
                                    <ImageIcon className="h-4 w-4" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent side="left">View screenshots</TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          )}
                          {!hideActions && (
                          <TooltipProvider delayDuration={300}>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className={`h-8 w-8 ${record.isRegularized ? "text-primary" : "opacity-30 group-hover:opacity-100 transition-opacity"}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openRegularize(record);
                                  }}
                                >
                                  {record.isRegularized
                                    ? <CheckCircle2 className="h-4 w-4" />
                                    : <Wrench className="h-3.5 w-3.5" />}
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent side="left">
                                {record.isRegularized ? "Regularized — click to edit" : "Regularize punch times"}
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>

          {/* Activity Timeline Sidebar */}
          {activeTimeline && (
            <div className="hidden lg:block w-80 flex-shrink-0">
              <div className="sticky top-6">
                <VisitTimeline
                  userId={activeTimeline.userId}
                  fullName={activeTimeline.fullName}
                  initialDate={activeTimeline.date}
                  shiftStartHour={activeTimeline.shiftStartHour}
                  shiftEndHour={activeTimeline.shiftEndHour}
                  hideScreenshots={portal === "hr"}
                  onClose={() => setActiveTimeline(null)}
                />
              </div>
            </div>
          )}
          </div>

          {/* Pagination — client-side, over the already-filtered/aggregated
              list (the query itself still fetches the full date range, since
              per-day aggregation needs every session for an employee's day
              to compute breaks/effective hours correctly). */}
          <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="text-muted-foreground">
              Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length.toLocaleString()}
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </Button>
              <span className="text-xs text-muted-foreground px-2">
                Page {safePage} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
          </>
        )}
      </div>

      {/* Mobile Timeline Overlay */}
      {activeTimeline && (
        <div className="lg:hidden fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-end justify-center">
          <div className="w-full max-w-md max-h-[80vh] m-4">
            <VisitTimeline
              userId={activeTimeline.userId}
              fullName={activeTimeline.fullName}
              initialDate={activeTimeline.date}
              shiftStartHour={activeTimeline.shiftStartHour}
              shiftEndHour={activeTimeline.shiftEndHour}
              hideScreenshots={portal === "hr"}
              onClose={() => setActiveTimeline(null)}
            />
          </div>
        </div>
      )}

      {/* Regularize Dialog */}
      <Dialog open={!!regularizeTarget} onOpenChange={(o) => !o && closeRegularize()}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-primary" />
              Regularize Attendance
            </DialogTitle>
          </DialogHeader>

          {regularizeTarget && (
            <div className="space-y-4">
              <div className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                <p className="font-medium">{regularizeTarget.employeeName}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Shift date: {format(parseISO(regularizeTarget.date), "EEE, dd MMM yyyy")}
                </p>
              </div>

              {regularizeTarget.multiRecord && (
                <div className="rounded-lg border border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10 px-3 py-2 text-xs text-[hsl(var(--warning))]">
                  This day has multiple sessions. They will be merged into a single session with the new times. Breaks, idle events, and screenshots are preserved.
                </div>
              )}

              {/* Row 1: punch in, punch out, break */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">New Punch In</Label>
                  <Input
                    type="datetime-local"
                    value={newPunchIn}
                    onChange={(e) => setNewPunchIn(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">
                    New Punch Out
                    <span className="ml-1 text-muted-foreground">(optional)</span>
                  </Label>
                  <Input
                    type="datetime-local"
                    value={newPunchOut}
                    onChange={(e) => setNewPunchOut(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Total Break (minutes)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={newBreakMinutes}
                    onChange={(e) => setNewBreakMinutes(e.target.value)}
                    placeholder="e.g. 94"
                  />
                </div>
              </div>

              {(() => {
                if (!newPunchIn || !newPunchOut) return null;
                const grossMin = (new Date(newPunchOut).getTime() - new Date(newPunchIn).getTime()) / 60000;
                if (!Number.isFinite(grossMin) || grossMin <= 0) return null;
                const brk = newBreakMinutes.trim() === "" ? 0 : Number(newBreakMinutes);
                if (!Number.isFinite(brk) || brk < 0) return null;
                const effMin = Math.max(0, grossMin - brk);
                const h = Math.floor(effMin / 60);
                const m = Math.round(effMin % 60);
                return (
                  <p className="text-xs text-muted-foreground -mt-1">
                    Effective hours will be{" "}
                    <span className="font-medium text-foreground">{h}h {m}m</span>
                    {brk > grossMin && (
                      <span className="text-destructive"> · break exceeds total time</span>
                    )}
                  </p>
                );
              })()}

              {/* Row 2: reason, note */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">Reason</Label>
                  <Select value={reasonCategory} onValueChange={setReasonCategory}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="forgot_to_punch">Forgot to punch</SelectItem>
                      <SelectItem value="system_issue">System issue</SelectItem>
                      <SelectItem value="field_work">Field work / off-site</SelectItem>
                      <SelectItem value="other">Other</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">
                    Note <span className="text-destructive">*</span>
                  </Label>
                  <Textarea
                    value={reasonNote}
                    onChange={(e) => setReasonNote(e.target.value)}
                    placeholder="Explain why this record needs to be corrected…"
                    rows={3}
                    className="resize-none"
                  />
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={closeRegularize} disabled={regularizeMutation.isPending}>
              Cancel
            </Button>
            <Button
              onClick={() => regularizeMutation.mutate()}
              disabled={regularizeMutation.isPending || !reasonNote.trim()}
            >
              {regularizeMutation.isPending ? "Saving…" : "Save Changes"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </Layout>
  );
};

export default ActivityLogs;
