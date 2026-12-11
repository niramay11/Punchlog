import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  useNodesState,
  useEdgesState,
  useReactFlow,
  type Node,
  type Edge,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { toast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Building2, Network, Search, Users } from "lucide-react";
import { cn } from "@/lib/utils";

// ── Layout constants ─────────────────────────────────────────────────────────
const CARD_W = 220;
const COL_GAP = 40;
const DEPT_Y = 170;
const EMP_Y0 = 300;
const EMP_STEP = 78;
const ROW_H = 120; // vertical gap per level in the reporting-line view
const HEARTBEAT_ONLINE_MS = 180 * 1000;

interface EmployeeData {
  kind: "employee";
  profileId: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  designation: string | null;
  reportsTo: string | null;
  deptId: string | null;
  online: boolean;
  highlight: boolean;
}
interface DeptData { kind: "department"; deptId: string | null; name: string; count: number }
interface CompanyData { kind: "company"; name: string; count: number }

// ── Custom nodes ─────────────────────────────────────────────────────────────
const hidden = "!h-2 !w-2 !min-w-0 !min-h-0 !border-0 !bg-transparent";

function CompanyNode({ data }: NodeProps) {
  const d = data as unknown as CompanyData;
  return (
    <div className="flex w-[220px] items-center gap-2.5 rounded-xl border bg-primary px-4 py-3 text-primary-foreground shadow-md">
      <Building2 className="h-5 w-5 shrink-0" />
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold leading-tight">{d.name}</p>
        <p className="text-[11px] opacity-80">{d.count} people</p>
      </div>
      <Handle type="source" position={Position.Bottom} className={hidden} />
    </div>
  );
}

function DepartmentNode({ data }: NodeProps) {
  const d = data as unknown as DeptData;
  return (
    <div className="flex w-[220px] items-center gap-2.5 rounded-xl border-2 border-dashed border-border bg-card px-4 py-3 shadow-sm">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10">
        <Building2 className="h-4 w-4 text-primary" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold leading-tight">{d.name}</p>
        <p className="text-[11px] text-muted-foreground">{d.count} {d.count === 1 ? "member" : "members"}</p>
      </div>
      <Handle type="target" position={Position.Top} className={hidden} />
      <Handle type="source" position={Position.Bottom} className={hidden} />
    </div>
  );
}

function EmployeeNode({ data }: NodeProps) {
  const d = data as unknown as EmployeeData;
  return (
    <div
      className={cn(
        "flex w-[220px] items-center gap-2.5 rounded-xl border bg-card px-3 py-2.5 shadow-sm transition-shadow cursor-grab active:cursor-grabbing",
        d.highlight ? "ring-2 ring-primary shadow-md" : "hover:shadow-md"
      )}
    >
      <div className="relative shrink-0">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
          {d.name.charAt(0).toUpperCase()}
        </div>
        <span
          className={cn(
            "absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-card",
            d.online ? "bg-[hsl(var(--success))]" : "bg-muted-foreground/40"
          )}
          title={d.online ? "Online" : "Offline"}
        />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium leading-tight">{d.name}</p>
        <p className={cn("truncate text-[11px] text-muted-foreground", !d.designation && "capitalize")}>
          {d.designation ?? (d.role === "hr" ? "HR" : d.role)}
        </p>
      </div>
      <Handle type="target" position={Position.Top} className={hidden} />
      {/* Source handle so reporting-mode edges can fan out to direct reports. */}
      <Handle type="source" position={Position.Bottom} className={hidden} />
    </div>
  );
}

const nodeTypes = { company: CompanyNode, department: DepartmentNode, employee: EmployeeNode };

