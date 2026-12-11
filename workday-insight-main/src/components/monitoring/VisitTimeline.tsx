import { X, MapPin } from "lucide-react";
import { format } from "date-fns";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isGhostRecheckin } from "@/lib/shiftUtils";

interface Props {
  userId: string;
  fullName: string;
  initialDate?: string;
  shiftStartHour?: number;
  shiftEndHour?: number;
  /**
   * Hide "Screenshot Captured" events. Used by the employee-facing timeline —
   * employees must not learn that screenshots are taken. Excluded at the query
   * level so the rows never reach the browser (RLS also enforces this server-side
   * for employees; admins/HR keep the full timeline).
   */
  hideScreenshots?: boolean;
  onClose: () => void;
}

/** activity_logs.details is jsonb; the timeline only reads `location`. */
type ActivityDetails = { location?: string | null } | null;

interface ActivityEntry {
  id: string;
  action: string;
  created_at: string;
  details: ActivityDetails;
}

const actionConfig: Record<string, { label: string; dotColor: string }> = {
  punch_in: { label: "CHECKED IN", dotColor: "bg-muted-foreground" },
  punch_out: { label: "CHECKED OUT", dotColor: "bg-destructive" },
  screenshot: { label: "Screenshot Captured", dotColor: "bg-[hsl(var(--success))]" },
  idle_start: { label: "Went Idle", dotColor: "bg-[hsl(var(--warning))]" },
  idle_end: { label: "Resumed Work", dotColor: "bg-[hsl(var(--success))]" },
  log_break: { label: "Break Logged", dotColor: "bg-[hsl(var(--warning))]" },
};

interface BreakEntry {
  id: string;
  started_at: string;
  ended_at: string | null;
  custom_reason: string | null;
}

