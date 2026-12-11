import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { callAdminApi } from "@/lib/adminApi";
import { AppLayout } from "@/components/layout/AppLayout";
import { useAuth } from "@/hooks/useAuth";
import { Navigate } from "react-router-dom";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "@/hooks/use-toast";
import { Cpu, Download, Wifi, WifiOff, Clock, HardDrive, Copy, Users, AlertTriangle, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { formatDistanceToNow, format } from "date-fns";
import { useMemo, useState, useEffect } from "react";
import { EmployeeCombobox } from "@/components/EmployeeCombobox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

// Sentinel values for the version Select. Real version strings can never
// equal these — Supabase rows store dotted semver or NULL.
const VERSION_ALL = "__all__";
const VERSION_NONE = "__none__";
const PAGE_SIZE = 25;

const AgentManagement = () => {
  const { role, companyId } = useAuth();
  const [downloading, setDownloading] = useState(false);
  // Plain in-memory filters — same simple pattern as the Live Monitoring /
  // Activity Logs / Reports pages, no URL persistence.
  const [filterEmployee, setFilterEmployee] = useState("all");
  const [versionFilter, setVersionFilter] = useState(VERSION_ALL);
  const [page, setPage] = useState(1);

  // Reset to page 1 whenever a filter narrows/widens the result set.
  useEffect(() => {
    setPage(1);
  }, [filterEmployee, versionFilter]);

  if (role !== "admin") return <Navigate to="/monitoring" replace />;

  const { data: employees } = useQuery({
    queryKey: ["employees_non_admin", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data: profiles, error } = await supabase.from("profiles").select("*").eq("company_id", companyId).order("full_name");
      if (error) throw error;
      const { data: roles } = await supabase.from("user_roles").select("user_id, role");
      const adminIds = new Set((roles ?? []).filter((r) => r.role === "admin").map((r) => r.user_id));
      return (profiles ?? []).filter((p) => !adminIds.has(p.user_id));
    },
  });

  const { data: heartbeats } = useQuery({
    queryKey: ["agent_heartbeats", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_heartbeats").select("*").eq("company_id", companyId);
      if (error) throw error;
      return data;
    },
    refetchInterval: 15000,
  });

  const { data: departments } = useQuery({
    queryKey: ["departments", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("departments").select("*").eq("company_id", companyId);
      if (error) throw error;
      return data;
    },
  });

  // The version the company admin has actually applied via Settings ->
  // Agent Updates ("Apply stable" + Save). Force update only ever makes
  // sense relative to THIS value (it's what the agent's own update check
  // targets) — null means the admin hasn't applied one yet, in which case
  // no row should offer the button at all. `as any` because this column
  // postdates the last `supabase gen types` run (same cast used by
  // SettingsForm.tsx and useAdminOverview.ts for the same column).
  const { data: companySettings } = useQuery({
    queryKey: ["company_min_agent_version", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies" as any)
        .select("min_supported_agent_version")
        .eq("id", companyId)
        .single();
      if (error) throw error;
      return data as unknown as { min_supported_agent_version: string | null };
    },
  });
  const minSupportedVersion = companySettings?.min_supported_agent_version || null;

  const handleDownloadConfig = async () => {
    setDownloading(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("Not authenticated");

      const projectId = import.meta.env.VITE_SUPABASE_PROJECT_ID;
      const res = await fetch(
        `https://${projectId}.supabase.co/functions/v1/download-agent-config`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Download failed");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "TimeTrackAgent-Config.zip";
      a.click();
      URL.revokeObjectURL(url);
      toast({ title: "Config downloaded", description: "Edit appsettings.json with each employee's User ID before deploying." });
    } catch (err: any) {
      toast({ title: "Download failed", description: err.message, variant: "destructive" });
    } finally {
      setDownloading(false);
    }
  };

  // Manual "Force update" trigger — for a device stuck on an old version
  // after a failed/suppressed auto-update. Only works if that employee's
  // agent process is actually running (it has to poll get_config to pick
  // the command up); a fully offline device still needs a manual reinstall
  // on the machine itself. Safe to click speculatively either way — the
  // agent no-ops if it's already on the target version, and this just
  // queues a command that expires unclaimed after 24h if never picked up.
  const [forceUpdating, setForceUpdating] = useState<Set<string>>(new Set());

  const handleForceUpdate = async (userId: string, name: string) => {
    if (
      !window.confirm(
        `Force an agent update for ${name}?\n\nIf their agent is currently running, it will silently download and install the update within about a minute — no action needed from them. If their device is offline, this just queues the update for whenever that agent next checks in.`
      )
    ) {
      return;
    }
    setForceUpdating((prev) => new Set(prev).add(userId));
    try {
      const res = await callAdminApi("request_force_update", { target_user_id: userId });
      // The backend no-ops (with a `note`, no error) when this employee's
      // last-known version already matches what's applied, or a command
      // for them is already in flight — surface that instead of always
      // claiming "queued".
      toast({
        title: res?.note ? "Nothing to do" : "Update queued",
        description: res?.note ?? "Applies automatically next time this device's agent checks in.",
      });
    } catch (err: any) {
      toast({ title: "Couldn't queue update", description: err.message, variant: "destructive" });
    } finally {
      setForceUpdating((prev) => {
        const next = new Set(prev);
        next.delete(userId);
        return next;
      });
    }
  };

  const getAgentStatus = (userId: string) => {
    const hb = heartbeats?.find((h) => h.user_id === userId);
    if (!hb) return { status: "never" as const, hb: null };
    const diff = Date.now() - new Date(hb.last_seen_at).getTime();
    // Agent heartbeats every 60s — consider offline after 3 missed beats (180s)
    const connected = diff < 180 * 1000;
    return { status: connected ? "online" as const : "offline" as const, hb };
  };

  // Unique agent versions present across the fleet, sorted high → low so
  // newer versions surface at the top of the dropdown.
  const versionOptions = useMemo(() => {
    // Only surface versions for current employees — heartbeats left behind by
    // deleted employees would otherwise show stale versions in the filter.
    const empIds = new Set((employees ?? []).map((e) => e.user_id));
    const versions = new Set<string>();
    for (const hb of heartbeats ?? []) {
      if (hb.agent_version && empIds.has(hb.user_id)) versions.add(String(hb.agent_version));
    }
    return [...versions].sort((a, b) => {
      const parse = (v: string) =>
        v.split(".").map((n) => Number.parseInt(n, 10) || 0);
      const av = parse(a);
      const bv = parse(b);
      for (let i = 0; i < Math.max(av.length, bv.length); i++) {
        const diff = (bv[i] ?? 0) - (av[i] ?? 0);
        if (diff !== 0) return diff;
      }
      return 0;
    });
  }, [heartbeats, employees]);

  // Apply employee + version filters together. Counts on the summary cards
  // reflect the *filtered* set so they stay meaningful — e.g. filtering
  // by version=1.2.0 shows how many of those agents are online.
  const filteredEmployees = useMemo(() => {
    if (!employees) return [];
    return employees.filter((emp) => {
      if (filterEmployee !== "all" && emp.user_id !== filterEmployee) return false;
      if (versionFilter !== VERSION_ALL) {
        const v = heartbeats?.find((h) => h.user_id === emp.user_id)?.agent_version ?? null;
        if (versionFilter === VERSION_NONE) {
          if (v) return false;
        } else if (v !== versionFilter) {
          return false;
        }
      }
      return true;
    });
  }, [employees, heartbeats, filterEmployee, versionFilter]);

  const employeeOptions = useMemo(
    () => (employees ?? []).map((e) => ({ user_id: e.user_id, full_name: e.full_name })),
    [employees]
  );

  // Client-side pagination over the filtered list. Summary cards below still
  // count across all of filteredEmployees, not just the current page.
  const totalPages = Math.max(1, Math.ceil(filteredEmployees.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedEmployees = useMemo(
    () => filteredEmployees.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredEmployees, safePage]
  );

  const onlineCount = filteredEmployees.filter((e) => getAgentStatus(e.user_id).status === "online").length;
  const offlineCount = filteredEmployees.filter((e) => getAgentStatus(e.user_id).status === "offline").length;
  const neverCount = filteredEmployees.filter((e) => getAgentStatus(e.user_id).status === "never").length;

  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              Agent Management
            </h1>
            <p className="text-muted-foreground mt-1">
              Monitor desktop agent status across all employees
            </p>
          </div>

          {/* Filters + refresh */}
          <div className="flex items-center justify-center gap-2 flex-wrap sm:justify-start">
            <EmployeeCombobox
              options={employeeOptions}
              value={filterEmployee}
              onChange={setFilterEmployee}
              icon={Users}
              className="w-10 px-0 justify-center gap-1 sm:w-[220px] sm:px-4 sm:justify-between sm:gap-2"
            />
            <Select value={versionFilter} onValueChange={setVersionFilter}>
              <SelectTrigger className="w-10 px-0 justify-center gap-1 sm:w-[180px] sm:px-3 sm:justify-between sm:gap-2">
                <Cpu className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
                <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                  <SelectValue placeholder="All versions" />
                </span>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={VERSION_ALL}>All versions</SelectItem>
                <SelectItem value={VERSION_NONE}>No agent / never seen</SelectItem>
                {versionOptions.map((v) => (
                  <SelectItem key={v} value={v}>v{v}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card className="border-primary/30 dark:border-border">
            <CardContent className="flex items-center gap-4 pt-6">
              <div className="h-12 w-12 rounded-xl bg-[hsl(var(--success))]/10 flex items-center justify-center">
                <Wifi className="h-6 w-6 text-[hsl(var(--success))]" />
              </div>
              <div>
                <p className="text-2xl font-bold">{onlineCount}</p>
                <p className="text-sm text-muted-foreground">Agents Online</p>
              </div>
            </CardContent>
          </Card>
          <Card className="border-primary/30 dark:border-border">
            <CardContent className="flex items-center gap-4 pt-6">
              <div className="h-12 w-12 rounded-xl bg-destructive/10 flex items-center justify-center">
                <WifiOff className="h-6 w-6 text-destructive" />
              </div>
              <div>
                <p className="text-2xl font-bold">{offlineCount}</p>
                <p className="text-sm text-muted-foreground">Agents Offline</p>
              </div>
            </CardContent>
          </Card>
          <Card className="border-primary/30 dark:border-border">
            <CardContent className="flex items-center gap-4 pt-6">
              <div className="h-12 w-12 rounded-xl bg-muted flex items-center justify-center">
                <Cpu className="h-6 w-6 text-muted-foreground" />
              </div>
              <div>
                <p className="text-2xl font-bold">{neverCount}</p>
                <p className="text-sm text-muted-foreground">Never Connected</p>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Agent Status Table */}
        <Card className="border border-primary/30 shadow-sm dark:border-0">
          <CardHeader>
            <CardTitle className="text-lg">Agent Status by Employee</CardTitle>
          </CardHeader>

          {/* Mobile — compact card list instead of a 7-column scrolling table */}
          <CardContent className="space-y-2 pt-0 sm:hidden">
            {filteredEmployees.length === 0 && (
              <p className="text-center text-sm text-muted-foreground py-8">No employees match the current filters.</p>
            )}
            {paginatedEmployees.map((emp) => {
              const { status, hb } = getAgentStatus(emp.user_id);
              const deptName = departments?.find((d) => d.id === emp.department_id)?.name ?? "Unassigned";
              const failed = ((hb as any)?.update_failure_count ?? 0) > 0;
              // Only offer the button where it could actually do something:
              // the admin has applied a version AND this row is behind it
              // (or already flagged failed). Hidden otherwise so it's not
              // clutter on rows that are already compliant.
              const canForceUpdate =
                !!minSupportedVersion && (failed || (!!hb?.agent_version && hb.agent_version !== minSupportedVersion));

              return (
                <Card key={emp.id} className="border shadow-sm dark:border-0">
                  <CardContent className="p-3 space-y-2.5">
                    <div className="flex items-center gap-3">
                      <div className="h-9 w-9 shrink-0 rounded-full bg-primary flex items-center justify-center text-sm font-semibold text-primary-foreground">
                        {emp.full_name.charAt(0)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{emp.full_name}</p>
                        <p className="truncate text-xs text-muted-foreground">{emp.email}</p>
                      </div>
                      {status === "online" ? (
                        <Badge variant="outline" className="shrink-0 bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20">
                          <span className="h-2 w-2 rounded-full bg-[hsl(var(--success))] mr-1.5 animate-pulse" /> Online
                        </Badge>
                      ) : status === "offline" ? (
                        <Badge variant="outline" className="shrink-0 bg-destructive/10 text-destructive border-destructive/20">
                          <span className="h-2 w-2 rounded-full bg-destructive mr-1.5" /> Offline
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="shrink-0 bg-muted text-muted-foreground border-border">
                          <span className="h-2 w-2 rounded-full bg-muted-foreground mr-1.5" /> Never
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                      <div className="min-w-0">
                        <p className="text-muted-foreground">Department</p>
                        <p className="truncate font-medium">{deptName}</p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-muted-foreground">Last heartbeat</p>
                        <p className="truncate font-medium">
                          {hb ? formatDistanceToNow(new Date(hb.last_seen_at), { addSuffix: true }) : "—"}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-muted-foreground">Hostname</p>
                        <p className="truncate font-medium">{hb?.hostname ?? "—"}</p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-muted-foreground">Version</p>
                        <p className={`truncate font-medium ${failed ? "text-destructive" : ""}`}>{hb?.agent_version ?? "—"}</p>
                      </div>
                    </div>

                    {failed && (
                      <span className="inline-flex items-center gap-1 rounded-md border border-destructive/50 bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-destructive">
                        <AlertTriangle className="h-3.5 w-3.5" /> Update failed
                      </span>
                    )}

                    <div className="flex items-center justify-between gap-2 border-t pt-2">
                      <code className="min-w-0 truncate text-xs bg-muted px-1.5 py-0.5 rounded font-mono select-all">
                        {emp.user_id.substring(0, 8)}…
                      </code>
                      <div className="flex items-center gap-1 shrink-0">
                        {canForceUpdate && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="Force update now"
                            disabled={forceUpdating.has(emp.user_id)}
                            onClick={() => handleForceUpdate(emp.user_id, emp.full_name)}
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${forceUpdating.has(emp.user_id) ? "animate-spin" : ""}`} />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => {
                            navigator.clipboard.writeText(emp.user_id);
                            toast({ title: "User ID copied" });
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </CardContent>

          {/* Desktop / tablet — full table */}
          <Table className="hidden sm:table [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0 [&_thead_tr]:bg-muted/50 dark:[&_td]:border-r-0 dark:[&_th]:border-r-0 dark:[&_thead_tr]:bg-transparent">
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Department</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last Heartbeat</TableHead>
                <TableHead>Hostname</TableHead>
                <TableHead>Agent Version</TableHead>
                <TableHead>User ID</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredEmployees.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center text-sm text-muted-foreground py-8">
                    No employees match the current filters.
                  </TableCell>
                </TableRow>
              )}
              {paginatedEmployees.map((emp) => {
                const { status, hb } = getAgentStatus(emp.user_id);
                const deptName = departments?.find((d) => d.id === emp.department_id)?.name ?? "Unassigned";
                const failed = ((hb as any)?.update_failure_count ?? 0) > 0;
                // Only offer the button where it could actually do something:
                // the admin has applied a version AND this row is behind it
                // (or already flagged failed).
                const canForceUpdate =
                  !!minSupportedVersion && (failed || (!!hb?.agent_version && hb.agent_version !== minSupportedVersion));

                return (
                  <TableRow key={emp.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-full bg-primary flex items-center justify-center text-sm font-semibold text-primary-foreground">
                          {emp.full_name.charAt(0)}
                        </div>
                        <div>
                          <p className="font-medium text-sm">{emp.full_name}</p>
                          <p className="text-xs text-muted-foreground">{emp.email}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{deptName}</TableCell>
                    <TableCell>
                      {status === "online" ? (
                        <Badge variant="outline" className="bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20">
                          <span className="h-2 w-2 rounded-full bg-[hsl(var(--success))] mr-1.5 animate-pulse" />
                          Online
                        </Badge>
                      ) : status === "offline" ? (
                        <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">
                          <span className="h-2 w-2 rounded-full bg-destructive mr-1.5" />
                          Offline
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="bg-muted text-muted-foreground border-border">
                          <span className="h-2 w-2 rounded-full bg-muted-foreground mr-1.5" />
                          NA
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {hb ? (
                        <div className="flex items-center gap-1.5 text-sm">
                          <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                          <span title={format(new Date(hb.last_seen_at), "PPpp")}>
                            {formatDistanceToNow(new Date(hb.last_seen_at), { addSuffix: true })}
                          </span>
                        </div>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {hb?.hostname ? (
                        <div className="flex items-center gap-1.5 text-sm">
                          <HardDrive className="h-3.5 w-3.5 text-muted-foreground" />
                          {hb.hostname}
                        </div>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const failed = ((hb as any)?.update_failure_count ?? 0) > 0;
                        const reason = (hb as any)?.update_failure_reason ?? "";
                        const attempted = (hb as any)?.update_failure_attempted_version ?? "";
                        const failedAt = (hb as any)?.update_failed_at ?? null;
                        return (
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`text-sm ${
                                failed
                                  ? "text-destructive font-medium"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {hb?.agent_version ?? "—"}
                            </span>
                            {failed && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <button
                                    type="button"
                                    aria-label="Update failure details"
                                    className="inline-flex items-center gap-1 rounded-md border border-destructive/50 bg-destructive/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-destructive shadow-sm hover:bg-destructive/25 hover:border-destructive/70 transition-colors focus:outline-none focus:ring-2 focus:ring-destructive/40 animate-pulse"
                                  >
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                    <span>Update failed</span>
                                  </button>
                                </TooltipTrigger>
                                <TooltipContent
                                  side="top"
                                  align="start"
                                  className="max-w-sm bg-popover text-popover-foreground border border-destructive/50 shadow-lg px-3 py-2"
                                >
                                  <div className="space-y-1.5">
                                    <p className="text-sm font-semibold text-destructive flex items-center gap-1.5">
                                      <AlertTriangle className="h-3.5 w-3.5" />
                                      Update failed
                                      {attempted ? ` (v${attempted})` : ""}
                                    </p>
                                    {failedAt && (
                                      <p className="text-[11px] text-muted-foreground">
                                        {formatDistanceToNow(new Date(failedAt), { addSuffix: true })}
                                      </p>
                                    )}
                                    <p className="text-xs leading-snug whitespace-normal break-words text-foreground">
                                      {reason || "Reason not reported"}
                                    </p>
                                  </div>
                                </TooltipContent>
                              </Tooltip>
                            )}
                          </div>
                        );
                      })()}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        <code className="text-xs bg-muted px-1.5 py-0.5 rounded font-mono select-all">
                          {emp.user_id.substring(0, 8)}…
                        </code>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          onClick={() => {
                            navigator.clipboard.writeText(emp.user_id);
                            toast({ title: "User ID copied" });
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                    <TableCell>
                      {canForceUpdate ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6"
                          title="Force update now"
                          disabled={forceUpdating.has(emp.user_id)}
                          onClick={() => handleForceUpdate(emp.user_id, emp.full_name)}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${forceUpdating.has(emp.user_id) ? "animate-spin" : ""}`} />
                        </Button>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>

        {/* Pagination — client-side, over the already-filtered employee list */}
        {filteredEmployees.length > 0 && (
          <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="text-muted-foreground">
              Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredEmployees.length)} of {filteredEmployees.length.toLocaleString()}
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
              >
                <ChevronLeft className="h-4 w-4" />
                Prev
              </Button>
              <span className="text-xs text-muted-foreground px-2">
                Page {safePage} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </AppLayout>
  );
};

export default AgentManagement;
