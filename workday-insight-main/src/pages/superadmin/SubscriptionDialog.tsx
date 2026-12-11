import { useState, useEffect } from "react";
import { addMonths, format } from "date-fns";
import { useQueryClient } from "@tanstack/react-query";
import { Eye, EyeOff, Plus } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, SelectSeparator } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/hooks/use-toast";
import { superadminApi } from "@/lib/superadminApi";
import { AVAILABLE_FEATURES, DEFAULT_FEATURES, type FeatureKey } from "@/lib/features";
import {
  PLAN_LABEL,
  PLAN_PERIOD_MONTHS,
  PLAN_PRICE_PER_EMPLOYEE,
  calculateAmount,
  calculateProration,
  formatCurrency,
  formatINR,
  type SubscriptionPlan,
} from "@/lib/pricing";

const PLAN_OPTIONS: SubscriptionPlan[] = ["monthly", "quarterly", "yearly", "free"];

const STATUS_OPTIONS = [
  { value: "trial", label: "Trial" },
  { value: "active", label: "Active" },
  { value: "pending_payment", label: "Pending Payment" },
  { value: "suspended", label: "Suspended" },
  { value: "cancelled", label: "Cancelled" },
];

const NEW_COMPANY_SENTINEL = "__new__";

export interface SubscriptionDialogData {
  company_id: string;
  company_name: string;
  plan: SubscriptionPlan;
  status: string;
  period_start: string;
  period_end: string;
  notes: string | null;
  max_employees: number;
  features: FeatureKey[];
}

interface Props {
  open: boolean;
  onClose: () => void;
  mode: "add" | "edit";
  companies?: { id: string; name: string; hasSub: boolean }[];
  initialData?: SubscriptionDialogData;
}

function autoEndDate(start: string, plan: SubscriptionPlan): string {
  const months = plan === "free" ? 120 : PLAN_PERIOD_MONTHS[plan];
  return format(addMonths(new Date(start), months), "yyyy-MM-dd");
}

// ─── Inline new-company form ─────────────────────────────────────────────────
interface NewCompanyFormProps {
  onCreated: (companyId: string, companyName: string) => void;
  onCancel: () => void;
}

interface NewCompanyFormExtraProps extends NewCompanyFormProps {
  features: FeatureKey[];
}

