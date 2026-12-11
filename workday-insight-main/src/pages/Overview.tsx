import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { format } from "date-fns";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Wifi, Pause, WifiOff, Clock, Users, ArrowRight, CalendarDays, Wrench,
  Cpu, AlertTriangle, CheckCircle2, TrendingUp, Building2, FileBarChart,
  Settings as SettingsIcon, ClipboardList, Image as ImageIcon,
} from "lucide-react";
import { AppLayout } from "@/components/layout/AppLayout";
import { useMonitoring } from "@/hooks/useMonitoring";
import { useHrInbox } from "@/hooks/useHrInbox";
import { useAdminOverview } from "@/hooks/useAdminOverview";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

/** Brand-tinted card shell — indigo border + soft indigo shadow in light mode
 * (plain border/no glow in dark, where the tint would just look muddy). */
const brandCard =
  "rounded-2xl border border-primary/30 bg-card shadow-sm shadow-indigo-100/70 dark:border-border dark:shadow-none";

/** Section header — gradient icon chip in light mode; dark mode keeps the
 * original bare primary-tinted icon, unchanged. */
function CardHeader({ icon: Icon, children }: { icon: typeof Cpu; children: ReactNode }) {
  return (
    <div className="mb-3 flex items-center gap-2.5 text-sm font-medium text-muted-foreground dark:gap-2">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm shadow-indigo-600/25 dark:hidden">
        <Icon className="h-4 w-4" />
      </span>
      <Icon className="hidden h-4 w-4 text-primary dark:block" />
      {children}
    </div>
  );
}

/** Quick-links button — purple chip + white icon in light mode; dark mode
 * keeps the original bare icon, unchanged. */
function QuickLink({ to, icon: Icon, children }: { to: string; icon: typeof Cpu; children: ReactNode }) {
  return (
    <Button asChild variant="ghost" size="sm">
      <Link to={to}>
        <span className="mr-1.5 flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-sm shadow-indigo-600/25 dark:hidden">
          <Icon className="h-3.5 w-3.5" />
        </span>
        <Icon className="mr-1.5 hidden h-4 w-4 dark:block" />
        {children}
      </Link>
    </Button>
  );
}

