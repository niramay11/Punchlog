import { useMonitoring } from "@/hooks/useMonitoring";
import { EmployeeStatusCard } from "@/components/monitoring/EmployeeStatusCard";
import { RefreshCw, Building2, Search, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useState, useMemo } from "react";

const STATUS_RANK: Record<string, number> = { online: 0, idle: 1, offline: 2 };

// HR portal Live Monitor. Same data + layout as the admin LiveMonitoring page,
// rendered inside HRLayout (full width — no max-width constraint). Data access
// for the 'hr' role is granted by migration 20260626000005_hr_monitoring_rls.sql.
export default function HRLiveMonitor() {
  // HR users shouldn't see themselves / other HR in the monitor grid.
  const { statuses, departments, summary, isLoading, refetch } = useMonitoring({ excludeRoles: ["hr"] });
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [lateOnly, setLateOnly] = useState(false);

  // Active employees float to the top: online first, then idle (agent still
  // connected, just paused), then offline. Alphabetical within each group so
  // the order is stable across the 30s refetch.
  const filteredStatuses = useMemo(() => {
    let base = selectedDepartment
      ? statuses.filter((emp) => emp.departmentId === selectedDepartment)
      : statuses;
    if (lateOnly) base = base.filter((emp) => emp.isLate);
    const q = search.trim().toLowerCase();
    if (q) base = base.filter((emp) => emp.fullName.toLowerCase().includes(q));
    return [...base].sort((a, b) => {
      const rank = (STATUS_RANK[a.status] ?? 3) - (STATUS_RANK[b.status] ?? 3);
      return rank !== 0 ? rank : a.fullName.localeCompare(b.fullName);
    });
  }, [statuses, selectedDepartment, search, lateOnly]);

  return (
    <div className="px-3 pt-4 pb-4 sm:px-6 sm:pb-6 space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Live Monitor</h1>
          <p className="text-muted-foreground mt-1">Real-time employee activity overview</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap sm:gap-3">
          <div className="relative w-10 shrink-0 focus-within:w-full transition-[width] duration-150 sm:w-[200px] sm:focus-within:w-[200px]">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee…"
              className="h-9 w-full pl-8"
            />
          </div>
          <Select
            value={selectedDepartment ?? "all"}
            onValueChange={(v) => setSelectedDepartment(v === "all" ? null : v)}
          >
            <SelectTrigger className="w-10 h-9 px-0 justify-center gap-1 sm:w-[200px] sm:px-3 sm:justify-between sm:gap-2">
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="!hidden sm:!inline-flex sm:min-w-0 sm:flex-1">
                <SelectValue placeholder="All Departments" />
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Departments</SelectItem>
              {departments.map((dept) => (
                <SelectItem key={dept.id} value={dept.id}>
                  {dept.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            variant={lateOnly ? "default" : "outline"}
            size="icon"
            onClick={() => setLateOnly((v) => !v)}
            className={cn("relative h-9 w-9 sm:hidden", !lateOnly && summary.late > 0 && "text-destructive border-destructive/40")}
            title="Late today"
          >
            <Clock className="h-4 w-4" />
            {summary.late > 0 && (
              <span className={cn(
                "absolute -top-1.5 -right-1.5 rounded-full px-1 text-[9px] font-semibold tabular-nums",
                lateOnly ? "bg-primary text-primary-foreground" : "bg-destructive/15 text-destructive",
              )}>
                {summary.late}
              </span>
            )}
          </Button>
          <Button
            variant={lateOnly ? "default" : "outline"}
            size="sm"
            onClick={() => setLateOnly((v) => !v)}
            className={cn("hidden sm:inline-flex", !lateOnly && summary.late > 0 && "text-destructive border-destructive/40")}
          >
            <Clock className="mr-2 h-4 w-4" /> Late today
            {summary.late > 0 && (
              <span className={cn(
                "ml-2 rounded-full px-1.5 text-[10px] font-semibold tabular-nums",
                lateOnly ? "bg-primary-foreground/20" : "bg-destructive/15 text-destructive",
              )}>
                {summary.late}
              </span>
            )}
          </Button>
          <Button variant="outline" size="icon" className="h-9 w-9 sm:hidden" onClick={() => refetch()} title="Refresh">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button variant="outline" size="sm" className="hidden sm:inline-flex" onClick={() => refetch()}>
            <RefreshCw className="mr-2 h-4 w-4" /> Refresh
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
            {filteredStatuses.map((emp) => (
              <EmployeeStatusCard
                key={emp.userId}
                {...emp}
              />
            ))}
            {filteredStatuses.length === 0 && (
              <p className="text-muted-foreground text-sm col-span-full text-center py-8">
                No employees found
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
