import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/use-toast";
import { Sparkles, Plus, Pencil, Trash2 } from "lucide-react";
import { AI_TOOL_OPTIONS } from "@/lib/aiTools";

interface EmployeeProfile {
  id: string;
  user_id: string;
  full_name: string | null;
  email: string | null;
}

interface SeatAllocation {
  id: string;
  user_id: string;
  tool: string;
  plan: string | null;
  plan_type: "single" | "team";
  monthly_cost_inr: number;
}

const OTHER_TOOL = "__other__";

/** AI Usage Tracking settings (Settings page section).
 *
 * One surface drives everything: the admin records which paid AI seats each
 * employee holds (tool, plan, monthly INR cost). Holding at least one seat
 * IS the tracking opt-in — there is no separate per-employee toggle. The
 * agent (once collection ships) checks seat existence via the backend; the
 * usage reports join detected usage against these rows for the seat-waste
 * numbers. Gated by the company-level `ai_usage` feature (superadmin);
 * renders nothing when the feature is off. */
export function AiUsageTrackingSettings() {
  const { companyId, role } = useAuth();
  const { has } = useCompanyFeatures();
  const queryClient = useQueryClient();

  const visible = has("ai_usage") && role === "admin";

  const { data: profiles = [] } = useQuery({
    queryKey: ["ai_usage_profiles", companyId],
    enabled: visible && !!companyId,
    queryFn: async (): Promise<EmployeeProfile[]> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, user_id, full_name, email")
        .eq("company_id", companyId)
        .eq("status", "active")
        .order("full_name");
      if (error) throw error;
      const rows = (data ?? []) as EmployeeProfile[];
      if (rows.length === 0) return rows;

      // Seats are for employee PCs — keep panel admins out of the picker.
      const { data: roles } = await supabase
        .from("user_roles")
        .select("user_id, role")
        .in("user_id", rows.map((p) => p.user_id));
      const adminIds = new Set(
        (roles ?? [])
          .filter((r) => r.role === "admin" || r.role === "superadmin")
          .map((r) => r.user_id),
      );
      return rows.filter((p) => !adminIds.has(p.user_id));
    },
  });

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formPlanType, setFormPlanType] = useState<"single" | "team">("single");
  const [formUserId, setFormUserId] = useState("");
  const [formUserIds, setFormUserIds] = useState<string[]>([]);
  const [formTool, setFormTool] = useState("");
  const [formCustomTool, setFormCustomTool] = useState("");
  const [formPlan, setFormPlan] = useState("");
  const [formCost, setFormCost] = useState("");

  const nameOf = useMemo(() => {
    const map: Record<string, string> = {};
    profiles.forEach((p) => { map[p.user_id] = p.full_name ?? p.email ?? "Unknown"; });
    return (userId: string) => map[userId] ?? "Former employee";
  }, [profiles]);

  const { data: seats = [], isLoading } = useQuery({
    queryKey: ["ai_seat_allocations", companyId],
    enabled: visible && !!companyId,
    queryFn: async (): Promise<SeatAllocation[]> => {
      // ai_seat_allocations isn't in the generated Supabase types yet, so the
      // client itself is cast (not just the builder) — .from() would reject
      // the unknown table name otherwise. Same spirit as the `as any` casts in
      // useCompanyFeatures / useAppUsageData.
      const { data, error } = await (supabase as any).from("ai_seat_allocations")
        .select("id, user_id, tool, plan, plan_type, monthly_cost_inr")
        .eq("company_id", companyId)
        .order("created_at");
      if (error) throw error;
      return (data ?? []) as SeatAllocation[];
    },
  });

  const resetForm = () => {
    setEditingId(null);
    setFormPlanType("single");
    setFormUserId("");
    setFormUserIds([]);
    setFormTool("");
    setFormCustomTool("");
    setFormPlan("");
    setFormCost("");
  };

  const openAdd = () => { resetForm(); setDialogOpen(true); };

  const openEdit = (seat: SeatAllocation) => {
    // Editing always targets one allocation row — for a team plan that's a
    // single member's seat (plan type stays as stored, not switchable here).
    setEditingId(seat.id);
    setFormPlanType(seat.plan_type ?? "single");
    setFormUserId(seat.user_id);
    setFormUserIds([]);
    const isKnown = (AI_TOOL_OPTIONS as readonly string[]).includes(seat.tool);
    setFormTool(isKnown ? seat.tool : OTHER_TOOL);
    setFormCustomTool(isKnown ? "" : seat.tool);
    setFormPlan(seat.plan ?? "");
    setFormCost(String(seat.monthly_cost_inr));
    setDialogOpen(true);
  };

  const toggleTeamMember = (userId: string) => {
    setFormUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  const saveSeat = useMutation({
    mutationFn: async () => {
      const tool = (formTool === OTHER_TOOL ? formCustomTool : formTool).trim();
      const cost = Number(formCost);
      if (!tool) throw new Error("Pick or enter a tool");
      if (!Number.isFinite(cost) || cost < 0) throw new Error("Enter a valid monthly cost");

      if (editingId) {
        if (!formUserId) throw new Error("Pick an employee");
        const { error } = await (supabase as any).from("ai_seat_allocations")
          .update({
            user_id: formUserId,
            tool,
            plan: formPlan.trim() || null,
            monthly_cost_inr: cost,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingId);
        if (error) throw error;
        return;
      }

      if (formPlanType === "single") {
        if (!formUserId) throw new Error("Pick an employee");
        const { error } = await (supabase as any).from("ai_seat_allocations")
          .insert({
            company_id: companyId,
            user_id: formUserId,
            tool,
            plan: formPlan.trim() || null,
            plan_type: "single",
            monthly_cost_inr: cost,
          });
        if (error) throw error;
        return;
      }

      // Team plan: one row per selected member. The entered cost is the
      // plan's TOTAL, split across members so reports that sum rows recover
      // it exactly — shares are computed in paise, with the leftover paise
      // spread over the first members. Upsert on (company, user, tool) so
      // adding someone who already holds this tool updates their seat to
      // the team plan instead of failing the batch.
      if (formUserIds.length === 0) throw new Error("Select at least one team member");
      const totalPaise = Math.round(cost * 100);
      const basePaise = Math.floor(totalPaise / formUserIds.length);
      const remainder = totalPaise % formUserIds.length;
      const rows = formUserIds.map((userId, i) => ({
        company_id: companyId,
        user_id: userId,
        tool,
        plan: formPlan.trim() || null,
        plan_type: "team",
        monthly_cost_inr: (basePaise + (i < remainder ? 1 : 0)) / 100,
        updated_at: new Date().toISOString(),
      }));
      const { error } = await (supabase as any).from("ai_seat_allocations")
        .upsert(rows, { onConflict: "company_id,user_id,tool" });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ai_seat_allocations", companyId] });
      setDialogOpen(false);
      resetForm();
      toast({
        title: editingId
          ? "Seat updated"
          : formPlanType === "team"
            ? `Team plan added for ${formUserIds.length} ${formUserIds.length === 1 ? "member" : "members"}`
            : "Seat added",
      });
    },
    onError: (err: Error) => {
      // The (company, user, tool) UNIQUE constraint surfaces as a 23505.
      const dup = /duplicate|23505/i.test(err.message);
      toast({
        title: dup ? "That employee already has a seat for this tool" : (err.message || "Could not save seat"),
        variant: "destructive",
      });
    },
  });

  const deleteSeat = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await (supabase as any).from("ai_seat_allocations")
        .delete()
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["ai_seat_allocations", companyId] });
      toast({ title: "Seat removed" });
    },
    onError: () => toast({ title: "Could not remove seat", variant: "destructive" }),
  });

  if (!visible) return null;

  const trackedCount = new Set(seats.map((s) => s.user_id)).size;
  const totalMonthly = seats.reduce((sum, s) => sum + Number(s.monthly_cost_inr || 0), 0);

  return (
    <Card className="border-0 shadow-sm">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-lg flex items-center gap-2">
            <Sparkles className="h-5 w-5" /> AI Usage Tracking
          </CardTitle>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="tabular-nums">
              {trackedCount} {trackedCount === 1 ? "employee" : "employees"} tracked
            </Badge>
            <Button type="button" size="sm" onClick={openAdd}>
              <Plus className="mr-1.5 h-4 w-4" /> Add seat
            </Button>
          </div>
        </div>
        <CardDescription>
          Record the paid AI seats each employee holds — tool, plan, and monthly cost. Employees
          with at least one seat are tracked (which AI apps are used and for how long — never
          prompts or content) once collection starts; remove all of an employee's seats to stop
          tracking them. Usage reports compare real usage against this list to show unused seats
          and money wasted, so keep it current.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading ? (
          <div className="flex justify-center py-8">
            <div className="h-6 w-6 border-4 border-primary border-t-transparent rounded-full animate-spin" />
          </div>
        ) : seats.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">
            No seats recorded yet. Add the AI subscriptions your company pays for, per employee —
            that's also what turns tracking on for them.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 px-3 font-medium">Employee</th>
                    <th className="py-2 px-3 font-medium">Tool</th>
                    <th className="py-2 px-3 font-medium hidden sm:table-cell">Plan</th>
                    <th className="py-2 px-3 font-medium">Cost / month</th>
                    <th className="py-2 px-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {seats.map((seat) => (
                    <tr key={seat.id} className="border-b last:border-0">
                      <td className="py-2 px-3 font-medium whitespace-nowrap">{nameOf(seat.user_id)}</td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {seat.tool}
                        {seat.plan_type === "team" && (
                          <Badge variant="outline" className="ml-2 text-xs font-normal">Team</Badge>
                        )}
                      </td>
                      <td className="py-2 px-3 text-muted-foreground hidden sm:table-cell">{seat.plan ?? "—"}</td>
                      <td className="py-2 px-3 tabular-nums whitespace-nowrap">₹{Number(seat.monthly_cost_inr).toLocaleString("en-IN")}</td>
                      <td className="py-2 px-3">
                        <div className="flex justify-end gap-1">
                          <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(seat)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            disabled={deleteSeat.isPending}
                            onClick={() => deleteSeat.mutate(seat.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-muted-foreground">
              Total AI spend recorded:{" "}
              <span className="font-semibold text-foreground tabular-nums">
                ₹{totalMonthly.toLocaleString("en-IN")}/month
              </span>{" "}
              across {seats.length} {seats.length === 1 ? "seat" : "seats"}.
            </p>
          </>
        )}
      </CardContent>

      <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetForm(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit seat" : "Add seat"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {!editingId && (
                <div className="space-y-2">
                  <Label>Plan type</Label>
                  <Select value={formPlanType} onValueChange={(v) => setFormPlanType(v as "single" | "team")}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="single">Single — one employee</SelectItem>
                      <SelectItem value="team">Team — multiple employees</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
              {editingId || formPlanType === "single" ? (
                <div className={`space-y-2 ${editingId ? "sm:col-span-2" : ""}`}>
                  <Label>Employee</Label>
                  <Select value={formUserId} onValueChange={setFormUserId}>
                    <SelectTrigger><SelectValue placeholder="Select employee" /></SelectTrigger>
                    <SelectContent>
                      {profiles.map((p) => (
                        <SelectItem key={p.user_id} value={p.user_id}>
                          {p.full_name ?? p.email ?? "Unknown"}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label>
                    Team members{" "}
                    <span className="text-muted-foreground font-normal">({formUserIds.length} selected)</span>
                  </Label>
                  <div className="max-h-44 overflow-y-auto rounded-lg border divide-y">
                    {profiles.map((p) => (
                      <label
                        key={p.user_id}
                        className="flex items-center gap-2.5 px-3 py-2 text-sm cursor-pointer hover:bg-accent/60"
                      >
                        <Checkbox
                          checked={formUserIds.includes(p.user_id)}
                          onCheckedChange={() => toggleTeamMember(p.user_id)}
                        />
                        <span className="truncate">{p.full_name ?? p.email ?? "Unknown"}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Tool</Label>
                <Select value={formTool} onValueChange={setFormTool}>
                  <SelectTrigger><SelectValue placeholder="Select AI tool" /></SelectTrigger>
                  <SelectContent>
                    {AI_TOOL_OPTIONS.map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                    <SelectItem value={OTHER_TOOL}>Other…</SelectItem>
                  </SelectContent>
                </Select>
                {formTool === OTHER_TOOL && (
                  <Input
                    value={formCustomTool}
                    onChange={(e) => setFormCustomTool(e.target.value)}
                    placeholder="Tool name"
                    maxLength={60}
                  />
                )}
              </div>
              <div className="space-y-2">
                <Label>Plan <span className="text-muted-foreground font-normal">(optional)</span></Label>
                <Input
                  value={formPlan}
                  onChange={(e) => setFormPlan(e.target.value)}
                  placeholder="e.g. Business, Pro, Team"
                  maxLength={60}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label>{formPlanType === "team" && !editingId ? "Total monthly cost (₹)" : "Monthly cost (₹)"}</Label>
              <Input
                type="number"
                min="0"
                step="1"
                value={formCost}
                onChange={(e) => setFormCost(e.target.value)}
                placeholder="e.g. 1650"
              />
              {formPlanType === "team" && !editingId && formUserIds.length > 0 && Number(formCost) > 0 && (
                <p className="text-xs text-muted-foreground">
                  Split: ₹{(Number(formCost) / formUserIds.length).toLocaleString("en-IN", { maximumFractionDigits: 2 })}/month
                  per member across {formUserIds.length} {formUserIds.length === 1 ? "member" : "members"}
                </p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button type="button" disabled={saveSeat.isPending} onClick={() => saveSeat.mutate()}>
              {editingId ? "Save changes" : "Add seat"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
