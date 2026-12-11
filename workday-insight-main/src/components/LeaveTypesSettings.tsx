import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { Plus, Pencil, Trash2, CalendarDays } from "lucide-react";

interface LeaveType {
  id: string;
  name: string;
  total_days_per_year: number;
  carry_forward: boolean;
  max_carry_forward_days: number;
  is_active: boolean;
  is_paid: boolean;
}

const callAdminApi = async (action: string, data?: Record<string, unknown>) => {
  const { data: { session } } = await supabase.auth.getSession();
  const { data: resData, error } = await supabase.functions.invoke("admin-api", {
    body: { action, data },
    headers: { Authorization: `Bearer ${session?.access_token}` },
  });
  // supabase-js surfaces non-2xx responses on `error` (FunctionsHttpError),
  // NOT on `data` — the body lives on error.context (the raw Response). Without
  // reading it, a rejected call (e.g. the 409 "has leave requests" guard, or an
  // un-deployed action returning "Unknown action") looks like a silent success.
  if (error) {
    const ctx = (error as { context?: unknown }).context;
    if (ctx instanceof Response) {
      const body = await ctx.json().catch(() => null);
      throw new Error(body?.error ?? error.message);
    }
    throw error;
  }
  if (resData?.error) throw new Error(resData.error);
  return resData;
};

const DEFAULT_FORM = {
  name: "",
  total_days_per_year: 12,
  carry_forward: false,
  max_carry_forward_days: 0,
  is_active: true,
  is_paid: true,
};

type FormState = typeof DEFAULT_FORM;

export function LeaveTypesSettings() {
  const qc = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(DEFAULT_FORM);
  const [deleteTarget, setDeleteTarget] = useState<LeaveType | null>(null);

  const { data: leaveTypes = [], isLoading } = useQuery<LeaveType[]>({
    queryKey: ["leave-types"],
    queryFn: async () => {
      const res = await callAdminApi("get_leave_types", { include_inactive: true });
      return res?.data ?? [];
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editingId) {
        await callAdminApi("update_leave_type", { leave_type_id: editingId, ...form });
      } else {
        await callAdminApi("create_leave_type", form);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["leave-types"] });
      toast({ title: editingId ? "Leave type updated" : "Leave type created" });
      setDialogOpen(false);
    },
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const toggleActive = useMutation({
    mutationFn: async ({ id, is_active }: { id: string; is_active: boolean }) => {
      await callAdminApi("update_leave_type", { leave_type_id: id, is_active });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["leave-types"] }),
    onError: (e: any) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await callAdminApi("delete_leave_type", { leave_type_id: id });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["leave-types"] });
      toast({ title: "Leave type deleted" });
      setDeleteTarget(null);
    },
    onError: (e: any) => toast({ title: "Couldn't delete", description: e.message, variant: "destructive" }),
  });

  const openCreate = () => {
    setEditingId(null);
    setForm(DEFAULT_FORM);
    setDialogOpen(true);
  };

  const openEdit = (lt: LeaveType) => {
    setEditingId(lt.id);
    setForm({
      name: lt.name,
      total_days_per_year: lt.total_days_per_year,
      carry_forward: lt.carry_forward,
      max_carry_forward_days: lt.max_carry_forward_days,
      is_active: lt.is_active,
      is_paid: lt.is_paid ?? true,
    });
    setDialogOpen(true);
  };

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <CalendarDays className="h-4 w-4" /> Leave Types
              </CardTitle>
              <CardDescription className="mt-1">
                Configure leave categories available to employees.
              </CardDescription>
            </div>
            <Button size="sm" onClick={openCreate} className="w-full sm:w-auto">
              <Plus className="h-4 w-4 mr-1.5" /> Add Type
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-6 flex justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-4 border-primary border-t-transparent" />
            </div>
          ) : leaveTypes.length === 0 ? (
            <p className="text-sm text-muted-foreground py-4 text-center">No leave types yet. Add one to get started.</p>
          ) : (
            <div className="space-y-2">
              {leaveTypes.map((lt) => (
                <div
                  key={lt.id}
                  className="flex items-center justify-between rounded-lg border px-4 py-3"
                >
                  <div className="flex items-center gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-medium">{lt.name}</p>
                        {!lt.is_active && <Badge variant="secondary" className="text-xs">Inactive</Badge>}
                        {lt.is_paid === false && (
                          <Badge variant="outline" className="text-xs text-destructive border-destructive/40">Unpaid (LOP)</Badge>
                        )}
                        {lt.carry_forward && (
                          <Badge variant="outline" className="text-xs">Carry forward ≤{lt.max_carry_forward_days}d</Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{lt.total_days_per_year} days/year</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      checked={lt.is_active}
                      onCheckedChange={(checked) => toggleActive.mutate({ id: lt.id, is_active: checked })}
                      disabled={toggleActive.isPending}
                    />
                    <Button variant="ghost" size="icon" onClick={() => openEdit(lt)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="text-destructive hover:text-destructive"
                      onClick={() => setDeleteTarget(lt)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit Leave Type" : "Create Leave Type"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="ltName">Name</Label>
              <Input
                id="ltName"
                value={form.name}
                onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))}
                placeholder="e.g. Casual Leave"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="ltDays">Days per year</Label>
              <Input
                id="ltDays"
                type="number"
                min={1}
                value={form.total_days_per_year}
                onChange={(e) => setForm(f => ({ ...f, total_days_per_year: Number(e.target.value) }))}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border px-4 py-3">
              <div>
                <p className="text-sm font-medium">Carry Forward</p>
                <p className="text-xs text-muted-foreground">Allow unused days to roll to next year</p>
              </div>
              <Switch
                checked={form.carry_forward}
                onCheckedChange={(checked) => setForm(f => ({ ...f, carry_forward: checked }))}
              />
            </div>
            {form.carry_forward && (
              <div className="space-y-2">
                <Label htmlFor="ltMaxCF">Max carry-forward days</Label>
                <Input
                  id="ltMaxCF"
                  type="number"
                  min={0}
                  value={form.max_carry_forward_days}
                  onChange={(e) => setForm(f => ({ ...f, max_carry_forward_days: Number(e.target.value) }))}
                />
              </div>
            )}
            <div className="flex items-center justify-between rounded-lg border px-4 py-3">
              <div>
                <p className="text-sm font-medium">Paid leave</p>
                <p className="text-xs text-muted-foreground">
                  Counts as paid days in payroll. Off = loss of pay (LOP) — approved days are deducted from salary.
                </p>
              </div>
              <Switch
                checked={form.is_paid}
                onCheckedChange={(checked) => setForm(f => ({ ...f, is_paid: checked }))}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border px-4 py-3">
              <div>
                <p className="text-sm font-medium">Active</p>
                <p className="text-xs text-muted-foreground">Employees can apply for this leave type</p>
              </div>
              <Switch
                checked={form.is_active}
                onCheckedChange={(checked) => setForm(f => ({ ...f, is_active: checked }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button
              onClick={() => saveMutation.mutate()}
              disabled={saveMutation.isPending || !form.name.trim()}
            >
              {saveMutation.isPending ? "Saving…" : editingId ? "Save Changes" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete leave type?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground py-1">
            This permanently removes <strong>{deleteTarget?.name}</strong> and its allocated balances
            for all employees. If it already has leave requests it can't be deleted — turn it
            <strong> Inactive</strong> instead to hide it while keeping history.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)} disabled={deleteMutation.isPending}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? "Deleting…" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
