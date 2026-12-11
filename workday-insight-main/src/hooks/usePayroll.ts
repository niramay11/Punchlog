import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { callAdminApi } from "@/lib/adminApi";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";

export interface PayrollAdjustment {
  id: string;
  user_id: string;
  type: "addition" | "deduction";
  label: string;
  amount: number;
  note: string | null;
}

export interface PayrollItem {
  id: string;
  user_id: string;
  full_name: string;
  department: string | null;
  gross_salary: number;
  total_days_in_period: number;
  payable_days: number;
  present_days: number;
  paid_leave_days: number;
  lop_days: number;
  lop_amount: number;
  overtime_hours: number;
  additions_total: number;
  deductions_total: number;
  net_pay: number;
  adjustments: PayrollAdjustment[];
}

export interface PayrollPeriod {
  id: string;
  period_year: number;
  period_month: number;
  status: "draft" | "finalized";
  pay_days_basis: "calendar_days" | "fixed_30";
  generated_at: string | null;
  finalized_at: string | null;
  reopen_reason: string | null;
}

export interface PayrollRegister {
  period: PayrollPeriod | null;
  items: PayrollItem[];
  missing_compensation: { user_id: string; full_name: string }[];
  employee_count: number;
}

/** How a CTC component's amount is derived from the monthly gross package. */
export type CtcCalc = "percent_of_gross" | "percent_of_basic" | "flat" | "remainder";

export interface CtcComponent {
  id: string;
  name: string;
  calc: CtcCalc;
  /** % for the percent_* bases, ₹/month for `flat`. Unused for `remainder`. */
  value?: number;
}

export const CTC_CALC_LABELS: Record<CtcCalc, string> = {
  percent_of_gross: "% of gross",
  percent_of_basic: "% of basic",
  flat: "Flat ₹/month",
  remainder: "Remainder",
};

/** Short human description of how one component is derived — "40% of gross". */
export function describeCtcCalc(c: Pick<CtcComponent, "calc" | "value">): string {
  if (c.calc === "remainder") return "remainder";
  if (c.calc === "flat") return "flat amount";
  if (c.calc === "percent_of_basic") return `${c.value ?? 0}% of basic`;
  return `${c.value ?? 0}% of gross`;
}

/** Mirrors the column default in migration 20260715010000. */
export const DEFAULT_CTC_COMPONENTS: CtcComponent[] = [
  { id: "basic", name: "Basic", calc: "percent_of_gross", value: 40 },
  { id: "hra", name: "HRA", calc: "percent_of_basic", value: 50 },
  { id: "special", name: "Special Allowance", calc: "remainder" },
];

/** Common Indian CTC components, offered as one-click adds in the editor.
 * Not exhaustive and not prescriptive — a company can name its own. */
export const CTC_PRESETS: Omit<CtcComponent, "id">[] = [
  { name: "Conveyance Allowance", calc: "flat", value: 1600 },
  { name: "Medical Allowance", calc: "flat", value: 1250 },
  { name: "Dearness Allowance", calc: "percent_of_basic", value: 10 },
  { name: "Leave Travel Allowance", calc: "percent_of_basic", value: 10 },
  { name: "Children Education Allowance", calc: "flat", value: 200 },
  { name: "Telephone / Internet", calc: "flat", value: 1000 },
  { name: "Food Allowance", calc: "flat", value: 2200 },
  { name: "Books & Periodicals", calc: "flat", value: 1000 },
  { name: "City Compensatory Allowance", calc: "percent_of_gross", value: 5 },
];

/** A named CTC template employees are assigned to ("Executive", "Intern", …).
 * Structures vary by grade/band — never free-form per individual. */
export interface SalaryStructure {
  id: string;
  name: string;
  components: CtcComponent[];
  is_default: boolean;
}

/** Every salary structure the company has defined; default first. */
export function useSalaryStructures() {
  const { companyId } = useAuth();
  return useQuery({
    queryKey: ["salary_structures", companyId],
    enabled: !!companyId,
    queryFn: async (): Promise<SalaryStructure[]> => {
      // Table postdates the last `supabase gen types` run — cast the builder.
      const { data, error } = await (supabase.from("salary_structures" as any) as any)
        .select("id, name, components, is_default")
        .eq("company_id", companyId)
        .order("is_default", { ascending: false })
        .order("name");
      if (error || !Array.isArray(data)) return [];
      return data as SalaryStructure[];
    },
  });
}

/** The structure an employee is on: their assignment, else the company
 * default, else whatever exists. Null only when none are defined yet. */
export function pickStructure(
  structures: SalaryStructure[],
  assignedId?: string | null,
): SalaryStructure | null {
  if (structures.length === 0) return null;
  return (
    structures.find((s) => s.id === assignedId) ??
    structures.find((s) => s.is_default) ??
    structures[0]
  );
}

export function componentsOf(s: SalaryStructure | null | undefined): CtcComponent[] {
  return s?.components?.length ? s.components : DEFAULT_CTC_COMPONENTS;
}

/** One employee's structure — their assignment resolved against the company's
 * structures. Used by the profile card and the set-salary dialog. */
