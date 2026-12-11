import { useState, useEffect, useMemo } from "react";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { superadminApi } from "@/lib/superadminApi";
import { SuperadminLayout } from "@/components/layout/SuperadminLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Flag, Search, ChevronLeft, ChevronRight } from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";
import { toast } from "@/hooks/use-toast";

const ALL = "__all__";
const PAGE_SIZE = 50;

// Which portal the reporter filed from — drives the role badge.
const roleColors: Record<string, string> = {
  admin: "bg-primary/10 text-primary border-primary/20",
  hr: "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20",
  manager: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
  employee: "bg-muted text-muted-foreground border-border",
  superadmin: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20",
};
const roleLabel = (r: string) => (r === "hr" ? "HR" : r.charAt(0).toUpperCase() + r.slice(1));

const statusColors: Record<string, string> = {
  open: "bg-primary/10 text-primary border-primary/20",
  in_progress: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
  resolved: "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20",
};
const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "resolved", label: "Resolved" },
];
interface IssueReport {
  id: string;
  company_id: string;
  user_id: string;
  message: string;
  image_url: string | null;
  status: string;
  created_at: string;
  reporter_name: string;
  reporter_email: string | null;
  reporter_role: string;
  company_name: string;
}

/** Attached error screenshot — thumbnail that opens full-size in a new tab. */
function IssueScreenshot({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title="Open full-size screenshot"
      className="mt-2 block w-fit"
    >
      <img
        src={url}
        alt="Issue screenshot"
        loading="lazy"
        className="h-20 max-w-[200px] rounded-md border object-cover transition-opacity hover:opacity-80"
      />
    </a>
  );
}

