import { useState } from "react";
import { Bell, Coffee, CalendarDays, Wrench, CheckCheck } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { Badge } from "@/components/ui/badge";
import { getShiftBoundary, parseShiftTime } from "@/lib/shiftUtils";

interface NotifItem {
  id: string;
  profiles?: { full_name?: string | null } | null;
  leave_types?: { name?: string | null } | null;
  start_date?: string;
  end_date?: string;
  total_days?: number;
  shift_date?: string;
}

// Best-effort fetch — the bell must never throw or block the layout, so on any
// error we just return an empty list.
const callAdminApi = async (action: string, data?: Record<string, unknown>): Promise<NotifItem[]> => {
  const { data: { session } } = await supabase.auth.getSession();
  const { data: resData, error } = await supabase.functions.invoke("admin-api", {
    body: { action, data },
    headers: { Authorization: `Bearer ${session?.access_token}` },
  });
  if (error || resData?.error) return [];
  return (resData?.data ?? []) as NotifItem[];
};

/**
 * Sidebar notification bell. Surfaces actionable items for admins / HR / managers:
 *   • pending leave requests
 *   • pending attendance regularization requests
 *   • break-allowance violations (admin / manager only)
 *
 * `portal` controls where the leave / regularization links point — the same
 * pages live under different paths in the admin vs HR portal.
 */
