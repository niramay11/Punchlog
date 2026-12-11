import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Info } from "lucide-react";
import { callEmployeeApi } from "@/lib/employeeApi";
import { countWorkingDays } from "@/lib/leaveDays";
import { toast } from "@/hooks/use-toast";

interface LeaveType {
  id: string;
  name: string;
  total_days_per_year: number;
}

interface LeaveBalance {
  leave_type_id: string;
  total_allocated: number;
  total_used: number;
}

interface RawBalance {
  leave_types?: { id: string };
  leave_type_id?: string;
  total_allocated: number;
  total_used: number;
}

interface RawHoliday {
  holiday_date: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a leave is successfully submitted (parent refreshes). */
  onApplied?: () => void;
}

export function ApplyLeaveSheet({ open, onOpenChange, onApplied }: Props) {
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [workingDays, setWorkingDays] = useState<string[]>(["mon", "tue", "wed", "thu", "fri"]);
  const [holidaySet, setHolidaySet] = useState<Set<string>>(new Set());
  const [selectedType, setSelectedType] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [halfPeriod, setHalfPeriod] = useState<"first_half" | "second_half">("first_half");
  const [submitting, setSubmitting] = useState(false);
  const [loading, setLoading] = useState(true);

  // Load reference data + reset the form each time the sheet opens.
  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setSelectedType("");
    setStartDate("");
    setEndDate("");
    setReason("");
    setIsHalfDay(false);
    setHalfPeriod("first_half");
    Promise.all([
      callEmployeeApi("get_leave_types"),
      callEmployeeApi("get_my_leave_balance"),
      callEmployeeApi("get_leave_calendar"),
    ]).then(([typesRes, balRes, calRes]) => {
      setLeaveTypes(typesRes?.data ?? []);
      const balData: RawBalance[] = balRes?.data ?? [];
      setBalances(balData.map((b) => ({
        leave_type_id: b.leave_types?.id ?? b.leave_type_id ?? "",
        total_allocated: b.total_allocated,
        total_used: b.total_used,
      })));
      const cal = calRes?.data;
      if (cal?.working_days?.length) setWorkingDays(cal.working_days);
      setHolidaySet(new Set(((cal?.holidays ?? []) as RawHoliday[]).map((h) => h.holiday_date)));
      setLoading(false);
    });
  }, [open]);

  // Leave only counts working days — weekends/non-working days and company
  // holidays inside the range are excluded (server recomputes the same way).
  const dayBreakdown = countWorkingDays(startDate, endDate, workingDays, holidaySet);
  // Half-day applies to a single selected day and counts as 0.5. The option is
  // offered whenever start === end; the server validates the day is workable.
  const singleDay = !!startDate && startDate === endDate;
  const halfDayActive = isHalfDay && singleDay;
  const requestedDays = halfDayActive ? 0.5 : dayBreakdown.working;
  const selectedBalance = balances.find((b) => b.leave_type_id === selectedType);
  const remaining = selectedBalance ? selectedBalance.total_allocated - selectedBalance.total_used : null;
  const hasEnoughBalance = remaining === null || requestedDays <= remaining;

  // If the selection stops being a single day, drop the half-day flag.
  useEffect(() => {
    if (!singleDay && isHalfDay) setIsHalfDay(false);
  }, [singleDay, isHalfDay]);

  const todayStr = new Date().toISOString().slice(0, 10);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedType) { toast({ title: "Select a leave type", variant: "destructive" }); return; }
    if (!startDate || !endDate) { toast({ title: "Select dates", variant: "destructive" }); return; }
    if (!hasEnoughBalance) {
      toast({ title: "Insufficient balance", description: `You only have ${remaining} day(s) available.`, variant: "destructive" });
      return;
    }

    setSubmitting(true);
    try {
      await callEmployeeApi("apply_leave", {
        leave_type_id: selectedType,
        start_date: startDate,
        end_date: endDate,
        reason: reason.trim() || undefined,
        is_half_day: halfDayActive,
        half_day_period: halfDayActive ? halfPeriod : undefined,
      });
      toast({ title: "Leave applied", description: "Your request has been submitted for approval." });
      onApplied?.();
      onOpenChange(false);
    } catch (err) {
      toast({ title: "Error", description: err instanceof Error ? err.message : String(err), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
        <SheetHeader className="mb-5">
          <SheetTitle>Apply for Leave</SheetTitle>
          <SheetDescription>Submit a leave request for approval.</SheetDescription>
        </SheetHeader>

        {loading ? (
          <div className="flex justify-center py-16">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Row 1 — Leave type */}
            <div className="space-y-2">
              <Label>Leave Type</Label>
              <Select value={selectedType} onValueChange={setSelectedType}>
                <SelectTrigger>
                  <SelectValue placeholder="Select leave type" />
                </SelectTrigger>
                <SelectContent>
                  {leaveTypes.map((lt) => {
                    const bal = balances.find((b) => b.leave_type_id === lt.id);
                    const rem = bal ? bal.total_allocated - bal.total_used : 0;
                    return (
                      <SelectItem key={lt.id} value={lt.id}>
                        <span className="flex items-center gap-2">
                          {lt.name}
                          <span className="text-muted-foreground text-xs">({rem} days left)</span>
                        </span>
                      </SelectItem>
                    );
                  })}
                </SelectContent>
              </Select>
            </div>

            {/* Row 2 — Start + End date */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="startDate">From</Label>
                <Input
                  id="startDate"
                  type="date"
                  min={todayStr}
                  value={startDate}
                  onChange={(e) => {
                    setStartDate(e.target.value);
                    if (endDate && e.target.value > endDate) setEndDate(e.target.value);
                  }}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="endDate">To</Label>
                <Input
                  id="endDate"
                  type="date"
                  min={startDate || todayStr}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  required
                />
              </div>
            </div>

            {/* Half day — offered whenever a single day is selected */}
            {singleDay && (
              <div className="rounded-lg border px-4 py-3 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <Label htmlFor="halfDay" className="text-sm">Apply as half day</Label>
                    <p className="text-xs text-muted-foreground mt-0.5">Counts as 0.5 day</p>
                  </div>
                  <Switch id="halfDay" checked={isHalfDay} onCheckedChange={setIsHalfDay} />
                </div>
                {isHalfDay && (
                  <Select value={halfPeriod} onValueChange={(v) => setHalfPeriod(v as "first_half" | "second_half")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="first_half">First half</SelectItem>
                      <SelectItem value="second_half">Second half</SelectItem>
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}

            {/* Balance indicator */}
            {selectedType && selectedBalance && (
              <div className="flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
                <Info className="h-4 w-4 text-muted-foreground flex-shrink-0" />
                <span>
                  Balance: <strong>{selectedBalance.total_allocated - selectedBalance.total_used}</strong> of{" "}
                  <strong>{selectedBalance.total_allocated}</strong> days remaining
                </span>
              </div>
            )}

            {/* Days preview — working days only; weekends/holidays excluded */}
            {dayBreakdown.total > 0 && (
              <div className="rounded-lg border px-4 py-3 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium">Total days requested</span>
                  <div className="flex items-center gap-2">
                    <Badge
                      variant={requestedDays === 0 ? "secondary" : hasEnoughBalance ? "default" : "destructive"}
                      className="text-base px-3 py-1"
                    >
                      {halfDayActive ? "Half day (0.5)" : `${requestedDays} day${requestedDays !== 1 ? "s" : ""}`}
                    </Badge>
                    {requestedDays > 0 && !hasEnoughBalance && (
                      <span className="text-xs text-destructive">Exceeds balance</span>
                    )}
                  </div>
                </div>
                {(dayBreakdown.weekendOff > 0 || dayBreakdown.holiday > 0) && (
                  <p className="text-xs text-muted-foreground">
                    {dayBreakdown.total} calendar day{dayBreakdown.total !== 1 ? "s" : ""} selected ·{" "}
                    {[
                      dayBreakdown.weekendOff > 0 ? `${dayBreakdown.weekendOff} non-working` : null,
                      dayBreakdown.holiday > 0
                        ? `${dayBreakdown.holiday} holiday${dayBreakdown.holiday !== 1 ? "s" : ""}`
                        : null,
                    ].filter(Boolean).join(", ")} excluded
                  </p>
                )}
                {requestedDays === 0 && (
                  <p className="text-xs text-destructive">
                    The selected range has no working days. Pick a range that includes at least one working day.
                  </p>
                )}
              </div>
            )}

            {/* Row 3 — Reason */}
            <div className="space-y-2">
              <Label htmlFor="reason">Reason <span className="text-muted-foreground">(optional)</span></Label>
              <Textarea
                id="reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Briefly describe the reason for your leave…"
                rows={3}
              />
            </div>

            <SheetFooter>
              <Button
                type="submit"
                className="w-full"
                disabled={submitting || !hasEnoughBalance || requestedDays === 0 || !selectedType}
              >
                {submitting ? "Submitting…" : "Submit Leave Request"}
              </Button>
            </SheetFooter>
          </form>
        )}
      </SheetContent>
    </Sheet>
  );
}
