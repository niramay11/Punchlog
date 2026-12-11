import { useState, useEffect, useMemo } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { superadminApi } from "@/lib/superadminApi";
import { SuperadminLayout } from "@/components/layout/SuperadminLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Users, Search, ChevronLeft, ChevronRight, X, FileText, Building2, Filter, Cpu } from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";
import { PLAN_LABEL, type SubscriptionPlan } from "@/lib/pricing";
import { FetchLogsDialog } from "@/components/diagnostics/FetchLogsDialog";
import { FilterChip } from "@/components/FilterChip";
import { cn } from "@/lib/utils";

const ALL = "all";
// Sentinel for the version Select — real version strings can never equal this.
const VERSION_NONE = "__none__";
const PAGE_SIZE = 50;

// Agent heartbeats every 60s — treat >180s since last_seen_at as offline.
// Same threshold as useMonitoring; an online agent is one we can fetch logs
// from right now (the command is picked up on its next ~60s config poll).
const AGENT_OFFLINE_MS = 180 * 1000;

const subStatusColors: Record<string, string> = {
  active: "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20",
  trial: "bg-primary/10 text-primary border-primary/20",
  pending_payment: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
  suspended: "bg-destructive/10 text-destructive border-destructive/20",
  cancelled: "bg-muted text-muted-foreground border-border",
};