function NewCompanyForm({ onCreated, onCancel, features }: NewCompanyFormExtraProps) {
  const qc = useQueryClient();
  const [companyName, setCompanyName] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleCreate = async () => {
    if (!companyName.trim() || !fullName.trim() || !email.trim() || !password) {
      toast({ title: "All fields are required", variant: "destructive" });
      return;
    }
    if (password.length < 6) {
      toast({ title: "Password must be at least 6 characters", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      const res = await superadminApi.createCompany({
        company_name: companyName.trim(),
        full_name: fullName.trim(),
        email: email.trim(),
        password,
        features,
      });
      toast({ title: `Company "${companyName.trim()}" created` });
      qc.invalidateQueries({ queryKey: ["superadmin_companies"] });
      onCreated(res.company_id, companyName.trim());
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-3 rounded-lg border border-dashed border-primary/40 bg-primary/5 p-4 space-y-3">
      <p className="text-sm font-semibold text-primary">New Company</p>

      {/* Company name + Admin full name */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Company Name</Label>
          <Input
            placeholder="Acme Corp"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Admin Full Name</Label>
          <Input
            placeholder="John Doe"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
          />
        </div>
      </div>

      {/* Email + Password */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label className="text-xs">Email</Label>
          <Input
            type="email"
            placeholder="admin@acme.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs">Password</Label>
          <div className="relative">
            <Input
              type={showPassword ? "text" : "password"}
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="pr-9"
              minLength={6}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button size="sm" onClick={handleCreate} disabled={saving}>
          {saving ? "Creating…" : "Create Company"}
        </Button>
      </div>
    </div>
  );
}

// ─── Main dialog ─────────────────────────────────────────────────────────────
export function SubscriptionDialog({ open, onClose, mode, companies = [], initialData }: Props) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [showNewCompanyForm, setShowNewCompanyForm] = useState(false);

  const today = format(new Date(), "yyyy-MM-dd");

  const [companyId, setCompanyId] = useState(initialData?.company_id ?? "");
  const [companyDisplayName, setCompanyDisplayName] = useState("");
  const [plan, setPlan] = useState<SubscriptionPlan>(initialData?.plan ?? "monthly");
  const [status, setStatus] = useState(initialData?.status ?? "trial");
  const [periodStart, setPeriodStart] = useState(initialData?.period_start ?? today);
  const [periodEnd, setPeriodEnd] = useState(initialData?.period_end ?? autoEndDate(today, "monthly"));
  const [notes, setNotes] = useState(initialData?.notes ?? "");
  const [employeeCount, setEmployeeCount] = useState(initialData?.max_employees ?? 0);
  const [features, setFeatures] = useState<FeatureKey[]>(initialData?.features ?? DEFAULT_FEATURES);

  useEffect(() => {
    if (!open) return;
    setCompanyId(initialData?.company_id ?? "");
    setCompanyDisplayName("");
    setShowNewCompanyForm(false);
    setCompanyJustCreated(false);
    setPlan(initialData?.plan ?? "monthly");
    setStatus(initialData?.status ?? "trial");
    setPeriodStart(initialData?.period_start ?? today);
    setPeriodEnd(initialData?.period_end ?? autoEndDate(today, "monthly"));
    setNotes(initialData?.notes ?? "");
    setEmployeeCount(initialData?.max_employees ?? 0);
    setFeatures(initialData?.features ?? DEFAULT_FEATURES);
  }, [open, initialData]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleFeature = (key: FeatureKey, checked: boolean) => {
    setFeatures((prev) =>
      checked ? [...new Set([...prev, key])] : prev.filter((f) => f !== key),
    );
  };

  const featuresLabel =
    features.length === 0
      ? "No features"
      : features.length === AVAILABLE_FEATURES.length
        ? "All features"
        : features
            .map((k) => AVAILABLE_FEATURES.find((f) => f.key === k)?.label ?? k)
            .join(", ");

  const handlePlanChange = (p: SubscriptionPlan) => {
    setPlan(p);
    setPeriodEnd(autoEndDate(periodStart, p));
  };
  const handleStartChange = (s: string) => {
    setPeriodStart(s);
    setPeriodEnd(autoEndDate(s, plan));
  };

  const handleCompanySelect = (val: string) => {
    if (val === NEW_COMPANY_SENTINEL) {
      setShowNewCompanyForm(true);
      return;
    }
    setCompanyId(val);
    setShowNewCompanyForm(false);
    const found = companies.find((c) => c.id === val);
    setCompanyDisplayName(found?.name ?? "");
  };

  const [companyJustCreated, setCompanyJustCreated] = useState(false);

  const handleNewCompanyCreated = (id: string, name: string) => {
    setCompanyId(id);
    setCompanyDisplayName(name);
    setShowNewCompanyForm(false);
    setCompanyJustCreated(true);
  };

  const billingAmount = calculateAmount(employeeCount, plan, status);

  // Mid-cycle seat additions: when an existing subscription's seat count is
  // raised partway through its period, the new seats are prorated for the days
  // left until the shared period end (anniversary-aligned). Quote-only — the
  // charge is issued manually / by the payment provider. Only meaningful in
  // edit mode on a paid, non-trial subscription with a known prior seat count.
  const originalEmployees = initialData?.max_employees ?? 0;
  const proration =
    mode === "edit" && status !== "trial" && plan !== "free" && originalEmployees > 0 && employeeCount > originalEmployees
      ? calculateProration(employeeCount - originalEmployees, plan, periodStart, periodEnd, today)
      : null;

  const handleSave = async () => {
    if (!companyId) {
      toast({ title: "Select or create a company", variant: "destructive" });
      return;
    }
    setSaving(true);
    try {
      await superadminApi.updateSubscription({
        company_id: companyId,
        plan,
        status,
        current_period_start: periodStart,
        current_period_end: periodEnd,
        notes: notes.trim() || null,
        max_employees: employeeCount,
      });
      // In Add mode, features were applied at create time inside NewCompanyForm.
      // In Edit mode (or when features were changed after create), persist them.
      if (mode === "edit") {
        await superadminApi.updateCompanyFeatures({
          company_id: companyId,
          features,
        });
      }
      toast({ title: mode === "add" ? "Subscription created" : "Subscription updated" });
      qc.invalidateQueries({ queryKey: ["superadmin_companies"] });
      onClose();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const title = mode === "add" ? "Add Subscription" : `Edit — ${initialData?.company_name}`;

  // Resolve display value for company select
  const selectDisplayValue = companyId && !showNewCompanyForm ? companyId : undefined;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-5xl flex flex-col max-h-[90vh]">
        <DialogHeader className="shrink-0">
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="overflow-y-auto px-1 py-1">
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-5 items-start">
            {/* ── Left column: form fields ─────────────────────────────── */}
            <div className="space-y-4">
          {/* Row 1: Company (add mode), Plan, Status */}
          <div className={`grid grid-cols-1 gap-3 ${mode === "add" ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
            {mode === "add" && (
              <div className="space-y-1.5">
                <Label>Company</Label>
                <Select value={selectDisplayValue} onValueChange={handleCompanySelect}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a company…">
                      {companyId && !showNewCompanyForm
                        ? (companyDisplayName || companies.find((c) => c.id === companyId)?.name || "Company selected")
                        : "Select a company…"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {companies.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                        {c.hasSub && (
                          <span className="ml-1.5 text-xs text-muted-foreground">(has sub)</span>
                        )}
                      </SelectItem>
                    ))}
                    <SelectSeparator />
                    <SelectItem value={NEW_COMPANY_SENTINEL}>
                      <span className="flex items-center gap-1.5 text-primary font-medium">
                        <Plus className="h-3.5 w-3.5" />
                        Add New Company
                      </span>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Plan</Label>
              <Select value={plan} onValueChange={(v) => handlePlanChange(v as SubscriptionPlan)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PLAN_OPTIONS.map((p) => (
                    <SelectItem key={p} value={p}>{PLAN_LABEL[p]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Status</Label>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {STATUS_OPTIONS.map((s) => (
                    <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Inline new-company form */}
          {showNewCompanyForm && (
            <NewCompanyForm
              onCreated={handleNewCompanyCreated}
              onCancel={() => setShowNewCompanyForm(false)}
              features={features}
            />
          )}

          {/* Company created banner */}
          {companyJustCreated && !showNewCompanyForm && (
            <div className="rounded-lg border border-[hsl(var(--success))]/30 bg-[hsl(var(--success))]/10 px-4 py-2.5 text-sm text-[hsl(var(--success))] font-medium">
              ✓ Company created — now fill in the subscription details below and click "Create Subscription"
            </div>
          )}

          {/* Row 2: Employees, Period Start, Period End */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>
                Employee Seat Limit
                <span className="ml-1.5 text-xs text-muted-foreground">billing cap, not headcount</span>
              </Label>
              <Input
                type="number"
                min={0}
                value={employeeCount}
                onChange={(e) => setEmployeeCount(Math.max(0, Number(e.target.value)))}
                placeholder="0 = unlimited"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Period Start</Label>
              <Input
                type="date"
                value={periodStart}
                onChange={(e) => handleStartChange(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label>
                Period End
                <span className="ml-1 text-xs text-muted-foreground">auto</span>
              </Label>
              <Input
                type="date"
                value={periodEnd}
                onChange={(e) => setPeriodEnd(e.target.value)}
              />
            </div>
          </div>

          {/* Row 2.5: Extra Features */}
          <div className="space-y-1.5">
            <Label>
              Extra Features
              <span className="ml-1.5 text-xs text-muted-foreground">
                {mode === "add" ? "applied on company creation" : "per-company flags"}
              </span>
            </Label>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  className="w-full justify-start font-normal"
                  type="button"
                >
                  {featuresLabel}
                </Button>
              </DropdownMenuTrigger>
              {/* The content element itself is overflow-hidden (shadcn base class),
                  so the scroll container has to be an inner wrapper. */}
              <DropdownMenuContent className="w-[--radix-dropdown-menu-trigger-width] p-0">
                <div className="max-h-60 overflow-y-auto p-1">
                  {AVAILABLE_FEATURES.map((f) => (
                    <DropdownMenuCheckboxItem
                      key={f.key}
                      checked={features.includes(f.key)}
                      onCheckedChange={(c) => toggleFeature(f.key, !!c)}
                      onSelect={(e) => e.preventDefault()}
                    >
                      {f.label}
                    </DropdownMenuCheckboxItem>
                  ))}
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {/* Row 3: Notes */}
          <div className="space-y-1.5">
            <Label>
              Notes
              <span className="ml-1.5 text-xs text-muted-foreground">optional</span>
            </Label>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Internal notes about this subscription…"
              rows={2}
              className="resize-none"
            />
          </div>
            </div>

            {/* ── Right column: billing preview ──────────────────────────── */}
            <div className="rounded-xl border bg-muted/30 p-4 space-y-3 lg:sticky lg:top-1">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Billing Preview
              </p>

              <div className="space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Plan</span>
                  <span className="font-medium">{PLAN_LABEL[plan]}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <span className="font-medium capitalize">{status.replace("_", " ")}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Seat limit</span>
                  <span className="font-medium">{employeeCount === 0 ? "Unlimited" : employeeCount}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Rate</span>
                  <span className="font-medium">
                    {plan === "free" ? "—" : `${formatCurrency(PLAN_PRICE_PER_EMPLOYEE[plan])}/emp/mo`}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Billing period</span>
                  <span className="font-medium">
                    {PLAN_PERIOD_MONTHS[plan]} month{PLAN_PERIOD_MONTHS[plan] > 1 ? "s" : ""}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground shrink-0">Dates</span>
                  <span className="text-xs text-right">{periodStart} → {periodEnd}</span>
                </div>
              </div>

              <div className="border-t pt-3">
                {status === "trial" ? (
                  <>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-muted-foreground">Total</span>
                      <span className="text-2xl font-bold text-[hsl(var(--success))]">$0</span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1.5">
                      Trial is unbilled. Switch to Active to start charging.
                    </p>
                  </>
                ) : plan === "free" ? (
                  <>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-muted-foreground">Total</span>
                      <span className="text-2xl font-bold text-[hsl(var(--success))]">$0</span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1.5">Free plan — no charge.</p>
                  </>
                ) : (
                  <>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm text-muted-foreground">Total</span>
                      <span className="text-2xl font-bold">{formatCurrency(billingAmount)}</span>
                    </div>
                    <p className="text-sm font-semibold text-right mt-0.5">≈ {formatINR(billingAmount)}</p>
                    <p className="text-xs text-muted-foreground mt-1.5">
                      {employeeCount} × {formatCurrency(PLAN_PRICE_PER_EMPLOYEE[plan])} ×{" "}
                      {PLAN_PERIOD_MONTHS[plan]} month{PLAN_PERIOD_MONTHS[plan] > 1 ? "s" : ""}
                    </p>
                  </>
                )}
              </div>

              {proration && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 space-y-1.5">
                  <p className="text-xs font-semibold text-primary">Mid-cycle add — prorated</p>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">
                      +{proration.addedSeats} seat{proration.addedSeats > 1 ? "s" : ""}
                    </span>
                    <span>{proration.daysRemaining} of {proration.totalDays} days left</span>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm text-muted-foreground">Charge now</span>
                    <span className="text-lg font-bold">{formatCurrency(proration.amount)}</span>
                  </div>
                  <p className="text-right text-sm font-semibold">≈ {formatINR(proration.amount)}</p>
                  <p className="text-xs text-muted-foreground">
                    New seats renew with everyone on {periodEnd}; from next period the full
                    {" "}{employeeCount}-seat total above applies.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="shrink-0 pt-2">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving || showNewCompanyForm}>
            {saving ? "Saving…" : mode === "add" ? "Create Subscription" : "Save Changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
