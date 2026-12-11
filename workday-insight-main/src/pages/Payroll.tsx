import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { useQuery } from "@tanstack/react-query";
import {
  Wallet, ChevronLeft, ChevronRight, RefreshCw, Lock, LockOpen, AlertTriangle,
  Plus, Trash2, UserX, CalendarX, TrendingDown, Users, IndianRupee, FileDown, Download, FileSpreadsheet,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import {
  buildPayslipInput, downloadPayslips, loadImageAsDataUrl, type PayslipInput,
} from "@/lib/payslip";
import { exportPayrollWorkbook } from "@/lib/payrollExport";
import { generateBankExport, listBankFormats, type PayoutRow } from "@/lib/bankExport";
import { AppLayout } from "@/components/layout/AppLayout";
import { CompensationSettings } from "@/components/payroll/CompensationSettings";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { usePayroll, type PayrollItem } from "@/hooks/usePayroll";
import { cn } from "@/lib/utils";

const inr = new Intl.NumberFormat("en-IN", {
  style: "currency", currency: "INR", maximumFractionDigits: 0,
});
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// Sales-demo tenant: its payroll data is hand-seeded for the current month
// only — navigating to another month would just show an empty "no payroll
// run" state. Hide the month nav for this company so it always stays put.
const DEMO_COMPANY_ID = "2e7b3f6c-662a-4ef7-b83d-b382c466bb03";

/** Open compensation row, with the frozen breakdown a payslip needs. */
interface CompRow {
  user_id: string;
  effective_from: string;
  monthly_gross: number;
  basic_amount: number;
  hra_amount: number;
  special_allowance_amount: number;
  salary_structure_name: string | null;
  components_snapshot: { id?: string; name: string; amount: number }[] | null;
}

/** Beneficiary details for the bank transfer files. */
interface BankInfo {
  user_id: string;
  account_holder_name: string | null;
  account_number: string | null;
  ifsc: string | null;
  bank_name: string | null;
}

/**
 * Payroll — exception-first month view (see PAYROLL_MODULE_PLAN.md).
 * The admin's job here is: generate → resolve exception cards → finalize.
 * Every number is a snapshot from attendance + approved paid leave; nothing
 * is entered by hand except adjustments.
 */
export default function Payroll() {
  const { role, companyId } = useAuth();
  const isDemoCompany = companyId === DEMO_COMPANY_ID;
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1); // 1-based

  const { register, generate, addAdjustment, removeAdjustment, finalize, reopen } = usePayroll(year, month);
  const data = register.data;
  const period = data?.period ?? null;
  const items = useMemo(() => data?.items ?? [], [data]);
  const finalized = period?.status === "finalized";

  // Row filter driven by the exception cards. null = show everyone.
  const [filter, setFilter] = useState<"lop" | "negative" | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<PayrollItem | null>(null);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");

  // Salary structures — collapsed by default (it's a big template editor,
  // rarely needed next to the month's register); the header button opens it
  // and scrolls it into view.
  const [showSalaryStructures, setShowSalaryStructures] = useState(false);
  const salaryStructuresRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (showSalaryStructures) {
      salaryStructuresRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [showSalaryStructures]);

  // Adjustment form
  const [adjType, setAdjType] = useState<"addition" | "deduction">("addition");
  const [adjLabel, setAdjLabel] = useState("");
  const [adjAmount, setAdjAmount] = useState("");

  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;
  const stepMonth = (dir: -1 | 1) => {
    setFilter(null);
    const d = new Date(year, month - 1 + dir, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth() + 1);
  };

  // Live salary lookup (open compensation rows, RLS-scoped to admin/hr).
  // The register's "missing" list is a snapshot from the last generation —
  // this tells us who has since gotten a salary so the draft can catch up.
  // The breakdown columns also feed payslip generation for a finalized month.
  const { data: openComps } = useQuery({
    queryKey: ["compensation_overview", "open", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      // Table postdates the last `supabase gen types` run — cast the builder.
      const { data, error } = await (supabase.from("employee_compensation" as any) as any)
        .select("user_id, effective_from, monthly_gross, basic_amount, hra_amount, special_allowance_amount, salary_structure_name, components_snapshot")
        .eq("company_id", companyId)
        .is("effective_to", null);
      if (error) throw error;
      return data as CompRow[];
    },
  });
  const salaryEffectiveByUser = useMemo(
    () => new Map((openComps ?? []).map((c) => [c.user_id, c.effective_from])),
    [openComps],
  );
  const compByUser = useMemo(
    () => new Map((openComps ?? []).map((c) => [c.user_id, c])),
    [openComps],
  );

  // Company branding for the payslip header (best-effort; no logo is fine).
  const { data: company } = useQuery({
    queryKey: ["company_profile", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase
        .from("companies")
        .select("name, logo_url")
        .eq("id", companyId)
        .maybeSingle();
      return (data ?? { name: "", logo_url: null }) as { name: string; logo_url: string | null };
    },
  });

  // Employee bank details (RLS: admin/hr only) → fills the beneficiary
  // account / IFSC columns of bank transfer files and the Bank Advice sheet.
  const { data: bankDetails } = useQuery({
    queryKey: ["bank_details_overview", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      // Table postdates the last `supabase gen types` run — cast the builder.
      const { data, error } = await (supabase.from("employee_bank_details" as any) as any)
        .select("user_id, account_holder_name, account_number, ifsc, bank_name")
        .eq("company_id", companyId);
      if (error) throw error;
      return data as BankInfo[];
    },
  });
  const bankByUser = useMemo(
    () => new Map((bankDetails ?? []).map((b) => [b.user_id, b])),
    [bankDetails],
  );

  const daysInMonth = new Date(year, month, 0).getDate();
  const periodEnd = `${year}-${String(month).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;

  // Exceptions (computed client-side from the register — the cards ARE the review).
  const missing = useMemo(() => data?.missing_compensation ?? [], [data]);
  // Skipped from the run but salaried now → the draft is stale, regenerate.
  const staleMissing = useMemo(
    () => missing.filter((m) => {
      const eff = salaryEffectiveByUser.get(m.user_id);
      return !!eff && eff <= periodEnd;
    }),
    [missing, salaryEffectiveByUser, periodEnd],
  );

  // Drafts stay live, finalized months stay frozen: regenerate silently once
  // per visit to a draft month (fresh attendance/leave), and again whenever a
  // skipped employee gains a salary covering the month. Both are keyed so a
  // regeneration that doesn't resolve anything can't loop.
  const visitRegenFor = useRef<string | null>(null);
  const staleRegenFor = useRef<string | null>(null);
  useEffect(() => {
    const key = `${year}-${month}`;
    if (!period || finalized || generate.isPending) return;
    if (visitRegenFor.current !== key) {
      visitRegenFor.current = key;
      staleRegenFor.current = null;
      generate.mutate(undefined, {});
      return;
    }
    if (staleMissing.length === 0) {
      // Heal succeeded (or nothing to heal) — re-arm for later salary edits.
      if (staleRegenFor.current === key) staleRegenFor.current = null;
      return;
    }
    if (staleRegenFor.current === key) return; // regen didn't resolve it — don't loop
    staleRegenFor.current = key;
    generate.mutate(undefined, {
      onSuccess: () =>
        toast({ title: "Draft updated", description: "Included employees whose salary was set after the last generation." }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, finalized, generate.isPending, staleMissing.length, year, month]);

  const highLop = useMemo(() => items.filter((i) => i.lop_days >= 3), [items]);
  const negative = useMemo(() => items.filter((i) => i.net_pay < 0), [items]);
  const visibleItems = useMemo(() => {
    if (filter === "lop") return items.filter((i) => i.lop_days >= 3);
    if (filter === "negative") return items.filter((i) => i.net_pay < 0);
    return items;
  }, [items, filter]);

  const totalNet = useMemo(() => items.reduce((s, i) => s + Number(i.net_pay), 0), [items]);
  const totalLop = useMemo(() => items.reduce((s, i) => s + Number(i.lop_amount), 0), [items]);
  const totalGross = useMemo(() => items.reduce((s, i) => s + Number(i.gross_salary), 0), [items]);

  const onGenerate = () =>
    generate.mutate(undefined, {
      onSuccess: () => toast({ title: period ? "Register regenerated" : "Draft register generated" }),
      onError: (e: Error) => toast({ title: "Could not generate", description: e.message, variant: "destructive" }),
    });

  const openAdjust = (item: PayrollItem) => {
    setAdjType("addition");
    setAdjLabel("");
    setAdjAmount("");
    setAdjustTarget(item);
  };

  const submitAdjustment = () => {
    if (!adjustTarget || !period) return;
    addAdjustment.mutate(
      {
        period_id: period.id,
        user_id: adjustTarget.user_id,
        type: adjType,
        label: adjLabel,
        amount: Number(adjAmount),
      },
      {
        onSuccess: () => {
          toast({ title: "Adjustment added" });
          setAdjLabel("");
          setAdjAmount("");
        },
        onError: (e: Error) => toast({ title: "Could not add adjustment", description: e.message, variant: "destructive" }),
      },
    );
  };

  // Keep the adjustment dialog's item in sync with refetched data.
  const adjustItem = adjustTarget ? items.find((i) => i.user_id === adjustTarget.user_id) ?? adjustTarget : null;

  // ── Payslips (finalized months only) ──
  // The logo is fetched once and reused across every payslip in the run.
  const logoRef = useRef<{ url: string | null; dataUrl: string | null }>({ url: null, dataUrl: null });
  const [payslipBusy, setPayslipBusy] = useState<string | null>(null); // user_id or "all"

  const companyForPayslip = async () => {
    const url = company?.logo_url ?? null;
    if (logoRef.current.url !== url) {
      logoRef.current = { url, dataUrl: await loadImageAsDataUrl(url) };
    }
    return { name: company?.name || "Company", logoDataUrl: logoRef.current.dataUrl };
  };

  const buildFor = (list: PayrollItem[], co: { name: string; logoDataUrl: string | null }): PayslipInput[] =>
    list.map((it) => buildPayslipInput(it, { month, year }, co, compByUser.get(it.user_id) as any));

  const slug = (s: string) => s.replace(/[^\w.-]+/g, "_").replace(/^_|_$/g, "") || "employee";

  const downloadOne = async (item: PayrollItem) => {
    setPayslipBusy(item.user_id);
    try {
      const co = await companyForPayslip();
      downloadPayslips(buildFor([item], co), `Payslip_${slug(item.full_name)}_${MONTHS[month - 1]}_${year}.pdf`);
    } catch (e) {
      toast({ title: "Could not build payslip", description: (e as Error).message, variant: "destructive" });
    } finally {
      setPayslipBusy(null);
    }
  };

  const downloadAll = async () => {
    if (items.length === 0) return;
    setPayslipBusy("all");
    try {
      const co = await companyForPayslip();
      downloadPayslips(buildFor(items, co), `Payslips_${MONTHS[month - 1]}_${year}.pdf`);
      toast({ title: `${items.length} payslips downloaded` });
    } catch (e) {
      toast({ title: "Could not build payslips", description: (e as Error).message, variant: "destructive" });
    } finally {
      setPayslipBusy(null);
    }
  };

  // ── Export engine (register + per-bank formats) ──
  const bankFormats = listBankFormats();
  const [exportOpen, setExportOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportFormat, setExportFormat] = useState<string>("register"); // "register" | bank format id
  const [payMode, setPayMode] = useState<"NEFT" | "RTGS" | "IMPS">("NEFT");
  const [valueDate, setValueDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [debitAccount, setDebitAccount] = useState("");

  const monthLabel = `${MONTHS[month - 1]} ${year}`;
  const selectedBank = bankFormats.find((f) => f.id === exportFormat);

  const runExport = async () => {
    if (!period || items.length === 0) return;
    setExportBusy(true);
    try {
      if (exportFormat === "register") {
        await exportPayrollWorkbook(
          items,
          { month, year, status: period.status },
          company?.name || "Company",
          compByUser as any,
          bankByUser as any,
        );
      } else {
        const rows: PayoutRow[] = items.map((it) => {
          const b = bankByUser.get(it.user_id);
          return {
            employeeName: b?.account_holder_name || it.full_name,
            accountNumber: b?.account_number ?? "",
            ifsc: b?.ifsc ?? "",
            bankName: b?.bank_name ?? "",
            amount: Number(it.net_pay),
            narration: `Salary ${monthLabel}`,
          };
        });
        await generateBankExport(exportFormat, rows, {
          paymentMode: payMode,
          valueDate: new Date(`${valueDate}T00:00:00`),
          debitAccount,
          companyName: company?.name || "Company",
          monthLabel,
        });
      }
      setExportOpen(false);
      toast({ title: "Export ready", description: selectedBank?.label ?? "Salary register (.xlsx)" });
    } catch (e) {
      toast({ title: "Could not export", description: (e as Error).message, variant: "destructive" });
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Header: month nav + lifecycle actions */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight flex items-center gap-2" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              <Wallet className="h-6 w-6 text-primary" /> Payroll
            </h1>
            <p className="text-muted-foreground mt-1">Attendance-driven salary runs — review exceptions, then finalize</p>
          </div>
          <div className="flex items-center justify-center gap-2 sm:justify-start">
            <Button
              variant={showSalaryStructures ? "secondary" : "outline"}
              size="sm"
              onClick={() => setShowSalaryStructures((v) => !v)}
            >
              <IndianRupee className="mr-2 h-3.5 w-3.5" /> Salary Structures
            </Button>
            {/* Demo tenant's payroll data only exists for the current month —
                a month filter that leads to an empty state would just be
                confusing, so it's hidden here entirely. */}
            {!isDemoCompany && (
              <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => stepMonth(-1)}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
            )}
            <span className="w-36 text-center text-sm font-semibold tabular-nums">
              {MONTHS[month - 1]} {year}
            </span>
            {!isDemoCompany && (
              <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => stepMonth(1)} disabled={isCurrentMonth}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            )}
            {period && (
              <Badge variant={finalized ? "default" : "secondary"} className="ml-1 gap-1">
                {finalized ? <Lock className="h-3 w-3" /> : null}
                {finalized ? "Finalized" : "Draft"}
              </Badge>
            )}
            {generate.isPending && (
              <span title="Refreshing draft…" className="flex items-center">
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              </span>
            )}
            {period && items.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                className="ml-1"
                onClick={() => setExportOpen(true)}
                title="Export register or a bank transfer file"
              >
                <FileSpreadsheet className="mr-2 h-3.5 w-3.5" /> Export
              </Button>
            )}
            {period && !finalized && (
              <Button
                size="sm"
                className="ml-1"
                onClick={() => setFinalizeOpen(true)}
                disabled={items.length === 0}
                variant={missing.length + negative.length === 0 ? "default" : "secondary"}
              >
                <Lock className="mr-2 h-3.5 w-3.5" /> Finalize
              </Button>
            )}
            {period && finalized && (
              <Button
                size="sm"
                className="ml-1"
                onClick={downloadAll}
                disabled={items.length === 0 || payslipBusy !== null}
              >
                <Download className="mr-2 h-3.5 w-3.5" />
                {payslipBusy === "all" ? "Preparing…" : "Payslips"}
              </Button>
            )}
            {period && finalized && role === "admin" && (
              <Button variant="outline" size="sm" className="ml-1" onClick={() => { setReopenReason(""); setReopenOpen(true); }}>
                <LockOpen className="mr-2 h-3.5 w-3.5" /> Reopen
              </Button>
            )}
          </div>
        </div>

        {register.isLoading ? (
          <div className="flex justify-center py-12">
            <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : !period ? (
          /* Zero state — one obvious action */
          <Card className="border border-primary/30 shadow-sm dark:border-0">
            <CardContent className="flex flex-col items-center justify-center gap-3 py-16 text-center">
              <Wallet className="h-10 w-10 text-muted-foreground" />
              <div>
                <p className="font-medium">No payroll run for {MONTHS[month - 1]} {year} yet.</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-md">
                  Generating builds a draft register from attendance and approved leave —
                  nothing is locked until you finalize.
                </p>
              </div>
              <Button onClick={onGenerate} disabled={generate.isPending} className="mt-2">
                {generate.isPending ? "Generating…" : "Generate draft register"}
              </Button>
              {missing.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  {missing.length} of {data?.employee_count ?? 0} employees have no salary set — they'll be listed after generating.
                </p>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
            {/* Stat cards (same visual system as App Usage) */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
              <Card className="border border-primary/30 shadow-sm dark:border-0">
                <CardContent className="pt-5 pb-4">
                  <Users className="h-4 w-4 text-primary mb-2" />
                  <p className="text-2xl font-bold tabular-nums">
                    {items.length}
                    {(data?.employee_count ?? 0) > items.length && (
                      <span className="text-sm font-normal text-muted-foreground"> of {data?.employee_count}</span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">Employees in Run</p>
                </CardContent>
              </Card>
              <Card className="border border-primary/30 shadow-sm dark:border-0">
                <CardContent className="pt-5 pb-4">
                  <Wallet className="h-4 w-4 text-[hsl(var(--success))] mb-2" />
                  <p className="text-2xl font-bold tabular-nums">{inr.format(totalGross)}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Total Gross</p>
                </CardContent>
              </Card>
              <Card className="border border-primary/30 shadow-sm dark:border-0">
                <CardContent className="pt-5 pb-4">
                  <IndianRupee className="h-4 w-4 text-primary mb-2" />
                  <p className="text-2xl font-bold tabular-nums">{inr.format(totalNet)}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Total Net Pay</p>
                </CardContent>
              </Card>
              <Card className="border border-primary/30 shadow-sm dark:border-0">
                <CardContent className="pt-5 pb-4">
                  <CalendarX className="h-4 w-4 text-[#A855F7] mb-2" />
                  <p className={cn("text-2xl font-bold tabular-nums", totalLop > 0 && "text-[#A855F7]")}>
                    {inr.format(totalLop)}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">LOP Recovered</p>
                </CardContent>
              </Card>
              <Card
                className={cn(
                  "border border-primary/30 shadow-sm dark:border-0 col-span-2 lg:col-span-1",
                  highLop.length > 0 && "cursor-pointer transition-colors hover:bg-accent/50",
                  filter === "lop" && "ring-2 ring-primary",
                )}
                onClick={() => highLop.length > 0 && setFilter(filter === "lop" ? null : "lop")}
              >
                <CardContent className="pt-5 pb-4">
                  <CalendarX className="h-4 w-4 text-[hsl(var(--warning))] mb-2" />
                  <p className="text-2xl font-bold tabular-nums">{highLop.length}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">With 3+ LOP days</p>
                </CardContent>
              </Card>
            </div>

            {/* Exception cards — the review IS resolving these */}
            {(missing.length > 0 || negative.length > 0) && !finalized && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {missing.length > 0 && (
                  <Card className="border-[#A855F7]/40">
                    <CardContent className="pt-4 pb-3">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <UserX className="h-4 w-4 text-[#A855F7]" /> {missing.length} not in this run
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {staleMissing.length > 0
                          ? "Updating the draft with newly set salaries…"
                          : "Skipped — no salary covering this month. Set one and they're included automatically:"}
                      </p>
                      <ul className="mt-1.5 space-y-0.5">
                        {missing.slice(0, 4).map((m) => {
                          const eff = salaryEffectiveByUser.get(m.user_id);
                          return (
                            <li key={m.user_id} className="text-xs">
                              <Link to={`/employees/${m.user_id}`} className="text-primary hover:underline">
                                {m.full_name}
                              </Link>
                              {eff && eff > periodEnd && (
                                <span className="text-muted-foreground"> — salary starts {format(parseISO(eff), "d MMM yyyy")}</span>
                              )}
                              {eff && eff <= periodEnd && (
                                <span className="text-muted-foreground"> — salary set, updating…</span>
                              )}
                              {!eff && <span className="text-muted-foreground"> — no salary set</span>}
                            </li>
                          );
                        })}
                        {missing.length > 4 && (
                          <li className="text-xs text-muted-foreground">+{missing.length - 4} more</li>
                        )}
                      </ul>
                      <p className="mt-2 text-xs">
                        <Link to="/settings" className="text-primary hover:underline">
                          Manage all salaries in Settings → Salaries
                        </Link>
                      </p>
                    </CardContent>
                  </Card>
                )}
                {negative.length > 0 && (
                  <Card
                    className={cn("cursor-pointer border-[#A855F7]/40 transition-colors hover:bg-accent/50", filter === "negative" && "ring-2 ring-primary")}
                    onClick={() => setFilter(filter === "negative" ? null : "negative")}
                  >
                    <CardContent className="pt-4 pb-3">
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <TrendingDown className="h-4 w-4 text-[#A855F7]" /> {negative.length} with negative net
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Deductions exceed earnings — fix the adjustment before finalizing. Click to filter.
                      </p>
                    </CardContent>
                  </Card>
                )}
              </div>
            )}

            {/* Register — desktop table */}
            <Card className="border shadow-sm dark:border-0 hidden sm:block">
              <CardContent className="pt-4">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead className="text-right">Gross</TableHead>
                      <TableHead className="text-right">Payable</TableHead>
                      <TableHead className="text-right">Present</TableHead>
                      <TableHead className="text-right">Paid leave</TableHead>
                      <TableHead className="text-right">LOP</TableHead>
                      <TableHead className="text-right">OT hrs</TableHead>
                      <TableHead className="text-right">Adjustments</TableHead>
                      <TableHead className="text-right">Net pay</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {visibleItems.map((it) => (
                      <TableRow key={it.id}>
                        <TableCell>
                          <Link to={`/employees/${it.user_id}`} className="font-medium hover:text-primary">
                            {it.full_name}
                          </Link>
                          {it.department && <p className="text-xs text-muted-foreground">{it.department}</p>}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{inr.format(it.gross_salary)}</TableCell>
                        <TableCell className="text-right tabular-nums">{Number(it.payable_days)}</TableCell>
                        <TableCell className="text-right tabular-nums">{Number(it.present_days)}</TableCell>
                        <TableCell className="text-right tabular-nums">{Number(it.paid_leave_days)}</TableCell>
                        <TableCell className="text-right">
                          {Number(it.lop_days) > 0 ? (
                            <span className="tabular-nums text-[#A855F7]">
                              {Number(it.lop_days)}d · −{inr.format(it.lop_amount)}
                            </span>
                          ) : (
                            <span className="tabular-nums text-muted-foreground">0</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{Number(it.overtime_hours) || "—"}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {it.adjustments.length > 0
                            ? inr.format(Number(it.additions_total) - Number(it.deductions_total))
                            : "—"}
                        </TableCell>
                        <TableCell className={cn("text-right font-semibold tabular-nums", Number(it.net_pay) < 0 && "text-[#A855F7]")}>
                          {inr.format(it.net_pay)}
                        </TableCell>
                        <TableCell className="text-right">
                          {finalized ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Download payslip"
                              onClick={() => downloadOne(it)}
                              disabled={payslipBusy !== null}
                            >
                              <FileDown className="h-4 w-4" />
                            </Button>
                          ) : (
                            <Button variant="ghost" size="icon" title="Add adjustment" onClick={() => openAdjust(it)}>
                              <Plus className="h-4 w-4" />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    {visibleItems.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={10} className="py-8 text-center text-sm text-muted-foreground">
                          {filter
                            ? "No rows match this filter."
                            : missing.length > 0
                              ? "No employees in this run yet — every active employee is missing a salary. Set salaries (Settings → Salaries) and the draft updates automatically."
                              : "No employees in this run."}
                        </TableCell>
                      </TableRow>
                    )}
                    {visibleItems.length > 1 && (
                      <TableRow className="border-t-2 hover:bg-transparent">
                        <TableCell className="font-semibold">Total ({visibleItems.length})</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          {inr.format(visibleItems.reduce((s, i) => s + Number(i.gross_salary), 0))}
                        </TableCell>
                        <TableCell colSpan={3} />
                        <TableCell className="text-right font-semibold tabular-nums text-[#A855F7]">
                          {(() => {
                            const lop = visibleItems.reduce((s, i) => s + Number(i.lop_amount), 0);
                            return lop > 0 ? `−${inr.format(lop)}` : "—";
                          })()}
                        </TableCell>
                        <TableCell />
                        <TableCell className="text-right font-semibold tabular-nums">
                          {(() => {
                            const adj = visibleItems.reduce((s, i) => s + Number(i.additions_total) - Number(i.deductions_total), 0);
                            return adj !== 0 ? inr.format(adj) : "—";
                          })()}
                        </TableCell>
                        <TableCell className="text-right font-bold tabular-nums">
                          {inr.format(visibleItems.reduce((s, i) => s + Number(i.net_pay), 0))}
                        </TableCell>
                        <TableCell />
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            {/* Register — mobile cards */}
            <div className="space-y-2 sm:hidden">
              {visibleItems.map((it) => (
                <Card key={it.id} className="border shadow-sm dark:border-0">
                  <CardContent className="pt-4 pb-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Link to={`/employees/${it.user_id}`} className="text-sm font-medium">{it.full_name}</Link>
                      <span className={cn("text-sm font-bold tabular-nums", Number(it.net_pay) < 0 && "text-[#A855F7]")}>
                        {inr.format(it.net_pay)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span>Present {Number(it.present_days)}</span>
                      <span>Leave {Number(it.paid_leave_days)}</span>
                      <span className={Number(it.lop_days) > 0 ? "text-[#A855F7]" : ""}>LOP {Number(it.lop_days)}</span>
                      <span>Gross {inr.format(it.gross_salary)}</span>
                    </div>
                    {finalized ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full"
                        onClick={() => downloadOne(it)}
                        disabled={payslipBusy !== null}
                      >
                        <FileDown className="mr-1.5 h-3.5 w-3.5" /> Payslip
                      </Button>
                    ) : (
                      <Button variant="outline" size="sm" className="w-full" onClick={() => openAdjust(it)}>
                        <Plus className="mr-1.5 h-3.5 w-3.5" /> Adjustment
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        )}

        {/* Salary structures (moved here from Settings). Self-hides when the
            payroll feature is off; here it's also collapsed until the header
            button opens it. */}
        {showSalaryStructures && (
          <div ref={salaryStructuresRef}>
            <CompensationSettings />
          </div>
        )}
      </div>

      {/* Adjustment dialog */}
      <Dialog open={!!adjustTarget} onOpenChange={(o) => { if (!o) setAdjustTarget(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Adjustments — {adjustItem?.full_name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {adjustItem && adjustItem.adjustments.length > 0 && (
              <ul className="space-y-1.5">
                {adjustItem.adjustments.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                    <span className="min-w-0 truncate">{a.label}</span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className={cn("tabular-nums font-medium", a.type === "deduction" && "text-[#A855F7]")}>
                        {a.type === "deduction" ? "−" : "+"}{inr.format(a.amount)}
                      </span>
                      <Button
                        variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive"
                        onClick={() =>
                          removeAdjustment.mutate(a.id, {
                            onError: (e: Error) => toast({ title: "Could not remove", description: e.message, variant: "destructive" }),
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Type</Label>
                <Select value={adjType} onValueChange={(v) => setAdjType(v as "addition" | "deduction")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="addition">Addition (bonus…)</SelectItem>
                    <SelectItem value="deduction">Deduction (advance…)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="adj-amount">Amount (₹)</Label>
                <Input id="adj-amount" type="number" min="1" value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="adj-label">Label</Label>
              <Input
                id="adj-label" value={adjLabel} placeholder="e.g. Performance bonus, Advance recovery"
                onChange={(e) => setAdjLabel(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdjustTarget(null)}>Done</Button>
            <Button
              onClick={submitAdjustment}
              disabled={addAdjustment.isPending || !adjLabel.trim() || !(Number(adjAmount) > 0)}
            >
              {addAdjustment.isPending ? "Adding…" : "Add"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Finalize dialog */}
      <Dialog open={finalizeOpen} onOpenChange={setFinalizeOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Finalize {MONTHS[month - 1]} {year}?</DialogTitle>
          </DialogHeader>
          <div className="space-y-2 text-sm">
            <p>
              Locks the month: <strong>{items.length}</strong> employees,{" "}
              <strong>{inr.format(totalNet)}</strong> total net pay. Attendance changes after this
              won't touch these numbers unless an admin reopens the month.
            </p>
            {(missing.length > 0 || negative.length > 0) && (
              <p className="flex items-start gap-2 rounded-md border border-[#A855F7]/40 bg-[#A855F7]/10 px-3 py-2 text-[#A855F7]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {missing.length > 0 && `${missing.length} employee(s) have no salary and are excluded. `}
                  {negative.length > 0 && `${negative.length} row(s) have negative net pay.`}
                </span>
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFinalizeOpen(false)}>Cancel</Button>
            <Button
              disabled={finalize.isPending}
              onClick={() =>
                period && finalize.mutate(period.id, {
                  onSuccess: () => { setFinalizeOpen(false); toast({ title: "Payroll finalized" }); },
                  onError: (e: Error) => toast({ title: "Could not finalize", description: e.message, variant: "destructive" }),
                })
              }
            >
              {finalize.isPending ? "Finalizing…" : "Finalize month"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reopen dialog (admin only) */}
      <Dialog open={reopenOpen} onOpenChange={setReopenOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reopen {MONTHS[month - 1]} {year}?</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            <p>Unlocks the month for regeneration and adjustments. The reopen is recorded with your reason.</p>
            <div className="space-y-1.5">
              <Label htmlFor="reopen-reason">Reason</Label>
              <Textarea
                id="reopen-reason" value={reopenReason} rows={2}
                placeholder="e.g. Missed regularization for two employees"
                onChange={(e) => setReopenReason(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReopenOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={reopen.isPending || !reopenReason.trim()}
              onClick={() =>
                period && reopen.mutate({ period_id: period.id, reason: reopenReason }, {
                  onSuccess: () => { setReopenOpen(false); toast({ title: "Month reopened" }); },
                  onError: (e: Error) => toast({ title: "Could not reopen", description: e.message, variant: "destructive" }),
                })
              }
            >
              {reopen.isPending ? "Reopening…" : "Reopen"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Export dialog — register or a per-bank transfer file */}
      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Export {MONTHS[month - 1]} {year}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Format</Label>
              <Select value={exportFormat} onValueChange={setExportFormat}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="register">Full salary register (Excel)</SelectItem>
                  {bankFormats.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {exportFormat === "register"
                  ? "Salary Register + Bank Advice sheets — the accounting view."
                  : "Bank transfer file — upload it in your corporate net-banking portal. PunchLog doesn't move money."}
              </p>
            </div>

            {/* Bank-transfer options */}
            {exportFormat !== "register" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Payment mode</Label>
                    <Select value={payMode} onValueChange={(v) => setPayMode(v as typeof payMode)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="NEFT">NEFT</SelectItem>
                        <SelectItem value="RTGS">RTGS</SelectItem>
                        <SelectItem value="IMPS">IMPS</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="exp-date">Value date</Label>
                    <Input id="exp-date" type="date" value={valueDate} onChange={(e) => setValueDate(e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="exp-debit">Debit account (yours)</Label>
                  <Input
                    id="exp-debit"
                    value={debitAccount}
                    onChange={(e) => setDebitAccount(e.target.value)}
                    placeholder="Company account the salaries are paid from"
                  />
                </div>
                {selectedBank?.note && (
                  <p className="text-xs text-muted-foreground">{selectedBank.note}</p>
                )}
                {(() => {
                  const missingBank = items.filter((it) => !bankByUser.get(it.user_id)?.account_number).length;
                  return missingBank > 0 ? (
                    <p className="rounded-md border border-[#A855F7]/40 bg-[#A855F7]/10 px-3 py-2 text-xs text-[#A855F7]">
                      {missingBank} of {items.length} employees have no bank account on file — their rows
                      will have a blank account/IFSC. Add details on each employee's profile.
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      All {items.length} employees have bank details — the file is upload-ready.
                    </p>
                  );
                })()}
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExportOpen(false)}>Cancel</Button>
            <Button onClick={runExport} disabled={exportBusy || items.length === 0}>
              <Download className="mr-2 h-3.5 w-3.5" />
              {exportBusy ? "Preparing…" : "Download"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
