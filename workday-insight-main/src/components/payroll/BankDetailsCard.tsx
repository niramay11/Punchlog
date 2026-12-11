import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Landmark, Pencil, Check } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";

interface BankDetails {
  account_holder_name: string | null;
  account_number: string | null;
  ifsc: string | null;
  bank_name: string | null;
  account_type: string | null;
}

/** Mask all but the last 4 digits of an account number for display. */
function maskAccount(acc: string | null): string {
  if (!acc) return "—";
  const last4 = acc.slice(-4);
  return `${"•".repeat(Math.max(0, acc.length - 4))}${last4}`;
}

/**
 * Bank details on the admin employee profile (payroll module).
 * Beneficiary details for salary payout — read/written directly against
 * `employee_bank_details` (RLS restricts it to admin/HR of the company, so no
 * edge-function round-trip). Hidden unless the company has the `payroll`
 * feature. Feeds the Bank Export Engine's account/IFSC columns.
 */
export function BankDetailsCard({ userId }: { userId: string }) {
  const { has } = useCompanyFeatures();
  const { companyId, user } = useAuth();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);

  const [holder, setHolder] = useState("");
  const [account, setAccount] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [bank, setBank] = useState("");
  const [acctType, setAcctType] = useState<string>("savings");

  const enabled = has("payroll");

  const { data, isLoading } = useQuery({
    queryKey: ["employee_bank_details", userId],
    enabled: enabled && !!userId,
    queryFn: async () => {
      // Table postdates the last `supabase gen types` run — cast the builder.
      const { data, error } = await (supabase.from("employee_bank_details" as any) as any)
        .select("account_holder_name, account_number, ifsc, bank_name, account_type")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      return (data ?? null) as BankDetails | null;
    },
  });

  // Seed the form ONCE, when the admin opens edit — NOT via an effect on
  // `data`. React Query refetches on window focus, so an effect keyed on
  // `data` would wipe whatever the admin had typed the moment they tabbed
  // away to look up an IFSC and back (that was the "IFSC keeps resetting" bug).
  const startEdit = () => {
    setHolder(data?.account_holder_name ?? "");
    setAccount(data?.account_number ?? "");
    setIfsc(data?.ifsc ?? "");
    setBank(data?.bank_name ?? "");
    setAcctType(data?.account_type ?? "savings");
    setEditing(true);
  };

  const save = useMutation({
    mutationFn: async () => {
      const payload = {
        user_id: userId,
        company_id: companyId,
        account_holder_name: holder.trim() || null,
        account_number: account.trim() || null,
        ifsc: ifsc.trim().toUpperCase() || null,
        bank_name: bank.trim() || null,
        account_type: acctType || null,
        updated_by: user?.id ?? null,
        updated_at: new Date().toISOString(),
      };
      const { error } = await (supabase.from("employee_bank_details" as any) as any)
        .upsert(payload, { onConflict: "user_id" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employee_bank_details", userId] });
      queryClient.invalidateQueries({ queryKey: ["bank_details_overview"] });
      setEditing(false);
      toast({ title: "Bank details saved" });
    },
    onError: (err: Error) =>
      toast({ title: "Could not save bank details", description: err.message, variant: "destructive" }),
  });

  if (!enabled) return null;

  const hasAny = !!(data?.account_number || data?.ifsc || data?.bank_name);
  // Standard RBI IFSC: 4 letters + '0' + 6 alphanumerics (11 chars). This is a
  // SOFT check — we warn if it doesn't match but never block saving (admins may
  // have edge cases or be mid-testing; the bank does the real validation).
  const ifscTrimmed = ifsc.trim().toUpperCase();
  const ifscLooksOff = !!ifscTrimmed && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscTrimmed);

  const Field = ({ label, value }: { label: string; value: string }) => (
    <div className="rounded-lg border bg-muted/40 px-3 py-2">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-semibold tabular-nums truncate">{value}</p>
    </div>
  );

  return (
    <Card className="border border-primary/20 shadow-sm dark:border-0">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <Landmark className="h-4 w-4 text-primary" /> Bank details
        </CardTitle>
        {!editing && (
          <Button size="sm" variant="outline" onClick={startEdit}>
            <Pencil className="mr-2 h-3.5 w-3.5" /> {hasAny ? "Edit" : "Add"}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : editing ? (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="bank-holder">Account holder name</Label>
                <Input id="bank-holder" value={holder} onChange={(e) => setHolder(e.target.value)} placeholder="As printed on the bank account" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bank-acct">Account number</Label>
                <Input
                  id="bank-acct"
                  value={account}
                  inputMode="numeric"
                  maxLength={20}
                  onChange={(e) => setAccount(e.target.value.replace(/[^0-9]/g, ""))}
                  placeholder="Digits only"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bank-ifsc">IFSC</Label>
                <Input
                  id="bank-ifsc"
                  value={ifsc}
                  maxLength={11}
                  autoCapitalize="characters"
                  // Keep only letters/digits, uppercase — banks print IFSCs upper.
                  onChange={(e) => setIfsc(e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase())}
                  placeholder="e.g. HDFC0000123"
                  className={ifscLooksOff ? "border-[hsl(var(--warning))]/60" : ""}
                />
                {ifscLooksOff && (
                  <p className="text-xs text-[hsl(var(--warning))]">
                    This doesn't match the usual IFSC format (4 letters, then 0, then 6, e.g. HDFC0001234) — double-check before generating a bank file.
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="bank-name">Bank name</Label>
                <Input id="bank-name" value={bank} onChange={(e) => setBank(e.target.value)} placeholder="e.g. HDFC Bank" />
              </div>
              <div className="space-y-1.5">
                <Label>Account type</Label>
                <Select value={acctType} onValueChange={setAcctType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="savings">Savings</SelectItem>
                    <SelectItem value="current">Current</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex gap-2">
              <Button onClick={() => save.mutate()} disabled={save.isPending}>
                <Check className="mr-2 h-3.5 w-3.5" /> {save.isPending ? "Saving…" : "Save"}
              </Button>
              <Button variant="outline" onClick={() => setEditing(false)}>Cancel</Button>
            </div>
          </div>
        ) : !hasAny ? (
          <div className="rounded-lg border border-dashed py-8 text-center">
            <p className="text-sm font-medium">No bank details yet</p>
            <p className="text-xs text-muted-foreground mt-1">
              Add them so this employee appears on the bank transfer file.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <Field label="Account number" value={maskAccount(data?.account_number ?? null)} />
              <Field label="IFSC" value={data?.ifsc || "—"} />
              <Field label="Bank" value={data?.bank_name || "—"} />
              {data?.account_holder_name && <Field label="Holder" value={data.account_holder_name} />}
              {data?.account_type && (
                <Field label="Type" value={data.account_type.charAt(0).toUpperCase() + data.account_type.slice(1)} />
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
