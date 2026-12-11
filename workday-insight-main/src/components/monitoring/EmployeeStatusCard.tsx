import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Clock, MonitorOff, Video } from "lucide-react";
import { formatDistanceToNow } from "date-fns";

interface Props {
  userId: string;
  fullName: string;
  email: string;
  status: "online" | "idle" | "offline";
  departmentName?: string | null;
  lastActivity: string | null;
  todayHours: number;
  agentConnected: boolean;
  agentLastSeen: string | null;
  onClick?: () => void;
  /** Only passed when the company has the `live_view` feature on — omitting
   * it hides the action entirely rather than showing it disabled. */
  onViewLive?: () => void;
}

const statusConfig = {
  online: {
    label: "IN",
    dot: "bg-[#39FF14] shadow-[0_0_6px_#39FF14]",
    ring: "ring-[#39FF14]",
    text: "text-[#39FF14]",
  },
  idle: {
    label: "ON BREAK",
    dot: "bg-[hsl(var(--warning))] shadow-[0_0_6px_hsl(var(--warning))]",
    ring: "ring-[hsl(var(--warning))]",
    text: "text-[hsl(var(--warning))]",
  },
  offline: {
    label: "NOT IN YET",
    dot: "bg-muted-foreground",
    ring: "ring-border",
    text: "text-muted-foreground",
  },
};

type StatusCfg = (typeof statusConfig)[keyof typeof statusConfig];

/** Shared body — the full-card content, reused by the desktop card and the mobile detail sheet. */
function EmployeeDetails({
  fullName,
  status,
  departmentName,
  lastActivity,
  todayHours,
  agentLastSeen,
  onViewLive,
  cfg,
}: Pick<Props, "fullName" | "status" | "departmentName" | "lastActivity" | "todayHours" | "agentLastSeen" | "onViewLive"> & {
  cfg: StatusCfg;
}) {
  const canGoLive = !!onViewLive && status === "online";

  return (
    <>
      {/* Header: Avatar + Name/Department, with Hours Today + Status alongside */}
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-3 min-w-0">
          <div className="relative flex-shrink-0">
            <div className="h-12 w-12 rounded-full bg-primary flex items-center justify-center text-base font-semibold text-primary-foreground">
              {fullName.charAt(0).toUpperCase()}
            </div>
            <div className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-card ${cfg.dot}`} />
          </div>
          <div className="min-w-0">
            <p className="font-semibold text-sm truncate">{fullName}</p>
            {departmentName && (
              <p className="text-xs text-muted-foreground truncate">- {departmentName}</p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3 flex-shrink-0 text-center">
          <div>
            <p className="text-sm font-bold leading-tight">{todayHours > 0 ? todayHours : "—"}</p>
            <p className="text-[9px] text-muted-foreground leading-tight">Hours Today</p>
          </div>
          <div>
            <p className={`text-sm font-bold leading-tight ${cfg.text}`}>{cfg.label}</p>
            <p className="text-[9px] text-muted-foreground leading-tight">Status</p>
          </div>
        </div>
      </div>

      {/* Live view area — a button, never an auto-started stream. The grid
          used to mount an InlineLiveView per online employee, which opened a
          live session for EVERY online person the instant the page loaded
          (N concurrent sessions → a server-call spike). Streaming now starts
          only on click, opening the LiveViewModal for that one employee. */}
      <button
        type="button"
        disabled={!canGoLive}
        onClick={canGoLive ? (e) => { e.stopPropagation(); onViewLive!(); } : undefined}
        className={`relative w-full aspect-video rounded-lg overflow-hidden flex flex-col items-center justify-center gap-1.5 border ${
          canGoLive
            ? "border-primary/40 bg-primary/5 cursor-pointer hover:bg-primary/10 hover:border-primary/60 transition-colors"
            : "border-border/60 bg-muted cursor-default"
        }`}
      >
        {canGoLive ? (
          <>
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#39FF14] opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#39FF14]" />
            </span>
            <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
              <Video className="h-4 w-4" />
              View Live
            </div>
          </>
        ) : (
          <>
            <MonitorOff className="h-5 w-5 text-muted-foreground/40" />
            <p className="text-[10px] text-muted-foreground">Live view unavailable</p>
          </>
        )}
      </button>

      {/* Last Activity */}
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <Clock className="h-3 w-3 flex-shrink-0" />
        {lastActivity ? (
          <span>Last activity: {formatDistanceToNow(new Date(lastActivity), { addSuffix: true })}</span>
        ) : agentLastSeen ? (
          <span>Last seen: {formatDistanceToNow(new Date(agentLastSeen), { addSuffix: true })}</span>
        ) : (
          <span>No activity</span>
        )}
      </div>
    </>
  );
}

export function EmployeeStatusCard({
  fullName,
  status,
  departmentName,
  lastActivity,
  todayHours,
  agentLastSeen,
  onViewLive,
}: Props) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const cfg = statusConfig[status];
  const firstName = fullName.split(" ")[0];

  return (
    <>
      {/* Mobile — minimal tile: status-ringed avatar + first name. Tap opens the full details below. */}
      <button
        type="button"
        onClick={() => setDetailsOpen(true)}
        className="flex sm:hidden w-full flex-col items-center gap-1.5 rounded-xl border border-primary/30 bg-card p-3 text-center shadow-sm transition-shadow hover:shadow-md dark:border-border/60"
      >
        <div className={`flex h-11 w-11 items-center justify-center rounded-full ring-2 ring-offset-2 ring-offset-card ${cfg.ring}`}>
          <div className="flex h-full w-full items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
            {fullName.charAt(0).toUpperCase()}
          </div>
        </div>
        <p className="w-full truncate text-xs font-medium">{firstName}</p>
      </button>

      {/* Desktop / tablet — full card, unchanged */}
      <Card className="hidden border border-primary/30 shadow-sm hover:shadow-md transition-shadow rounded-xl sm:block dark:border-border/60">
        <CardContent className="pt-5 pb-4 space-y-4">
          <EmployeeDetails
            fullName={fullName}
            status={status}
            departmentName={departmentName}
            lastActivity={lastActivity}
            todayHours={todayHours}
            agentLastSeen={agentLastSeen}
            onViewLive={onViewLive}
            cfg={cfg}
          />
        </CardContent>
      </Card>

      {/* Mobile — full details on tap, as a bottom sheet */}
      <Sheet open={detailsOpen} onOpenChange={setDetailsOpen}>
        <SheetContent side="bottom" className="sm:hidden flex flex-col gap-4 rounded-t-2xl">
          <SheetTitle className="sr-only">{fullName}</SheetTitle>
          <EmployeeDetails
            fullName={fullName}
            status={status}
            departmentName={departmentName}
            lastActivity={lastActivity}
            todayHours={todayHours}
            agentLastSeen={agentLastSeen}
            onViewLive={onViewLive}
            cfg={cfg}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}
