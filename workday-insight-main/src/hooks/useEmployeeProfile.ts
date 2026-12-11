import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useSettings } from "@/hooks/useSettings";
import { getShiftDate, parseShiftTime } from "@/lib/shiftUtils";

export function useEmployeeProfile(
  userId: string | undefined,
  screenshotDate?: string, // YYYY-MM-DD; undefined → last 20 across all days
  enableScreenshots = true, // false → skip the screenshots fetch entirely
) {
  const { settings } = useSettings();
  const shiftStartTime = settings.data?.shift_start_time || "09:00";
  const shiftEndTime = settings.data?.shift_end_time || "18:00";
  const { hour: shiftStartHour } = parseShiftTime(shiftStartTime);
  const { hour: shiftEndHour } = parseShiftTime(shiftEndTime);
  const profile = useQuery({
    queryKey: ["employee_profile", userId],
    enabled: !!userId,
    queryFn: async () => {
      const [profileRes, roleRes, deptRes] = await Promise.all([
        supabase.from("profiles").select("*").eq("user_id", userId!).single(),
        supabase.from("user_roles").select("role").eq("user_id", userId!).single(),
        supabase.from("profiles").select("department_id").eq("user_id", userId!).single(),
      ]);
      const dept = profileRes.data?.department_id
        ? await supabase.from("departments").select("name").eq("id", profileRes.data.department_id).single()
        : null;
      return {
        ...profileRes.data,
        role: roleRes.data?.role ?? "employee",
        departmentName: dept?.data?.name ?? "Unassigned",
      };
    },
  });

  const attendance = useQuery({
    queryKey: ["employee_attendance", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance_records")
        .select("*")
        .eq("user_id", userId!)
        .order("punch_in", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
  });

  const screenshots = useQuery({
    queryKey: ["employee_screenshots", userId, screenshotDate ?? null],
    enabled: !!userId && enableScreenshots,
    queryFn: async () => {
      // Two-step fetch: the screenshots table stores R2 object keys in
      // image_url (not URLs), so we need list-screenshots to issue signed
      // GET URLs we can hand to <img src>. Same pattern other pages use.
      let q = supabase
        .from("screenshots")
        .select("id, attendance_id, captured_at, image_url")
        .eq("user_id", userId!)
        .order("captured_at", { ascending: false });

      if (screenshotDate) {
        // Treat the picked YYYY-MM-DD as a *local* calendar day. Bound
        // it to [00:00 local, next-day 00:00 local) so screenshots from
        // a late-night shift land under the date the admin actually
        // picked. Limit raised since a single day can easily have 50+
        // captures.
        const start = new Date(`${screenshotDate}T00:00:00`);
        const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
        q = q
          .gte("captured_at", start.toISOString())
          .lt("captured_at", end.toISOString())
          .limit(200);
      } else {
        q = q.limit(20);
      }

      const { data: rows, error } = await q;
      if (error) throw error;
      if (!rows || rows.length === 0) return [];

      const attendanceIds = [
        ...new Set(rows.map((r) => r.attendance_id).filter(Boolean) as string[]),
      ];
      if (attendanceIds.length === 0) {
        return rows.map((r) => ({ ...r, thumb_url: null, full_url: null }));
      }

      const { data: signed, error: signErr } = await supabase.functions.invoke(
        "list-screenshots",
        { body: { attendance_ids: attendanceIds } },
      );
      if (signErr) {
        // Fall back to unsigned rows — UI will still show broken images
        // but at least the timestamps + count are correct.
        return rows.map((r) => ({ ...r, thumb_url: null, full_url: null }));
      }

      const signedById = new Map<string, { full_url: string; thumb_url: string }>();
      for (const s of (signed?.screenshots ?? []) as Array<{
        id: string; full_url: string; thumb_url: string;
      }>) {
        signedById.set(s.id, { full_url: s.full_url, thumb_url: s.thumb_url });
      }
      return rows.map((r) => ({
        ...r,
        thumb_url: signedById.get(r.id)?.thumb_url ?? null,
        full_url: signedById.get(r.id)?.full_url ?? null,
      }));
    },
  });

  const idleEvents = useQuery({
    queryKey: ["employee_idle_events", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("idle_events")
        .select("*")
        .eq("user_id", userId!)
        .order("idle_start", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
  });

  const heartbeat = useQuery({
    queryKey: ["employee_heartbeat", userId],
    enabled: !!userId,
    queryFn: async () => {
      const { data } = await supabase
        .from("agent_heartbeats")
        .select("*")
        .eq("user_id", userId!)
        .maybeSingle();
      return data;
    },
    refetchInterval: 30000,
  });

  // Stats
  const stats = (() => {
    const records = attendance.data ?? [];
    const thisMonth = records.filter((r) => {
      const d = new Date(r.punch_in);
      const now = new Date();
      return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
    });
    const completed = thisMonth.filter((r) => r.total_hours);
    const totalHours = completed.reduce((s, r) => s + Number(r.effective_hours ?? r.total_hours), 0);
    const uniqueDays = new Set(thisMonth.map((r) => getShiftDate(r.punch_in, shiftStartHour, shiftEndHour))).size;
    const totalIdleMin = (idleEvents.data ?? [])
      .filter((e) => {
        const d = new Date(e.idle_start);
        const now = new Date();
        return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
      })
      .reduce((s, e) => s + Number(e.duration_minutes ?? 0), 0);

    return {
      totalHours: Math.round(totalHours * 10) / 10,
      avgDailyHours: uniqueDays > 0 ? Math.round((totalHours / uniqueDays) * 10) / 10 : 0,
      attendanceDays: uniqueDays,
      totalIdleMinutes: Math.round(totalIdleMin),
    };
  })();

  return {
    profile,
    attendance,
    screenshots,
    idleEvents,
    heartbeat,
    stats,
    isLoading: profile.isLoading,
  };
}
