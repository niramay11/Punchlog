import { AppLayout } from "@/components/layout/AppLayout";
import { useMonitoring } from "@/hooks/useMonitoring";
import { EmployeeStatusCard } from "@/components/monitoring/EmployeeStatusCard";
import { LiveViewModal } from "@/components/monitoring/LiveViewModal";
import { EmployeeCombobox } from "@/components/EmployeeCombobox";
import { Building2, Users } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useState, useMemo, useCallback } from "react";
import { Navigate } from "react-router-dom";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";

// Active employees float to the top: online first, then idle (agent still
// connected, just paused), then offline.
const STATUS_RANK: Record<string, number> = { online: 0, idle: 1, offline: 2 };

const LiveMonitoring = () => {
  const { statuses, departments, isLoading } = useMonitoring();
  const [selectedDepartment, setSelectedDepartment] = useState<string | null>(null);
  const [selectedEmployee, setSelectedEmployee] = useState("all");
  const [liveViewTarget, setLiveViewTarget] = useState<{ userId: string; fullName: string } | null>(null);

  const employeeOptions = useMemo(
    () => statuses.map((s) => ({ user_id: s.userId, full_name: s.fullName })),
    [statuses]
  );

  // live_view is opt-in per company, default off. Called unconditionally
  // (Rules of Hooks) — the actual gate is the early return further down,
  // placed AFTER every hook in this component so the hook call order never
  // changes between renders (an early return interleaved with hooks would
  // skip the ones below it the moment `featuresLoading` flips to false,
  // which is a real "rendered fewer hooks than expected" crash, not just style).
  const { has: hasFeature, isLoading: featuresLoading } = useCompanyFeatures();

  // Stable identity is required here: LiveViewModal's effect depends on
  // onOpenChange, and useMonitoring's 30s refetchInterval re-renders this
  // page continuously. An inline arrow function would get a new identity
  // every render, re-firing that effect and tearing down + restarting the
  // live-view session (stop_live_view then start_live_view) every ~30s
  // while the modal is open.
  const handleLiveViewOpenChange = useCallback((next: boolean) => {
    if (!next) setLiveViewTarget(null);
  }, []);

  // Alphabetical within each status group so the order is stable across the
  // 30s refetch.
  const filteredStatuses = useMemo(() => {
    let base = selectedDepartment
      ? statuses.filter((emp) => emp.departmentId === selectedDepartment)
      : statuses;
    if (selectedEmployee !== "all") base = base.filter((emp) => emp.userId === selectedEmployee);
    return [...base].sort((a, b) => {
      const rank = (STATUS_RANK[a.status] ?? 3) - (STATUS_RANK[b.status] ?? 3);
      return rank !== 0 ? rank : a.fullName.localeCompare(b.fullName);
    });
  }, [statuses, selectedDepartment, selectedEmployee]);

  // Unlike most gated features, this whole page is meaningless without
  // live_view (it exists purely to expose the live screen feed) — a
  // disabled company shouldn't land here at all, not even to a blank/
  // empty-state version of it. The nav link is already hidden (AppSidebar's
  // `feature: "live_view"`); this is the belt-and-suspenders check for
  // anyone hitting /monitoring directly. `has` fails closed while loading,
  // so gate on `isLoading` too — otherwise a company that DOES have it
  // enabled would flash-redirect before the features query resolves.
  if (!featuresLoading && !hasFeature("live_view")) {
    return <Navigate to="/overview" replace />;
  }

  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
              Live Monitoring
            </h1>
            <p className="text-muted-foreground mt-1">Real-time employee activity overview</p>
          </div>
          <div className="flex items-center justify-center gap-3 sm:justify-start">
            <EmployeeCombobox
              options={employeeOptions}
              value={selectedEmployee}
              onChange={setSelectedEmployee}
              icon={Users}
              className="w-10 px-0 justify-center gap-1 sm:w-[200px] sm:px-4 sm:justify-between sm:gap-2"
            />
            <Select
              value={selectedDepartment ?? "all"}
              onValueChange={(v) => setSelectedDepartment(v === "all" ? null : v)}
            >
              <SelectTrigger className="w-10 px-0 justify-center gap-1 h-9 sm:w-[200px] sm:px-3 sm:justify-between">
                <Building2 className="h-4 w-4 text-muted-foreground sm:mr-2" />
                {/* !important because the trigger's own [&>span]:line-clamp-1
                    outranks a plain `hidden` on this span */}
                <span className="max-sm:!hidden">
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
                  // Reaching this JSX already implies live_view is enabled —
                  // see the early-return gate above — so this is always live.
                  onViewLive={() => setLiveViewTarget({ userId: emp.userId, fullName: emp.fullName })}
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

      {liveViewTarget && (
        <LiveViewModal
          userId={liveViewTarget.userId}
          fullName={liveViewTarget.fullName}
          open={!!liveViewTarget}
          onOpenChange={handleLiveViewOpenChange}
        />
      )}
    </AppLayout>
  );
};

export default LiveMonitoring;