export default function SuperadminIssueReports() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [companyId, setCompanyId] = useState<string>(ALL);
  const [status, setStatus] = useState<string>(ALL);
  const [page, setPage] = useState(1);

  // Debounce the search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Reset to page 1 whenever a filter changes
  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, companyId, status]);

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["superadmin_issue_reports", page, debouncedSearch, companyId, status],
    queryFn: () =>
      superadminApi.listIssueReports({
        page,
        pageSize: PAGE_SIZE,
        search: debouncedSearch,
        company_id: companyId === ALL ? null : companyId,
        status: status === ALL ? null : status,
      }),
    placeholderData: keepPreviousData,
  });

  const reports: IssueReport[] = data?.reports ?? [];
  const companies: { id: string; name: string }[] = data?.companies ?? [];
  const total: number = data?.total ?? 0;
  const statusCounts: Record<string, number> = data?.statusCounts ?? {};
  const totalReports = useMemo(
    () => Object.values(statusCounts).reduce((a, b) => a + b, 0),
    [statusCounts],
  );
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const updateStatus = useMutation({
    mutationFn: (vars: { id: string; status: string }) => superadminApi.updateIssueReportStatus(vars),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["superadmin_issue_reports"] });
      toast({ title: "Status updated" });
    },
    onError: (err: any) => toast({ title: "Couldn't update status", description: err.message, variant: "destructive" }),
  });

  return (
    <SuperadminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2 sm:text-3xl" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
            <Flag className="h-6 w-6 text-primary sm:h-7 sm:w-7" />
            Reported Issues
          </h1>
          <p className="text-muted-foreground mt-1">
            Issues reported from the Admin, HR and Employee portals across all companies.
          </p>
        </div>

        {/* Status summary — click a chip to filter */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setStatus(ALL)}
            className={`rounded-full border px-3 py-1 text-sm transition-colors ${status === ALL ? "bg-foreground text-background border-foreground" : "border-border hover:bg-muted"}`}
          >
            All <span className="tabular-nums opacity-70">{totalReports}</span>
          </button>
          {STATUS_OPTIONS.map((o) => (
            <button
              key={o.value}
              onClick={() => setStatus(o.value)}
              className={`rounded-full border px-3 py-1 text-sm transition-colors ${status === o.value ? `${statusColors[o.value]} font-medium` : "border-border hover:bg-muted"}`}
            >
              {o.label} <span className="tabular-nums opacity-70">{statusCounts[o.value] ?? 0}</span>
            </button>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search issue text…"
              className="pl-9"
            />
          </div>
          <Select value={companyId} onValueChange={setCompanyId}>
            <SelectTrigger className="w-full sm:w-[220px]">
              <SelectValue placeholder="All companies" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All companies</SelectItem>
              {companies.map((c) => (
                <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Table */}
        {isLoading ? (
          <div className="flex justify-center py-12">
            <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : reports.length === 0 ? (
          <Card className="border-dashed border-2">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Flag className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="text-muted-foreground text-lg font-medium">No reported issues</p>
              <p className="text-muted-foreground text-sm mt-1">Nothing matches the current filters.</p>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Mobile — compact card list instead of a 5-column table */}
            <div className={`space-y-2 sm:hidden ${isFetching ? "opacity-70" : ""}`}>
              {reports.map((r) => (
                <Card key={r.id} className="border shadow-sm">
                  <CardContent className="p-3 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{r.reporter_name}</p>
                        {r.reporter_email && <p className="truncate text-xs text-muted-foreground">{r.reporter_email}</p>}
                        <Badge variant="outline" className={`mt-1 ${roleColors[r.reporter_role] ?? roleColors.employee}`}>
                          {roleLabel(r.reporter_role)}
                        </Badge>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-xs font-medium">{format(new Date(r.created_at), "dd MMM yyyy")}</p>
                        <p className="text-xs text-muted-foreground">{formatDistanceToNow(new Date(r.created_at), { addSuffix: true })}</p>
                      </div>
                    </div>

                    <p className="text-xs text-muted-foreground">{r.company_name}</p>
                    <p className="text-sm whitespace-pre-wrap">{r.message}</p>
                    {r.image_url && <IssueScreenshot url={r.image_url} />}

                    <Select
                      value={r.status}
                      onValueChange={(v) => updateStatus.mutate({ id: r.id, status: v })}
                      disabled={updateStatus.isPending}
                    >
                      <SelectTrigger className="h-9 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUS_OPTIONS.map((o) => (
                          <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Desktop / tablet — full table, unchanged */}
            <Card className={`hidden border shadow-sm overflow-hidden sm:block ${isFetching ? "opacity-70" : ""}`}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-36">Reported</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead>Reporter</TableHead>
                  <TableHead>Issue</TableHead>
                  <TableHead className="w-40">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reports.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap align-top">
                      <span className="text-sm font-medium">{format(new Date(r.created_at), "dd MMM yyyy")}</span>
                      <span className="block text-xs text-muted-foreground">
                        {formatDistanceToNow(new Date(r.created_at), { addSuffix: true })}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm align-top">{r.company_name}</TableCell>
                    <TableCell className="align-top">
                      <p className="font-medium text-sm">{r.reporter_name}</p>
                      {r.reporter_email && <p className="text-xs text-muted-foreground">{r.reporter_email}</p>}
                      <Badge variant="outline" className={`mt-1 ${roleColors[r.reporter_role] ?? roleColors.employee}`}>
                        {roleLabel(r.reporter_role)}
                      </Badge>
                    </TableCell>
                    <TableCell className="align-top">
                      <p className="text-sm whitespace-pre-wrap max-w-md">{r.message}</p>
                      {r.image_url && <IssueScreenshot url={r.image_url} />}
                    </TableCell>
                    <TableCell className="align-top">
                      <Select
                        value={r.status}
                        onValueChange={(v) => updateStatus.mutate({ id: r.id, status: v })}
                        disabled={updateStatus.isPending}
                      >
                        <SelectTrigger className="h-8 w-[140px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {STATUS_OPTIONS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          </>
        )}

        {/* Pagination */}
        {total > PAGE_SIZE && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">
              Page {page} of {totalPages} · {total} total
            </p>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>
                <ChevronLeft className="h-4 w-4" /> Prev
              </Button>
              <Button variant="outline" size="sm" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </SuperadminLayout>
  );
}
