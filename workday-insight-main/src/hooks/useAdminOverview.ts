import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

interface AgentReleaseRow {
  latest_version: string | null;
  release_notes: string | null;
  released_at: string | null;
}

/**
 * Admin-overview signals that aren't already covered by useMonitoring (team
 * status) or useHrInbox (pending requests): agent-version drift, today's
 * flagged (suspected fake-activity) sessions, today's team productivity, and
 * the latest published agent release + changelog. Company-scoped via RLS;
 * polls every 60s.
 */
export function useAdminOverview() {
  const { companyId } = useAuth();
  return useQuery({
    queryKey: ["admin_overview", companyId],
    enabled: !!companyId,
    refetchInterval: 60_000,
    queryFn: async () => {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const todayStartISO = todayStart.toISOString();

      // agent_release isn't in the generated Supabase types; cast the table name.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const releaseQuery = supabase.from("agent_release" as any)
        .select("latest_version, release_notes, released_at")
        .eq("id", 1)
        .maybeSingle();

      const [hbRes, releaseRes, flaggedRes, profilesRes] = await Promise.all([
        supabase.from("agent_heartbeats").select("user_id, agent_version, last_seen_at").eq("company_id", companyId),
        releaseQuery,
        supabase
          .from("attendance_records")
          .select("id, user_id")
          .eq("company_id", companyId)
          .eq("injected_input_suspected", true)
          .gte("punch_in", todayStartISO),
        supabase.from("profiles").select("user_id, full_name, email").eq("company_id", companyId),
      ]);

      // Kept in a separate Promise.all — combining these into the tuple above
      // pushes Supabase's query-builder generics past TS's instantiation
      // depth limit ("Type instantiation is excessively deep").
      // min_supported_agent_version predates the last `supabase gen types` run,
      // same as agent_release above — cast past the stale column list.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const [companyRes, attendanceTodayRes] = await Promise.all([
        supabase.from("companies" as any).select("min_supported_agent_version").eq("id", companyId).single(),
        supabase
          .from("attendance_records")
          .select("total_hours, effective_hours")
          .eq("company_id", companyId)
          .gte("punch_in", todayStartISO),
      ]);

      // Only count heartbeats that still belong to a current employee. Deleting
      // an employee removes their profile but not their heartbeat row, so without
      // this filter orphaned agents inflate the "outdated" count.
      const profiles = profilesRes.data ?? [];
      const validUserIds = new Set(profiles.map((p) => p.user_id));
      const profileMap = new Map(profiles.map((p) => [p.user_id, p]));
      const nameFor = (userId: string) => {
        const p = profileMap.get(userId);
        return p?.full_name || p?.email || "Unknown";
      };
      const heartbeats = (hbRes.data ?? []).filter((h) => validUserIds.has(h.user_id));
      const release = (releaseRes.data ?? null) as AgentReleaseRow | null;
      const latestVersion = release?.latest_version ?? null;

      const outdatedHeartbeats = latestVersion
        ? heartbeats.filter((h) => h.agent_version && h.agent_version !== latestVersion)
        : [];
      const outdatedAgentDetails = outdatedHeartbeats.map((h) => ({
        name: nameFor(h.user_id),
        version: h.agent_version,
        last_seen_at: h.last_seen_at,
      }));

      // Group flagged sessions by user so the overview can deep-link straight
      // into that user's screenshots for today, not just the activity log.
      const flaggedByUser = new Map<string, string[]>();
      for (const r of flaggedRes.data ?? []) {
        const arr = flaggedByUser.get(r.user_id) ?? [];
        arr.push(r.id);
        flaggedByUser.set(r.user_id, arr);
      }
      const flaggedUsers = [...flaggedByUser.entries()].map(([userId, attendanceIds]) => ({
        userId,
        name: nameFor(userId),
        attendanceIds,
      }));

      // Today's productivity = effective (worked) hours / gross (punched) hours
      // across the whole team — same formula Reports uses, scoped to today.
      const todaysRecords = attendanceTodayRes.data ?? [];
      const totalGrossHours = todaysRecords.reduce((s, r) => s + Number(r.total_hours ?? 0), 0);
      const totalEffectiveHours = todaysRecords.reduce((s, r) => s + Number(r.effective_hours ?? r.total_hours ?? 0), 0);
      const productivityPercent = totalGrossHours > 0
        ? Math.round((totalEffectiveHours / totalGrossHours) * 100)
        : null;

      const company = companyRes.data as { min_supported_agent_version: string | null } | null;

      return {
        outdatedAgents: outdatedHeartbeats.length,
        outdatedAgentDetails,
        flaggedToday: flaggedUsers.length,
        flaggedUsers,
        latestVersion,
        releaseNotes: release?.release_notes ?? null,
        releasedAt: release?.released_at ?? null,
        minSupportedVersion: company?.min_supported_agent_version ?? null,
        productivityPercent,
      };
    },
  });
}
