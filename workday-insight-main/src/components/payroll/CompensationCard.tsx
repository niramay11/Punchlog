import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, parseISO } from "date-fns";
import { IndianRupee, Pencil, History } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { callAdminApi } from "@/lib/adminApi";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";
import { useEmployeeSalaryStructure, resolveBreakdown } from "@/hooks/usePayroll";
import { CompensationDialog, type CompensationVersion } from "@/components/payroll/CompensationDialog";

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

/**
 * Salary card on the admin employee profile (payroll module v1).
 * Shows the current versioned compensation + revision history; the shared
 * CompensationDialog sets/revises it. Admin/HR only — the API rejects
 * everyone else, and the whole card is hidden unless the company has the
 * `payroll` feature.
 */
export function CompensationCard({ userId }: { userId: string }) {
  const { has } = useCompanyFeatures();
  const { structure, components } = useEmployeeSalaryStructure(userId);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const enabled = has("payroll");

  const { data: versions, isLoading } = useQuery({
    queryKey: ["employee_compensation", userId],
    enabled: enabled && !!userId,
    queryFn: async () => {
      const res = await callAdminApi("get_employee_compensation", { user_id: userId });
      return (res?.data ?? []) as CompensationVersion[];
    },
  });

  const current = useMemo(
    () => (versions ?? []).find((v) => v.effective_to === null) ?? null,
    [versions],
  );
  const history = useMemo(
    () => (versions ?? []).filter((v) => v.effective_to !== null),
    [versions],
  );

  if (!enabled) return null;

  const breakdown = current
    ? resolveBreakdown(current.components_snapshot, Number(current.monthly_gross), components)
    : [];

  return (
    <Card className="border border-primary/20 shadow-sm dark:border-0">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <IndianRupee className="h-4 w-4 text-primary" /> Compensation
        </CardTitle>
        <Button size="sm" variant="outline" onClick={() => setDialogOpen(true)}>
          <Pencil className="mr-2 h-3.5 w-3.5" /> {current ? "Revise" : "Set salary"}
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : !current ? (
          <div className="rounded-lg border border-dashed py-8 text-center">
            <p className="text-sm font-medium">No salary set yet</p>
            <p className="text-xs text-muted-foreground mt-1">
              Payroll runs skip this employee until one is added.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Hero: gross + structure + effective date */}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs text-muted-foreground">Monthly gross</p>
                <p className="text-3xl font-bold tabular-nums leading-tight">{inr.format(current.monthly_gross)}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Effective {format(parseISO(current.effective_from), "d MMM yyyy")}
                </p>
              </div>
              {(current.salary_structure_name || structure) && (
                <Badge variant="secondary" className="mt-1">
                  {current.salary_structure_name ?? structure?.name}
                </Badge>
              )}
            </div>

            {structure && current.salary_structure_name &&
              current.salary_structure_name !== structure.name && (
                <p className="text-xs text-muted-foreground">
                  Now assigned to <span className="font-medium text-foreground">{structure.name}</span> —
                  takes effect on the next revision.
                </p>
              )}

            {/* Component breakdown — the snapshot this version was written with */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {breakdown.map((l) => (
                <div key={l.id} className="rounded-lg border bg-muted/40 px-3 py-2">
                  <p className="text-xs text-muted-foreground truncate">{l.name}</p>
                  <p className="text-sm font-semibold tabular-nums">{inr.format(l.amount)}</p>
                </div>
              ))}
            </div>

            {history.length > 0 && (
              <div className="border-t pt-3">
                <button
                  className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
                  onClick={() => setShowHistory((v) => !v)}
                >
                  <History className="h-3.5 w-3.5" />
                  {showHistory ? "Hide" : "Show"} revision history ({history.length})
                </button>
                {showHistory && (
                  <ul className="mt-2 space-y-1 border-l pl-3">
                    {history.map((v) => (
                      <li key={v.id} className="text-xs text-muted-foreground">
                        <span className="font-medium text-foreground tabular-nums">{inr.format(v.monthly_gross)}</span>
                        {" · "}
                        {format(parseISO(v.effective_from), "d MMM yyyy")} – {v.effective_to ? format(parseISO(v.effective_to), "d MMM yyyy") : ""}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>

      <CompensationDialog
        userId={userId}
        current={current}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
      />
    </Card>
  );
}
