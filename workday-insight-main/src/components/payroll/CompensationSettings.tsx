import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { IndianRupee, Plus, Save, Trash2, RotateCcw, Star } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";
import {
  useSalaryStructures, computeCtc, validateCtcComponents, describeCtcCalc,
  componentsOf,
  CTC_CALC_LABELS, CTC_PRESETS, DEFAULT_CTC_COMPONENTS,
  type CtcComponent, type CtcCalc,
} from "@/hooks/usePayroll";

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

/** Sample package the structure preview is costed against. */
const PREVIEW_GROSS = 50000;

/** kebab id from a component name, uniquified against the existing list. */
function componentId(name: string, taken: Set<string>): string {
  const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "component";
  let id = base;
  let n = 2;
  while (taken.has(id)) id = `${base}_${n++}`;
  return id;
}

/**
 * Salary structures: the named CTC templates employees are assigned to
 * ("Executive", "Staff", "Intern"…). Each defines the component list a gross
 * package splits into — basic/HRA/special by default, plus conveyance,
 * medical, LTA or anything custom, each a % of gross, % of basic, or flat
 * amount, with exactly one remainder so a payslip always sums to gross.
 *
 * Deliberately per-STRUCTURE, not per-employee: within a grade every package
 * follows identical rules, which is what keeps payroll auditable. Employees
 * are assigned a structure in the list below (or in the set-salary dialog).
 *
 * Stored in `salary_structures` (migration 20260715020000).
 */
