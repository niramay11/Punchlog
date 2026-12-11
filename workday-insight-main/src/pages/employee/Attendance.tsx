import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CalendarDays, Wrench, Activity, ArrowDownLeft, ArrowUpRight, Filter } from "lucide-react";
import { format, parseISO, subDays, differenceInMinutes } from "date-fns";
import { getArrivalStatus, parseShiftTime } from "@/lib/shiftUtils";
import { callEmployeeApi } from "@/lib/employeeApi";
import {
  aggregateAttendance,
  formatHours,
  EXPECTED_HOURS_PER_DAY,
  type AttendanceRecord,
  type DayRow,
} from "@/lib/attendanceUtils";
import { useAuth } from "@/hooks/useAuth";
import { VisitTimeline } from "@/components/monitoring/VisitTimeline";
import { toast } from "@/hooks/use-toast";

interface RegRequest {
  id: string;
  shift_date: string;
  status: string;
}

const rangeToDates = (range: string): { start: string; end: string } => {
  const today = new Date();
  const end = format(today, "yyyy-MM-dd");
  if (range === "month") {
    return { start: format(new Date(today.getFullYear(), today.getMonth(), 1), "yyyy-MM-dd"), end };
  }
  return { start: format(subDays(today, parseInt(range, 10)), "yyyy-MM-dd"), end };
};

/** 24h hour/minute → "9:00 AM". */
const fmt12h = (h: number, m = 0) => {
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
};