export function VisitTimeline({ userId, fullName, initialDate, shiftStartHour, shiftEndHour, hideScreenshots, onClose }: Props) {
  const [activities, setActivities] = useState<ActivityEntry[]>([]);
  const [breaks, setBreaks] = useState<BreakEntry[]>([]);
  const [selectedDate, setSelectedDate] = useState(() => initialDate || format(new Date(), "yyyy-MM-dd"));
  const [loading, setLoading] = useState(true);

  // Reset date when a different row is clicked
  useEffect(() => {
    if (initialDate) setSelectedDate(initialDate);
  }, [initialDate, userId]);

  useEffect(() => {
    const fetchActivities = async () => {
      setLoading(true);

      // Window the query around the *shift* that owns selectedDate, not the
      // calendar day. A night shift (start > end) runs past midnight into the
      // next calendar date, so a flat 00:00–23:59 filter drops the post-
      // midnight half and pulls in the previous night's tail. Build the
      // window from the shift hours with generous early-grace / overtime
      // padding (safe — shifts are hours apart). Parse the date as local
      // (split) so new Date("yyyy-mm-dd") isn't interpreted as UTC midnight.
      const [yy, mm, dd] = selectedDate.split("-").map(Number);
      const startH = shiftStartHour ?? 0;
      const endH = shiftEndHour ?? 23;
      const wraps = startH > endH;

      const rangeStart = new Date(yy, mm - 1, dd, startH, 0, 0, 0);
      rangeStart.setHours(rangeStart.getHours() - 3);

      const rangeEnd = new Date(yy, mm - 1, dd + (wraps ? 1 : 0), endH, 59, 59, 999);
      rangeEnd.setHours(rangeEnd.getHours() + 4);

      let activityQuery = supabase
        .from("activity_logs")
        .select("*")
        .eq("user_id", userId)
        .gte("created_at", rangeStart.toISOString())
        .lt("created_at", rangeEnd.toISOString())
        .order("created_at", { ascending: true });
      // Never even fetch screenshot rows for the employee-facing timeline.
      if (hideScreenshots) activityQuery = activityQuery.neq("action", "screenshot");

      const [activityRes, breakRes] = await Promise.all([
        activityQuery,
        supabase
          .from("break_logs")
          .select("id, started_at, ended_at, custom_reason")
          .eq("user_id", userId)
          .gte("started_at", rangeStart.toISOString())
          .lt("started_at", rangeEnd.toISOString())
          .order("started_at", { ascending: true }),
      ]);

      setActivities(activityRes.data ?? []);
      setBreaks(breakRes.data ?? []);
      setLoading(false);
    };

    fetchActivities();
  }, [userId, selectedDate, shiftStartHour, shiftEndHour, hideScreenshots]);

  return (
    <div className="bg-card rounded-xl shadow-lg border border-border/50 overflow-hidden flex flex-col max-h-[calc(100vh-200px)]">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border/50">
        <h3 className="text-base font-semibold">Activity Timeline</h3>
        <button onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors">
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Date picker */}
      <div className="px-4 py-3 border-b border-border/50">
        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-background"
        />
      </div>

      {/* Timeline */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-0">
        {loading && (
          <div className="flex justify-center py-8">
            <div className="h-6 w-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        )}

        {!loading && activities.length === 0 && breaks.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-8">
            No activity found for this date
          </p>
        )}

        {!loading && (() => {
          // Merge activities + breaks into a single sorted timeline
          type TimelineItem = { id: string; time: string; sortKey: number } & (
            | { type: "activity"; action: string; details: ActivityDetails }
            | { type: "break"; startedAt: string; endedAt: string | null; reason: string | null; durationMin: number | null }
            | { type: "offline"; durationMin: number }
          );

          const items: TimelineItem[] = [];

          // Drop ghost re-check-in sessions: a punch_in landing right after a
          // punch_out (see isGhostRecheckin) is a duplicate artifact, not a
          // real new session. Suppress it and its matching punch_out too, so
          // the timeline never shows a dangling "CHECKED IN" with nothing
          // legitimate following it. Mirrors the same rule the aggregated
          // Activity Logs row applies (ActivityLogs.tsx) so this drill-down
          // agrees with the table.
          const ghostIds = new Set<string>();
          {
            let lastRealPunchOut: string | null = null;
            let suppressing = false;
            [...activities]
              .filter((a) => a.action === "punch_in" || a.action === "punch_out")
              .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
              .forEach((a) => {
                if (a.action === "punch_in") {
                  suppressing = isGhostRecheckin(lastRealPunchOut, a.created_at);
                  if (suppressing) ghostIds.add(a.id);
                } else {
                  if (suppressing) ghostIds.add(a.id);
                  else lastRealPunchOut = a.created_at;
                }
              });
          }

          activities
            .filter((a) => !["idle_start", "idle_end", "log_break"].includes(a.action))
            .filter((a) => !ghostIds.has(a.id))
            .forEach((a) => {
              items.push({
                id: a.id,
                time: format(new Date(a.created_at), "h:mm a"),
                sortKey: new Date(a.created_at).getTime(),
                type: "activity",
                action: a.action,
                details: typeof a.details === "object" ? a.details : null,
              });
            });

          breaks.forEach((b) => {
            const mins = b.ended_at
              ? Math.round((new Date(b.ended_at).getTime() - new Date(b.started_at).getTime()) / 60000)
              : null;
            items.push({
              id: `break-${b.id}`,
              time: format(new Date(b.started_at), "h:mm a"),
              sortKey: new Date(b.started_at).getTime(),
              type: "break",
              startedAt: format(new Date(b.started_at), "h:mm a"),
              endedAt: b.ended_at ? format(new Date(b.ended_at), "h:mm a") : null,
              reason: b.custom_reason,
              durationMin: mins,
            });
          });

          items.sort((a, b) => a.sortKey - b.sortKey);

          // Insert "Offline" markers for the gap between a check-out and the
          // next check-in — the PC was shut down / off mid-shift. Makes the
          // gap read as offline rather than an unexplained void or a break.
          const withGaps: TimelineItem[] = [];
          items.forEach((it, i) => {
            withGaps.push(it);
            const next = items[i + 1];
            if (
              it.type === "activity" && it.action === "punch_out" &&
              next && next.type === "activity" && next.action === "punch_in"
            ) {
              const mins = Math.round((next.sortKey - it.sortKey) / 60000);
              if (mins >= 1) {
                withGaps.push({
                  id: `offline-${it.id}`,
                  time: it.time,
                  sortKey: it.sortKey + 1,
                  type: "offline",
                  durationMin: mins,
                });
              }
            }
          });

          return withGaps.map((item, index) => {
            if (item.type === "activity") {
              const config = actionConfig[item.action] ?? {
                label: item.action,
                dotColor: "bg-muted-foreground",
              };
              return (
                <div key={item.id} className="flex gap-3 relative">
                  <div className="flex flex-col items-center">
                    <div className={`h-3 w-3 rounded-full mt-1.5 flex-shrink-0 ${config.dotColor}`} />
                    {index < withGaps.length - 1 && (
                      <div className="w-px flex-1 bg-border min-h-[32px]" />
                    )}
                  </div>
                  <div className="pb-4 flex-1 min-w-0">
                    <p className="text-sm font-medium">
                      {item.time} - {config.label}
                    </p>
                    {item.details?.location && (
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                        <MapPin className="h-3 w-3" />
                        Location: {item.details.location}
                      </p>
                    )}
                  </div>
                </div>
              );
            } else if (item.type === "offline") {
              const oh = Math.floor(item.durationMin / 60);
              const om = item.durationMin % 60;
              const olabel = oh > 0 ? `${oh}h ${om}m` : `${om}m`;
              return (
                <div key={item.id} className="flex gap-3 relative">
                  <div className="flex flex-col items-center">
                    <div className="h-3 w-3 rounded-full mt-1.5 flex-shrink-0 bg-muted-foreground/40" />
                    {index < withGaps.length - 1 && (
                      <div className="w-px flex-1 bg-border min-h-[32px]" />
                    )}
                  </div>
                  <div className="pb-4 flex-1 min-w-0">
                    <p className="text-sm font-medium text-muted-foreground">
                      Offline — {olabel}
                      <span className="text-xs"> (PC off / shut down)</span>
                    </p>
                  </div>
                </div>
              );
            } else {
              return (
                <div key={item.id} className="flex gap-3 relative">
                  <div className="flex flex-col items-center">
                    <div className="h-3 w-3 rounded-full mt-1.5 flex-shrink-0 bg-[hsl(var(--warning))]" />
                    {index < withGaps.length - 1 && (
                      <div className="w-px flex-1 bg-border min-h-[32px]" />
                    )}
                  </div>
                  <div className="pb-4 flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-medium text-[hsl(var(--warning))]">
                        {item.startedAt} → {item.endedAt ?? "—"}
                      </p>
                      <span className="text-xs font-semibold text-[hsl(var(--warning))]">
                        {item.durationMin != null ? `${item.durationMin} min` : "Active"}
                      </span>
                    </div>
                    {item.reason && (
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {item.reason}
                      </p>
                    )}
                  </div>
                </div>
              );
            }
          });
        })()}
      </div>

      {/* Footer */}
      <div className="px-4 py-3 border-t border-border/50">
        <p className="text-xs text-muted-foreground text-center">
          Showing activity for <span className="font-medium text-foreground">{fullName}</span>
        </p>
      </div>
    </div>
  );
}
