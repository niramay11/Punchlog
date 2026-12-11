import { format, parseISO } from "date-fns";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { EmployeeDailyRow } from "@/hooks/useReportData";

// very_late is bright purple in dark mode — the theme's `destructive` is a
// dark desaturated red that disappears there (same fix as StatDelta).
const STATUS_CLASS: Record<EmployeeDailyRow["status"], string> = {
  on_time: "text-[hsl(var(--success))]",
  late: "text-[hsl(var(--warning))]",
  very_late: "text-destructive dark:text-[#A855F7]",
};

/** Employee mode: the per-day punch/hours breakdown, previously export-only. */
export function EmployeeDailyTable({ rows }: { rows: EmployeeDailyRow[] }) {
  if (!rows.length) return null;

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Daily Detail</CardTitle>
        <CardDescription>Every working day in this period, newest first.</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Punch In</TableHead>
                <TableHead>Punch Out</TableHead>
                <TableHead className="text-right">Gross</TableHead>
                <TableHead className="text-right">Effective</TableHead>
                <TableHead className="text-right">Break</TableHead>
                <TableHead className="text-right">Idle</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((d) => (
                <TableRow key={d.date}>
                  <TableCell className="font-medium whitespace-nowrap">{d.date}</TableCell>
                  <TableCell className="whitespace-nowrap">{format(parseISO(d.punchIn), "hh:mm a")}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {d.punchOut ? format(parseISO(d.punchOut), "hh:mm a") : "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{d.grossHours}h</TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{d.effectiveHours}h</TableCell>
                  <TableCell className="text-right tabular-nums">{d.breakHours}h</TableCell>
                  <TableCell className="text-right tabular-nums">{d.idleMinutes}m</TableCell>
                  <TableCell className={cn("whitespace-nowrap font-medium", STATUS_CLASS[d.status])}>
                    {d.statusLabel}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
}
