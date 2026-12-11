import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, UserX } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useSettings } from "@/hooks/useSettings";
import { cn } from "@/lib/utils";
import type { EmployeeSummaryRow } from "@/lib/reportMetrics";

interface EmployeeSummaryTableProps {
  rows: EmployeeSummaryRow[];
  userIdToName: Record<string, string>;
  /** Active non-admin roster — anyone here with no attendance rows is absent. */
  rosterUserIds: string[];
  /** Row click → drill into that employee's report. */
  onSelectEmployee: (userId: string) => void;
}

type SortKey =
  | "name" | "daysPresent" | "daysLate" | "punctualityPercent"
  | "effectiveHours" | "breakHours" | "idleMinutes" | "targetDelta";

const COLUMNS: { key: SortKey; label: string; numeric?: boolean }[] = [
  { key: "name", label: "Employee" },
  { key: "daysPresent", label: "Days", numeric: true },
  { key: "daysLate", label: "Late", numeric: true },
  { key: "punctualityPercent", label: "Punctuality", numeric: true },
  { key: "effectiveHours", label: "Effective", numeric: true },
  { key: "breakHours", label: "Break", numeric: true },
  { key: "idleMinutes", label: "Idle", numeric: true },
  { key: "targetDelta", label: "vs Target", numeric: true },
];

const fmtDelta = (h: number) => `${h > 0 ? "+" : ""}${Math.round(h * 10) / 10}h`;

/**
 * The payroll-ready per-employee table, on the page instead of export-only.
 * Sortable columns, a "vs Target" column derived from expected_hours_per_day,
 * click-to-drill rows, and an absentee strip for roster members with no
 * attendance at all in the window.
 */
export function EmployeeSummaryTable({ rows, userIdToName, rosterUserIds, onSelectEmployee }: EmployeeSummaryTableProps) {
  const { settings } = useSettings();
  const expectedPerDay = Number(settings.data?.expected_hours_per_day || 8);

  const [sortKey, setSortKey] = useState<SortKey>("effectiveHours");
  const [sortDesc, setSortDesc] = useState(true);

  const toggleSort = (key: SortKey) => {
    if (key === sortKey) setSortDesc((d) => !d);
    else {
      setSortKey(key);
      setSortDesc(key !== "name"); // numbers default to biggest-first, names A→Z
    }
  };

  const enriched = useMemo(
    () =>
      rows.map((r) => ({
        ...r,
        name: userIdToName[r.userId] ?? "Unknown",
        targetDelta: Math.round((r.effectiveHours - r.daysPresent * expectedPerDay) * 10) / 10,
      })),
    [rows, userIdToName, expectedPerDay],
  );

  const sorted = useMemo(() => {
    const list = [...enriched].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      const cmp = typeof av === "string" ? av.localeCompare(String(bv)) : Number(av) - Number(bv);
      return sortDesc ? -cmp : cmp;
    });
    return list;
  }, [enriched, sortKey, sortDesc]);

  const absentees = useMemo(() => {
    const present = new Set(rows.map((r) => r.userId));
    return rosterUserIds.filter((id) => !present.has(id)).map((id) => userIdToName[id] ?? "Unknown");
  }, [rows, rosterUserIds, userIdToName]);

  const SortIcon = ({ column }: { column: SortKey }) =>
    column !== sortKey ? (
      <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-40" />
    ) : sortDesc ? (
      <ArrowDown className="ml-1 inline h-3 w-3" />
    ) : (
      <ArrowUp className="ml-1 inline h-3 w-3" />
    );

  return (
    <Card className="border border-primary/30 shadow-sm dark:border-0">
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">Employee Summary</CardTitle>
        <CardDescription>
          One row per employee for this period — click a row to open their report. "vs Target" compares effective hours
          against {expectedPerDay}h/day.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {COLUMNS.map((c) => (
                  <TableHead
                    key={c.key}
                    className={cn("cursor-pointer select-none whitespace-nowrap", c.numeric && "text-right")}
                    onClick={() => toggleSort(c.key)}
                  >
                    {c.label}
                    <SortIcon column={c.key} />
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.map((r) => (
                <TableRow
                  key={r.userId}
                  className="cursor-pointer"
                  title={`View ${r.name}'s report`}
                  onClick={() => onSelectEmployee(r.userId)}
                >
                  <TableCell className="font-medium whitespace-nowrap">
                    {r.name}
                    <span className="ml-2 text-xs text-muted-foreground">avg in {r.avgPunchInLabel}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{r.daysPresent}</TableCell>
                  {/* Bright purple in dark mode — the theme's `destructive` is a
                      dark desaturated red that disappears there (same fix as
                      StatDelta / InsightStrip). */}
                  <TableCell className={cn("text-right tabular-nums", r.daysLate > 0 && "font-semibold text-destructive dark:text-[#A855F7]")}>
                    {r.daysLate}
                  </TableCell>
                  <TableCell
                    className={cn(
                      "text-right tabular-nums font-medium",
                      r.punctualityPercent >= 80
                        ? "text-[hsl(var(--success))]"
                        : r.punctualityPercent >= 60
                          ? "text-[hsl(var(--warning))]"
                          : "text-destructive dark:text-[#A855F7]",
                    )}
                  >
                    {r.punctualityPercent}%
                  </TableCell>
                  <TableCell className="text-right tabular-nums font-semibold">{r.effectiveHours}h</TableCell>
                  <TableCell className="text-right tabular-nums">{r.breakHours}h</TableCell>
                  <TableCell className="text-right tabular-nums">{r.idleMinutes}m</TableCell>
                  <TableCell
                    className={cn(
                      "text-right tabular-nums font-medium",
                      r.targetDelta >= 0 ? "text-[hsl(var(--success))]" : "text-destructive dark:text-[#A855F7]",
                    )}
                  >
                    {fmtDelta(r.targetDelta)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {absentees.length > 0 && (
          <div className="mt-4 rounded-lg border border-dashed p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              <UserX className="h-3.5 w-3.5" />
              Never punched in this period ({absentees.length})
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {absentees.slice(0, 15).map((name) => (
                <span key={name} className="rounded-full bg-muted px-2.5 py-0.5 text-xs">{name}</span>
              ))}
              {absentees.length > 15 && (
                <span className="rounded-full px-2.5 py-0.5 text-xs text-muted-foreground">
                  +{absentees.length - 15} more
                </span>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
