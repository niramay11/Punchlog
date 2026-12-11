import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { startOfWeek, endOfWeek, format, eachDayOfInterval } from "date-fns";
import { getShiftDate, parseShiftTime } from "@/lib/shiftUtils";

export interface TimesheetDay {
  date: string;
  records: any[];
  totalHours: number;
  screenshots: any[];
  idleEvents: any[];
}

export function useTimesheet(weekStart: Date) {
  const { user } = useAuth();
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

  const start = startOfWeek(weekStart, { weekStartsOn: 1 });
  const end = endOfWeek(weekStart, { weekStartsOn: 1 });

  const weekData = useQuery({
    queryKey: ["timesheet", user?.id, format(start, "yyyy-MM-dd")],
    enabled: !!user,
    queryFn: async () => {
      const { data: records, error } = await supabase
        .from("attendance_records")
        .select("*")
        .eq("user_id", user!.id)
        .gte("punch_in", start.toISOString())
        .lte("punch_in", end.toISOString())
        .order("punch_in", { ascending: true });
      if (error) throw error;

      const attendanceIds = (records ?? []).map((r) => r.id);

      const [screenshotsRes, idleRes] = await Promise.all([
        attendanceIds.length > 0
          ? supabase.from("screenshots").select("*").in("attendance_id", attendanceIds)
          : Promise.resolve({ data: [], error: null }),
        attendanceIds.length > 0
          ? supabase.from("idle_events").select("*").in("attendance_id", attendanceIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const days = eachDayOfInterval({ start, end });
      const result: TimesheetDay[] = days.map((day) => {
        const dateStr = format(day, "yyyy-MM-dd");
        const dayRecords = (records ?? []).filter(
          (r) => getShiftDate(r.punch_in, shiftStartHour, shiftEndHour) === dateStr
        );
        const dayAttIds = dayRecords.map((r) => r.id);
        return {
          date: dateStr,
          records: dayRecords,
          totalHours: dayRecords.reduce((s, r) => s + (Number(r.effective_hours ?? r.total_hours) || 0), 0),
          screenshots: (screenshotsRes.data ?? []).filter((s) => dayAttIds.includes(s.attendance_id)),
          idleEvents: (idleRes.data ?? []).filter((e) => dayAttIds.includes(e.attendance_id)),
        };
      });

      return result;
    },
  });

  return weekData;
}
