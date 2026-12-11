import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { parseShiftTime } from "@/lib/shiftUtils";
import {
  aggregateActivityRows,
  exportActivityExcel,
  type UserShiftResolver,
} from "@/lib/activityExport";

interface ExportFilters {
  startDate: string;
  endDate: string;
  departmentId?: string;
  employeeId?: string;
}

/**
 * Fetches the data behind the activity-log Excel export for a given filter
 * window and exposes a `download()` that produces the same date-grouped .xlsx
 * the Activity page used to. Lives as a hook (not inline in Reports) so the
 * Reports page stays thin and the export data is react-query cached.
 */
export function useActivityExport(filters: ExportFilters) {
  const { companyId } = useAuth();
  const { settings } = useSettings();
  const [isExporting, setIsExporting] = useState(false);

  const globalStart = parseShiftTime(settings.data?.shift_start_time || "09:00");
  const globalEnd = parseShiftTime(settings.data?.shift_end_time || "18:00");

  // Attendance for the window (paginated past Supabase's 1000-row cap),
  // optionally narrowed to one employee. Department is filtered client-side
  // after aggregation (mirrors the Activity page).
  const attendanceQuery = useQuery({
    queryKey: ["activity_export_attendance", companyId, filters.startDate, filters.endDate, filters.employeeId],
    enabled: !!companyId,
    queryFn: async () => {
      const all: any[] = [];
      const pageSize = 1000;
      let from = 0;
      while (true) {
        let q = supabase
          .from("attendance_records")
          .select("*")
          .eq("company_id", companyId)
          .gte("punch_in", filters.startDate)
          .lte("punch_in", filters.endDate)
          .order("punch_in", { ascending: false })
          .range(from, from + pageSize - 1);
        if (filters.employeeId) q = q.eq("user_id", filters.employeeId);
        const { data, error } = await q;
        if (error) throw error;
        all.push(...(data ?? []));
        if (!data || data.length < pageSize) break;
        from += pageSize;
      }
      return all;
    },
  });

  const records = attendanceQuery.data ?? [];
  const recordIds = useMemo(() => records.map((r) => r.id as string), [records]);

  const breakLogsQuery = useQuery({
    queryKey: ["activity_export_breaks", recordIds],
    enabled: recordIds.length > 0,
    queryFn: async () => {
      const all: { attendance_id: string; started_at: string; ended_at: string | null; status: string }[] = [];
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

  const profilesQuery = useQuery({
    queryKey: ["activity_export_profiles", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("user_id, full_name, department_id, shift_id, status")
        .eq("company_id", companyId);
      return data ?? [];
    },
  });

  // Roles → exclude admin accounts from the absent-marking roster (same
  // "employees = active profiles minus admins" rule as ReportFilters).
  const rolesQuery = useQuery({
    queryKey: ["activity_export_roles", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase.from("user_roles").select("user_id, role");
      return data ?? [];
    },
  });

  const shiftsQuery = useQuery({
    queryKey: ["activity_export_shifts", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase
        .from("shifts")
        .select("id, start_time, end_time, name")
        .eq("company_id", companyId)
        .eq("is_active", true);
      return data ?? [];
    },
  });

  const departmentsQuery = useQuery({
    queryKey: ["activity_export_departments", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase.from("departments").select("id, name").eq("company_id", companyId);
      return data ?? [];
    },
  });

  const breaksByAttendanceId = useMemo(() => {
    const map: Record<string, { started_at: string; ended_at: string | null; status: string }[]> = {};
    (breakLogsQuery.data ?? []).forEach((b) => { (map[b.attendance_id] ??= []).push(b); });
    return map;
  }, [breakLogsQuery.data]);

  const profileMap = useMemo(() => {
    const map: Record<string, { full_name: string; department_id: string | null; shift_id: string | null }> = {};
    (profilesQuery.data ?? []).forEach((p) => {
      map[p.user_id] = { full_name: p.full_name, department_id: p.department_id, shift_id: p.shift_id };
    });
    return map;
  }, [profilesQuery.data]);

  const shiftMap = useMemo(() => {
    const map: Record<string, { start_time: string; end_time: string }> = {};
    (shiftsQuery.data ?? []).forEach((s) => { map[s.id] = { start_time: s.start_time, end_time: s.end_time }; });
    return map;
  }, [shiftsQuery.data]);

  const deptMap = useMemo(() => {
    const map: Record<string, string> = {};
    (departmentsQuery.data ?? []).forEach((d) => { map[d.id] = d.name; });
    return map;
  }, [departmentsQuery.data]);

  const getUserShift: UserShiftResolver = (userId) => {
    const p = profileMap[userId];
    if (p?.shift_id && shiftMap[p.shift_id]) {
      const s = shiftMap[p.shift_id];
      const start = parseShiftTime(s.start_time);
      const end = parseShiftTime(s.end_time);
      return { hour: start.hour, minute: start.minute, endHour: end.hour, endMinute: end.minute };
    }
    return { hour: globalStart.hour, minute: globalStart.minute, endHour: globalEnd.hour, endMinute: globalEnd.minute };
  };

  const isLoading =
    attendanceQuery.isLoading ||
    profilesQuery.isLoading ||
    shiftsQuery.isLoading ||
    (recordIds.length > 0 && breakLogsQuery.isLoading);

  const hasData = records.length > 0;

  const download = async () => {
    if (!hasData) return;
    setIsExporting(true);
    try {
      const rows = aggregateActivityRows(records, breaksByAttendanceId, getUserShift).filter((r) => {
        if (filters.employeeId && r.user_id !== filters.employeeId) return false;
        if (filters.departmentId) {
          const dept = profileMap[r.user_id]?.department_id;
          if (dept !== filters.departmentId) return false;
        }
        return true;
      });
      // Everyone who *should* appear each day, scoped by the same filters as
      // the rows — days they have no logs get an "Absent" row.
      const adminIds = new Set(
        (rolesQuery.data ?? []).filter((r) => r.role === "admin").map((r) => r.user_id),
      );
      const rosterUserIds = (profilesQuery.data ?? [])
        .filter((p) => p.status === "active" && !adminIds.has(p.user_id))
        .filter((p) => !filters.employeeId || p.user_id === filters.employeeId)
        .filter((p) => !filters.departmentId || p.department_id === filters.departmentId)
        .map((p) => p.user_id);
      const dateRangeLabel = `${filters.startDate.slice(0, 10)} to ${filters.endDate.slice(0, 10)}`;
      await exportActivityExcel({ rows, profileMap, deptMap, getUserShift, dateRangeLabel, rosterUserIds });
    } finally {
      setIsExporting(false);
    }
  };

  return { download, isLoading, isExporting, hasData };
}