export default function AdminOverview() {
  const { profile, companyId } = useAuth();
  const queryClient = useQueryClient();
  const { statuses, summary, isLoading: monLoading } = useMonitoring();
  const { data: inbox } = useHrInbox();
  const { data: adm } = useAdminOverview();
  const firstName = profile?.full_name?.split(" ")[0] ?? "there";

  // Agent fleet — heartbeat-based (distinct from punch "Not In Yet").
  const agentOnline = statuses.filter((s) => s.agentConnected).length;
  const agentNever = statuses.filter((s) => !s.agentLastSeen).length;
  const agentOffline = Math.max(0, statuses.length - agentOnline - agentNever);
  const outdated = adm?.outdatedAgents ?? 0;
  const flagged = adm?.flaggedToday ?? 0;
  const productivity = adm?.productivityPercent ?? null;
  const isUpToDate = !!adm?.latestVersion && (adm?.minSupportedVersion?.trim() ?? "") === adm.latestVersion.trim();

  // Mirrors AgentUpdateManagement's "Apply stable" in Settings — bumping the
  // same companies.min_supported_agent_version column, just reachable without
  // leaving the overview.
  const applyStable = useMutation({
    mutationFn: async () => {
      if (!adm?.latestVersion || !companyId) return;
      const { error } = await supabase
        .from("companies")
        .update({ min_supported_agent_version: adm.latestVersion } as any)
        .eq("id", companyId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin_overview", companyId] });
      queryClient.invalidateQueries({ queryKey: ["company_min_agent_version"] });
      toast({ title: `Rolled out v${adm?.latestVersion} as minimum supported version` });
    },
    onError: (err: any) => toast({ title: "Apply failed", description: err.message, variant: "destructive" }),
  });

  const productivityTone =
    productivity == null
      ? "text-muted-foreground"
      : productivity >= 70
        ? "text-[hsl(var(--success))]"
        : productivity >= 40
          ? "text-[hsl(var(--warning))]"
          : "text-destructive";

  // Priority-ordered so the headline always leads with what matters most
  // right now: something wrong > nobody's in (a productivity % from earlier
  // sessions reads absurd next to In: 0) > how the day's going.
  const teamPulseMessage = (() => {
    if (flagged > 0) {
      return `🚩 ${flagged} employee${flagged > 1 ? "s" : ""} flagged today — worth a quick look.`;
    }
    if (summary.online === 0) {
      return "☕ All quiet — no one's punched in yet.";
    }
    if (productivity != null) {
      if (productivity >= 85) return `🔥 On fire — ${productivity}% productivity today.`;
      if (productivity >= 70) return `✅ Strong day — ${productivity}% productivity so far.`;
      if (productivity >= 50) return `📊 Steady day — ${productivity}% productivity so far.`;
      return `📉 Productivity's dipped to ${productivity}% today — might be worth a check-in.`;
    }
    return `👀 ${summary.online} team member${summary.online > 1 ? "s" : ""} in and active right now.`;
  })();

  const teamStats = [
    { label: "In", value: summary.online, tone: "text-[hsl(var(--success))]", icon: Wifi },
    { label: "On Break", value: summary.idle, tone: "text-[hsl(var(--warning))]", icon: Pause },
    { label: "Not In Yet", value: summary.offline, tone: "text-muted-foreground", icon: WifiOff },
    { label: "Late today", value: summary.late, tone: "text-destructive", icon: Clock },
    { label: "Total", value: summary.total, tone: "text-foreground", icon: Users },
    { label: "Productivity", value: `${productivity ?? 0}%`, tone: productivityTone, icon: TrendingUp },
  ];

  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              {greeting()}, {firstName} 👋
            </h1>
            <p className="text-muted-foreground text-sm mt-1">{teamPulseMessage}</p>
          </div>
          <Button
            asChild
            size="sm"
            className="w-full flex-shrink-0 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-md shadow-indigo-600/20 hover:from-indigo-700 hover:to-violet-700 dark:bg-none dark:shadow-none sm:w-auto"
          >
            <Link to="/monitoring">Open Live Monitor <ArrowRight className="ml-1.5 h-4 w-4" /></Link>
          </Button>
        </div>

        {/* Team status — one stat bar instead of six separate bordered boxes,
            so it reads as a single glance instead of a grid of look-alike
            cards. Numbers themselves carry the color (not just the icon), so
            anything that needs attention pops without reading labels. */}
        <div className={cn(brandCard, "px-4 py-4 sm:px-2")}>
          <div className="grid grid-cols-3 gap-y-5 sm:grid-cols-6 sm:gap-y-0">
            {teamStats.map((s, i) => (
              <div
                key={s.label}
                className={cn(
                  "flex flex-col items-center gap-1.5 px-2 text-center",
                  i > 0 && "sm:border-l sm:border-border"
                )}
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <s.icon className={cn("h-3.5 w-3.5", s.tone)} /> {s.label}
                </div>
                {monLoading ? (
                  <Skeleton className="h-8 w-12" />
                ) : (
                  <p className={cn("text-2xl font-bold tabular-nums", s.tone)}>{s.value}</p>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Action + health row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Agent — fleet health + rollout in one place */}
          <section className={cn(brandCard, "flex flex-col p-5")}>
            <CardHeader icon={Cpu}>Agent</CardHeader>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div><p className="text-2xl font-bold tabular-nums text-[hsl(var(--success))]">{agentOnline}</p><p className="text-xs text-muted-foreground">Online</p></div>
              <div><p className="text-2xl font-bold tabular-nums text-destructive">{agentOffline}</p><p className="text-xs text-muted-foreground">Offline</p></div>
              <div><p className="text-2xl font-bold tabular-nums text-muted-foreground">{agentNever}</p><p className="text-xs text-muted-foreground">Never</p></div>
            </div>
            <div className="mt-3 flex-1">
              {adm?.latestVersion ? (
                <div className="space-y-2">
                  {/* Driven by actual per-agent heartbeat versions (outdated),
                      not by whether the company has bumped min_supported —
                      those are two different questions: "is anyone actually
                      behind right now" vs. "has the rollout been applied". */}
                  {outdated > 0 ? (
                    <p className="flex items-center gap-1.5 text-xs text-[hsl(var(--warning))]">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {outdated} agent{outdated > 1 ? "s" : ""} on an older version
                    </p>
                  ) : (
                    <p className="flex items-center gap-1.5 text-xs text-[hsl(var(--success))]">
                      <CheckCircle2 className="h-3.5 w-3.5" /> All agents on v{adm.latestVersion}
                    </p>
                  )}
                  {!isUpToDate && (
                    <Button size="sm" onClick={() => applyStable.mutate()} disabled={applyStable.isPending}>
                      {applyStable.isPending ? "Applying…" : "Apply stable"}
                    </Button>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No agent release published yet.</p>
              )}
            </div>
            <div className="mt-4 flex justify-end">
              <Button asChild size="sm" variant="outline"><Link to="/agents">Manage agents</Link></Button>
            </div>
          </section>

          {/* Flagged activity */}
          <section className={cn(brandCard, "flex flex-col p-5")}>
            <CardHeader icon={AlertTriangle}>Flagged today</CardHeader>
            <div className="flex-1 space-y-2">
              <div>
                <p className={cn("text-3xl font-bold tabular-nums", flagged > 0 && "text-destructive")}>{flagged}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {flagged === 1 ? "employee" : "employees"} with suspected fake activity
                </p>
              </div>
              {flagged > 0 && (
                <div className="max-h-20 overflow-y-auto space-y-1 pr-1">
                  {(adm?.flaggedUsers ?? []).map((u) => (
                    <Link
                      key={u.userId}
                      to={`/screenshots?ids=${u.attendanceIds.join(",")}&employee=${encodeURIComponent(u.name)}&date=${format(new Date(), "yyyy-MM-dd")}&user_id=${u.userId}`}
                      className="block truncate rounded-md bg-muted/50 px-2 py-1 text-xs font-medium hover:bg-accent transition-colors"
                      title="View this employee's screenshots for today"
                    >
                      {u.name}
                    </Link>
                  ))}
                </div>
              )}
            </div>
            <div className="mt-4 flex justify-end">
              <Button asChild size="sm" variant="outline"><Link to="/activity">View activity</Link></Button>
            </div>
          </section>

          {/* Pending requests */}
          <section className={cn(brandCard, "flex flex-col p-5")}>
            <CardHeader icon={ClipboardList}>Pending requests</CardHeader>
            <div className="flex-1 space-y-2">
              <Link to="/requests" className="flex items-center justify-between rounded-lg border px-3 py-2 transition-colors hover:bg-accent">
                <span className="flex items-center gap-2 text-sm"><CalendarDays className="h-4 w-4 text-muted-foreground" /> Leave</span>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary tabular-nums">{inbox?.pendingLeaveCount ?? 0}</span>
              </Link>
              <Link to="/requests?tab=regularizations" className="flex items-center justify-between rounded-lg border px-3 py-2 transition-colors hover:bg-accent">
                <span className="flex items-center gap-2 text-sm"><Wrench className="h-4 w-4 text-muted-foreground" /> Regularization</span>
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary tabular-nums">{inbox?.pendingRegCount ?? 0}</span>
              </Link>
            </div>
            <div className="mt-4 flex justify-end">
              <Button asChild size="sm" variant="outline"><Link to="/requests">Review</Link></Button>
            </div>
          </section>
        </div>

        {/* Quick links — replaces the old static Organisation card, which was
            reference info the admin already knows, not a "what's happening
            now" signal. */}
        <div className={cn(brandCard, "flex flex-wrap items-center gap-1 px-3 py-2")}>
          <QuickLink to="/screenshots" icon={ImageIcon}>Screenshots</QuickLink>
          <QuickLink to="/organization" icon={Building2}>Organization</QuickLink>
          <QuickLink to="/reports" icon={FileBarChart}>Reports</QuickLink>
          <QuickLink to="/settings" icon={SettingsIcon}>Settings</QuickLink>
        </div>
      </div>
    </AppLayout>
  );
}
