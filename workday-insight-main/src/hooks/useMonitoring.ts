import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { getShiftBoundary, getArrivalStatus, parseShiftTime } from "@/lib/shiftUtils";

interface EmployeeStatus {
  userId: string;
  fullName: string;
  email: string;
  avatarUrl: string | null;
  departmentId: string | null;
  departmentName: string | null;
  status: "online" | "idle" | "offline";
  lastActivity: string | null;
  todayHours: number;
  firstPunchIn: string | null;
  isLate: boolean;
  agentConnected: boolean;
  agentLastSeen: string | null;
}

interface Department {
  id: string;
  name: string;
}

interface MonitoringOptions {
  /** Roles to hide from the status list, on top of the always-excluded
   * admins — e.g. the HR portal hides fellow "hr" users. */
  excludeRoles?: string[];
}

export function useMonitoring(opts?: MonitoringOptions) {
  const excludeRoles = opts?.excludeRoles ?? [];
  // Stable key piece so admin (no exclusions) and HR portal don't share a cache entry.
  const excludeKey = [...excludeRoles].sort().join(",");
  const [realtimeEvents, setRealtimeEvents] = useState<Record<string, unknown>[]>([]);
  const { companyId } = useAuth();
  const { settings } = useSettings();
  const shiftStartTime = settings.data?.shift_start_time || "09:00";
  const shiftEndTime = settings.data?.shift_end_time || "18:00";
  const { hour: shiftStartHour, minute: shiftStartMinute } = parseShiftTime(shiftStartTime);
  const { hour: shiftEndHour } = parseShiftTime(shiftEndTime);

  const employeeStatuses = useQuery({
    queryKey: ["monitoring_statuses", companyId, excludeKey],
    enabled: !!companyId,
    queryFn: async () => {
      const shiftBoundary = getShiftBoundary(shiftStartHour, 0, shiftEndHour);
      const boundaryISO = shiftBoundary.toISOString();

      // Build queries scoped to this company
      let profilesQ = supabase.from("profiles").select("*").eq("status", "active");
      let attendanceQ = supabase.from("attendance_records").select("*").gte("punch_in", boundaryISO);
      let idleQ = supabase.from("idle_events").select("*").gte("idle_start", boundaryISO).is("idle_end", null);
      let activityQ = supabase.from("activity_logs").select("*").gte("created_at", boundaryISO).order("created_at", { ascending: false }).limit(50);
      let heartbeatsQ = supabase.from("agent_heartbeats").select("*");
      let departmentsQ = supabase.from("departments").select("id, name");
      let breakLogsQ = supabase.from("break_logs").select("user_id, started_at, ended_at").gte("started_at", boundaryISO).not("ended_at", "is", null);

      if (companyId) {
        profilesQ = profilesQ.eq("company_id", companyId);
        attendanceQ = attendanceQ.eq("company_id", companyId);
        idleQ = idleQ.eq("company_id", companyId);
        activityQ = activityQ.eq("company_id", companyId);
        heartbeatsQ = heartbeatsQ.eq("company_id", companyId);
        departmentsQ = departmentsQ.eq("company_id", companyId);
        breakLogsQ = breakLogsQ.eq("company_id", companyId);
      }

      const [profilesRes, attendanceRes, idleRes, activityRes, heartbeatsRes, departmentsRes, rolesRes, breakLogsRes] = await Promise.all([
        profilesQ,
        attendanceQ,
        idleQ,
        activityQ,
        heartbeatsQ,
        departmentsQ,
        supabase.from("user_roles").select("user_id, role"),
        breakLogsQ,
      ]);

      const excludedRoles = new Set(["admin", ...excludeRoles]);
      const excludedUserIds = new Set(
        (rolesRes.data ?? []).filter((r) => excludedRoles.has(r.role)).map((r) => r.user_id)
      );
      const profiles = (profilesRes.data ?? []).filter((p) => !excludedUserIds.has(p.user_id));
      const attendance = attendanceRes.data ?? [];
      const openIdles = idleRes.data ?? [];
      const heartbeats = heartbeatsRes.data ?? [];
      const departments: Department[] = (departmentsRes.data ?? []).map((d) => ({ id: d.id, name: d.name }));

      const breakLogs = breakLogsRes.data ?? [];

      const statuses: EmployeeStatus[] = profiles.map((p) => {
        const userAttendance = attendance.filter((a) => a.user_id === p.user_id);
        const hasActiveRecord = userAttendance.some((a) => a.status === "active");
        const isIdle = openIdles.some((i) => i.user_id === p.user_id);

        // Calculate break minutes for this user today
        const userBreakMs = breakLogs
          .filter((b) => b.user_id === p.user_id)
          .reduce((s, b) => s + (new Date(b.ended_at!).getTime() - new Date(b.started_at).getTime()), 0);

        const todayHours = userAttendance.reduce((s, r) => {
          if (r.effective_hours) return s + Number(r.effective_hours);
          if (r.total_hours) return s + Number(r.total_hours);
          if (r.status === "active") {
            // Live: elapsed time minus breaks
            const elapsed = (Date.now() - new Date(r.punch_in).getTime()) / 3600000;
            const breakHrs = userBreakMs / 3600000;
            return s + Math.max(0, elapsed - breakHrs);
          }
          return s;
        }, 0);
        const latestAct = (activityRes.data ?? []).find((a) => a.user_id === p.user_id);
        const heartbeat = heartbeats.find((h) => h.user_id === p.user_id);
        const agentLastSeen = heartbeat?.last_seen_at ?? null;
        // Agent heartbeats every 60s — consider offline after 3 missed beats (180s)
        const agentConnected = agentLastSeen
          ? (Date.now() - new Date(agentLastSeen).getTime()) < 180 * 1000
          : false;
        const dept = departments.find((d) => d.id === p.department_id);

        // Earliest punch-in today + late check (vs the company shift start).
        const firstPunchIn = userAttendance.length
          ? userAttendance.reduce((min, a) => (a.punch_in < min ? a.punch_in : min), userAttendance[0].punch_in)
          : null;
        const isLate = firstPunchIn
          ? getArrivalStatus(firstPunchIn, shiftStartHour, shiftStartMinute, shiftEndHour).status !== "on_time"
          : false;

        // Employee is only truly "online" if they have an active attendance
        // record AND the agent heartbeat is recent. If the agent hasn't sent
        // a heartbeat in 10+ minutes, treat them as offline (PC likely shut
        // down without a clean punch-out).
        const isActive = hasActiveRecord && agentConnected;

        return {
          userId: p.user_id,
          fullName: p.full_name,
          email: p.email,
          avatarUrl: p.avatar_url,
          departmentId: p.department_id,
          departmentName: dept?.name ?? null,
          status: isIdle && agentConnected ? "idle" : isActive ? "online" : "offline",
          lastActivity: latestAct?.created_at ?? null,
          todayHours: Math.round(todayHours * 10) / 10,
          firstPunchIn,
          isLate,
          agentConnected,
          agentLastSeen,
        };
      });

      return { statuses, recentActivity: activityRes.data ?? [], departments };
    },
    refetchInterval: 30000,
  });

  // Subscribe to realtime activity_logs
  useEffect(() => {
    const channel = supabase
      .channel("monitoring-activity")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "activity_logs" }, (payload) => {
        setRealtimeEvents((prev) => [payload.new, ...prev].slice(0, 50));
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, []);

  const summary = (() => {
    const statuses = employeeStatuses.data?.statuses ?? [];
    return {
      online: statuses.filter((s) => s.status === "online").length,
      idle: statuses.filter((s) => s.status === "idle").length,
      offline: statuses.filter((s) => s.status === "offline").length,
      late: statuses.filter((s) => s.isLate).length,
      total: statuses.length,
    };
  })();

  return {
    statuses: employeeStatuses.data?.statuses ?? [],
    departments: employeeStatuses.data?.departments ?? [],
    recentActivity: [
      ...realtimeEvents,
      ...(employeeStatuses.data?.recentActivity ?? []),
    ].slice(0, 50),
    summary,
    isLoading: employeeStatuses.isLoading,
    refetch: employeeStatuses.refetch,
  };
}