export default function SuperadminEmployees() {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  // Master–detail selection, same shape as the admin Organization page's
  // department panel: "all" | <company id>.
  const [selectedCompany, setSelectedCompany] = useState<string>(ALL);
  const [subStatus, setSubStatus] = useState<string>(ALL);
  const [versionFilter, setVersionFilter] = useState<string>(ALL);
  const [page, setPage] = useState(1);

  // Diagnostic log fetch — opens the FetchLogsDialog scoped to one
  // employee. Single state pair drives the modal because only one
  // dialog can be open at a time.
  const [logsTarget, setLogsTarget] = useState<{ userId: string; name: string } | null>(null);

  // Debounce the search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Reset page when filters change
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, selectedCompany, subStatus, versionFilter]);

  // Company panel data — reuses list_companies (already fetches cross-tenant,
  // employee-only profiles for the Companies page) purely to derive a
  // per-company headcount for the panel badges.
  const { data: companiesData } = useQuery({
    queryKey: ["superadmin_companies_directory"],
    queryFn: () => superadminApi.listCompanies(),
  });

  const companyList = useMemo(() => {
    const cos = companiesData?.companies ?? [];
    const profs = companiesData?.profiles ?? [];
    return cos
      .map((c: any) => ({
        id: c.id as string,
        name: c.name as string,
        count: profs.filter((p: any) => p.company_id === c.id).length,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [companiesData]);

  const totalEmployeesAllCompanies = companyList.reduce((s, c) => s + c.count, 0);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["superadmin_employees", page, debouncedSearch, selectedCompany, subStatus, versionFilter],
    queryFn: () =>
      superadminApi.listEmployees({
        page,
        pageSize: PAGE_SIZE,
        search: debouncedSearch,
        company_id: selectedCompany === ALL ? null : selectedCompany,
        subscription_status: subStatus === ALL ? null : subStatus,
        agent_version: versionFilter === ALL ? null : versionFilter,
      }),
    placeholderData: keepPreviousData,
    // Re-poll so the Online/Offline column reflects live agent heartbeats.
    // 30s < 180s offline threshold, so a still-beating agent never flips
    // to "Offline" just because the page data went stale between fetches.
    refetchInterval: 30 * 1000,
  });

  const employees = data?.employees ?? [];
  const versionOptions: string[] = data?.versions ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const hasFilters = !!debouncedSearch || subStatus !== ALL || versionFilter !== ALL;

  const clearFilters = () => {
    setSearch("");
    setDebouncedSearch("");
    setSubStatus(ALL);
    setVersionFilter(ALL);
  };

  const selectedLabel =
    selectedCompany === ALL ? "All companies" : companyList.find((c) => c.id === selectedCompany)?.name ?? "Company";

  // A selectable row in the company panel.
  const CompanyRow = ({ value, label, count }: { value: string; label: string; count: number }) => {
    const active = selectedCompany === value;
    return (
      <button
        onClick={() => setSelectedCompany(value)}
        className={cn(
          "group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors",
          active ? "bg-primary/10 text-primary" : "hover:bg-accent text-foreground"
        )}
      >
        <span className="flex-1 truncate font-medium">{label}</span>
        <Badge variant="secondary" className="shrink-0">{count}</Badge>
      </button>
    );
  };

  return (
    <SuperadminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            Employees
          </h1>
          <p className="text-muted-foreground mt-1">
            {totalEmployeesAllCompanies} employees across {companyList.length} companies
          </p>
        </div>

        {/* Directory (master–detail, same pattern as admin Organization) */}
        <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-6 items-start">
          {/* Company panel */}
          <Card className="border shadow-sm dark:border-0">
            <CardContent className="p-2">
              <div className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Companies</div>
              <div className="space-y-0.5 max-h-[60vh] overflow-y-auto">
                <CompanyRow value={ALL} label="All companies" count={totalEmployeesAllCompanies} />
                {companyList.map((c) => (
                  <CompanyRow key={c.id} value={c.id} label={c.name} count={c.count} />
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Employee table */}
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Building2 className="h-4 w-4" />
                <span className="font-medium text-foreground">{selectedLabel}</span>
                <span>· {total.toLocaleString()} {total === 1 ? "person" : "people"}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-[220px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name or email..."
                    className="pl-9 w-full"
                  />
                </div>
                <Select value={subStatus} onValueChange={setSubStatus}>
                  <SelectTrigger className="w-10 px-0 justify-center gap-1 sm:w-[160px] sm:px-3 sm:justify-between sm:gap-2">
                    <Filter className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
                    <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                      <SelectValue placeholder="Plan status" />
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Any plan status</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="trial">Trial</SelectItem>
                    <SelectItem value="pending_payment">Pending Payment</SelectItem>
                    <SelectItem value="suspended">Suspended</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                  </SelectContent>
                </Select>
                <Select value={versionFilter} onValueChange={setVersionFilter}>
                  <SelectTrigger className="w-10 px-0 justify-center gap-1 sm:w-[160px] sm:px-3 sm:justify-between sm:gap-2">
                    <Cpu className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
                    <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                      <SelectValue placeholder="All versions" />
                    </span>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All versions</SelectItem>
                    <SelectItem value={VERSION_NONE}>No agent / never seen</SelectItem>
                    {versionOptions.map((v) => (
                      <SelectItem key={v} value={v}>v{v}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {hasFilters && (
              <div className="flex items-center gap-2 flex-wrap">
                {debouncedSearch && (
                  <FilterChip label={`Search: "${debouncedSearch}"`} onClear={() => { setSearch(""); setDebouncedSearch(""); }} />
                )}
                {subStatus !== ALL && (
                  <FilterChip label={`Plan status: ${subStatus}`} onClear={() => setSubStatus(ALL)} />
                )}
                {versionFilter !== ALL && (
                  <FilterChip
                    label={versionFilter === VERSION_NONE ? "No agent / never seen" : `Version v${versionFilter}`}
                    onClear={() => setVersionFilter(ALL)}
                  />
                )}
                <Button variant="ghost" size="sm" onClick={clearFilters} className="h-7 text-xs">
                  <X className="h-3 w-3 mr-1" />
                  Clear all
                </Button>
              </div>
            )}

            {isLoading ? (
              <div className="flex justify-center py-12">
                <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
              </div>
            ) : employees.length === 0 ? (
              <Card className="border-dashed border-2">
                <CardContent className="flex flex-col items-center justify-center py-12">
                  <Users className="h-12 w-12 text-muted-foreground mb-4" />
                  <p className="text-muted-foreground text-lg font-medium">No employees found</p>
                  <p className="text-muted-foreground text-sm mt-1">
                    {search || hasFilters ? "Try adjusting your search or filters" : "Pick another company"}
                  </p>
                </CardContent>
              </Card>
            ) : (
              <>
                {/* Mobile — compact card list instead of an 8-column scrolling table */}
                <div className={`space-y-2 sm:hidden ${isFetching ? "opacity-60" : ""}`}>
                  {employees.map((e: any) => {
                    const plan = (e.subscription?.plan ?? null) as SubscriptionPlan | null;
                    const planStatus = e.subscription?.status ?? "—";
                    const lastSeen = e.last_seen_at ? new Date(e.last_seen_at) : null;
                    const online = lastSeen ? Date.now() - lastSeen.getTime() < AGENT_OFFLINE_MS : false;
                    return (
                      <Card key={e.id} className="border shadow-sm dark:border-0">
                        <CardContent className="p-3 space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium">{e.full_name}</p>
                              <p className="truncate text-xs text-muted-foreground">{e.email}</p>
                            </div>
                            <Badge
                              variant="outline"
                              className={`shrink-0 gap-1.5 ${online
                                ? "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20"
                                : "bg-muted text-muted-foreground border-border"}`}
                            >
                              <span className={`inline-block h-1.5 w-1.5 rounded-full ${online ? "bg-[hsl(var(--success))]" : "bg-muted-foreground/50"}`} />
                              {online ? "Online" : "Offline"}
                            </Badge>
                          </div>

                          <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                            <div className="min-w-0">
                              <p className="text-muted-foreground">Company</p>
                              <p className="truncate font-medium text-foreground">{e.company ? e.company.name : "—"}</p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-muted-foreground">Agent Version</p>
                              <p className="truncate font-medium text-foreground">{e.agent_version ? `v${e.agent_version}` : "—"}</p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-muted-foreground">Plan</p>
                              <p className="truncate font-medium text-foreground">{plan ? PLAN_LABEL[plan] : "—"}</p>
                            </div>
                            <div className="min-w-0">
                              <p className="text-muted-foreground">Joined</p>
                              <p className="truncate font-medium text-foreground">{format(new Date(e.created_at), "dd MMM yyyy")}</p>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 border-t pt-2">
                            {e.subscription ? (
                              <Badge variant="outline" className={subStatusColors[planStatus] ?? ""}>{planStatus}</Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground/50">no sub</span>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-9 w-9"
                              title="Fetch agent logs"
                              onClick={() => setLogsTarget({ userId: e.user_id, name: e.full_name ?? e.email })}
                            >
                              <FileText className="h-4 w-4" />
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>

                {/* Desktop / tablet — full table, unchanged */}
                <Card className={`hidden border shadow-sm dark:border-0 sm:block ${isFetching ? "opacity-60" : ""}`}>
                <Table className="[&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0 [&_thead_tr]:bg-muted/50 dark:[&_td]:border-r-0 dark:[&_th]:border-r-0 dark:[&_thead_tr]:bg-transparent">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead>Company</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Agent Version</TableHead>
                      <TableHead>Plan</TableHead>
                      <TableHead>Plan Status</TableHead>
                      <TableHead>Joined</TableHead>
                      <TableHead className="w-16 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {employees.map((e: any) => {
                      const plan = (e.subscription?.plan ?? null) as SubscriptionPlan | null;
                      const planStatus = e.subscription?.status ?? "—";
                      // Agent online state — the signal a superadmin needs to know
                      // whether a fetch-logs command will be picked up promptly.
                      const lastSeen = e.last_seen_at ? new Date(e.last_seen_at) : null;
                      const online = lastSeen
                        ? Date.now() - lastSeen.getTime() < AGENT_OFFLINE_MS
                        : false;
                      const seenTitle = lastSeen
                        ? `Agent last seen ${formatDistanceToNow(lastSeen, { addSuffix: true })}`
                        : "No agent heartbeat recorded yet";
                      return (
                        <TableRow key={e.id} className="hover:bg-muted/50">
                          <TableCell>
                            <div className="font-medium text-sm">{e.full_name}</div>
                            <div className="text-xs text-muted-foreground">{e.email}</div>
                          </TableCell>
                          <TableCell className="text-sm">
                            {e.company ? (
                              e.company.name
                            ) : (
                              <span className="text-muted-foreground/50">—</span>
                            )}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              title={seenTitle}
                              className={
                                online
                                  ? "gap-1.5 bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20"
                                  : "gap-1.5 bg-muted text-muted-foreground border-border"
                              }
                            >
                              <span
                                className={`inline-block h-1.5 w-1.5 rounded-full ${
                                  online ? "bg-[hsl(var(--success))]" : "bg-muted-foreground/50"
                                }`}
                              />
                              {online ? "Online" : "Offline"}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-sm">
                            {e.agent_version ? `v${e.agent_version}` : <span className="text-muted-foreground/50">—</span>}
                          </TableCell>
                          <TableCell className="text-sm">
                            {plan ? PLAN_LABEL[plan] : <span className="text-muted-foreground/50">—</span>}
                          </TableCell>
                          <TableCell>
                            {e.subscription ? (
                              <Badge variant="outline" className={subStatusColors[planStatus] ?? ""}>
                                {planStatus}
                              </Badge>
                            ) : (
                              <span className="text-xs text-muted-foreground/50">no sub</span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {format(new Date(e.created_at), "dd MMM yyyy")}
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title="Fetch agent logs"
                              onClick={() =>
                                setLogsTarget({ userId: e.user_id, name: e.full_name ?? e.email })
                              }
                            >
                              <FileText className="h-4 w-4" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
                </Card>
              </>
            )}

            {/* Pagination */}
            {total > 0 && (
              <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                <div className="text-muted-foreground">
                  Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total.toLocaleString()}
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1 || isFetching}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Prev
                  </Button>
                  <span className="text-xs text-muted-foreground px-2">
                    Page {page} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page >= totalPages || isFetching}
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>

        <FetchLogsDialog
          open={!!logsTarget}
          onOpenChange={(o) => !o && setLogsTarget(null)}
          userId={logsTarget?.userId ?? null}
          employeeName={logsTarget?.name}
        />
      </div>
    </SuperadminLayout>
  );
}