// ── Canvas ───────────────────────────────────────────────────────────────────
function TreeCanvas() {
  const { companyId } = useAuth();
  const queryClient = useQueryClient();
  const { getIntersectingNodes } = useReactFlow();
  const [search, setSearch] = useState("");
  // "departments" = the original grouping chart; "reporting" = real org chart
  // built from profiles.reports_to (Keka-style reporting lines). Until the
  // user picks explicitly (null), default to reporting when the company has
  // any reporting lines — otherwise the reporting view is a meaningless flat
  // row and departments is the better default.
  const [modeChoice, setModeChoice] = useState<"departments" | "reporting" | null>(null);

  const { data: employees } = useQuery({
    queryKey: ["employees", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("*").eq("company_id", companyId).order("full_name");
      if (error) throw error;
      return data;
    },
  });

  const { data: departments } = useQuery({
    queryKey: ["departments", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.from("departments").select("*").eq("company_id", companyId).order("name");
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

  const { data: heartbeats } = useQuery({
    queryKey: ["agent_heartbeats", companyId],
    enabled: !!companyId,
    refetchInterval: 30000,
    queryFn: async () => {
      const { data, error } = await supabase.from("agent_heartbeats").select("user_id, last_seen_at").eq("company_id", companyId);
      if (error) throw error;
      return data;
    },
  });

  const reassign = useMutation({
    mutationFn: async ({ profileId, deptId }: { profileId: string; deptId: string | null }) => {
      const { error } = await supabase.from("profiles").update({ department_id: deptId }).eq("id", profileId);
      if (error) throw error;
    },
    onSuccess: (_d, vars) => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      toast({ title: vars.deptId ? "Employee moved" : "Employee unassigned" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  // Reporting-line reassignment (drop onto a new manager / the company root).
  // Cycles and cross-company lines are rejected by the check_reports_to DB
  // trigger — its message surfaces in the error toast.
  const reassignManager = useMutation({
    mutationFn: async ({ profileId, reportsTo }: { profileId: string; reportsTo: string | null }) => {
      const { error } = await supabase.from("profiles").update({ reports_to: reportsTo }).eq("id", profileId);
      if (error) throw error;
    },
    onSuccess: (_d, vars) => {
      queryClient.invalidateQueries({ queryKey: ["employees"] });
      toast({ title: vars.reportsTo ? "Reporting manager updated" : "Moved to top level" });
    },
    onError: (err: any) => toast({ title: "Error", description: err.message, variant: "destructive" }),
  });

  const roleOf = useCallback(
    (userId: string): string => roles?.find((r) => r.user_id === userId)?.role ?? "employee",
    [roles]
  );

  const mode: "departments" | "reporting" =
    modeChoice ?? ((employees ?? []).some((e) => e.reports_to) ? "reporting" : "departments");

  // Build the layout from the data — either the department grouping chart or
  // the reporting-line org chart, depending on `mode`.
  const { nodes: builtNodes, edges: builtEdges } = useMemo(() => {
    const onlineSet = new Set(
      (heartbeats ?? [])
        .filter((h) => h.last_seen_at && Date.now() - new Date(h.last_seen_at).getTime() < HEARTBEAT_ONLINE_MS)
        .map((h) => h.user_id)
    );

    const q = search.trim().toLowerCase();
    const empData = (p: NonNullable<typeof employees>[number], deptId: string | null): EmployeeData => {
      const name = p.full_name || p.email || "Unknown";
      return {
        kind: "employee",
        profileId: p.id,
        userId: p.user_id,
        name,
        email: p.email,
        role: roleOf(p.user_id),
        designation: p.designation ?? null,
        reportsTo: p.reports_to ?? null,
        deptId,
        online: onlineSet.has(p.user_id),
        highlight: !!q && (name.toLowerCase().includes(q) || (p.email ?? "").toLowerCase().includes(q)),
      };
    };

    // ── Reporting-line org chart ─────────────────────────────────────────────
    if (mode === "reporting") {
      // Admins are included here (chains often top out at an admin); only
      // superadmins are hidden, as everywhere else.
      const people = (employees ?? []).filter((e) => roleOf(e.user_id) !== "superadmin");
      const byUserId = new Map(people.map((p) => [p.user_id, p]));
      const childrenOf = new Map<string, typeof people>();
      people.forEach((p) => {
        if (p.reports_to && byUserId.has(p.reports_to)) {
          childrenOf.set(p.reports_to, [...(childrenOf.get(p.reports_to) ?? []), p]);
        }
      });
      // Roots: no manager, or manager outside the visible set.
      const roots = people.filter((p) => !p.reports_to || !byUserId.has(p.reports_to));

      // Tidy-tree layout: each subtree gets max(own card, sum of children).
      const widthCache = new Map<string, number>();
      const widthOf = (p: (typeof people)[number]): number => {
        const cached = widthCache.get(p.user_id);
        if (cached !== undefined) return cached;
        const kids = childrenOf.get(p.user_id) ?? [];
        const w = kids.length
          ? Math.max(CARD_W, kids.reduce((s, k) => s + widthOf(k), 0) + (kids.length - 1) * COL_GAP)
          : CARD_W;
        widthCache.set(p.user_id, w);
        return w;
      };

      const nodes: Node[] = [];
      const edges: Edge[] = [];
      const place = (p: (typeof people)[number], x: number, depth: number) => {
        const w = widthOf(p);
        nodes.push({
          id: `emp-${p.id}`,
          type: "employee",
          position: { x: x + w / 2 - CARD_W / 2, y: DEPT_Y + depth * ROW_H },
          data: empData(p, p.department_id ?? null) as unknown as Record<string, unknown>,
        });
        if (p.reports_to && byUserId.has(p.reports_to)) {
          edges.push({ id: `e-r-${p.id}`, source: `emp-${byUserId.get(p.reports_to)!.id}`, target: `emp-${p.id}` });
        } else {
          edges.push({ id: `e-co-${p.id}`, source: "company", target: `emp-${p.id}` });
        }
        let cx = x;
        for (const k of childrenOf.get(p.user_id) ?? []) {
          place(k, cx, depth + 1);
          cx += widthOf(k) + COL_GAP;
        }
      };

      let cx = 0;
      roots.forEach((r) => {
        place(r, cx, 0);
        cx += widthOf(r) + COL_GAP;
      });

      const totalW = Math.max(CARD_W, cx - COL_GAP);
      nodes.unshift({
        id: "company",
        type: "company",
        position: { x: totalW / 2 - CARD_W / 2, y: 20 },
        draggable: false,
        selectable: false,
        data: { kind: "company", name: "Organization", count: people.length } as unknown as Record<string, unknown>,
      });

      return { nodes, edges };
    }

    // ── Department grouping chart (original view) ────────────────────────────
    const people = (employees ?? []).filter((e) => {
      const r = roleOf(e.user_id);
      return r !== "admin" && r !== "superadmin";
    });

    // Columns: each real department, plus an "Unassigned" column only when
    // someone actually has no department — otherwise it's just noise (and
    // people without a department must never silently disappear).
    const hasUnassigned = people.some((p) => !p.department_id);
    const columns: { deptId: string | null; name: string }[] = [
      ...(departments ?? []).map((d) => ({ deptId: d.id as string | null, name: d.name as string })),
      ...(hasUnassigned ? [{ deptId: null, name: "Unassigned" }] : []),
    ];

    const nodes: Node[] = [];
    const edges: Edge[] = [];

    columns.forEach((col, k) => {
      const x = k * (CARD_W + COL_GAP);
      const members = people.filter((p) => (p.department_id ?? null) === col.deptId);

      nodes.push({
        id: `dept-${col.deptId ?? "none"}`,
        type: "department",
        position: { x, y: DEPT_Y },
        draggable: false,
        selectable: false,
        data: { kind: "department", deptId: col.deptId, name: col.name, count: members.length } as unknown as Record<string, unknown>,
      });
      edges.push({ id: `e-co-${col.deptId ?? "none"}`, source: "company", target: `dept-${col.deptId ?? "none"}` });

      members.forEach((p, j) => {
        const id = `emp-${p.id}`;
        nodes.push({
          id,
          type: "employee",
          position: { x, y: EMP_Y0 + j * EMP_STEP },
          data: empData(p, col.deptId) as unknown as Record<string, unknown>,
        });
        edges.push({ id: `e-${col.deptId ?? "none"}-${p.id}`, source: `dept-${col.deptId ?? "none"}`, target: id });
      });
    });

    // Company root, centered over the columns.
    const totalW = columns.length * CARD_W + (columns.length - 1) * COL_GAP;
    nodes.unshift({
      id: "company",
      type: "company",
      position: { x: Math.max(0, totalW / 2 - CARD_W / 2), y: 20 },
      draggable: false,
      selectable: false,
      data: { kind: "company", name: "Organization", count: people.length } as unknown as Record<string, unknown>,
    });

    return { nodes, edges };
  }, [employees, departments, heartbeats, roleOf, search, mode]);

  const [nodes, setNodes, onNodesChange] = useNodesState(builtNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(builtEdges);

  // Re-layout whenever the underlying data (or search highlight) changes.
  useEffect(() => {
    setNodes(builtNodes);
    setEdges(builtEdges);
  }, [builtNodes, builtEdges, setNodes, setEdges]);

  const onNodeDragStop = useCallback(
    (_evt: React.MouseEvent, node: Node) => {
      if ((node.data as unknown as EmployeeData)?.kind !== "employee") return;
      const emp = node.data as unknown as EmployeeData;

      if (mode === "reporting") {
        // Drop onto a person → they become the manager; onto the company root
        // → top level. Cycles are rejected by the DB trigger (error toast).
        const hits = getIntersectingNodes(node);
        const person = hits.find((n) => n.id !== node.id && (n.data as unknown as EmployeeData)?.kind === "employee");
        const company = hits.find((n) => (n.data as unknown as CompanyData)?.kind === "company");
        if (person) {
          const targetUserId = (person.data as unknown as EmployeeData).userId;
          if (targetUserId !== emp.reportsTo) {
            reassignManager.mutate({ profileId: emp.profileId, reportsTo: targetUserId });
            return;
          }
        } else if (company && emp.reportsTo !== null) {
          reassignManager.mutate({ profileId: emp.profileId, reportsTo: null });
          return;
        }
        setNodes(builtNodes); // no-op drop → snap back
        return;
      }

      const target = getIntersectingNodes(node).find((n) => (n.data as unknown as DeptData)?.kind === "department");
      const targetDeptId = target ? (target.data as unknown as DeptData).deptId : undefined;

      // Dropped on a different department → reassign; otherwise snap back.
      if (target && targetDeptId !== emp.deptId) {
        reassign.mutate({ profileId: emp.profileId, deptId: targetDeptId ?? null });
      } else {
        setNodes(builtNodes); // reset position
      }
    },
    [getIntersectingNodes, reassign, reassignManager, setNodes, builtNodes, mode]
  );

  return (
    <div className="relative h-full w-full">
      <div className="absolute left-3 top-3 z-10 w-[260px]">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search employee..."
            className="pl-9 bg-background/90 backdrop-blur-sm"
          />
        </div>
      </div>

      <div className="absolute right-3 top-3 z-10 inline-flex rounded-lg border bg-background/90 p-0.5 backdrop-blur-sm">
        <Button variant={mode === "departments" ? "default" : "ghost"} size="sm" className="h-8" onClick={() => setModeChoice("departments")}>
          <Building2 className="mr-1.5 h-4 w-4" /> Departments
        </Button>
        <Button variant={mode === "reporting" ? "default" : "ghost"} size="sm" className="h-8" onClick={() => setModeChoice("reporting")}>
          <Network className="mr-1.5 h-4 w-4" /> Reporting
        </Button>
      </div>

      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={onNodeDragStop}
        nodeTypes={nodeTypes}
        fitView
        minZoom={0.2}
        maxZoom={1.5}
        proOptions={{ hideAttribution: true }}
        nodesConnectable={false}
        defaultEdgeOptions={{ type: "smoothstep", style: { strokeWidth: 1.5 } }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>

      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-md bg-background/80 px-3 py-1.5 text-xs text-muted-foreground backdrop-blur-sm">
        <Users className="h-3.5 w-3.5" />
        {mode === "reporting"
          ? "Drag a person onto their new manager — or onto the company card for top level"
          : "Drag an employee onto a department to reassign"}
      </div>
    </div>
  );
}

export function OrganizationTree() {
  return (
    <ReactFlowProvider>
      <TreeCanvas />
    </ReactFlowProvider>
  );
}
