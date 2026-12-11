import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { format } from "date-fns";
import {
  Building2, Users, CreditCard, DollarSign, Cpu, AlertTriangle, ArrowRight,
  Clock, XCircle, PauseCircle, Flag, Package, PlusCircle,
} from "lucide-react";
import { superadminApi } from "@/lib/superadminApi";
import { SuperadminLayout } from "@/components/layout/SuperadminLayout";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { calculateAmount, formatCurrency, type SubscriptionPlan } from "@/lib/pricing";
import { cn } from "@/lib/utils";

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

const statusColors: Record<string, string> = {
  active: "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20",
  trial: "bg-primary/10 text-primary border-primary/20",
  pending_payment: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
  suspended: "bg-destructive/10 text-destructive border-destructive/20",
  cancelled: "bg-muted text-muted-foreground border-border",
};

const EXPIRING_SOON_MS = 7 * 24 * 60 * 60 * 1000;

export default function SuperadminOverview() {
  const firstName = "Super Admin";

  // Companies + subscriptions + employee profiles — same call Companies.tsx
  // already makes; cheap enough to derive every business-snapshot number
  // client-side instead of adding another backend action for it.
  const { data: companiesData, isLoading: companiesLoading } = useQuery({
    queryKey: ["superadmin_companies_overview"],
    queryFn: () => superadminApi.listCompanies(),
  });

  // Fleet health + open issues — needs a cross-tenant aggregation the
  // frontend can't cheaply do without shipping every heartbeat/issue row,
  // so this comes from a dedicated backend action.
  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ["superadmin_overview_stats"],
    queryFn: () => superadminApi.getOverviewStats(),
    refetchInterval: 60_000,
  });

  // The live release itself — same action the Agent Release page uses to
  // pre-fill its form, so this card can never disagree with what's actually
  // published even if get_overview_stats hasn't rolled out yet.
  const { data: releaseRes, isLoading: releaseLoading } = useQuery({
    queryKey: ["superadmin_release_overview"],
    queryFn: () => superadminApi.getRelease(),
  });
  const release = releaseRes?.data;

  // Detail rows for the "Reported issues" card — same call the sidebar bell
  // uses, so the two never disagree. The counts/bar above still come from
  // get_overview_stats (exact totals); this is just the top few for a glance.
  const { data: recentOpenIssues = [] } = useQuery({
    queryKey: ["superadmin_overview_open_issues"],
    queryFn: async () => {
      const res = await superadminApi.listIssueReports({ status: "open", pageSize: 5 });
      return res?.reports ?? [];
    },
    refetchInterval: 60_000,
  });

  const companies = companiesData?.companies ?? [];
  const subs = companiesData?.subscriptions ?? [];
  const profiles = companiesData?.profiles ?? [];
  const subMap = new Map(subs.map((s: any) => [s.company_id, s]));

  const enriched = companies.map((c: any) => {
    const sub = subMap.get(c.id) as any;
    const companyProfiles = profiles.filter((p: any) => p.company_id === c.id);
    const activeEmployees = companyProfiles.filter((p: any) => p.status === "active").length;
    const plan = (sub?.plan ?? "monthly") as SubscriptionPlan;
    return { ...c, subscription: sub, activeEmployees, plan, amount: calculateAmount(activeEmployees, plan, sub?.status) };
  });

  const configured = enriched.filter((c) => !!c.subscription);
  const pendingSetupCount = enriched.length - configured.length;
  const activeSubs = configured.filter((c) => c.subscription.status === "active").length;
  const pendingPayment = configured.filter((c) => c.subscription.status === "pending_payment").length;
  const suspended = configured.filter((c) => c.subscription.status === "suspended").length;
  const totalEmployees = configured.reduce((s, c) => s + c.activeEmployees, 0);
  const mrr = configured.reduce((s, c) => s + c.amount, 0);

  const expiringSoon = configured.filter((c) => {
    if (c.subscription.status !== "active" && c.subscription.status !== "trial") return false;
    const end = new Date(c.subscription.current_period_end).getTime();
    return end >= Date.now() && end <= Date.now() + EXPIRING_SOON_MS;
  }).length;

  const recentCompanies = companies.slice(0, 5);

  const snapshotStats = [
    { label: "Companies", value: enriched.length, icon: Building2, color: "text-primary" },
    { label: "Active Subscriptions", value: activeSubs, icon: CreditCard, color: "text-[hsl(var(--success))]" },
    { label: "Total Employees", value: totalEmployees, icon: Users, color: "text-[hsl(var(--warning))]" },
    { label: "MRR Projection", value: formatCurrency(mrr), icon: DollarSign, color: "text-primary" },
  ];

  const needsAttention = [
    { to: "/superadmin/companies", icon: Clock, label: "Trials ending ≤ 7 days", value: expiringSoon },
    { to: "/superadmin/companies", icon: PauseCircle, label: "Pending payment", value: pendingPayment },
    { to: "/superadmin/companies", icon: XCircle, label: "Suspended", value: suspended },
    { to: "/superadmin/companies", icon: PlusCircle, label: "Pending setup", value: pendingSetupCount },
  ];

  return (
    <SuperadminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              {greeting()}, {firstName}
            </h1>
            <p className="text-muted-foreground mt-1">All tenants and system health at a glance.</p>
          </div>
          <Button asChild variant="outline" size="sm" className="w-full flex-shrink-0 sm:w-auto">
            <Link to="/superadmin/companies">Open Companies <ArrowRight className="ml-1.5 h-4 w-4" /></Link>
          </Button>
        </div>

        {/* Business snapshot */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {snapshotStats.map((s) => (
            <div key={s.label} className="rounded-2xl border bg-card p-4">
              <div className="flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground">
                <s.icon className={cn("h-4 w-4", s.color)} /> {s.label}
              </div>
              {companiesLoading ? (
                <Skeleton className="mt-2 h-8 w-16 mx-auto" />
              ) : (
                <p className="mt-1 text-2xl font-bold tabular-nums text-center">{s.value}</p>
              )}
            </div>
          ))}
        </div>

        {/* Action + release row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Needs attention */}
          <section className="flex flex-col rounded-2xl border bg-card p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <AlertTriangle className="h-4 w-4 text-primary" /> Needs attention
            </div>
            <div className="flex-1 space-y-2">
              {needsAttention.map((item) => (
                <Link
                  key={item.label}
                  to={item.to}
                  className="flex items-center justify-between rounded-lg border px-3 py-2 transition-colors hover:bg-accent"
                >
                  <span className="flex items-center gap-2 text-sm">
                    <item.icon className="h-4 w-4 text-muted-foreground" /> {item.label}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
                      item.value > 0 ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary"
                    )}
                  >
                    {item.value}
                  </span>
                </Link>
              ))}
            </div>
            <div className="mt-4 flex justify-end">
              <Button asChild size="sm"><Link to="/superadmin/companies">Manage companies</Link></Button>
            </div>
          </section>

          {/* Latest agent release */}
          <section className="lg:col-span-2 rounded-2xl border bg-card p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <Package className="h-4 w-4 text-primary" /> Latest agent release
              </div>
              {release?.latest_version && (
                <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">v{release.latest_version}</span>
              )}
            </div>
            {releaseLoading ? (
              <Skeleton className="h-5 w-64" />
            ) : release?.latest_version ? (
              <>
                <p className="text-xs text-muted-foreground">
                  Published {release.released_at ? format(new Date(release.released_at), "dd MMM yyyy") : "—"}
                  {stats?.fleet && (
                    <>
                      {" · "}
                      {stats.fleet.outdated > 0
                        ? `${stats.fleet.outdated} of ${stats.fleet.total} connected agents not yet updated`
                        : `all ${stats.fleet.total} connected agents up to date`}
                    </>
                  )}
                </p>
                {release.release_notes && (
                  <pre className="mt-3 max-h-20 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/50 p-3 font-sans text-xs text-muted-foreground">
                    {release.release_notes}
                  </pre>
                )}
                <div className="mt-4 flex flex-col items-start gap-2">
                  <Button asChild size="sm"><Link to="/superadmin/agent-release"><PlusCircle className="mr-1.5 h-4 w-4" /> Publish new release</Link></Button>
                  <Button asChild size="sm" variant="outline"><Link to="/superadmin/agent-release">View history</Link></Button>
                </div>
              </>
            ) : (
              <>
                <p className="py-2 text-sm text-muted-foreground">No agent release published yet.</p>
                <Button asChild size="sm"><Link to="/superadmin/agent-release"><PlusCircle className="mr-1.5 h-4 w-4" /> Publish a release</Link></Button>
              </>
            )}
          </section>
        </div>

        {/* Health + recent companies row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Agent fleet */}
          <section className="flex flex-col rounded-2xl border bg-card p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Cpu className="h-4 w-4 text-primary" /> Agent fleet (all tenants)
            </div>
            {statsLoading ? (
              <Skeleton className="h-24 w-full flex-1" />
            ) : (
              <div className="flex-1 space-y-3">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div><p className="text-2xl font-bold tabular-nums text-[hsl(var(--success))]">{stats?.fleet?.online ?? 0}</p><p className="text-xs text-muted-foreground">Online</p></div>
                  <div><p className="text-2xl font-bold tabular-nums text-destructive">{stats?.fleet?.offline ?? 0}</p><p className="text-xs text-muted-foreground">Offline</p></div>
                  <div><p className="text-2xl font-bold tabular-nums">{stats?.fleet?.total ?? 0}</p><p className="text-xs text-muted-foreground">Total</p></div>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-destructive/20">
                  <div
                    className="h-full bg-[hsl(var(--success))]"
                    style={{ width: `${(stats?.fleet?.total ?? 0) > 0 ? Math.round(((stats?.fleet?.online ?? 0) / stats.fleet.total) * 100) : 0}%` }}
                  />
                </div>
                {(stats?.fleet?.outdated ?? 0) > 0 && (
                  <div className="space-y-1.5">
                    <p className="flex items-center gap-1.5 text-xs text-[hsl(var(--warning))]">
                      <AlertTriangle className="h-3.5 w-3.5" /> {stats?.fleet.outdated} agent{stats?.fleet.outdated === 1 ? "" : "s"} on an older version
                    </p>
                    <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                      {(stats?.outdatedAgentDetails ?? []).map((a: any, idx: number) => (
                        <div key={idx} className="flex items-center justify-between gap-2 rounded-md bg-muted/50 px-2 py-1">
                          <span className="truncate text-xs font-medium">{a.name}</span>
                          <span className="truncate text-xs text-muted-foreground">{a.company}</span>
                          <Badge variant="outline" className="shrink-0 text-[10px] px-1.5 py-0">v{a.version}</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="mt-4 flex justify-end">
              <Button asChild size="sm" variant="outline"><Link to="/superadmin/employees">View employees</Link></Button>
            </div>
          </section>

          {/* Support queue */}
          <section className="flex flex-col rounded-2xl border bg-card p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Flag className="h-4 w-4 text-primary" /> Reported issues
            </div>
            {statsLoading ? (
              <Skeleton className="h-24 w-full flex-1" />
            ) : (
              <div className="flex-1 space-y-3">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div><p className={cn("text-2xl font-bold tabular-nums", (stats?.openIssues ?? 0) > 0 && "text-destructive")}>{stats?.openIssues ?? 0}</p><p className="text-xs text-muted-foreground">Open</p></div>
                  <div><p className="text-2xl font-bold tabular-nums text-[hsl(var(--warning))]">{stats?.inProgressIssues ?? 0}</p><p className="text-xs text-muted-foreground">In progress</p></div>
                  <div><p className="text-2xl font-bold tabular-nums text-[hsl(var(--success))]">{stats?.resolvedIssues ?? 0}</p><p className="text-xs text-muted-foreground">Resolved</p></div>
                </div>
                {(() => {
                  const total = (stats?.openIssues ?? 0) + (stats?.inProgressIssues ?? 0) + (stats?.resolvedIssues ?? 0);
                  if (total === 0) return null;
                  return (
                    <div className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full bg-destructive" style={{ width: `${(stats.openIssues / total) * 100}%` }} />
                      <div className="h-full bg-[hsl(var(--warning))]" style={{ width: `${(stats.inProgressIssues / total) * 100}%` }} />
                      <div className="h-full bg-[hsl(var(--success))]" style={{ width: `${(stats.resolvedIssues / total) * 100}%` }} />
                    </div>
                  );
                })()}
                {recentOpenIssues.length > 0 && (
                  <div className="max-h-28 overflow-y-auto space-y-1 pr-1">
                    {recentOpenIssues.map((i: any) => (
                      <Link
                        key={i.id}
                        to="/superadmin/issues"
                        className="block rounded-md bg-muted/50 px-2 py-1 hover:bg-accent transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-medium">{i.reporter_name}</span>
                          <span className="truncate text-xs text-muted-foreground">{i.company_name}</span>
                        </div>
                        <p className="truncate text-xs text-muted-foreground">{i.message}</p>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="mt-4 flex justify-end">
              <Button asChild size="sm" variant="outline"><Link to="/superadmin/issues">Review issues</Link></Button>
            </div>
          </section>

          {/* Recent companies */}
          <section className="flex flex-col rounded-2xl border bg-card p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Building2 className="h-4 w-4 text-primary" /> Recently added
            </div>
            <div className="flex-1 space-y-2">
              {companiesLoading ? (
                <Skeleton className="h-24 w-full" />
              ) : recentCompanies.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4">No companies yet.</p>
              ) : (
                recentCompanies.map((c: any) => {
                  const sub = subMap.get(c.id) as any;
                  return (
                    <div key={c.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{c.name}</p>
                        <p className="text-xs text-muted-foreground">Since {format(new Date(c.created_at), "dd MMM yyyy")}</p>
                      </div>
                      <Badge variant="outline" className={cn("shrink-0", statusColors[sub?.status ?? ""] ?? "")}>
                        {sub ? sub.status : "no sub"}
                      </Badge>
                    </div>
                  );
                })
              )}
            </div>
            <div className="mt-4 flex justify-end">
              <Button asChild size="sm" variant="outline"><Link to="/superadmin/companies">View all</Link></Button>
            </div>
          </section>
        </div>
      </div>
    </SuperadminLayout>
  );
}
