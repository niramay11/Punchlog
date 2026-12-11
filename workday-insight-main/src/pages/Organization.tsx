import { useState, useEffect } from "react";
import { useNavigate, Navigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { callAdminApi } from "@/lib/adminApi";
import { AppLayout } from "@/components/layout/AppLayout";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/use-toast";
import { EmployeeCombobox } from "@/components/EmployeeCombobox";
import { UserPlus, Pencil, Trash2, Users, AlertTriangle, TrendingUp, Eye, Plus, Building2, Network, List, ChevronLeft, ChevronRight, Copy } from "lucide-react";

const copyUserId = async (name: string, userId: string) => {
  try {
    await navigator.clipboard.writeText(userId);
    toast({ title: "User ID copied", description: `${name}: ${userId}` });
  } catch {
    toast({ title: `${name}'s User ID`, description: userId });
  }
};
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { OrganizationTree } from "@/components/organization/OrganizationTree";
import { cn } from "@/lib/utils";
import type { Database } from "@/integrations/supabase/types";

type Profile = Database["public"]["Tables"]["profiles"]["Row"];
type AppRole = Database["public"]["Enums"]["app_role"];
type Department = { id: string; name: string; description: string | null };

const PAGE_SIZE = 25;

const Organization = () => {
  const { role, companyId } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  // Master–detail selection: "all" | "none" (unassigned) | <department id>
  const [selectedDept, setSelectedDept] = useState<string>("all");
  const [selectedEmployee, setSelectedEmployee] = useState("all");
  const [view, setView] = useState<"directory" | "tree">("directory");
  const [page, setPage] = useState(1);

  // Reset to page 1 whenever a filter narrows/widens the result set.
  useEffect(() => {
    setPage(1);
  }, [selectedDept, selectedEmployee]);

  // Employee edit / delete state
  const [editingEmployee, setEditingEmployee] = useState<(Profile & { role?: AppRole }) | null>(null);
  const [editName, setEditName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [editDeptId, setEditDeptId] = useState<string>("none");
  const [editRole, setEditRole] = useState<AppRole>("employee");
  const [editStatus, setEditStatus] = useState<string>("active");
  const [editShiftId, setEditShiftId] = useState<string>("none");
  // "all" is EmployeeCombobox's no-selection sentinel → stored as NULL (top level)
  const [editReportsTo, setEditReportsTo] = useState<string>("all");
  const [editDesignation, setEditDesignation] = useState("");
  const [editSendResetEmail, setEditSendResetEmail] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<Profile | null>(null);

  // Invite employee state
  const [showInvite, setShowInvite] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteDept, setInviteDept] = useState("");
  const [inviteRole, setInviteRole] = useState<AppRole | "">("");
  const [inviteShift, setInviteShift] = useState("");
  const [inviteReportsTo, setInviteReportsTo] = useState<string>("all");
  const [inviteDesignation, setInviteDesignation] = useState("");
  const [inviteSendEmail, setInviteSendEmail] = useState(true);
  const [inviteResult, setInviteResult] = useState<{ email: string; temp_password: string; email_sent?: boolean } | null>(null);
  const [inviting, setInviting] = useState(false);

  // Department CRUD state
  const [deptDialogOpen, setDeptDialogOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deptName, setDeptName] = useState("");
  const [deptDescription, setDeptDescription] = useState("");
  const [deptDeleteConfirm, setDeptDeleteConfirm] = useState<Department | null>(null);

  const { data: employees, isLoading } = useQuery({
    queryKey: ["employees", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("*").eq("company_id", companyId).order("full_name");
      if (error) throw error;
      return data;
    },
  });

  const { data: roles } = useQuery({
    queryKey: ["all-roles"],
    queryFn: async () => {
      const { data, error } = await supabase.from("user_roles").select("*");
      if (error) throw error;
      return data;
    },
  });

  // The "Unassigned" row is only rendered while someone actually lacks a
  // department — if the last one gets assigned while it's selected, fall back
  // to "All" so the selection doesn't point at a hidden row.
  useEffect(() => {
    if (selectedDept !== "none") return;
    const anyUnassigned = (employees ?? []).some((e) => {
      const r = roles?.find((x) => x.user_id === e.user_id)?.role ?? "employee";
      return r !== "admin" && r !== "superadmin" && !e.department_id;
    });
    if (!anyUnassigned) setSelectedDept("all");
  }, [employees, roles, selectedDept]);

  const { data: departments } = useQuery({
    queryKey: ["departments", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("departments").select("*").eq("company_id", companyId).order("name");
      if (error) throw error;
      return data;
    },
  });

  const { data: shifts } = useQuery({
    queryKey: ["shifts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("shifts").select("*").eq("is_active", true).eq("company_id", companyId).order("name");
      if (error) throw error;
      return data;
    },
  });

  const { data: subscription } = useQuery({
    queryKey: ["company_subscription", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data } = await supabase
        .from("company_subscriptions")
        .select("max_employees, status, plan")
        .eq("company_id", companyId)
        .maybeSingle();
      return data;
    },
  });

  // ── Employee mutations ───────────────────────────────────────────────────
  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!editingEmployee) return;

      // profiles.email is a client-side write and never reaches auth.users —
      // Supabase Auth checks auth.users.email at login, so an email change
      // has to be synced there first (requires the service-role key, hence
      // the edge function). Only fire it when the email actually changed.
      const newEmail = editEmail.trim();
      if (newEmail !== editingEmployee.email) {
        await callAdminApi("update_employee_email", {
          user_id: editingEmployee.user_id,
          email: newEmail,
        });
      }

      const { error: profileError } = await supabase
        .from("profiles")
        .update({
          full_name: editName.trim(),
          email: editEmail.trim(),
          department_id: editDeptId === "none" ? null : editDeptId,
          shift_id: editShiftId === "none" ? null : editShiftId,
          status: editStatus,
          reports_to: editReportsTo === "all" ? null : editReportsTo,
          designation: editDesignation.trim() || null,
        })
        .eq("id", editingEmployee.id);
      if (profileError) throw profileError;

      const { error: roleError } = await supabase
        .from("user_roles")
        .update({ role: editRole })
        .eq("user_id", editingEmployee.user_id);
      if (roleError) throw roleError;

      // Best-effort — reuses the same "forgot password" flow, just triggered
      // by the admin instead of the employee. Must never fail the edit itself.
      let resetEmailSent: boolean | null = null;
      if (editSendResetEmail) {
        try {
          const { data, error } = await supabase.functions.invoke("send-password-reset", {
            body: { email: newEmail, redirectTo: `${window.location.origin}/reset-password` },
          });
          resetEmailSent = !error && !data?.error;
        } catch {
          resetEmailSent = false;
        }
      }
      return { resetEmailSent };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      queryClient.invalidateQueries({ queryKey: ["all-roles"] });
      if (data?.resetEmailSent === true) {
        toast({ title: "Employee updated", description: "Password reset email sent." });
      } else if (data?.resetEmailSent === false) {
        toast({ title: "Employee updated", description: "Could not send the password reset email — try again from the edit screen.", variant: "destructive" });
      } else {
        toast({ title: "Employee updated" });
      }
      setEditingEmployee(null);
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (emp: Profile) => {
      await supabase.from("user_roles").delete().eq("user_id", emp.user_id);
      // Remove the agent heartbeat too, otherwise it lingers as an orphan and
      // keeps counting toward the fleet / "outdated agents" totals.
      await supabase.from("agent_heartbeats").delete().eq("user_id", emp.user_id);
      const { error } = await supabase.from("profiles").delete().eq("id", emp.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      queryClient.invalidateQueries({ queryKey: ["all-roles"] });
      toast({ title: "Employee deleted" });
      setDeleteConfirm(null);
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // ── Department mutations ─────────────────────────────────────────────────
  const saveDeptMutation = useMutation({
    mutationFn: async () => {
      if (editingDept) {
        const { error } = await supabase
          .from("departments")
          .update({ name: deptName.trim(), description: deptDescription || null })
          .eq("id", editingDept.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("departments")
          .insert({ name: deptName.trim(), description: deptDescription || null, company_id: companyId });
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["departments"] });
      toast({ title: editingDept ? "Department updated" : "Department created" });
      closeDeptDialog();
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const deleteDeptMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("departments").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_d, id) => {
      queryClient.invalidateQueries({ queryKey: ["departments"] });
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      toast({ title: "Department deleted" });
      if (selectedDept === id) setSelectedDept("all");
      setDeptDeleteConfirm(null);
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // Gate after all hooks so hook order stays stable across renders.
  if (role !== "admin") return <Navigate to="/monitoring" replace />;

  // ── Helpers ──────────────────────────────────────────────────────────────
  const getRoleBadge = (userRole: AppRole) => {
    const colors: Record<string, string> = {
      admin:      "bg-primary/10 text-primary border-primary/20",
      manager:    "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/20",
      hr:         "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/20",
      employee:   "bg-muted text-muted-foreground border-border",
      superadmin: "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20",
    };
    const label = userRole === "hr" ? "HR" : userRole;
    return <Badge variant="outline" className={colors[userRole] ?? "bg-muted text-muted-foreground border-border"}>{label}</Badge>;
  };

  const getStatusBadge = (status: string) =>
    status === "active" ? (
      <Badge variant="outline" className="bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/20">Active</Badge>
    ) : (
      <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/20">Inactive</Badge>
    );

  const getDeptName = (deptId: string | null) => {
    if (!deptId) return "Unassigned";
    return departments?.find((d) => d.id === deptId)?.name ?? "Unknown";
  };

  const formatTime12h = (time24: string) => {
    const [h, m] = time24.split(":").map(Number);
    const period = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${h12}:${String(m).padStart(2, "0")} ${period}`;
  };

  const getShiftLabel = (s: { name: string; start_time: string; end_time: string }) =>
    `${s.name} (${formatTime12h(s.start_time)} – ${formatTime12h(s.end_time)})`;

  const getShiftName = (shiftId: string | null) => {
    if (!shiftId) return "—";
    const s = shifts?.find((s) => s.id === shiftId);
    return s ? getShiftLabel(s) : "—";
  };

  const getUserRole = (userId: string): AppRole => roles?.find((r) => r.user_id === userId)?.role ?? "employee";

  const getManagerName = (reportsTo: string | null) => {
    if (!reportsTo) return "—";
    return employees?.find((e) => e.user_id === reportsTo)?.full_name ?? "—";
  };

  // Only "employee"-ish roles count — admins and superadmins are hidden here.
  const isEmployeeRole = (userId: string) => {
    const r = getUserRole(userId);
    return r !== "admin" && r !== "superadmin";
  };

  // The set of rows this page manages (everyone except admins/superadmins).
  const employeeList = (employees ?? []).filter((e) => isEmployeeRole(e.user_id));

  // Counts for the department panel.
  const totalCount = employeeList.length;
  const unassignedCount = employeeList.filter((e) => !e.department_id).length;
  const deptCount = (id: string) => employeeList.filter((e) => e.department_id === id).length;

  // Seat limit derived values
  const maxEmployees = subscription?.max_employees ?? 0;
  const atLimit = maxEmployees > 0 && totalCount >= maxEmployees;
  const nearLimit = maxEmployees > 0 && !atLimit && totalCount >= maxEmployees * 0.8;

  const employeeOptions = employeeList.map((e) => ({ user_id: e.user_id, full_name: e.full_name }));

  // Anyone in the company (including admins) can be a reporting manager;
  // self is excluded client-side, deeper cycles are rejected by the DB trigger.
  const managerOptions = (excludeUserId?: string) =>
    (employees ?? [])
      .filter((e) => e.user_id !== excludeUserId && e.status === "active")
      .map((e) => ({ user_id: e.user_id, full_name: e.full_name }));

  const filtered = employeeList.filter((e) => {
    const matchesEmployee = selectedEmployee === "all" || e.user_id === selectedEmployee;
    const matchesDept =
      selectedDept === "all" ||
      e.department_id === selectedDept ||
      (selectedDept === "none" && !e.department_id);
    return matchesEmployee && matchesDept;
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginated = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const selectedLabel =
    selectedDept === "all" ? "All employees" : selectedDept === "none" ? "Unassigned" : getDeptName(selectedDept);

  const openEdit = (emp: Profile) => {
    setEditingEmployee(emp);
    setEditName(emp.full_name);
    setEditEmail(emp.email);
    setEditDeptId(emp.department_id ?? "none");
    setEditShiftId(emp.shift_id ?? "none");
    setEditRole(getUserRole(emp.user_id));
    setEditStatus(emp.status);
    setEditReportsTo(emp.reports_to ?? "all");
    setEditDesignation(emp.designation ?? "");
    setEditSendResetEmail(false);
  };

  const openCreateDept = () => {
    setEditingDept(null);
    setDeptName("");
    setDeptDescription("");
    setDeptDialogOpen(true);
  };

  const openEditDept = (dept: Department) => {
    setEditingDept(dept);
    setDeptName(dept.name);
    setDeptDescription(dept.description ?? "");
    setDeptDialogOpen(true);
  };

  const closeDeptDialog = () => {
    setDeptDialogOpen(false);
    setEditingDept(null);
    setDeptName("");
    setDeptDescription("");
  };

  // A selectable row in the department panel.
  const DeptRow = ({
    value, label, count, dept,
  }: { value: string; label: string; count: number; dept?: Department }) => {
    const active = selectedDept === value;
    return (
      <button
        onClick={() => setSelectedDept(value)}
        className={cn(
          "group flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors",
          active ? "bg-primary/10 text-primary" : "hover:bg-accent text-foreground"
        )}
      >
        <span className="flex-1 truncate font-medium">{label}</span>
        {dept && (
          <span className="flex items-center gap-0.5 sm:hidden sm:group-hover:flex">
            <span
              role="button"
              tabIndex={0}
              className="rounded p-1 hover:bg-background/80"
              onClick={(e) => { e.stopPropagation(); openEditDept(dept); }}
            >
              <Pencil className="h-3 w-3" />
            </span>
            <span
              role="button"
              tabIndex={0}
              className="rounded p-1 text-destructive hover:bg-background/80"
              onClick={(e) => { e.stopPropagation(); setDeptDeleteConfirm(dept); }}
            >
              <Trash2 className="h-3 w-3" />
            </span>
          </span>
        )}
        <Badge variant="secondary" className="shrink-0 sm:group-hover:hidden">{count}</Badge>
      </button>
    );
  };

  return (
    <>
      <AppLayout>
        <div className="space-y-6">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                Organization
              </h1>
              <p className="text-muted-foreground mt-1">{totalCount} employees across {departments?.length ?? 0} departments</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="inline-flex rounded-lg border p-0.5">
                <Button variant={view === "directory" ? "default" : "ghost"} size="sm" className="h-8 flex-1 sm:flex-none" onClick={() => setView("directory")}>
                  <List className="mr-1.5 h-4 w-4" /> Directory
                </Button>
                <Button variant={view === "tree" ? "default" : "ghost"} size="sm" className="h-8 flex-1 sm:flex-none" onClick={() => setView("tree")}>
                  <Network className="mr-1.5 h-4 w-4" /> Org Tree
                </Button>
              </div>
              <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button
                      className="w-full sm:w-auto"
                      onClick={() => { setShowInvite(true); setInviteResult(null); setInviteName(""); setInviteEmail(""); setInviteDept(selectedDept !== "all" && selectedDept !== "none" ? selectedDept : ""); setInviteShift(""); setInviteRole(""); setInviteReportsTo("all"); setInviteDesignation(""); setInviteSendEmail(true); }}
                      disabled={atLimit}
                    >
                      <UserPlus className="mr-2 h-4 w-4" /> Invite Employee
                    </Button>
                  </span>
                </TooltipTrigger>
                {atLimit && (
                  <TooltipContent side="bottom" className="max-w-xs text-center">
                    Employee limit reached ({totalCount}/{maxEmployees}). Contact your administrator to upgrade the subscription.
                  </TooltipContent>
                )}
              </Tooltip>
              </TooltipProvider>
            </div>
          </div>

          {/* Seat usage banner */}
          {maxEmployees > 0 && (
            <div className={`rounded-lg border px-4 py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 ${
              atLimit
                ? "border-destructive/40 bg-destructive/5 dark:border-primary/40 dark:bg-primary/10"
                : nearLimit
                ? "border-[hsl(var(--warning))]/40 bg-[hsl(var(--warning))]/5"
                : "border-border bg-muted/30"
            }`}>
              <div className="flex items-center gap-2 text-sm">
                {atLimit || nearLimit ? (
                  <AlertTriangle className={`h-4 w-4 shrink-0 ${atLimit ? "text-destructive dark:text-primary" : "text-[hsl(var(--warning))]"}`} />
                ) : (
                  <Users className="h-4 w-4 text-muted-foreground shrink-0" />
                )}
                <span className={atLimit ? "text-destructive dark:text-primary font-medium" : nearLimit ? "text-[hsl(var(--warning))] font-medium" : "text-muted-foreground"}>
                  {atLimit
                    ? `Employee limit reached — ${totalCount} / ${maxEmployees} seats used. Upgrade to add more.`
                    : `${totalCount} / ${maxEmployees} seats used`}
                </span>
              </div>
              <div className="flex items-center gap-2 sm:min-w-[160px]">
                <div className="flex-1 h-1.5 rounded-full bg-border overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${atLimit ? "bg-destructive dark:bg-primary" : nearLimit ? "bg-[hsl(var(--warning))]" : "bg-primary"}`}
                    style={{ width: `${Math.min(100, (totalCount / maxEmployees) * 100)}%` }}
                  />
                </div>
                {atLimit && (
                  <span className="text-xs text-destructive dark:text-primary font-medium shrink-0 flex items-center gap-1">
                    <TrendingUp className="h-3 w-3" /> Upgrade
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Directory (master–detail) */}
          {view === "directory" && (
          <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-6 items-start">
            {/* Department panel */}
            <Card className="border shadow-sm dark:border-0">
              <CardContent className="p-2">
                <div className="px-2 py-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Departments</div>
                <div className="space-y-0.5 max-h-[60vh] overflow-y-auto">
                  <DeptRow value="all" label="All employees" count={totalCount} />
                  {departments?.map((d) => (
                    <DeptRow key={d.id} value={d.id} label={d.name} count={deptCount(d.id)} dept={d} />
                  ))}
                  {/* Only surfaced while someone actually lacks a department —
                      those people must never become unreachable in the UI. */}
                  {unassignedCount > 0 && <DeptRow value="none" label="Unassigned" count={unassignedCount} />}
                </div>
                <Button variant="ghost" size="sm" className="mt-1 w-full justify-start text-muted-foreground" onClick={openCreateDept}>
                  <Plus className="mr-2 h-4 w-4" /> Add Department
                </Button>
              </CardContent>
            </Card>

            {/* Employee table */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Building2 className="h-4 w-4" />
                  <span className="font-medium text-foreground">{selectedLabel}</span>
                  <span>· {filtered.length} {filtered.length === 1 ? "person" : "people"}</span>
                </div>
                <EmployeeCombobox
                  options={employeeOptions}
                  value={selectedEmployee}
                  onChange={setSelectedEmployee}
                  icon={Users}
                  className="w-10 px-0 justify-center gap-1 sm:w-[260px] sm:px-4 sm:justify-between sm:gap-2"
                />
              </div>

              {isLoading ? (
                <div className="flex justify-center py-12">
                  <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              ) : filtered.length === 0 ? (
                <Card className="border-dashed border-2">
                  <CardContent className="flex flex-col items-center justify-center py-12">
                    <Users className="h-12 w-12 text-muted-foreground mb-4" />
                    <p className="text-muted-foreground text-lg font-medium">No employees found</p>
                    <p className="text-muted-foreground text-sm mt-1">
                      {selectedEmployee !== "all" ? "Try a different employee" : "Invite an employee or pick another department"}
                    </p>
                  </CardContent>
                </Card>
              ) : (
                <>
                  {/* Mobile — compact card list, one row of actions per employee instead of a scrolling table */}
                  <div className="space-y-2 sm:hidden">
                    {paginated.map((emp) => (
                      <Card
                        key={emp.id}
                        className="border shadow-sm dark:border-0 cursor-pointer"
                        onClick={() => navigate(`/employees/${emp.user_id}`)}
                      >
                        <CardContent className="p-3 space-y-3">
                          <div className="flex items-center gap-3">
                            <div className="h-9 w-9 shrink-0 rounded-full bg-primary flex items-center justify-center text-sm font-semibold text-primary-foreground">
                              {emp.full_name.charAt(0)}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-sm truncate">{emp.full_name}</p>
                              <p className="text-xs text-muted-foreground truncate">{emp.email}</p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                            {getRoleBadge(getUserRole(emp.user_id))}
                            {getStatusBadge(emp.status)}
                            <span className="truncate">
                              {getDeptName(emp.department_id)}
                              {emp.reports_to ? <> · ↑ {getManagerName(emp.reports_to)}</> : null}
                              {" · "}{getShiftName(emp.shift_id)}
                            </span>
                          </div>
                          <div className="flex items-center justify-end gap-1 border-t pt-2" onClick={(e) => e.stopPropagation()}>
                            <Button variant="ghost" size="icon" className="h-9 w-9" title="View details" onClick={() => navigate(`/employees/${emp.user_id}`)}>
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-9 w-9" title="Copy User ID" onClick={() => copyUserId(emp.full_name, emp.user_id)}>
                              <Copy className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-9 w-9" title="Edit" onClick={() => openEdit(emp)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="icon" className="h-9 w-9 text-destructive hover:text-destructive" title="Delete" onClick={() => setDeleteConfirm(emp)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>

                  {/* Desktop / tablet — full table, unchanged */}
                  <Card className="hidden border shadow-sm dark:border-0 sm:block">
                    <Table className="[&_td]:border-r [&_th]:border-r [&_td:last-child]:border-r-0 [&_th:last-child]:border-r-0 [&_thead_tr]:bg-muted/50 dark:[&_td]:border-r-0 dark:[&_th]:border-r-0 dark:[&_thead_tr]:bg-transparent">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Employee</TableHead>
                          <TableHead>Department</TableHead>
                          <TableHead>Reports To</TableHead>
                          <TableHead>Shift</TableHead>
                          <TableHead>Role</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="w-20">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {paginated.map((emp) => (
                          <TableRow
                            key={emp.id}
                            onClick={() => navigate(`/employees/${emp.user_id}`)}
                            className="cursor-pointer hover:bg-muted/50"
                          >
                            <TableCell>
                              <div className="flex items-center gap-3">
                                <div className="h-9 w-9 rounded-full bg-primary flex items-center justify-center text-sm font-semibold text-primary-foreground">
                                  {emp.full_name.charAt(0)}
                                </div>
                                <div>
                                  <p className="font-medium text-sm">{emp.full_name}</p>
                                  <p className="text-xs text-muted-foreground">
                                    {emp.designation ? <>{emp.designation} · </> : null}
                                    {emp.email}
                                  </p>
                                </div>
                              </div>
                            </TableCell>
                            <TableCell className="text-sm">{getDeptName(emp.department_id)}</TableCell>
                            <TableCell className="text-sm">{getManagerName(emp.reports_to)}</TableCell>
                            <TableCell className="text-sm">{getShiftName(emp.shift_id)}</TableCell>
                            <TableCell>{getRoleBadge(getUserRole(emp.user_id))}</TableCell>
                            <TableCell>{getStatusBadge(emp.status)}</TableCell>
                            <TableCell onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center gap-1">
                                <Button variant="ghost" size="icon" className="h-8 w-8" title="View details" onClick={() => navigate(`/employees/${emp.user_id}`)}>
                                  <Eye className="h-3.5 w-3.5" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-8 w-8" title="Copy User ID" onClick={() => copyUserId(emp.full_name, emp.user_id)}>
                                  <Copy className="h-3.5 w-3.5" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-8 w-8" title="Edit" onClick={() => openEdit(emp)}>
                                  <Pencil className="h-3.5 w-3.5" />
                                </Button>
                                <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" title="Delete" onClick={() => setDeleteConfirm(emp)}>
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

              {/* Pagination — client-side, over the already-filtered employee list */}
              {filtered.length > 0 && (
                <div className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <div className="text-muted-foreground">
                    Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Prev
                    </Button>
                    <span className="text-xs text-muted-foreground px-2">
                      Page {safePage} of {totalPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
                    >
                      Next
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
          )}

          {/* Org tree */}
          {view === "tree" && (
            <div className="rounded-xl border bg-card shadow-sm dark:border-0 overflow-hidden h-[calc(100vh-260px)] min-h-[480px]">
              <OrganizationTree />
            </div>
          )}
        </div>
      </AppLayout>

      {/* Department Create / Edit Dialog */}
      <Dialog open={deptDialogOpen} onOpenChange={(o) => (o ? setDeptDialogOpen(true) : closeDeptDialog())}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingDept ? "Edit Department" : "Create Department"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => { e.preventDefault(); saveDeptMutation.mutate(); }} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="dept-name">Name</Label>
              <Input id="dept-name" value={deptName} onChange={(e) => setDeptName(e.target.value)} placeholder="e.g. Engineering" required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="dept-desc">Description</Label>
              <Textarea id="dept-desc" value={deptDescription} onChange={(e) => setDeptDescription(e.target.value)} placeholder="Optional description" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={closeDeptDialog}>Cancel</Button>
              <Button type="submit" disabled={saveDeptMutation.isPending || !deptName.trim()}>
                {saveDeptMutation.isPending ? "Saving..." : "Save"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Department Delete Confirmation */}
      <Dialog open={!!deptDeleteConfirm} onOpenChange={(o) => !o && setDeptDeleteConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" /> Delete Department
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Delete <span className="font-semibold text-foreground">{deptDeleteConfirm?.name}</span>?
              {deptDeleteConfirm && deptCount(deptDeleteConfirm.id) > 0 && (
                <> Its {deptCount(deptDeleteConfirm.id)} employee(s) will become <span className="font-medium text-foreground">Unassigned</span>.</>
              )}
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeptDeleteConfirm(null)}>Cancel</Button>
              <Button variant="destructive" onClick={() => deptDeleteConfirm && deleteDeptMutation.mutate(deptDeleteConfirm.id)} disabled={deleteDeptMutation.isPending}>
                {deleteDeptMutation.isPending ? "Deleting..." : "Delete"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Employee Edit Dialog */}
      <Dialog open={!!editingEmployee} onOpenChange={(o) => !o && setEditingEmployee(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Employee</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {/* Paired two-per-row layout — mirrors the Invite Employee dialog */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Full Name</Label>
                <Input value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Email</Label>
                <Input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Department</Label>
                <Select value={editDeptId} onValueChange={setEditDeptId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Unassigned</SelectItem>
                    {departments?.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Shift</Label>
                <Select value={editShiftId} onValueChange={setEditShiftId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No Shift Assigned</SelectItem>
                    {shifts?.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{getShiftLabel(s)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Reports To</Label>
                <EmployeeCombobox
                  options={managerOptions(editingEmployee?.user_id)}
                  value={editReportsTo}
                  onChange={setEditReportsTo}
                  allLabel="No manager (top level)"
                  className="w-full"
                />
              </div>
              <div className="space-y-2">
                <Label>Designation</Label>
                <Input
                  value={editDesignation}
                  onChange={(e) => setEditDesignation(e.target.value)}
                  placeholder="e.g. Team Lead"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Role</Label>
                <Select value={editRole} onValueChange={(v) => setEditRole(v as AppRole)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="employee">Employee</SelectItem>
                    <SelectItem value="hr">HR</SelectItem>
                    <SelectItem value="manager">Manager</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={editStatus} onValueChange={setEditStatus}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="flex items-start gap-2">
              <Checkbox
                id="edit-send-reset-email"
                checked={editSendResetEmail}
                onCheckedChange={(v) => setEditSendResetEmail(v === true)}
                className="mt-0.5"
              />
              <Label htmlFor="edit-send-reset-email" className="text-sm font-normal leading-snug">
                Email a password reset link to this employee
              </Label>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setEditingEmployee(null)}>Cancel</Button>
              <Button onClick={() => updateMutation.mutate()} disabled={updateMutation.isPending || !editName.trim() || !editEmail.trim()}>
                {updateMutation.isPending ? "Saving..." : "Save Changes"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Employee Delete Confirmation */}
      <Dialog open={!!deleteConfirm} onOpenChange={(o) => !o && setDeleteConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="h-5 w-5" /> Delete Employee
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Are you sure you want to delete <span className="font-semibold text-foreground">{deleteConfirm?.full_name}</span> ({deleteConfirm?.email})? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeleteConfirm(null)}>Cancel</Button>
              <Button variant="destructive" onClick={() => deleteConfirm && deleteMutation.mutate(deleteConfirm)} disabled={deleteMutation.isPending}>
                {deleteMutation.isPending ? "Deleting..." : "Delete"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Invite Dialog */}
      <Dialog open={showInvite} onOpenChange={setShowInvite}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite Employee</DialogTitle>
          </DialogHeader>
          {inviteResult ? (
            <div className="space-y-4">
              <div className="bg-[hsl(var(--success))]/10 border border-[hsl(var(--success))]/20 rounded-lg p-4 space-y-2">
                <p className="font-medium text-[hsl(var(--success))]">Employee created successfully!</p>
                <p className="text-sm">
                  {inviteResult.email_sent
                    ? "Login credentials were emailed to the employee. You can also share them directly:"
                    : "Share these credentials with the employee:"}
                </p>
                <div className="space-y-1 font-mono text-sm bg-background rounded p-3">
                  <p><span className="text-muted-foreground">Email:</span> {inviteResult.email}</p>
                  <p><span className="text-muted-foreground">Password:</span> {inviteResult.temp_password}</p>
                </div>
                <p className="text-xs text-muted-foreground">The employee should change their password after first login.</p>
              </div>
              <Button className="w-full" onClick={() => setShowInvite(false)}>Done</Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Full Name *</Label>
                  <Input value={inviteName} onChange={(e) => setInviteName(e.target.value)} placeholder="John Doe" />
                </div>
                <div className="space-y-2">
                  <Label>Email *</Label>
                  <Input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="john@company.com" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Department *</Label>
                  <Select value={inviteDept} onValueChange={setInviteDept}>
                    <SelectTrigger><SelectValue placeholder="Select a department" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Unassigned</SelectItem>
                      {departments?.map((d) => (
                        <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Shift *</Label>
                  <Select value={inviteShift} onValueChange={setInviteShift}>
                    <SelectTrigger><SelectValue placeholder="Select a shift" /></SelectTrigger>
                    <SelectContent>
                      {shifts?.map((s) => (
                        <SelectItem key={s.id} value={s.id}>{getShiftLabel(s)}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {shifts?.length === 0 && (
                    <p className="text-xs text-destructive">
                      No shifts exist yet. Create a shift in Settings before adding employees.
                    </p>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Reports To</Label>
                  <EmployeeCombobox
                    options={managerOptions()}
                    value={inviteReportsTo}
                    onChange={setInviteReportsTo}
                    allLabel="No manager (top level)"
                    className="w-full"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Designation</Label>
                  <Input
                    value={inviteDesignation}
                    onChange={(e) => setInviteDesignation(e.target.value)}
                    placeholder="e.g. Team Lead"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Role *</Label>
                <Select value={inviteRole} onValueChange={(v) => setInviteRole(v as AppRole)}>
                  <SelectTrigger><SelectValue placeholder="Select a role" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="employee">Employee</SelectItem>
                    <SelectItem value="hr">HR</SelectItem>
                    <SelectItem value="manager">Manager</SelectItem>
                    <SelectItem value="admin">Admin</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="invite-send-email"
                  checked={inviteSendEmail}
                  onCheckedChange={(v) => setInviteSendEmail(v === true)}
                />
                <Label htmlFor="invite-send-email" className="text-sm font-normal leading-snug">
                  Email login credentials to the employee
                </Label>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => setShowInvite(false)}>Cancel</Button>
                <Button
                  disabled={!inviteName.trim() || !inviteEmail.trim() || !inviteDept || !inviteShift || !inviteRole || inviting}
                  onClick={async () => {
                    setInviting(true);
                    try {
                      const { data: sessionData } = await supabase.auth.getSession();
                      const token = sessionData?.session?.access_token;
                      if (!token) throw new Error("Not authenticated");
                      const projectId = import.meta.env.VITE_SUPABASE_PROJECT_ID;
                      const res = await fetch(
                        `https://${projectId}.supabase.co/functions/v1/invite-employee`,
                        {
                          method: "POST",
                          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                          body: JSON.stringify({
                            full_name: inviteName.trim(),
                            email: inviteEmail.trim(),
                            department_id: inviteDept === "none" ? null : inviteDept,
                            shift_id: inviteShift,
                            role: inviteRole,
                            reports_to: inviteReportsTo === "all" ? null : inviteReportsTo,
                            designation: inviteDesignation.trim() || null,
                            send_email: inviteSendEmail,
                          }),
                        }
                      );
                      const result = await res.json();
                      if (!res.ok) throw new Error(result.error || "Failed to invite");
                      setInviteResult({ email: result.email, temp_password: result.temp_password, email_sent: result.email_sent });
                      queryClient.invalidateQueries({ queryKey: ["employees"] });
                      queryClient.invalidateQueries({ queryKey: ["all-roles"] });
                      if (inviteSendEmail && !result.email_sent) {
                        toast({ title: "Employee created", description: "Could not send the welcome email — share the credentials manually.", variant: "destructive" });
                      } else {
                        toast({ title: "Employee invited successfully" });
                      }
                    } catch (err: any) {
                      toast({ title: "Error", description: err.message, variant: "destructive" });
                    } finally {
                      setInviting(false);
                    }
                  }}
                >
                  {inviting ? "Creating..." : "Create Employee"}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};

export default Organization;
