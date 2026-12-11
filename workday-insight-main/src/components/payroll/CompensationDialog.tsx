import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { format, startOfMonth, addMonths } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { callAdminApi } from "@/lib/adminApi";
import {
  useEmployeeSalaryStructure, pickStructure, componentsOf,
  computeCtc, describeCtcCalc, type ComputedCtcLine,
} from "@/hooks/usePayroll";

export interface CompensationVersion {
  id: string;
  monthly_gross: number;
  basic_amount: number;
  hra_amount: number;
  special_allowance_amount: number;
  effective_from: string;
  effective_to: string | null;
  created_at: string;
  /** Frozen at write time — see migration 20260715030000. A version never
   * recomputes from `salary_structures`, so reassigning or renaming a
   * structure can't rewrite an existing breakdown. */
  salary_structure_id?: string | null;
  salary_structure_name?: string | null;
  components_snapshot?: ComputedCtcLine[] | null;
}

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

/**
 * Set/revise salary dialog (payroll module v1). Shared by the employee
 * profile CompensationCard and the Settings → Salaries section — versioning
 * (closing the open row, inserting the new one) happens server-side in
 * `set_employee_compensation`.
 *
 * The admin picks the employee's salary structure and enters the monthly
 * gross; every component (basic, HRA, conveyance, LTA, … whatever that
 * structure defines) is derived from it rather than entered free-form, so
 * every package on a given structure follows identical rules.
 */
export function CompensationDialog({ userId, employeeName, current, open, onOpenChange }: {
  userId: string;
  employeeName?: string;
  current: CompensationVersion | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const { structures, assignedId } = useEmployeeSalaryStructure(userId);
  const [gross, setGross] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [structureId, setStructureId] = useState<string | null>(null);

  // Re-seed the form every time the dialog opens. First set defaults to
  // today; a revision defaults to the 1st of next month so raises land on
  // a clean payroll boundary by default.
  useEffect(() => {
    if (!open) return;
    setGross(current ? String(current.monthly_gross) : "");
    setStructureId(null);
    setEffectiveFrom(
      current
        ? format(startOfMonth(addMonths(new Date(), 1)), "yyyy-MM-dd")
        : format(new Date(), "yyyy-MM-dd"),
    );
  }, [open, current]);

  // structureId === null means "untouched" — fall back to the employee's
  // assignment, then the company default.
  const effectiveStructure = pickStructure(structures, structureId ?? assignedId);
  const grossNum = Number(gross) || 0;
  const { lines, overrun } = computeCtc(grossNum, componentsOf(effectiveStructure));
  const amountOf = (id: string) => lines.find((l) => l.id === id)?.amount ?? 0;

  const save = useMutation({
    mutationFn: async () => {
      // Structure assignment lives on the profile, so it survives salary
      // revisions and drives every future breakdown for this employee.
      if (effectiveStructure && effectiveStructure.id !== assignedId) {
        const { error } = await (supabase.from("profiles") as any)
          .update({ salary_structure_id: effectiveStructure.id })
          .eq("user_id", userId);
        if (error) throw error;
      }

      const res = await callAdminApi("set_employee_compensation", {
        user_id: userId,
        monthly_gross: grossNum,
        salary_structure_id: effectiveStructure?.id ?? null,
        // basic/HRA are a fallback for the pre-structure API; the updated
        // function recomputes them from the structure server-side.
        basic_amount: amountOf("basic"),
        hra_amount: amountOf("hra"),
        effective_from: effectiveFrom,
      });

      // The version must carry its own frozen breakdown, so a later structure
      // change can't rewrite it. An admin-api that predates migration
      // 20260715030000 won't have written one — fill it in here so the
      // snapshot is never silently skipped. No-op once that API is deployed.
      const row = res?.data as CompensationVersion | undefined;
      if (row?.id && !row.components_snapshot && effectiveStructure) {
        const { error } = await (supabase.from("employee_compensation" as any) as any)
          .update({
            salary_structure_id: effectiveStructure.id,
            salary_structure_name: effectiveStructure.name,
            components_snapshot: lines,
          })
          .eq("id", row.id);
        if (error) throw error;
      }
      return res;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employee_compensation", userId] });
      queryClient.invalidateQueries({ queryKey: ["profile_salary_structure", userId] });
      queryClient.invalidateQueries({ queryKey: ["compensation_overview"] });
      queryClient.invalidateQueries({ queryKey: ["compensation_overview_employees"] });
      // The Payroll page auto-regenerates a draft when it sees an employee
      // who was skipped for lacking a salary now has one.
      queryClient.invalidateQueries({ queryKey: ["payroll_register"] });
      onOpenChange(false);
      toast({ title: current ? "Salary revised" : "Salary set" });
    },
    onError: (err: Error) =>
      toast({ title: "Could not save salary", description: err.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {current ? "Revise salary" : "Set salary"}
            {employeeName ? ` — ${employeeName}` : ""}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="comp-gross">Monthly gross (₹)</Label>
              <Input
                id="comp-gross"
                type="number"
                min="1"
                value={gross}
                onChange={(e) => setGross(e.target.value)}
                placeholder="e.g. 50000"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Salary structure</Label>
              {structures.length > 0 ? (
                <Select
                  value={effectiveStructure?.id ?? ""}
                  onValueChange={setStructureId}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {structures.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.name}{s.is_default ? " · default" : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input value="Default" disabled />
              )}
            </div>
          </div>

          {/* Breakdown preview — every component of the chosen structure. */}
          <div className="rounded-md bg-muted/50 px-3 py-2.5 space-y-2">
            <p className="text-xs font-semibold text-foreground">Monthly breakdown</p>
            <ul className="space-y-1">
              {lines.map((l) => (
                <li key={l.id} className="flex items-baseline justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate">
                    {l.name}
                    <span className="text-muted-foreground"> · {describeCtcCalc(l)}</span>
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">{inr.format(l.amount)}</span>
                </li>
              ))}
            </ul>
            <div className="flex items-baseline justify-between gap-3 border-t pt-1.5 text-xs font-semibold">
              <span>Gross</span>
              <span className="tabular-nums">{inr.format(grossNum)}</span>
            </div>
            {overrun > 0 ? (
              <p className="text-xs text-destructive">
                Fixed components exceed this package by {inr.format(overrun)}. Raise the gross,
                or fix the structure in Settings → Salaries.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Components come from the structure — edit them in Settings → Salaries.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="comp-from">Effective from</Label>
            <Input
              id="comp-from"
              type="date"
              value={effectiveFrom}
              min={current?.effective_from}
              onChange={(e) => setEffectiveFrom(e.target.value)}
            />
            {current && (
              <p className="text-xs text-muted-foreground">
                Days before this date stay on the previous salary in payroll.
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            onClick={() => save.mutate()}
            disabled={save.isPending || !grossNum || !effectiveFrom || overrun > 0}
          >
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
