import { Link } from "react-router-dom";
import { format, parseISO } from "date-fns";
import { Wifi, Pause, WifiOff, CalendarDays, Wrench, ArrowRight, Users } from "lucide-react";
import { useMonitoring } from "@/hooks/useMonitoring";
import { useHrInbox } from "@/hooks/useHrInbox";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
};

const initials = (name: string) =>
  name.split(" ").filter(Boolean).slice(0, 2).map((n) => n[0]).join("").toUpperCase() || "?";

interface PendingItem { id: string; name: string; detail: string }

function PendingCard({
  title, icon: Icon, to, count, loading, items, emptyText,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  to: string;
  count: number;
  loading: boolean;
  items: PendingItem[];
  emptyText: string;
}) {
  return (
    <section className="rounded-2xl border bg-card p-5 flex flex-col">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Icon className="h-4 w-4 text-primary" /> Pending {title}
        </div>
        {count > 0 && (
          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary tabular-nums">
            {count}
          </span>
        )}
      </div>

      {loading ? (
        <Skeleton className="h-24 w-full flex-1" />
      ) : count === 0 ? (
        <p className="flex-1 py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
      ) : (
        <div className="flex-1 space-y-2">
          {items.map((it) => (
            <div key={it.id} className="flex items-center gap-2.5 rounded-lg border px-3 py-2">
              <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
                {initials(it.name)}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{it.name}</p>
                <p className="truncate text-xs text-muted-foreground">{it.detail}</p>
              </div>
            </div>
          ))}
          {count > items.length && (
            <p className="text-xs text-muted-foreground">+{count - items.length} more</p>
          )}
        </div>
      )}

      <div className="mt-4 flex justify-end">
        <Button asChild size="sm" variant={count > 0 ? "default" : "outline"}>
          <Link to={to}>Review {title}</Link>
        </Button>
      </div>
    </section>
  );
}

export default function HROverview() {
  const { profile } = useAuth();
  const { summary, isLoading: monLoading } = useMonitoring();
  const { data: inbox, isLoading: inboxLoading } = useHrInbox();
  const firstName = profile?.full_name?.split(" ")[0] ?? "there";

  const stats = [
    { label: "In", value: summary.online, icon: Wifi, tone: "text-[hsl(var(--success))]" },
    { label: "On Break", value: summary.idle, icon: Pause, tone: "text-[hsl(var(--warning))]" },
    { label: "Not In Yet", value: summary.offline, icon: WifiOff, tone: "text-muted-foreground" },
    { label: "Total", value: summary.total, icon: Users, tone: "text-primary" },
  ];

  return (
    <div className="px-3 pt-4 pb-4 sm:px-6 sm:pb-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-bold sm:text-2xl">{greeting()}, {firstName} 👋</h1>
          <p className="text-muted-foreground text-sm mt-1">Here's what's happening across your team today.</p>
        </div>
        <Button asChild variant="outline" size="sm" className="w-full flex-shrink-0 sm:w-auto">
          <Link to="/hr/monitor">Open Live Monitor <ArrowRight className="ml-1.5 h-4 w-4" /></Link>
        </Button>
      </div>

      {/* Live status */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-2xl border bg-card p-5">
            <div className="flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground">
              <s.icon className={cn("h-4 w-4", s.tone)} /> {s.label}
            </div>
            {monLoading ? (
              <Skeleton className="mt-2 h-9 w-12 mx-auto" />
            ) : (
              <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums text-center">{s.value}</p>
            )}
          </div>
        ))}
      </div>

      {/* Pending action queues */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <PendingCard
          title="Leave Requests"
          icon={CalendarDays}
          to="/hr/requests"
          count={inbox?.pendingLeaveCount ?? 0}
          loading={inboxLoading}
          items={(inbox?.pendingLeaves ?? []).slice(0, 4).map((l) => ({
            id: l.id,
            name: l.profiles?.full_name ?? "Unknown",
            detail: `${l.leave_types.name} · ${l.start_date}${l.start_date !== l.end_date ? ` – ${l.end_date}` : ""}`,
          }))}
          emptyText="No pending leave requests. 🎉"
        />
        <PendingCard
          title="Regularizations"
          icon={Wrench}
          to="/hr/requests?tab=regularizations"
          count={inbox?.pendingRegCount ?? 0}
          loading={inboxLoading}
          items={(inbox?.pendingRegs ?? []).slice(0, 4).map((r) => ({
            id: r.id,
            name: r.profiles?.full_name ?? "Unknown",
            detail: `Shift date ${format(parseISO(r.shift_date), "dd MMM yyyy")}`,
          }))}
          emptyText="No pending regularizations. 🎉"
        />
      </div>
    </div>
  );
}
