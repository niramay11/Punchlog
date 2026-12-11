import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { superadminApi } from "@/lib/superadminApi";
import { SuperadminLayout } from "@/components/layout/SuperadminLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { Building2, Users, CreditCard, DollarSign, Pencil, Plus, AlertCircle, Trash2, Power, PowerOff } from "lucide-react";
import { format } from "date-fns";
import { PLAN_LABEL, calculateAmount, formatCurrency, type SubscriptionPlan } from "@/lib/pricing";
import { AVAILABLE_FEATURES, DEFAULT_FEATURES, type FeatureKey } from "@/lib/features";
import { SubscriptionDialog, type SubscriptionDialogData } from "./SubscriptionDialog";

const statusColors: Record<string, string> = {
  active: "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20",
  trial: "bg-primary/10 text-primary border-primary/20",
  pending_payment: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
  suspended: "bg-destructive/10 text-destructive border-destructive/20",
  cancelled: "bg-muted text-muted-foreground border-border",
};

export default function Companies() {
  const qc = useQueryClient();
  const [dialogMode, setDialogMode] = useState<"add" | "edit">("add");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editData, setEditData] = useState<SubscriptionDialogData | undefined>();
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  // Stop/start agents (remote kill-switch)
  const [agentTarget, setAgentTarget] = useState<{ id: string; name: string; enabled: boolean } | null>(null);
  const [agentReason, setAgentReason] = useState("");
  const [togglingAgent, setTogglingAgent] = useState(false);

  const handleConfirmAgentToggle = async () => {
    if (!agentTarget) return;
    const turningOff = agentTarget.enabled; // currently enabled → we're stopping
    setTogglingAgent(true);
    try {
      await superadminApi.setCompanyAgentEnabled({
        company_id: agentTarget.id,
        enabled: !turningOff,
        reason: turningOff ? (agentReason.trim() || undefined) : undefined,
      });
      toast({
        title: turningOff ? `Agents stopped for "${agentTarget.name}"` : `Agents resumed for "${agentTarget.name}"`,
        description: turningOff
          ? "Agents go dormant within ~1 min — they stop tracking but stay installed."
          : "Agents resume tracking within ~1 min.",
      });
      qc.invalidateQueries({ queryKey: ["superadmin_companies"] });
      setAgentTarget(null);
      setAgentReason("");
    } catch (err: any) {
      toast({ title: "Couldn't change agent state", description: err.message, variant: "destructive" });
    } finally {
      setTogglingAgent(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    if (deleteConfirmText !== deleteTarget.name) {
      toast({ title: "Name does not match", variant: "destructive" });
      return;
    }
    setDeleting(true);
    try {
      const res = await superadminApi.deleteCompany({
        company_id: deleteTarget.id,
        confirm_name: deleteConfirmText,
      });
      toast({
        title: `Deleted "${deleteTarget.name}"`,
        description: `Users removed: ${res.auth_users_deleted}. R2 objects: ${res.r2_objects_deleted}.`,
      });
      qc.invalidateQueries({ queryKey: ["superadmin_companies"] });
      setDeleteTarget(null);
      setDeleteConfirmText("");
    } catch (err: any) {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  const { data: companies, isLoading } = useQuery({
    queryKey: ["superadmin_companies"],
    queryFn: async () => {
      const { companies: cos, subscriptions: subs, profiles: profs } = await superadminApi.listCompanies();

      const subMap = new Map((subs ?? []).map((s: any) => [s.company_id, s]));

      return (cos ?? []).map((c: any) => {
        const sub = subMap.get(c.id) as any;
        const companyProfiles = (profs ?? []).filter((p: any) => p.company_id === c.id);
        const activeEmployees = companyProfiles.filter((p: any) => p.status === "active").length;
        const plan = (sub?.plan ?? "monthly") as SubscriptionPlan;
        const amount = calculateAmount(activeEmployees, plan, sub?.status);
        return {
          ...c,
          subscription: sub,
          activeEmployees,
          plan,
          amount,
        };
      });
    },
  });

  // Split into configured (have a sub) and pending setup (no sub)
  const configuredCompanies = (companies ?? []).filter((c) => !!c.subscription);
  const pendingCompanies = (companies ?? []).filter((c) => !c.subscription);

  // Summary stats are based on configured companies only
  const totalCompanies = configuredCompanies.length;
  const totalEmployees = configuredCompanies.reduce((s, c) => s + c.activeEmployees, 0);
  const totalRevenue = configuredCompanies.reduce((s, c) => s + c.amount, 0);
  const activeCompanies = configuredCompanies.filter((c) => c.subscription?.status === "active").length;

  const stats = [
    { label: "Total Companies", value: totalCompanies, icon: Building2, color: "text-primary" },
    { label: "Active Subscriptions", value: activeCompanies, icon: CreditCard, color: "text-[hsl(var(--success))]" },
    { label: "Total Employees", value: totalEmployees, icon: Users, color: "text-[hsl(var(--warning))]" },
    { label: "MRR Projection", value: formatCurrency(totalRevenue), icon: DollarSign, color: "text-primary" },
  ];

  const openAdd = () => {
    setDialogMode("add");
    setEditData(undefined);
    setDialogOpen(true);
  };

  const openEdit = (c: any) => {
    setDialogMode("edit");
    setEditData({
      company_id: c.id,
      company_name: c.name,
      plan: c.plan,
      status: c.subscription?.status ?? "trial",
      period_start: c.subscription?.current_period_start ?? format(new Date(), "yyyy-MM-dd"),
      period_end: c.subscription?.current_period_end ?? format(new Date(), "yyyy-MM-dd"),
      notes: c.subscription?.notes ?? null,
      max_employees: c.subscription?.max_employees ?? 0,
      features: (c.features as FeatureKey[] | null | undefined) ?? DEFAULT_FEATURES,
    });
    setDialogOpen(true);
  };

  // For the Add dialog company dropdown
  const companyOptions = (companies ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    hasSub: !!c.subscription,
  }));

  return (
    <SuperadminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              Companies
            </h1>
            <p className="text-muted-foreground mt-1">All tenants and their subscription status</p>
          </div>
          <Button onClick={openAdd} className="w-full gap-2 sm:w-auto">
            <Plus className="h-4 w-4" />
            Add Subscription
          </Button>
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {stats.map((s) => (
            <Card key={s.label} className="border-0 shadow-sm">
              <CardContent className="pt-5 pb-4">
                <div className="flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground">
                  <s.icon className={`h-4 w-4 ${s.color}`} /> {s.label}
                </div>
                <p className="mt-1 text-2xl font-bold text-center">{s.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Pending-setup banner */}
        {pendingCompanies.length > 0 && (
          <Card className="border-[hsl(var(--warning))]/30 bg-[hsl(var(--warning))]/10">
            <CardContent className="flex items-start gap-3 py-3">
              <AlertCircle className="h-5 w-5 text-[hsl(var(--warning))] shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="text-sm font-medium text-[hsl(var(--warning))]">
                  {pendingCompanies.length} compan{pendingCompanies.length === 1 ? "y" : "ies"} pending setup
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {pendingCompanies.map((c) => c.name).join(", ")} — use "Add Subscription" to configure.
                </p>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Table */}
        {isLoading ? (
          <div className="flex justify-center py-12">
            <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : configuredCompanies.length === 0 ? (
          <Card className="border-dashed border-2">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Building2 className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="text-muted-foreground text-lg font-medium">No configured companies yet</p>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Mobile — compact card list instead of an 8-column scrolling table */}
            <div className="space-y-2 sm:hidden">
              {configuredCompanies.map((c) => {
                const enabledFeatures = (c.features as FeatureKey[] | null | undefined) ?? [];
                return (
                  <Card key={c.id} className="border-0 shadow-sm">
                    <CardContent className="p-3 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium">{c.name}</span>
                            {c.agent_enabled === false && (
                              <Badge variant="outline" className="bg-destructive/10 text-destructive dark:text-white dark:border-white/30 border-destructive/20 text-[10px] gap-1">
                                <PowerOff className="h-3 w-3" /> Agents stopped
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground">Since {format(new Date(c.created_at), "MMM yyyy")}</p>
                        </div>
                        <Badge variant="outline" className={`shrink-0 ${statusColors[c.subscription?.status ?? "trial"] ?? ""}`}>
                          {c.subscription?.status ?? "trial"}
                        </Badge>
                      </div>

                      <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                        <div>
                          <p className="text-muted-foreground">Employees</p>
                          <p className="font-medium text-foreground">
                            {c.activeEmployees} active / {c.subscription?.max_employees > 0 ? c.subscription.max_employees : "Unlimited"} total
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Plan</p>
                          <p className="font-medium text-foreground">{PLAN_LABEL[c.plan]}</p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Period</p>
                          <p className="font-medium text-foreground">
                            {c.subscription
                              ? <>{format(new Date(c.subscription.current_period_start), "dd MMM")} – {format(new Date(c.subscription.current_period_end), "dd MMM yyyy")}</>
                              : "—"}
                          </p>
                        </div>
                        <div>
                          <p className="text-muted-foreground">Amount</p>
                          <p className="font-medium text-foreground">{formatCurrency(c.amount)}</p>
                        </div>
                      </div>

                      {enabledFeatures.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {enabledFeatures.map((key) => {
                            const def = AVAILABLE_FEATURES.find((f) => f.key === key);
                            return (
                              <Badge key={key} variant="outline" className="bg-primary/10 text-primary border-primary/20 text-xs font-normal">
                                {def?.label ?? key}
                              </Badge>
                            );
                          })}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-1 border-t pt-2">
                        {c.agent_enabled === false ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 text-muted-foreground hover:text-[hsl(var(--success))]"
                            onClick={() => { setAgentTarget({ id: c.id, name: c.name, enabled: false }); setAgentReason(""); }}
                            title="Resume agents"
                          >
                            <Power className="h-4 w-4" />
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-9 w-9 text-muted-foreground hover:text-destructive"
                            onClick={() => { setAgentTarget({ id: c.id, name: c.name, enabled: true }); setAgentReason(""); }}
                            title="Stop agents"
                          >
                            <PowerOff className="h-4 w-4" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9 text-muted-foreground hover:text-foreground"
                          onClick={() => openEdit(c)}
                          title="Edit subscription"
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-9 w-9 text-muted-foreground hover:text-destructive"
                          onClick={() => { setDeleteTarget({ id: c.id, name: c.name }); setDeleteConfirmText(""); }}
                          title="Delete company"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            {/* Desktop / tablet — full table, unchanged */}
            <Card className="hidden border-0 shadow-sm sm:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Company</TableHead>
                  <TableHead>Employees</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Features</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead className="w-16 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {configuredCompanies.map((c) => (
                  <TableRow key={c.id} className="hover:bg-muted/50">
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{c.name}</span>
                        {c.agent_enabled === false && (
                          <Badge variant="outline" className="bg-destructive/10 text-destructive dark:text-white dark:border-white/30 border-destructive/20 text-[10px] gap-1">
                            <PowerOff className="h-3 w-3" /> Agents stopped
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Since {format(new Date(c.created_at), "MMM yyyy")}
                      </p>
                    </TableCell>
                    <TableCell className="text-sm">
                      <span className="font-medium">{c.activeEmployees}</span>
                      <span className="text-muted-foreground">
                        {" "}active / {c.subscription?.max_employees > 0 ? c.subscription.max_employees : "Unlimited"} total
                      </span>
                    </TableCell>
                    <TableCell className="text-sm">{PLAN_LABEL[c.plan]}</TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={statusColors[c.subscription?.status ?? "trial"] ?? ""}
                      >
                        {c.subscription?.status ?? "trial"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const enabled = (c.features as FeatureKey[] | null | undefined) ?? [];
                        if (enabled.length === 0) {
                          return <span className="text-xs text-muted-foreground">—</span>;
                        }
                        return (
                          <div className="flex flex-wrap gap-1">
                            {enabled.map((key) => {
                              const def = AVAILABLE_FEATURES.find((f) => f.key === key);
                              return (
                                <Badge
                                  key={key}
                                  variant="outline"
                                  className="bg-primary/10 text-primary border-primary/20 text-xs font-normal"
                                >
                                  {def?.label ?? key}
                                </Badge>
                              );
                            })}
                          </div>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {c.subscription ? (
                        <>
                          {format(new Date(c.subscription.current_period_start), "dd MMM")} –{" "}
                          {format(new Date(c.subscription.current_period_end), "dd MMM yyyy")}
                        </>
                      ) : (
                        <span className="text-muted-foreground/50">—</span>
                      )}
                    </TableCell>
                    <TableCell className="font-medium text-sm">{formatCurrency(c.amount)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-0.5">
                        {c.agent_enabled === false ? (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-[hsl(var(--success))]"
                            onClick={(e) => { e.stopPropagation(); setAgentTarget({ id: c.id, name: c.name, enabled: false }); setAgentReason(""); }}
                            title="Resume agents"
                          >
                            <Power className="h-3.5 w-3.5" />
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            onClick={(e) => { e.stopPropagation(); setAgentTarget({ id: c.id, name: c.name, enabled: true }); setAgentReason(""); }}
                            title="Stop agents"
                          >
                            <PowerOff className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          onClick={(e) => { e.stopPropagation(); openEdit(c); }}
                          title="Edit subscription"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget({ id: c.id, name: c.name });
                            setDeleteConfirmText("");
                          }}
                          title="Delete company"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
          </>
        )}
      </div>

      <SubscriptionDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        mode={dialogMode}
        companies={companyOptions}
        initialData={editData}
      />

      {/* Stop / resume agents (remote kill-switch) */}
      <Dialog
        open={!!agentTarget}
        onOpenChange={(o) => { if (!o && !togglingAgent) { setAgentTarget(null); setAgentReason(""); } }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {agentTarget?.enabled ? "Stop agents" : "Resume agents"} for "{agentTarget?.name}"?
            </DialogTitle>
          </DialogHeader>
          {agentTarget?.enabled ? (
            <div className="space-y-3 py-1">
              <p className="text-sm text-muted-foreground">
                All of this company's agents go <strong>dormant within ~1 minute</strong> — they stop tracking
                attendance, screenshots, idle, and activity, but stay installed and keep polling. Resuming
                re-enables them automatically (no reinstall).
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="agentReason" className="text-xs">Reason (optional, recorded in audit log)</Label>
                <Input
                  id="agentReason"
                  value={agentReason}
                  onChange={(e) => setAgentReason(e.target.value)}
                  placeholder="e.g. Trial ended — pending payment"
                />
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground py-1">
              This company's agents resume tracking within ~1 minute.
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { setAgentTarget(null); setAgentReason(""); }}
              disabled={togglingAgent}
            >
              Cancel
            </Button>
            <Button
              variant={agentTarget?.enabled ? "destructive" : "default"}
              onClick={handleConfirmAgentToggle}
              disabled={togglingAgent}
            >
              {togglingAgent ? "Saving…" : agentTarget?.enabled ? "Stop agents" : "Resume agents"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete company confirm dialog */}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(o) => {
          if (!o && !deleting) {
            setDeleteTarget(null);
            setDeleteConfirmText("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-4 w-4" />
              Delete Company
            </DialogTitle>
          </DialogHeader>
          {deleteTarget && (
            <div className="space-y-4">
              <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-sm">
                <p className="font-medium text-destructive">This action is irreversible.</p>
                <p className="text-xs text-muted-foreground mt-1">
                  All data will be permanently deleted — users, attendance, screenshots, breaks,
                  settings, and subscription records. R2 screenshot objects will also be wiped.
                </p>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">
                  Type <span className="font-mono font-semibold">{deleteTarget.name}</span> to confirm
                </Label>
                <Input
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder={deleteTarget.name}
                  disabled={deleting}
                  autoFocus
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeleteTarget(null);
                setDeleteConfirmText("");
              }}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmDelete}
              disabled={deleting || deleteConfirmText !== deleteTarget?.name}
            >
              {deleting ? "Deleting…" : "Delete permanently"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SuperadminLayout>
  );
}