function SalaryStructuresEditor() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const { data: structures, isLoading } = useSalaryStructures();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Local draft of the selected structure; saved as a whole.
  const [draftName, setDraftName] = useState<string | null>(null);
  const [draftComponents, setDraftComponents] = useState<CtcComponent[] | null>(null);

  const selected = useMemo(
    () => (structures ?? []).find((s) => s.id === selectedId) ?? (structures ?? [])[0] ?? null,
    [structures, selectedId],
  );

  // Reset the draft whenever the selection changes to a different structure.
  useEffect(() => {
    setDraftName(null);
    setDraftComponents(null);
  }, [selected?.id]);

  const name = draftName ?? selected?.name ?? "";
  const components = draftComponents ?? componentsOf(selected);
  const dirty =
    !!selected &&
    (name !== selected.name ||
      JSON.stringify(components) !== JSON.stringify(componentsOf(selected)));

  const error = validateCtcComponents(components);
  const preview = computeCtc(PREVIEW_GROSS, components);
  const blocking =
    (!name.trim() ? "Give the structure a name." : null) ??
    error ??
    (preview.overrun > 0
      ? `Components exceed a ${inr.format(PREVIEW_GROSS)} package by ${inr.format(preview.overrun)} — lower the fixed amounts or percentages.`
      : null);

  const patch = (i: number, next: Partial<CtcComponent>) =>
    setDraftComponents(components.map((c, idx) => (idx === i ? { ...c, ...next } : c)));

  const addComponent = (preset?: Omit<CtcComponent, "id">) => {
    const taken = new Set(components.map((c) => c.id));
    const base = preset ?? { name: "", calc: "flat" as CtcCalc, value: 0 };
    const id = componentId(preset?.name ?? `component_${components.length + 1}`, taken);
    // Keep the remainder line last — it absorbs whatever the others leave.
    const rest = components.filter((c) => c.calc !== "remainder");
    const remainder = components.filter((c) => c.calc === "remainder");
    setDraftComponents([...rest, { ...base, id }, ...remainder]);
  };

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["salary_structures"] });

  const saveStructure = useMutation({
    mutationFn: async () => {
      if (!selected) return;
      if (blocking) throw new Error(blocking);
      const { error: err } = await (supabase.from("salary_structures" as any) as any)
        .update({ name: name.trim(), components })
        .eq("id", selected.id);
      if (err) throw err;
    },
    onSuccess: () => {
      invalidate();
      setDraftName(null);
      setDraftComponents(null);
      toast({ title: "Structure saved", description: "Applies to salaries set or revised from now on." });
    },
    onError: (err: Error) =>
      toast({ title: "Could not save structure", description: err.message, variant: "destructive" }),
  });

  const addStructure = useMutation({
    mutationFn: async () => {
      const taken = new Set((structures ?? []).map((s) => s.name.toLowerCase()));
      let label = "New structure";
      let n = 2;
      while (taken.has(label.toLowerCase())) label = `New structure ${n++}`;
      const { data, error: err } = await (supabase.from("salary_structures" as any) as any)
        .insert({
          company_id: companyId,
          name: label,
          components: DEFAULT_CTC_COMPONENTS,
          is_default: (structures ?? []).length === 0,
        })
        .select("id")
        .single();
      if (err) throw err;
      return data as { id: string };
    },
    onSuccess: (created) => {
      invalidate();
      if (created?.id) setSelectedId(created.id);
      toast({ title: "Structure added", description: "Name it and set its components." });
    },
    onError: (err: Error) =>
      toast({ title: "Could not add structure", description: err.message, variant: "destructive" }),
  });

  const makeDefault = useMutation({
    mutationFn: async () => {
      if (!selected) return;
      // Only one default per company (enforced by a partial unique index) —
      // clear the old one before setting the new.
      const { error: clearErr } = await (supabase.from("salary_structures" as any) as any)
        .update({ is_default: false })
        .eq("company_id", companyId)
        .eq("is_default", true);
      if (clearErr) throw clearErr;
      const { error: setErr } = await (supabase.from("salary_structures" as any) as any)
        .update({ is_default: true })
        .eq("id", selected.id);
      if (setErr) throw setErr;
    },
    onSuccess: () => {
      invalidate();
      toast({ title: "Default structure updated", description: "Employees with no explicit structure use it." });
    },
    onError: (err: Error) =>
      toast({ title: "Could not set default", description: err.message, variant: "destructive" }),
  });

  const deleteStructure = useMutation({
    mutationFn: async () => {
      if (!selected) return;
      // Assigned employees fall back to the default (FK is ON DELETE SET NULL).
      const { error: err } = await (supabase.from("salary_structures" as any) as any)
        .delete()
        .eq("id", selected.id);
      if (err) throw err;
    },
    onSuccess: () => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["compensation_overview_employees"] });
      setSelectedId(null);
      toast({ title: "Structure removed", description: "Employees on it fall back to the default." });
    },
    onError: (err: Error) =>
      toast({ title: "Could not remove structure", description: err.message, variant: "destructive" }),
  });

  const unusedPresets = CTC_PRESETS.filter(
    (p) => !components.some((c) => c.name.toLowerCase() === p.name.toLowerCase()),
  );

  return (
    <div className="rounded-lg border bg-muted/30 p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Salary structures</p>
          <p className="text-xs text-muted-foreground mt-0.5">
            Named CTC templates for different grades — an intern's package needn't look like an
            executive's. Employees are assigned one below; new and revised salaries follow it.
          </p>
        </div>
        {dirty && (
          <Button variant="ghost" size="sm" onClick={() => { setDraftName(null); setDraftComponents(null); }}>
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Discard
          </Button>
        )}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Loading...</p>
      ) : (structures ?? []).length === 0 ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">
            No salary structures yet. Add one to define how a package splits into components.
          </p>
          <Button size="sm" onClick={() => addStructure.mutate()} disabled={addStructure.isPending}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Add structure
          </Button>
        </div>
      ) : (
        <>
          {/* Which structure am I editing */}
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label className="text-xs">Structure</Label>
              <Select value={selected?.id ?? ""} onValueChange={setSelectedId}>
                <SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(structures ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}{s.is_default ? " · default" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1 flex-1 min-w-[12rem]">
              <Label className="text-xs">Name</Label>
              <Input
                value={name}
                placeholder="e.g. Executive, Staff, Intern"
                onChange={(e) => setDraftName(e.target.value)}
              />
            </div>
            <Button variant="outline" size="sm" onClick={() => addStructure.mutate()} disabled={addStructure.isPending}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> New
            </Button>
            {selected && !selected.is_default && (
              <>
                <Button variant="outline" size="sm" onClick={() => makeDefault.mutate()} disabled={makeDefault.isPending}>
                  <Star className="mr-1.5 h-3.5 w-3.5" /> Make default
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 text-destructive"
                  onClick={() => deleteStructure.mutate()}
                  disabled={deleteStructure.isPending}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </>
            )}
            {selected?.is_default && (
              <Badge variant="secondary" className="mb-1.5 gap-1">
                <Star className="h-3 w-3" /> Default
              </Badge>
            )}
          </div>

          {/* Column headers (desktop) */}
          <div className="hidden sm:grid grid-cols-[1fr_10rem_7rem_7rem_2rem] gap-2 px-1 pt-1">
            <Label className="text-xs text-muted-foreground">Component</Label>
            <Label className="text-xs text-muted-foreground">Calculated as</Label>
            <Label className="text-xs text-muted-foreground">Value</Label>
            <Label className="text-xs text-muted-foreground text-right">
              On {inr.format(PREVIEW_GROSS)}
            </Label>
            <span />
          </div>

          <div className="space-y-2">
            {components.map((c, i) => {
              const isRemainder = c.calc === "remainder";
              const line = preview.lines[i];
              return (
                <div
                  key={c.id}
                  className="grid grid-cols-2 sm:grid-cols-[1fr_10rem_7rem_7rem_2rem] gap-2 items-center"
                >
                  <Input
                    className="col-span-2 sm:col-span-1"
                    value={c.name}
                    placeholder="e.g. Conveyance Allowance"
                    onChange={(e) => patch(i, { name: e.target.value })}
                  />
                  <Select
                    value={c.calc}
                    onValueChange={(v) =>
                      patch(i, { calc: v as CtcCalc, value: v === "remainder" ? undefined : (c.value ?? 0) })
                    }
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(CTC_CALC_LABELS) as CtcCalc[]).map((k) => (
                        <SelectItem
                          key={k}
                          value={k}
                          // Only one remainder allowed — block it on other rows.
                          disabled={k === "remainder" && !isRemainder && components.some((x) => x.calc === "remainder")}
                        >
                          {CTC_CALC_LABELS[k]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {isRemainder ? (
                    <Input value="Auto" disabled />
                  ) : (
                    <Input
                      type="number"
                      min={0}
                      value={c.value ?? 0}
                      onChange={(e) => patch(i, { value: Number(e.target.value) })}
                    />
                  )}
                  <span className="text-right text-sm font-medium tabular-nums">
                    {inr.format(line?.amount ?? 0)}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-destructive justify-self-end"
                    onClick={() => setDraftComponents(components.filter((_, idx) => idx !== i))}
                    disabled={components.length <= 1}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => addComponent()}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add component
            </Button>
            {unusedPresets.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm">Add a common one…</Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-64">
                  {unusedPresets.map((p) => (
                    <DropdownMenuItem key={p.name} onSelect={() => addComponent(p)}>
                      <span className="flex-1">{p.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {p.calc === "flat" ? inr.format(p.value ?? 0) : describeCtcCalc(p)}
                      </span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              Total {inr.format(preview.total)} of {inr.format(PREVIEW_GROSS)}
            </span>
          </div>

          {blocking ? (
            <p className="text-xs text-destructive">{blocking}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              Statutory deductions (PF, ESI, PT, TDS) aren't part of a CTC template —
              they're computed at run time and arrive with the statutory release.
            </p>
          )}

          <Button
            size="sm"
            onClick={() => saveStructure.mutate()}
            disabled={saveStructure.isPending || !!blocking || !dirty}
          >
            <Save className="mr-2 h-3.5 w-3.5" /> {saveStructure.isPending ? "Saving…" : "Save structure"}
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * Settings → Salaries: company-wide salary STRUCTURES (CTC templates) only.
 * Per-employee salaries are set/revised on the employee profile page
 * (CompensationCard) — this section deliberately holds just the templates
 * those salaries are built from, so there's one place for each job.
 * Hidden unless the company has the `payroll` feature.
 */
export function CompensationSettings() {
  const { has } = useCompanyFeatures();
  if (!has("payroll")) return null;

  return (
    <Card className="border-primary/30 shadow-sm dark:border-0">
      <CardHeader>
        <CardTitle className="text-lg flex items-center gap-2">
          <IndianRupee className="h-5 w-5" /> Salary structures
        </CardTitle>
        <CardDescription>
          The CTC templates a gross package splits into. Assign a structure and set each
          employee's salary from their profile page.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <SalaryStructuresEditor />
      </CardContent>
    </Card>
  );
}