export default function EmployeeAttendance() {
  const { user, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [requests, setRequests] = useState<RegRequest[]>([]);
  const [shift, setShift] = useState({ startHour: 9, startMinute: 0, endHour: 18 });
  const [range, setRange] = useState("30");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);

  // Activity timeline (own; screenshots intentionally hidden from employees).
  const [activeTimeline, setActiveTimeline] = useState<string | null>(null);

  // Regularize-request dialog
  const [target, setTarget] = useState<DayRow | null>(null);
  const [newPunchIn, setNewPunchIn] = useState("");
  const [newPunchOut, setNewPunchOut] = useState("");
  const [newBreakMinutes, setNewBreakMinutes] = useState("");
  const [reasonCategory, setReasonCategory] = useState("forgot_to_punch");
  const [reasonNote, setReasonNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadRequests = async () => {
    const res = await callEmployeeApi("get_my_regularizations");
    setRequests(res?.data ?? []);
  };

  // Profile (for shift) + requests once.
  useEffect(() => {
    (async () => {
      const profRes = await callEmployeeApi("get_my_profile");
      const sh = profRes?.data?.shifts;
      if (sh?.start_time) {
        const s = parseShiftTime(sh.start_time);
        const e = parseShiftTime(sh.end_time ?? "18:00");
        setShift({ startHour: s.hour, startMinute: s.minute, endHour: e.hour });
      }
      await loadRequests();
    })();
  }, []);

  // Attendance whenever the range changes.
  useEffect(() => {
    setLoading(true);
    const { start, end } = rangeToDates(range);
    callEmployeeApi("get_my_attendance", { start_date: start, end_date: end })
      .then((res) => setRecords(res?.data ?? []))
      .finally(() => setLoading(false));
  }, [range]);

  // Most recent request per shift-day (drives the "Requested" badge + disabling).
  const requestByDate = useMemo(() => {
    const map: Record<string, RegRequest> = {};
    for (const r of requests) {
      if (!map[r.shift_date]) map[r.shift_date] = r; // requests come newest-first
    }
    return map;
  }, [requests]);

  const rows = useMemo(
    () => aggregateAttendance(records, shift.startHour, shift.endHour),
    [records, shift],
  );

  const filtered = useMemo(() => {
    return rows.filter((row) => {
      if (statusFilter === "regularized") return row.isRegularized;
      if (statusFilter === "requested") return requestByDate[row.date]?.status === "pending";
      return true;
    });
  }, [rows, statusFilter, requestByDate]);

  const getGross = (row: DayRow) => {
    if (row.hasActive || !row.lastPunchOut) return null;
    return differenceInMinutes(parseISO(row.lastPunchOut), parseISO(row.firstPunchIn)) / 60;
  };

  // Per-row derived values shared by the desktop table and the mobile card list.
  const getRowMeta = (row: DayRow) => {
    const gross = getGross(row);
    const arrival = getArrivalStatus(row.firstPunchIn, shift.startHour, shift.startMinute, shift.endHour);
    const effective = !row.hasActive && row.effectiveHours > 0 ? row.effectiveHours : null;
    const sessionSpan = row.totalHours;
    const breakHours = gross != null ? Math.max(0, sessionSpan - row.effectiveHours) : null;
    const offlineHours = gross != null ? Math.max(0, gross - sessionSpan) : null;
    const pendingReq = requestByDate[row.date]?.status === "pending";
    return { gross, arrival, effective, breakHours, offlineHours, pendingReq };
  };

  const openRegularize = (row: DayRow) => {
    const breakMin = Math.round(Math.max(0, row.totalHours - row.effectiveHours) * 60);
    setTarget(row);
    setNewPunchIn(format(parseISO(row.firstPunchIn), "HH:mm"));
    setNewPunchOut(row.lastPunchOut ? format(parseISO(row.lastPunchOut), "HH:mm") : "");
    setNewBreakMinutes(String(breakMin));
    setReasonCategory("forgot_to_punch");
    setReasonNote("");
  };

  // Deep-link: /employee/attendance?regularize=<shift-date> opens the dialog
  // for that day once data is loaded (used by the dashboard "Regularize today").
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (autoOpenedRef.current || loading) return;
    const date = searchParams.get("regularize");
    if (!date) return;
    autoOpenedRef.current = true;
    const row = rows.find((r) => r.date === date);
    if (row && !row.isRegularized && requestByDate[row.date]?.status !== "pending") openRegularize(row);
    searchParams.delete("regularize");
    setSearchParams(searchParams, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, rows, requestByDate]);

  const submitRequest = async () => {
    if (!target) return;
    if (!newPunchIn) { toast({ title: "Punch In is required", variant: "destructive" }); return; }
    if (!reasonNote.trim()) { toast({ title: "Please add a reason", variant: "destructive" }); return; }
    // Times are entered for the selected shift day; keep the original date and
    // only change the time. A punch-out at/before punch-in rolls to the next day
    // (overnight shift).
    const inDate = parseISO(target.firstPunchIn);
    const [ih, im] = newPunchIn.split(":").map(Number);
    inDate.setHours(ih, im, 0, 0);
    const inISO = inDate.toISOString();
    let outISO: string | null = null;
    if (newPunchOut) {
      const out = parseISO(target.firstPunchIn);
      const [oh, om] = newPunchOut.split(":").map(Number);
      out.setHours(oh, om, 0, 0);
      if (out <= inDate) out.setDate(out.getDate() + 1);
      outISO = out.toISOString();
    }
    setSubmitting(true);
    try {
      await callEmployeeApi("request_regularization", {
        attendance_id: target.primaryAttendanceId,
        merge_ids: target.attendanceIds,
        shift_date: target.date,
        requested_punch_in: inISO,
        requested_punch_out: outISO,
        requested_break_minutes: newBreakMinutes.trim() === "" ? null : Number(newBreakMinutes),
        reason_category: reasonCategory,
        reason_note: reasonNote.trim(),
      });
      toast({ title: "Request sent", description: "Your correction request was sent to admin / HR." });
      setTarget(null);
      await loadRequests();
    } catch (e) {
      toast({ title: "Could not send request", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="px-3 pt-4 pb-4 sm:px-6 sm:pb-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-xl font-bold sm:text-2xl">Attendance</h1>
        <div className="flex items-center gap-2 flex-wrap sm:gap-3">
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-10 px-0 justify-center gap-1 sm:w-44 sm:px-3 sm:justify-between sm:gap-2">
              <Filter className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
              <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All days</SelectItem>
              <SelectItem value="requested">Pending request</SelectItem>
              <SelectItem value="regularized">Regularized</SelectItem>
            </SelectContent>
          </Select>
          <Select value={range} onValueChange={setRange}>
            <SelectTrigger className="w-10 px-0 justify-center gap-1 sm:w-40 sm:px-3 sm:justify-between sm:gap-2">
              <CalendarDays className="h-4 w-4 shrink-0 text-muted-foreground sm:hidden" />
              <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                <SelectValue />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="0">Today</SelectItem>
              <SelectItem value="7">Last 7 days</SelectItem>
              <SelectItem value="month">This month</SelectItem>
              <SelectItem value="30">Last 30 days</SelectItem>
              <SelectItem value="90">Last 90 days</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : filtered.length === 0 ? (
        <Card className="border-dashed border-2">
          <CardContent className="flex flex-col items-center justify-center py-12">
            <CalendarDays className="h-10 w-10 text-muted-foreground mb-3" />
            <p className="text-muted-foreground font-medium">No attendance records found</p>
            <p className="text-muted-foreground text-sm mt-1">Try a different date range or filter</p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Mobile — compact card list instead of a 9-column scrolling table */}
          <div className="space-y-2 sm:hidden">
            {filtered.map((row) => {
              const meta = getRowMeta(row);
              return (
                <Card key={row.date} className="border shadow-sm dark:border-0">
                  <CardContent className="p-3 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">{format(parseISO(row.firstPunchIn), "EEE, dd MMM")}</span>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {row.isRegularized && (
                          <Badge variant="outline" className="text-[10px] h-5 px-1.5 border-primary/30 text-primary bg-primary/5">
                            Regularized
                          </Badge>
                        )}
                        {meta.pendingReq && (
                          <Badge variant="outline" className="text-[10px] h-5 px-1.5 border-[hsl(var(--warning))]/40 text-[hsl(var(--warning))] bg-[hsl(var(--warning))]/10">
                            Requested
                          </Badge>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center text-xs">
                      <div>
                        <p className="font-medium text-sm">{format(parseISO(row.firstPunchIn), "hh:mm a")}</p>
                        <p className="text-muted-foreground">In</p>
                      </div>
                      <div>
                        <p className="font-medium text-sm">
                          {row.hasActive || !row.lastPunchOut ? "—" : format(parseISO(row.lastPunchOut), "hh:mm a")}
                        </p>
                        <p className="text-muted-foreground">Out</p>
                      </div>
                      <div>
                        <p className="font-medium text-sm">{meta.effective == null ? "—" : formatHours(meta.effective)}</p>
                        <p className="text-muted-foreground">Hours</p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`text-xs font-medium ${meta.arrival.status === "on_time" ? "text-[hsl(var(--success))]" : "text-primary"}`}>
                        {meta.arrival.label}
                      </span>
                      {meta.breakHours != null && meta.breakHours > 0 && (
                        <span className="text-xs text-muted-foreground">· Break {formatHours(meta.breakHours)}</span>
                      )}
                      {meta.offlineHours != null && meta.offlineHours > 0 && (
                        <span className="text-xs text-[hsl(var(--warning))]">· {formatHours(meta.offlineHours)} offline</span>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-1 border-t pt-2">
                      <Button variant="ghost" size="icon" className="h-9 w-9" title="Activity timeline" onClick={() => setActiveTimeline(row.date)}>
                        <Activity className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9"
                        disabled={meta.pendingReq || row.isRegularized}
                        title={row.isRegularized ? "Already regularized" : meta.pendingReq ? "Request pending" : "Request a correction"}
                        onClick={() => openRegularize(row)}
                      >
                        <Wrench className="h-4 w-4" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Desktop / tablet — full table + timeline sidebar, unchanged */}
          <div className="hidden gap-6 sm:flex">
        <Card className="border shadow-sm flex-1 min-w-0 overflow-hidden dark:border-0">
          {/* Light-mode data grid: subtle grey outer border + column/row
              separators for readability. Dark mode keeps its flat look. */}
          <Table className="[&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0 dark:[&_td]:border-r-0 dark:[&_th]:border-r-0">
            <TableHeader>
              <TableRow className="bg-muted/50 dark:bg-transparent">
                <TableHead>Date</TableHead>
                <TableHead>Punch In</TableHead>
                <TableHead>Punch Out</TableHead>
                <TableHead>Effective Hours</TableHead>
                <TableHead>Gross Hours</TableHead>
                <TableHead>Arrival</TableHead>
                <TableHead>Break / Offline</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="w-28 text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((row) => {
                const gross = getGross(row);
                const arrival = getArrivalStatus(row.firstPunchIn, shift.startHour, shift.startMinute, shift.endHour);
                const effective = !row.hasActive && row.effectiveHours > 0 ? row.effectiveHours : null;
                const sessionSpan = row.totalHours;
                const breakHours = gross != null ? Math.max(0, sessionSpan - row.effectiveHours) : null;
                const offlineHours = gross != null ? Math.max(0, gross - sessionSpan) : null;
                const pendingReq = requestByDate[row.date]?.status === "pending";

                return (
                  <TableRow key={row.date}>
                    <TableCell className="whitespace-nowrap font-medium text-sm">
                      {format(parseISO(row.firstPunchIn), "EEE, dd MMM")}
                    </TableCell>
                    <TableCell className="text-sm">{format(parseISO(row.firstPunchIn), "hh:mm a")}</TableCell>
                    <TableCell className="text-sm">
                      {row.hasActive || !row.lastPunchOut
                        ? <span className="text-muted-foreground">—</span>
                        : format(parseISO(row.lastPunchOut), "hh:mm a")}
                    </TableCell>
                    <TableCell>
                      {effective == null ? (
                        <span className="text-sm text-muted-foreground">—</span>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className={`h-2.5 w-2.5 rounded-full flex-shrink-0 ${
                            effective >= EXPECTED_HOURS_PER_DAY ? "bg-[hsl(var(--success))]" : "bg-[hsl(var(--warning))]"
                          }`} />
                          <span className="text-sm font-medium">{formatHours(effective)}</span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm font-medium">{gross != null ? formatHours(gross) : "—"}</TableCell>
                    <TableCell>
                      <span className={`text-sm font-medium ${
                        arrival.status === "on_time" ? "text-[hsl(var(--success))]" : "text-primary"
                      }`}>
                        {arrival.label}
                      </span>
                    </TableCell>
                    <TableCell className="text-sm font-medium">
                      {gross == null ? "—" : (breakHours! <= 0 && offlineHours! <= 0) ? "—" : (
                        <div className="flex flex-col gap-0.5">
                          {breakHours! > 0 && <span>{formatHours(breakHours)}</span>}
                          {offlineHours! > 0 && (
                            <span className="text-xs text-[hsl(var(--warning))]">{formatHours(offlineHours)} offline</span>
                          )}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {row.isRegularized && (
                          <Badge variant="outline" className="text-[10px] h-5 px-1.5 border-primary/30 text-primary bg-primary/5">
                            Regularized
                          </Badge>
                        )}
                        {pendingReq && (
                          <Badge variant="outline" className="text-[10px] h-5 px-1.5 border-[hsl(var(--warning))]/40 text-[hsl(var(--warning))] bg-[hsl(var(--warning))]/10">
                            Requested
                          </Badge>
                        )}
                        {!row.isRegularized && !pendingReq && <span className="text-xs text-muted-foreground">—</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <TooltipProvider delayDuration={300}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8"
                                onClick={() => setActiveTimeline(row.date)}
                              >
                                <Activity className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent side="left">View activity timeline</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-8 w-8"
                                  disabled={pendingReq || row.isRegularized}
                                  onClick={() => openRegularize(row)}
                                >
                                  <Wrench className="h-4 w-4" />
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="left">
                              {row.isRegularized
                                ? "This day has already been regularized"
                                : pendingReq
                                ? "A request is already pending for this day"
                                : "Request a correction from admin / HR"}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>

        {/* Activity timeline sidebar (desktop) */}
        {activeTimeline && user?.id && (
          <div className="hidden lg:block w-80 flex-shrink-0">
            <div className="sticky top-6">
              <VisitTimeline
                userId={user.id}
                fullName={profile?.full_name ?? "You"}
                initialDate={activeTimeline}
                shiftStartHour={shift.startHour}
                shiftEndHour={shift.endHour}
                hideScreenshots
                onClose={() => setActiveTimeline(null)}
              />
            </div>
          </div>
        )}
        </div>
        </>
      )}

      {/* Activity timeline overlay (mobile) */}
      {activeTimeline && user?.id && (
        <div className="lg:hidden fixed inset-0 z-50 bg-background/80 backdrop-blur-sm flex items-end justify-center">
          <div className="w-full max-w-md max-h-[80vh] m-4">
            <VisitTimeline
              userId={user.id}
              fullName={profile?.full_name ?? "You"}
              initialDate={activeTimeline}
              shiftStartHour={shift.startHour}
              shiftEndHour={shift.endHour}
              hideScreenshots
              onClose={() => setActiveTimeline(null)}
            />
          </div>
        </div>
      )}

      {/* Regularize request — right-side panel (Keka-style) */}
      <Sheet open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader className="mb-4">
            <SheetTitle className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-primary" />
              Request Attendance Regularization
            </SheetTitle>
          </SheetHeader>

          {target && (
            <div className="space-y-5">
              {/* Selected date + shift timings */}
              <div className="flex items-start justify-between gap-4 border-b pb-4">
                <div>
                  <p className="text-xs text-muted-foreground">Selected date</p>
                  <p className="mt-0.5 text-sm font-semibold">{format(parseISO(target.firstPunchIn), "dd MMM yyyy")}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-muted-foreground">Shift timings</p>
                  <p className="mt-0.5 text-sm font-semibold">
                    {fmt12h(shift.startHour, shift.startMinute)} – {fmt12h(shift.endHour)}
                  </p>
                </div>
              </div>

              {/* Attendance adjustment */}
              <div className="space-y-3">
                <div>
                  <h4 className="text-sm font-semibold">Attendance Adjustment</h4>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Adjust your punch in / out for this day, then add a note for your reviewer.
                  </p>
                </div>
                <div className="rounded-lg border p-3 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label className="flex items-center gap-1 text-xs">
                        <ArrowDownLeft className="h-3.5 w-3.5 text-[hsl(var(--success))]" /> Punch In
                      </Label>
                      <Input type="time" value={newPunchIn} onChange={(e) => setNewPunchIn(e.target.value)} />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="flex items-center gap-1 text-xs">
                        <ArrowUpRight className="h-3.5 w-3.5 text-primary" /> Punch Out
                        <span className="text-muted-foreground">(optional)</span>
                      </Label>
                      <Input type="time" value={newPunchOut} onChange={(e) => setNewPunchOut(e.target.value)} />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Total Break (minutes)</Label>
                    <Input type="number" min={0} value={newBreakMinutes} onChange={(e) => setNewBreakMinutes(e.target.value)} placeholder="e.g. 45" />
                  </div>
                </div>
              </div>

              {/* Reason */}
              <div className="space-y-1.5">
                <Label className="text-xs">Reason</Label>
                <Select value={reasonCategory} onValueChange={setReasonCategory}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="forgot_to_punch">Forgot to punch</SelectItem>
                    <SelectItem value="system_issue">System issue</SelectItem>
                    <SelectItem value="field_work">Field work / off-site</SelectItem>
                    <SelectItem value="other">Other</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Note */}
              <div className="space-y-1.5">
                <Label className="text-xs">Note <span className="text-destructive">*</span></Label>
                <Textarea
                  value={reasonNote}
                  onChange={(e) => setReasonNote(e.target.value)}
                  placeholder="Enter note"
                  rows={3}
                  className="resize-none"
                />
              </div>
            </div>
          )}

          <SheetFooter className="mt-6">
            <Button variant="outline" onClick={() => setTarget(null)} disabled={submitting}>Cancel</Button>
            <Button onClick={submitRequest} disabled={submitting || !reasonNote.trim()}>
              {submitting ? "Sending…" : "Request"}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
