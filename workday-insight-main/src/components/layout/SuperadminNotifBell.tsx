import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, Building2, Flag, CheckCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { superadminApi } from "@/lib/superadminApi";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Badge } from "@/components/ui/badge";

/**
 * Superadmin notification bell — new companies awaiting subscription setup +
 * open issue reports. Self-contained (own queries + open state) so it can be
 * rendered from both the desktop sidebar footer and the mobile header without
 * prop drilling; React Query dedupes the two instances' identical queryKeys.
 */
export function SuperadminNotifBell({ className }: { className?: string }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const { data: openIssues = [] } = useQuery({
    queryKey: ["superadmin_open_issues"],
    queryFn: async () => {
      const res = await superadminApi.listIssueReports({ status: "open", pageSize: 8 });
      return res?.reports ?? [];
    },
    refetchInterval: 60000,
  });

  const { data: newCompanies = [] } = useQuery({
    queryKey: ["superadmin_new_companies"],
    queryFn: async () => {
      const res = await superadminApi.getNewCompanies();
      return res?.companies ?? [];
    },
    refetchInterval: 60000,
  });

  const issueCount = openIssues.length;
  const companyCount = newCompanies.length;
  const notificationCount = issueCount + companyCount;

  const goTo = (path: string) => { setOpen(false); navigate(path); };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className={className ?? "relative h-9 w-9 flex items-center justify-center text-sidebar-muted hover:text-sidebar-foreground transition-colors rounded-lg"}>
          <Bell className="h-4 w-4" />
          {notificationCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 h-4 w-4 rounded-full bg-destructive text-destructive-foreground text-[9px] font-bold flex items-center justify-center">
              {notificationCount > 9 ? "9+" : notificationCount}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent side="right" align="end" sideOffset={8} className="w-80 p-0">
        <div className="p-3 border-b border-border">
          <p className="text-sm font-semibold">Notifications</p>
          <p className="text-xs text-muted-foreground">Items that need your attention</p>
        </div>

        <div className="max-h-[420px] overflow-y-auto overscroll-contain">
          {notificationCount === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <CheckCheck className="h-8 w-8 text-muted-foreground mb-2" />
              <p className="text-sm text-muted-foreground">You're all caught up</p>
            </div>
          ) : (
            <>
              {/* New companies awaiting subscription setup */}
              {companyCount > 0 && (
                <div>
                  <div className="flex items-center justify-between px-3 pt-3 pb-1">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">New Companies</span>
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{companyCount}</Badge>
                  </div>
                  {newCompanies.map((c: any) => (
                    <button
                      key={c.id}
                      onClick={() => goTo("/superadmin/companies")}
                      className="w-full text-left p-3 hover:bg-accent border-b border-border last:border-0 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <Building2 className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                        <span className="text-sm font-medium truncate">{c.name}</span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 ml-5.5">
                        Registered {formatDistanceToNow(new Date(c.created_at), { addSuffix: true })} · awaiting subscription setup
                      </p>
                    </button>
                  ))}
                </div>
              )}

              {/* Open issue reports */}
              {issueCount > 0 && (
                <div>
                  <div className="flex items-center justify-between px-3 pt-3 pb-1">
                    <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Reported Issues</span>
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{issueCount}</Badge>
                  </div>
                  {openIssues.map((i: any) => (
                    <button
                      key={i.id}
                      onClick={() => goTo("/superadmin/issues")}
                      className="w-full text-left p-3 hover:bg-accent border-b border-border last:border-0 transition-colors"
                    >
                      <div className="flex items-center gap-2">
                        <Flag className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                        <span className="text-sm font-medium truncate">{i.reporter_name}</span>
                        <span className="text-xs text-muted-foreground truncate">· {i.company_name}</span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 ml-5.5 truncate">
                        {i.message}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