export function NotificationBell({ portal = "admin" }: { portal?: "admin" | "hr" }) {
  const { role, companyId } = useAuth();
  const { settings } = useSettings();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const canReview = role === "admin" || role === "hr" || role === "manager" || role === "superadmin";
  // Leave + regularization reviews are merged into one Requests page per portal.
  const leavesPath = portal === "hr" ? "/hr/requests" : "/requests";
  const regPath = portal === "hr" ? "/hr/requests?tab=regularizations" : "/requests?tab=regularizations";

  // ── Company notification preferences (Settings → Notifications & Email) ────
  // Same query key NotificationSettings writes through, so a toggle there
  // takes effect here without a reload. Missing columns / pre-migration rows
  // default to ON, matching the bell's historical always-on behavior.
  const { data: notifPrefs } = useQuery({
    queryKey: ["company_notif_prefs", companyId],
    enabled: !!companyId && canReview,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      // Select list must stay identical to NotificationSettings' query —
      // they share this query key, so both must cache the same shape.
      const { data } = await supabase
        .from("companies" as any)
        .select("notify_break_alerts, notify_request_alerts, email_daily_report, email_monthly_payroll_csv")
        .eq("id", companyId)
        .single();
      return data as unknown as {
        notify_break_alerts: boolean | null;
        notify_request_alerts: boolean | null;
        email_daily_report: boolean | null;
        email_monthly_payroll_csv: boolean | null;
      } | null;
    },
  });
  const breakAlertsOn = notifPrefs?.notify_break_alerts !== false;
  const requestAlertsOn = notifPrefs?.notify_request_alerts !== false;

  // ── Pending leave requests ─────────────────────────────────────────────────
  const { data: pendingLeaves = [] } = useQuery({
    queryKey: ["notif_pending_leaves", companyId],
    enabled: !!companyId && canReview && requestAlertsOn,
    refetchInterval: 60000,
    queryFn: () => callAdminApi("get_leave_requests", { status: "pending", limit: 20 }),
  });

  // ── Pending regularization requests ────────────────────────────────────────
  const { data: pendingRegs = [] } = useQuery({
    queryKey: ["notif_pending_regs", companyId],
    enabled: !!companyId && canReview && requestAlertsOn,
    refetchInterval: 60000,
    queryFn: () => callAdminApi("get_regularization_requests", { status: "pending" }),
  });

  // ── Break-allowance violations (admin / manager / HR) ──────────────────────
  // Alert as soon as a person's total break time exceeds the allowance.
  const allowance = Number(settings.data?.daily_break_allowance_minutes || 75);
  const shiftStartTime = settings.data?.shift_start_time || "09:00";
  const shiftEndTime = settings.data?.shift_end_time || "18:00";
  const { hour: shiftStartHour } = parseShiftTime(shiftStartTime);
  const { hour: shiftEndHour } = parseShiftTime(shiftEndTime);

  const { data: violators = [] } = useQuery({
    queryKey: ["break_violators", shiftStartHour, allowance, companyId],
    enabled: !!companyId && breakAlertsOn && (role === "admin" || role === "manager" || role === "hr"),
    refetchInterval: 60000,
    queryFn: async () => {
      const shiftBoundary = getShiftBoundary(shiftStartHour, 0, shiftEndHour);

      const { data: breakLogs } = await supabase
        .from("break_logs")
        .select("user_id, started_at, ended_at")
        .eq("company_id", companyId)
        .gte("started_at", shiftBoundary.toISOString())
        .not("ended_at", "is", null);

      const userBreaks: Record<string, number> = {};
      (breakLogs ?? []).forEach((b) => {
        const mins = (new Date(b.ended_at!).getTime() - new Date(b.started_at).getTime()) / 60000;
        userBreaks[b.user_id] = (userBreaks[b.user_id] ?? 0) + mins;
      });

      const overUsers = Object.entries(userBreaks)
        .filter(([_, mins]) => mins > allowance)
        .map(([userId, mins]) => ({ userId, totalMinutes: Math.round(mins) }));

      if (overUsers.length === 0) return [];

      // Resolve names with a company-scoped profiles read — the same path Live
      // Monitoring uses (admin + HR both have RLS access). Falls back to email,
      // then "Unknown".
      const { data: profiles } = await supabase
        .from("profiles")
        .select("user_id, full_name, email")
        .eq("company_id", companyId);

      const nameMap: Record<string, string> = {};
      (profiles ?? []).forEach((p) => { nameMap[p.user_id] = p.full_name || p.email || "Unknown"; });

      return overUsers.map((u) => ({
        ...u,
        name: nameMap[u.userId] ?? "Unknown",
        exceededBy: u.totalMinutes - allowance,
      }));
    },
  });

  // Also gate the counts (not just the queries): a disabled query keeps its
  // last cached data, so without this a just-toggled-off section would
  // linger in the bell until the next full reload.
  const leaveCount = requestAlertsOn ? pendingLeaves.length : 0;
  const regCount = requestAlertsOn ? pendingRegs.length : 0;
  const violatorCount = breakAlertsOn ? violators.length : 0;
  const total = leaveCount + regCount + violatorCount;

  const go = (path: string) => { setOpen(false); navigate(path); };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative h-9 w-9 text-sidebar-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent">
          <Bell className="h-4 w-4" />
          {total > 0 && (
            <span className="absolute -top-1 -right-1 h-5 w-5 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center">
              {total > 9 ? "9+" : total}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="p-3 border-b border-border">
          <p className="text-sm font-semibold">Notifications</p>
          <p className="text-xs text-muted-foreground">Items that need your attention</p>
        </div>

        <div className="max-h-[420px] overflow-y-auto overscroll-contain">
          {total === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <CheckCheck className="h-8 w-8 text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">You're all caught up</p>
            </div>
          ) : (
            <>
              {/* Leave requests */}
              {leaveCount > 0 && (
                <div>
                  <div className="flex items-center justify-between px-3 pt-3 pb-1">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Leave Requests</span>
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{leaveCount}</Badge>
                  </div>
                  {pendingLeaves.map((l) => (
                    <button
                      key={l.id}
                      onClick={() => go(leavesPath)}
                      className="w-full text-left p-3 hover:bg-accent border-b border-border last:border-0 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <CalendarDays className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                        <span className="text-sm font-medium truncate">{l.profiles?.full_name ?? "Unknown"}</span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 ml-5.5">
                        {l.leave_types?.name ?? "Leave"} · {l.start_date} – {l.end_date} · {l.total_days}d
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {/* Regularization requests */}
              {regCount > 0 && (
                <div>
                  <div className="flex items-center justify-between px-3 pt-3 pb-1">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Regularizations</span>
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{regCount}</Badge>
                  </div>
                  {pendingRegs.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => go(regPath)}
                      className="w-full text-left p-3 hover:bg-accent border-b border-border last:border-0 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <Wrench className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                        <span className="text-sm font-medium truncate">{r.profiles?.full_name ?? "Unknown"}</span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 ml-5.5">
                        Attendance correction · {r.shift_date}
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {/* Break alerts */}
              {violatorCount > 0 && (
                <div>
                  <div className="flex items-center justify-between px-3 pt-3 pb-1">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Break Alerts — Today</span>
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{violatorCount}</Badge>
                  </div>
                  {violators.map((v) => (
                    <div key={v.userId} className="w-full text-left p-3 border-b border-border last:border-0">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Coffee className="h-3.5 w-3.5 text-[hsl(var(--warning))]" />
                          <span className="text-sm font-medium">{v.name}</span>
                        </div>
                        <Badge variant="secondary" className="bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] text-[10px] px-1.5 py-0">
                          +{v.exceededBy}m over
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
