import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { CheckCircle2, XCircle, AlertCircle, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { callAdminApi } from "@/lib/adminApi";
import type { HrLeaveRequest } from "@/hooks/useHrInbox";

const STATUS_BADGE: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  approved: "default",
  rejected: "destructive",
  pending: "outline",
  cancelled: "secondary",
};

const initials = (name: string) =>
  name.split(" ").filter(Boolean).slice(0, 2).map((n) => n[0]).join("").toUpperCase() || "?";

const fmtRange = (s: string, e: string) => {
  const sd = parseISO(s);
  const ed = parseISO(e);
  if (s === e) return format(sd, "dd MMM yyyy");
  const sameYear = sd.getFullYear() === ed.getFullYear();
  return `${format(sd, sameYear ? "dd MMM" : "dd MMM yyyy")} – ${format(ed, "dd MMM yyyy")}`;
};

const lengthLabel = (req: HrLeaveRequest) =>
  req.is_half_day
    ? `Half day · ${req.half_day_period === "second_half" ? "2nd" : "1st"} half`
    : `${req.total_days} day${req.total_days > 1 ? "s" : ""}`;

const PAGE_SIZE = 10;

export default function HRLeaveRequests({ fullWidth = false, embedded = false, status }: { fullWidth?: boolean; embedded?: boolean; status?: string } = {}) {
  const queryClient = useQueryClient();
  const [requests, setRequests] = useState<HrLeaveRequest[]>([]);
  const [statusFilter, setStatusFilter] = useState("pending");
  // When `status` is supplied (merged Requests page), the filter is controlled
  // by the parent; otherwise this page owns it.
  const effectiveStatus = status ?? statusFilter;
  const [loading, setLoading] = useState(true);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  // Reject requires a note — collected in a small dialog so the Actions
  // column can stay icon-only.
  const [rejectTarget, setRejectTarget] = useState<HrLeaveRequest | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [page, setPage] = useState(1);

  const load = async () => {
    setLoading(true);
    try {
      const res = await callAdminApi("get_leave_requests", {
        status: effectiveStatus !== "all" ? effectiveStatus : undefined,
      });
      setRequests((res?.data ?? []) as HrLeaveRequest[]);
    } catch (e) {
      toast({ title: "Error", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [effectiveStatus]);
  // Reset to page 1 whenever the status filter changes the result set.
  useEffect(() => { setPage(1); }, [effectiveStatus]);

  const totalPages = Math.max(1, Math.ceil(requests.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = requests.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const closeReject = () => { setRejectTarget(null); setRejectNote(""); };

  const handleAction = async (req: HrLeaveRequest, type: "approve" | "reject", note = "") => {
    if (type === "reject" && !note.trim()) {
      toast({ title: "Note required", description: "Add a reason before rejecting.", variant: "destructive" });
      return;
    }
    setSubmittingId(req.id);
    try {
      await callAdminApi(type === "approve" ? "approve_leave" : "reject_leave", {
        leave_request_id: req.id,
        reviewer_note: note.trim() || undefined,
      });
      toast({ title: type === "approve" ? "Leave approved" : "Leave rejected" });
      closeReject();
      load();
      queryClient.invalidateQueries({ queryKey: ["hr_inbox"] });
    } catch (e) {
      toast({ title: "Error", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className={embedded ? "space-y-4" : cn("px-6 pt-4 pb-6 space-y-6", fullWidth ? "" : "max-w-4xl")}>
      {!embedded && (
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">Leave Requests</h1>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="approved">Approved</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : requests.length === 0 ? (
        <Card className="border-primary/30 dark:border-border">
          <CardContent className="py-12 text-center">
            <AlertCircle className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
            <p className="text-muted-foreground">
              {statusFilter === "pending" ? "No pending leave requests." : "No requests found."}
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile — compact card list (the table doesn't fit small screens) */}
          <div className="space-y-2 sm:hidden">
            {paginated.map((req) => {
              const pending = req.status === "pending";
              const busy = submittingId === req.id;
              return (
                <Card key={req.id} className="border-primary/30 dark:border-border">
                  <CardContent className="flex flex-col gap-2 p-2.5">
                    {/* Employee + summary */}
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                        {initials(req.profiles?.full_name ?? "?")}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-sm font-medium">{req.profiles?.full_name ?? "Unknown"}</p>
                          <Badge variant={STATUS_BADGE[req.status]} className="flex-shrink-0 capitalize px-1.5 py-0 text-[10px]">
                            {req.status}
                          </Badge>
                        </div>
                        <p className="truncate text-xs text-muted-foreground">
                          {req.leave_types.name} · {fmtRange(req.start_date, req.end_date)} · {lengthLabel(req)}
                          {req.reason ? ` · "${req.reason}"` : ""}
                        </p>
                      </div>
                    </div>

                    {/* Inline actions — icon-only; reject collects its note in a dialog */}
                    {pending ? (
                      <div className="flex items-center justify-end gap-1 border-t pt-2">
                        <Button variant="ghost" size="icon" className="h-9 w-9 text-[hsl(var(--success))] hover:text-[hsl(var(--success))]" title="Approve" disabled={busy} onClick={() => handleAction(req, "approve")}>
                          <CheckCircle2 className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-9 w-9 text-destructive hover:text-destructive" title="Reject" disabled={busy} onClick={() => setRejectTarget(req)}>
                          <XCircle className="h-4 w-4" />
                        </Button>
                      </div>
                    ) : (
                      req.reviewer_note && (
                        <span className="w-full truncate text-xs text-muted-foreground">Note: "{req.reviewer_note}"</span>
                      )
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Desktop / tablet — data grid in the same style as Activity Logs */}
          <Card className="hidden border shadow-sm overflow-hidden dark:border-0 sm:block">
            <Table className="min-w-[900px] [&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0 dark:[&_td]:border-r-0 dark:[&_th]:border-r-0">
              <TableHeader>
                <TableRow className="bg-muted/50 dark:bg-transparent">
                  <TableHead className="w-12">#</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Dates</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="w-24">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginated.map((req, i) => {
                  const pending = req.status === "pending";
                  const busy = submittingId === req.id;
                  return (
                    <TableRow key={req.id} className="hover:bg-muted/50">
                      <TableCell className="text-sm text-muted-foreground tabular-nums">
                        {(safePage - 1) * PAGE_SIZE + i + 1}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                            {initials(req.profiles?.full_name ?? "?")}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{req.profiles?.full_name ?? "Unknown"}</p>
                            <p className="truncate text-xs text-muted-foreground">
                              {req.profiles?.departments?.name ?? "Unassigned"}
                            </p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">
                        {req.leave_types.name}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm">{fmtRange(req.start_date, req.end_date)}</TableCell>
                      <TableCell className="whitespace-nowrap text-sm">{lengthLabel(req)}</TableCell>
                      <TableCell className="max-w-[220px]">
                        {req.reason ? (
                          <span className="block truncate text-xs text-muted-foreground" title={req.reason}>"{req.reason}"</span>
                        ) : (
                          <span className="text-sm text-muted-foreground">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={STATUS_BADGE[req.status]} className="capitalize px-1.5 py-0 text-[10px]">
                          {req.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {pending ? (
                          <div className="flex items-center gap-0.5">
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-[hsl(var(--success))] hover:text-[hsl(var(--success))]" title="Approve" disabled={busy} onClick={() => handleAction(req, "approve")}>
                              <CheckCircle2 className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" title="Reject" disabled={busy} onClick={() => setRejectTarget(req)}>
                              <XCircle className="h-4 w-4" />
                            </Button>
                          </div>
                        ) : req.reviewer_note ? (
                          <span className="block max-w-[260px] truncate text-xs text-muted-foreground" title={req.reviewer_note}>
                            Note: "{req.reviewer_note}"
                          </span>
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
        </>
      )}

      {/* Pagination — client-side, over the loaded (status-filtered) list */}
      {requests.length > PAGE_SIZE && (
        <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="text-muted-foreground">
            Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, requests.length)} of {requests.length}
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

      {/* Reject-note dialog — a note is mandatory when rejecting */}
      <Dialog open={!!rejectTarget} onOpenChange={(o) => !o && closeReject()}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <XCircle className="h-4 w-4 text-destructive" />
              Reject Leave Request
            </DialogTitle>
          </DialogHeader>
          {rejectTarget && (
            <div className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
              <p className="font-medium">{rejectTarget.profiles?.full_name ?? "Unknown"}</p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {rejectTarget.leave_types.name} · {fmtRange(rejectTarget.start_date, rejectTarget.end_date)} · {lengthLabel(rejectTarget)}
              </p>
            </div>
          )}
          <Textarea
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            placeholder="Reason for rejecting…"
            rows={3}
            className="resize-none"
          />
          <DialogFooter>
            <Button variant="outline" onClick={closeReject} disabled={submittingId === rejectTarget?.id}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => rejectTarget && handleAction(rejectTarget, "reject", rejectNote)}
              disabled={!rejectNote.trim() || submittingId === rejectTarget?.id}
            >
              {submittingId === rejectTarget?.id ? "Rejecting…" : "Reject"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
