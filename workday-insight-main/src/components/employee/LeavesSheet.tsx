import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Clock, CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";
import { callEmployeeApi } from "@/lib/employeeApi";
import { toast } from "@/hooks/use-toast";

interface LeaveRequest {
  id: string;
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
  leave_types: { name: string };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Fired after a leave is cancelled so the parent can refresh its summary. */
  onChanged?: () => void;
  /** Open the apply-leave flow (parent owns navigation). */
  onApply: () => void;
}

const STATUS_BADGE: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  approved:  "default",
  rejected:  "destructive",
  pending:   "outline",
  cancelled: "secondary",
};

/** "26 Jun – 05 Jul 2026" (year shown once when the range stays within one year). */
const fmtRange = (start: string, end: string) => {
  const s = parseISO(start);
  const e = parseISO(end);
  if (start === end) return format(s, "dd MMM yyyy");
  const sameYear = s.getFullYear() === e.getFullYear();
  return `${format(s, sameYear ? "dd MMM" : "dd MMM yyyy")} – ${format(e, "dd MMM yyyy")}`;
};

const fmtDay = (iso: string) => format(parseISO(iso), "dd MMM");

export function LeavesSheet({ open, onOpenChange, onChanged, onApply }: Props) {
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [filter, setFilter] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const res = await callEmployeeApi("get_my_leaves");
      setLeaves(res?.data ?? []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (open) load(); }, [open]);

  const handleCancel = async (id: string) => {
    setCancelling(id);
    try {
      await callEmployeeApi("cancel_leave", { leave_request_id: id });
      toast({ title: "Leave cancelled" });
      load();
      onChanged?.();
    } catch (e) {
      toast({ title: "Error", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setCancelling(null);
    }
  };

  const filtered = filter === "all" ? leaves : leaves.filter(l => l.status === filter);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader className="mb-4">
          <SheetTitle>My Leaves</SheetTitle>
          <SheetDescription>Every leave request you've made, with its status.</SheetDescription>
        </SheetHeader>

        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3">
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-40">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All requests</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="rejected">Rejected</SelectItem>
                <SelectItem value="cancelled">Cancelled</SelectItem>
              </SelectContent>
            </Select>
            <span className="text-sm text-muted-foreground">{filtered.length} request{filtered.length !== 1 ? "s" : ""}</span>
          </div>
          <Button size="sm" onClick={onApply}>
            <Plus className="h-4 w-4 mr-1.5" /> Apply
          </Button>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        ) : filtered.length === 0 ? (
          <Card>
            <CardContent className="py-12 text-center">
              <Clock className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
              <p className="text-muted-foreground">No leave requests found.</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            {filtered.map((req) => {
              const isPending = req.status === "pending";
              const decisionDot =
                req.status === "approved" ? "bg-[hsl(var(--success))]"
                : req.status === "rejected" ? "bg-destructive"
                : req.status === "cancelled" ? "bg-muted-foreground"
                : "bg-muted-foreground/40";
              const decisionLabel =
                isPending ? "Awaiting review"
                : req.status === "approved" ? "Approved"
                : req.status === "rejected" ? "Rejected"
                : req.status === "cancelled" ? "Cancelled" : "Reviewed";

              return (
                <Card key={req.id}>
                  <CardContent className="p-3 space-y-1.5">
                    {/* Name + status */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <h3 className="text-sm font-semibold truncate">{req.leave_types.name}</h3>
                      </div>
                      <Badge variant={STATUS_BADGE[req.status]} className="capitalize flex-shrink-0 px-2 py-0 text-[10px]">
                        {req.status}
                      </Badge>
                    </div>

                    {/* Dates + length */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className="flex items-center gap-1 font-medium">
                        <CalendarDays className="h-3 w-3 text-muted-foreground" />
                        {fmtRange(req.start_date, req.end_date)}
                      </span>
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {req.is_half_day
                          ? `Half day · ${req.half_day_period === "second_half" ? "2nd" : "1st"} half`
                          : `${req.total_days} day${req.total_days > 1 ? "s" : ""}`}
                      </span>
                    </div>

                    {/* Reason */}
                    {req.reason && (
                      <p className="text-xs text-muted-foreground truncate">
                        <span className="font-medium text-foreground">Reason: </span>"{req.reason}"
                      </p>
                    )}

                    {/* Inline applied → decision timeline + cancel */}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground min-w-0">
                        <span className="flex items-center gap-1 whitespace-nowrap">
                          <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                          Applied {fmtDay(req.created_at)}
                        </span>
                        <span className="text-muted-foreground/40">→</span>
                        <span className="flex items-center gap-1 whitespace-nowrap">
                          <span className={cn("h-1.5 w-1.5 rounded-full", decisionDot)} />
                          {decisionLabel}{req.reviewed_at ? ` ${fmtDay(req.reviewed_at)}` : ""}
                        </span>
                      </div>
                      {isPending && (
                        <button
                          className="flex-shrink-0 text-[11px] font-medium text-destructive hover:underline disabled:opacity-50"
                          disabled={cancelling === req.id}
                          onClick={() => handleCancel(req.id)}
                        >
                          {cancelling === req.id ? "Cancelling…" : "Cancel"}
                        </button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
