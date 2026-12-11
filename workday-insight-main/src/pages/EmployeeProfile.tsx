import { useParams, Navigate } from "react-router-dom";
import { AppLayout } from "@/components/layout/AppLayout";
import { useAuth } from "@/hooks/useAuth";
import { useEmployeeProfile } from "@/hooks/useEmployeeProfile";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Clock, Calendar, Timer, AlertTriangle, ArrowLeft, Cpu, Activity, Image as ImageIcon, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDistanceToNow } from "date-fns";
import { Link } from "react-router-dom";
import { CompensationCard } from "@/components/payroll/CompensationCard";
import { BankDetailsCard } from "@/components/payroll/BankDetailsCard";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";

const EmployeeProfile = () => {
  const { id } = useParams<{ id: string }>();
  const { role, user } = useAuth();
  const { has } = useCompanyFeatures();
  // Screenshots + attendance/idle now live on their own pages (deep-linked
  // from the header), so this view skips the screenshots fetch entirely.
  const { profile, heartbeat, stats, isLoading } = useEmployeeProfile(id, undefined, false);

  // Access: admin or own profile
  if (role !== "admin" && user?.id !== id) return <Navigate to="/monitoring" replace />;

  if (isLoading) {
    return (
      <AppLayout>
        <div className="flex justify-center py-12">
          <div className="h-8 w-8 border-4 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      </AppLayout>
    );
  }

  const p = profile.data;

  const statCards = [
    { label: "Monthly Hours", value: `${stats.totalHours}h`, icon: Clock, color: "text-primary" },
    { label: "Avg Daily", value: `${stats.avgDailyHours}h`, icon: Timer, color: "text-primary" },
    { label: "Days Attended", value: String(stats.attendanceDays), icon: Calendar, color: "text-[hsl(var(--success))]" },
    { label: "Idle Minutes", value: `${stats.totalIdleMinutes}m`, icon: AlertTriangle, color: "text-[#A855F7]" },
  ];

  return (
    <AppLayout>
      <div className="space-y-6">
        {/* Back + Header */}
        <div>
          {role === "admin" && (
            <Link to="/organization">
              <Button variant="ghost" size="sm" className="mb-2">
                <ArrowLeft className="mr-2 h-4 w-4" /> Back to Organization
              </Button>
            </Link>
          )}
          <div className="flex items-center gap-3 sm:gap-4">
            <div className="h-12 w-12 shrink-0 rounded-full bg-primary flex items-center justify-center text-lg font-bold text-primary-foreground sm:h-14 sm:w-14 sm:text-xl">
              {p?.full_name?.charAt(0) ?? "?"}
            </div>
            <div className="min-w-0 flex-1">
              <h1 className="text-xl font-bold tracking-tight truncate sm:text-2xl" style={{ fontFamily: "'Plus Jakarta Sans', sans-serif" }}>
                {p?.full_name}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1">
                <span className="text-sm text-muted-foreground truncate max-w-full">{p?.email}</span>
                {p?.departmentName && <Badge variant="secondary">{p.departmentName}</Badge>}
              </div>
            </div>
            {role === "admin" && id && (
              <div className="flex shrink-0 items-center gap-2">
                <Link to={`/activity?employee=${id}`}>
                  <Button variant="outline" size="sm">
                    <Activity className="mr-2 h-4 w-4" /> View activity
                  </Button>
                </Link>
                {has("screenshots") && (
                  <Link to={`/screenshots?user_id=${id}`}>
                    <Button variant="outline" size="sm">
                      <ImageIcon className="mr-2 h-4 w-4" /> View screenshots
                    </Button>
                  </Link>
                )}
                {has("payroll") && (
                  <Link to="/payroll">
                    <Button size="sm">
                      <Wallet className="mr-2 h-4 w-4" /> Process payroll
                    </Button>
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Stats — glanceable, right under the name */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {statCards.map((s) => (
            <Card key={s.label} className="border border-primary/20 shadow-sm dark:border-0">
              <CardContent className="pt-5 pb-4">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs text-muted-foreground">{s.label}</p>
                    <p className="text-2xl font-bold mt-1 tabular-nums">{s.value}</p>
                  </div>
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted/60">
                    <s.icon className={`h-4 w-4 ${s.color}`} />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Compensation + bank details (payroll module) — admin only: this page
            is also an employee's own-profile view, and pay/PII stay out of it. */}
        {role === "admin" && id && <CompensationCard userId={id} />}
        {role === "admin" && id && <BankDetailsCard userId={id} />}

        {/* Agent status — low-priority reference info, kept last */}
        {(() => {
          const hb = heartbeat.data;
          const isConnected = hb ? (Date.now() - new Date(hb.last_seen_at).getTime()) < 10 * 60 * 1000 : false;
          const statusColor = !hb ? "bg-muted-foreground" : isConnected ? "bg-[hsl(var(--success,142_76%_36%))]" : "bg-destructive";
          const statusLabel = !hb ? "Never Connected" : isConnected ? "Connected" : "Disconnected";
          return (
            <Card className="border shadow-sm dark:border-0">
              <CardContent className="pt-5 pb-4">
                <div className="flex flex-wrap items-center gap-3">
                  <Cpu className="h-5 w-5 text-muted-foreground" />
                  <div className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${statusColor}`} />
                    <span className="text-sm font-medium">{statusLabel}</span>
                  </div>
                  {hb && (
                    <span className="text-xs text-muted-foreground sm:ml-auto">
                      Last seen {formatDistanceToNow(new Date(hb.last_seen_at), { addSuffix: true })}
                    </span>
                  )}
                </div>
                {hb && (hb.agent_version || hb.hostname) && (
                  <div className="flex gap-4 mt-2 ml-8 text-xs text-muted-foreground">
                    {hb.hostname && <span>Host: {hb.hostname}</span>}
                    {hb.agent_version && <span>v{hb.agent_version}</span>}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })()}
      </div>
    </AppLayout>
  );
};

export default EmployeeProfile;
