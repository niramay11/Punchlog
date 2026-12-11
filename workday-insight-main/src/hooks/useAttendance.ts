import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { getShiftBoundary, parseShiftTime } from "@/lib/shiftUtils";

export function useAttendance() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { settings } = useSettings();
  const shiftStartTime = settings.data?.shift_start_time || "09:00";
  const shiftEndTime = settings.data?.shift_end_time || "18:00";
  const { hour: globalShiftHour } = parseShiftTime(shiftStartTime);
  const { hour: globalShiftEndHour } = parseShiftTime(shiftEndTime);

  // Look up current user's assigned shift
  const { data: myProfile } = useQuery({
    queryKey: ["my_profile_shift", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.from("profiles").select("shift_id").eq("user_id", user!.id).single();
      return data;
    },
  });
  const { data: myShift } = useQuery({
    queryKey: ["my_shift", myProfile?.shift_id],
    enabled: !!myProfile?.shift_id,
    queryFn: async () => {
      const { data } = await supabase.from("shifts").select("start_time, end_time").eq("id", myProfile!.shift_id!).single();
      return data;
    },
  });
  const shiftStartHour = myShift ? parseShiftTime(myShift.start_time).hour : globalShiftHour;
  const shiftEndHour = myShift ? parseShiftTime(myShift.end_time).hour : globalShiftEndHour;

  const activeSession = useQuery({
    queryKey: ["attendance", "active", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("attendance_records")
        .select("*")
        .eq("user_id", user!.id)
        .eq("status", "active")
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  const todayRecords = useQuery({
    queryKey: ["attendance", "today", user?.id, shiftStartHour],
    enabled: !!user,
    queryFn: async () => {
      const shiftBoundary = getShiftBoundary(shiftStartHour, 0, shiftEndHour);
      const { data, error } = await supabase
        .from("attendance_records")
        .select("*")
        .eq("user_id", user!.id)
        .gte("punch_in", shiftBoundary.toISOString())
        .order("punch_in", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  const punchIn = useMutation({
    mutationFn: async (currentTask?: string | undefined) => {
      const insertData: any = { user_id: user!.id, status: "active" };
      if (currentTask) insertData.current_task = currentTask;
      const { data, error } = await supabase
        .from("attendance_records")
        .insert(insertData)
        .select()
        .single();
      if (error) throw error;

      // Log activity
      await supabase.from("activity_logs").insert({
        user_id: user!.id,
        action: "punch_in",
        details: { attendance_id: data.id },
      });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["attendance"] });
      queryClient.invalidateQueries({ queryKey: ["activity_logs"] });
    },
  });

  const punchOut = useMutation({
    mutationFn: async (attendanceId: string) => {
      const { data: record } = await supabase
        .from("attendance_records")
        .select("punch_in")
        .eq("id", attendanceId)
        .single();

      const punchInTime = new Date(record!.punch_in);
      const now = new Date();
      const totalHours = (now.getTime() - punchInTime.getTime()) / (1000 * 60 * 60);

      // Calculate break minutes for effective hours
      const { data: breaks } = await supabase
        .from("break_logs")
        .select("started_at, ended_at")
        .eq("attendance_id", attendanceId)
        .eq("status", "completed")
        .not("ended_at", "is", null);

      let totalBreakMs = 0;
      for (const b of breaks ?? []) {
        totalBreakMs += new Date(b.ended_at!).getTime() - new Date(b.started_at).getTime();
      }
      const totalBreakMinutes = Math.round((totalBreakMs / 60000) * 100) / 100;
      const effectiveHours = Math.max(0, Math.round((totalHours - totalBreakMinutes / 60) * 100) / 100);

      const { data, error } = await supabase
        .from("attendance_records")
        .update({
          punch_out: now.toISOString(),
          total_hours: Math.round(totalHours * 100) / 100,
          effective_hours: effectiveHours,
          total_break_minutes: totalBreakMinutes,
          status: "completed",
        })
        .eq("id", attendanceId)
        .select()
        .single();
      if (error) throw error;

      await supabase.from("activity_logs").insert({
        user_id: user!.id,
        action: "punch_out",
        details: { attendance_id: attendanceId, total_hours: totalHours },
      });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["attendance"] });
      queryClient.invalidateQueries({ queryKey: ["activity_logs"] });
    },
  });

  const todayTotalHours = (todayRecords.data ?? []).reduce((sum, r) => {
    if (r.effective_hours) return sum + Number(r.effective_hours);
    if (r.total_hours) return sum + Number(r.total_hours);
    if (r.status === "active") {
      const hrs = (Date.now() - new Date(r.punch_in).getTime()) / (1000 * 60 * 60);
      return sum + hrs;
    }
    return sum;
  }, 0);

  return {
    activeSession,
    todayRecords,
    todayTotalHours,
    punchIn,
    punchOut,
  };
}
