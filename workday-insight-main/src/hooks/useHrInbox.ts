import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { callAdminApi } from "@/lib/adminApi";

export interface HrLeaveRequest {
  id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  total_days: number;
  is_half_day: boolean | null;
  half_day_period: "first_half" | "second_half" | null;
  reason: string | null;
  status: string;
  reviewed_at: string | null;
  reviewer_note: string | null;
  created_at: string;
  leave_types: { id: string; name: string };
  profiles: { full_name: string; email: string; department_id: string | null; departments: { name: string } | null } | null;
}

export interface HrRegRequest {
  id: string;
  shift_date: string;
  status: string;
  created_at: string;
  profiles: { full_name: string; email: string; departments: { name: string } | null } | null;
}

/**
 * Pending leave + regularization requests for the caller's company — powers the
 * HR overview cards and the sidebar count badges. Polls every 60s.
 */
export function useHrInbox() {
  const { companyId } = useAuth();
  return useQuery({
    queryKey: ["hr_inbox", companyId],
    enabled: !!companyId,
    refetchInterval: 60_000,
    queryFn: async () => {
      const [leavesRes, regsRes] = await Promise.all([
        callAdminApi("get_leave_requests", { status: "pending" }),
        callAdminApi("get_regularization_requests", { status: "pending" }),
      ]);
      const pendingLeaves = (leavesRes?.data ?? []) as HrLeaveRequest[];
      const pendingRegs = (regsRes?.data ?? []) as HrRegRequest[];
      return {
        pendingLeaves,
        pendingRegs,
        pendingLeaveCount: pendingLeaves.length,
        pendingRegCount: pendingRegs.length,
      };
    },
  });
}
