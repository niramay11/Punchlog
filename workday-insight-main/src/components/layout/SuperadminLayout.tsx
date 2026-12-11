import { ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { LayoutDashboard, Building2, Users, LogOut, Download, Flag } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { PunchLogLogo } from "@/components/PunchLogLogo";
import { useAuth } from "@/hooks/useAuth";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { SuperadminNotifBell } from "./SuperadminNotifBell";
import { SuperadminMobileNav } from "./SuperadminMobileNav";

export const NAV = [
  { to: "/superadmin/overview", icon: LayoutDashboard, label: "Overview" },
  { to: "/superadmin/companies", icon: Building2, label: "Companies" },
  { to: "/superadmin/employees", icon: Users, label: "Employees" },
  { to: "/superadmin/agent-release", icon: Download, label: "Agent Release" },
  { to: "/superadmin/issues", icon: Flag, label: "Reported Issues" },
];

export function SuperadminLayout({ children }: { children: ReactNode }) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate("/auth");
  };

  return (
    <TooltipProvider delayDuration={0}>
      <div className="min-h-screen bg-background">
        {/* Mobile header — the desktop rail (nav + notif bell + sign out) hides itself below md */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur-sm md:hidden">
          <SuperadminMobileNav />
          <PunchLogLogo size={24} />
          <span className="font-semibold">Superadmin</span>
          <div className="flex-1" />
          <SuperadminNotifBell className="relative h-9 w-9 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors rounded-lg" />
        </header>

        <aside className="hidden md:flex fixed left-0 top-0 bottom-0 w-16 bg-sidebar-background text-sidebar-foreground border-r border-sidebar-border flex-col z-30 overflow-hidden">
          {/* Logo */}
          <div className="flex items-center justify-center h-[72px] shrink-0">
            <PunchLogLogo size={36} />
          </div>

          {/* Nav */}
          <nav className="flex-1 px-2 space-y-1">
            {NAV.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Tooltip key={item.to}>
                  <TooltipTrigger asChild>
                    <NavLink
                      to={item.to}
                      className={cn(
                        "flex items-center justify-center rounded-lg px-0 py-2.5 text-sm font-medium transition-colors",
                        active
                          ? "bg-sidebar-accent text-primary font-semibold"
                          : "text-sidebar-foreground hover:bg-sidebar-accent",
                      )}
                    >
                      <item.icon className={cn("h-4 w-4 shrink-0", active && "text-primary")} />
                    </NavLink>
                  </TooltipTrigger>
                  <TooltipContent side="right" sideOffset={8}>
                    {item.label}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </nav>

          {/* User */}
          <div className="border-t border-sidebar-border p-2">
            <div className="flex flex-col items-center gap-2">
              <SuperadminNotifBell />
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="h-9 w-9 rounded-full bg-primary/10 flex items-center justify-center text-sm font-semibold text-primary cursor-default">
                    {profile?.full_name?.charAt(0) ?? "S"}
                  </div>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {profile?.full_name ?? "Superadmin"}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    onClick={handleSignOut}
                    className="h-9 w-9 flex items-center justify-center text-sidebar-muted hover:text-destructive transition-colors rounded-lg"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  Sign out
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </aside>

        <main className="p-3 sm:p-6 md:p-8 md:ml-16">
          {children}
        </main>
      </div>
    </TooltipProvider>
  );
}