export function useEmployeeSalaryStructure(userId: string) {
  const { data: structures } = useSalaryStructures();

  const { data: profile } = useQuery({
    queryKey: ["profile_salary_structure", userId],
    enabled: !!userId,
    queryFn: async () => {
      // Column postdates the last `supabase gen types` run — cast the builder.
      const { data } = await (supabase.from("profiles") as any)
        .select("salary_structure_id")
        .eq("user_id", userId)
        .maybeSingle();
      return (data ?? null) as { salary_structure_id: string | null } | null;
    },
  });

  const assignedId = profile?.salary_structure_id ?? null;
  const structure = pickStructure(structures ?? [], assignedId);
  return {
    structures: structures ?? [],
    structure,
    components: componentsOf(structure),
    assignedId,
  };
}

export interface ComputedCtcLine extends CtcComponent {
  amount: number;
}

/**
 * Derive every component's monthly amount from the gross package.
 *
 * Order matters: `percent_of_basic` components resolve against the amount of
 * the component with id `basic`, and the single `remainder` component absorbs
 * whatever is left — so the breakdown always sums exactly to gross, with no
 * rounding drift. If the fixed components over-run the gross, the remainder
 * clamps at 0 and `overrun` reports by how much (the editor blocks saving
 * such a structure, but a stale one can still be rendered).
 */
export function computeCtc(gross: number, components: CtcComponent[]) {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const g = Math.max(0, Number(gross) || 0);

  const amountOf = (c: CtcComponent, basic: number): number => {
    const v = Number(c.value) || 0;
    if (c.calc === "percent_of_gross") return round2((g * v) / 100);
    if (c.calc === "percent_of_basic") return round2((basic * v) / 100);
    if (c.calc === "flat") return round2(v);
    return 0; // remainder — filled in below
  };

  // Basic must resolve first: it's the base for every percent_of_basic line.
  const basicComp = components.find((c) => c.id === "basic");
  const basicAmount = basicComp ? amountOf(basicComp, 0) : 0;

  const lines: ComputedCtcLine[] = components.map((c) => ({
    ...c,
    amount: amountOf(c, basicAmount),
  }));

  const fixedTotal = round2(
    lines.filter((l) => l.calc !== "remainder").reduce((s, l) => s + l.amount, 0),
  );
  const leftover = round2(g - fixedTotal);

  for (const line of lines) {
    if (line.calc === "remainder") line.amount = Math.max(0, leftover);
  }

  return {
    lines,
    total: round2(lines.reduce((s, l) => s + l.amount, 0)),
    /** > 0 when the fixed components exceed the gross package. */
    overrun: leftover < 0 ? round2(-leftover) : 0,
  };
}

/**
 * The breakdown a compensation version was written with.
 *
 * Prefers the frozen snapshot on the row — a version must NEVER recompute from
 * the live structure, or reassigning an employee (or renaming a structure)
 * would silently rewrite past packages. Recomputing is only a fallback for
 * legacy rows written before snapshots existed (pre-20260715030000).
 */
export function resolveBreakdown(
  snapshot: ComputedCtcLine[] | null | undefined,
  gross: number,
  fallback: CtcComponent[],
): ComputedCtcLine[] {
  if (Array.isArray(snapshot) && snapshot.length > 0) return snapshot;
  return computeCtc(gross, fallback).lines;
}

/** Structural problems that must block saving a structure. */
export function validateCtcComponents(components: CtcComponent[]): string | null {
  if (components.length === 0) return "Add at least one component.";
  if (components.some((c) => !c.name.trim())) return "Every component needs a name.";
  const remainders = components.filter((c) => c.calc === "remainder");
  if (remainders.length === 0) {
    return "One component must be the remainder, so the payslip always sums to gross.";
  }
  if (remainders.length > 1) return "Only one component can be the remainder.";
  if (
    components.some((c) => c.calc === "percent_of_basic") &&
    !components.some((c) => c.id === "basic")
  ) {
    return "A “% of basic” component needs a Basic component to reference.";
  }
  const pctOfGross = components
    .filter((c) => c.calc === "percent_of_gross")
    .reduce((s, c) => s + (Number(c.value) || 0), 0);
  if (pctOfGross > 100) return "“% of gross” components add up to more than 100%.";
  return null;
}

/** Month register + the mutations that drive the payroll lifecycle. */
export function usePayroll(year: number, month: number) {
  const queryClient = useQueryClient();
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["payroll_register", year, month] });

  const register = useQuery({
    queryKey: ["payroll_register", year, month],
    queryFn: async () => {
      const res = await callAdminApi("get_payroll_register", { year, month });
      return res?.data as PayrollRegister;
    },
  });

  const generate = useMutation({
    mutationFn: () => callAdminApi("generate_payroll_preview", { year, month }),
    onSuccess: invalidate,
  });

  const addAdjustment = useMutation({
    mutationFn: (data: { period_id: string; user_id: string; type: string; label: string; amount: number; note?: string }) =>
      callAdminApi("add_payroll_adjustment", data),
    onSuccess: invalidate,
  });

  const removeAdjustment = useMutation({
    mutationFn: (adjustment_id: string) =>
      callAdminApi("remove_payroll_adjustment", { adjustment_id }),
    onSuccess: invalidate,
  });

  const finalize = useMutation({
    mutationFn: (period_id: string) => callAdminApi("finalize_payroll", { period_id }),
    onSuccess: invalidate,
  });

  const reopen = useMutation({
    mutationFn: (data: { period_id: string; reason: string }) =>
      callAdminApi("reopen_payroll_period", data),
    onSuccess: invalidate,
  });

  return { register, generate, addAdjustment, removeAdjustment, finalize, reopen };
}
