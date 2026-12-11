import { NavLink, useLocation } from "react-router-dom";
import { LayoutDashboard, CalendarDays, Building2 } from "lucide-react";
import { PunchLogLogo } from "@/components/PunchLogLogo";
import { EmployeeNotificationBell } from "@/components/EmployeeNotificationBell";
import { ProfileMenu } from "@/components/ProfileMenu";
import { EmployeeSearchCommand } from "@/components/EmployeeSearchCommand";
import { EmployeeMobileNav } from "./EmployeeMobileNav";
import { useCompanyBranding } from "@/hooks/useCompanyBranding";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

// Home is the bento "command center" (Leave + Apply open as slide-overs there);
// Attendance is its own page with the history table + activity timeline.
export const NAV = [
  { to: "/employee/dashboard", icon: LayoutDashboard, label: "Home" },
  { to: "/employee/attendance", icon: CalendarDays, label: "Attendance" },
];

export function EmployeeLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { data: branding, isLoading: brandingLoading } = useCompanyBranding();

  return (
    <div className="min-h-screen bg-background">
      <TooltipProvider delayDuration={0}>
        {/* Sidebar — icons only, always collapsed. Hover a tab for its label. */}
        <aside className="hidden md:flex fixed left-0 top-0 bottom-0 w-16 bg-card border-r flex-col z-30 overflow-hidden">
          {/* Logo */}
          <div className="flex items-center justify-center h-14 shrink-0 border-b">
            <PunchLogLogo size={24} />
          </div>

          {/* Nav */}
          <nav className="flex-1 p-3 space-y-1">
            {NAV.map(({ to, icon: Icon, label }) => {
              const active = location.pathname.startsWith(to);
              return (
                <Tooltip key={to}>
                  <TooltipTrigger asChild>
                    <NavLink
                      to={to}
                      className={cn(
                        "flex items-center justify-center rounded-lg px-0 py-2 text-sm font-medium transition-colors",
                        active
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                      )}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                    </NavLink>
                  </TooltipTrigger>
                  <TooltipContent side="right" sideOffset={8}>{label}</TooltipContent>
                </Tooltip>
              );
            })}
          </nav>
        </aside>
      </TooltipProvider>

      {/* Main content */}
      <main className="md:ml-16">
        {/* Company brand top bar — tenant name + logo, left-aligned + compact */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b bg-background/80 px-3 backdrop-blur-sm sm:gap-2.5 sm:px-4 md:px-6">
          {/* Mobile-only hamburger — the desktop rail hides itself below md.
              Must stay a non-fixed element: this header has backdrop-blur, which
              creates a containing block for `position: fixed` descendants and
              would break a fixed-positioned nav nested in here. */}
          <EmployeeMobileNav />

          {branding?.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt={branding.name ?? "Company logo"}
              className="h-9 w-9 shrink-0 rounded-md object-contain"
            />
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-muted/50">
              <Building2 className="h-5 w-5 text-muted-foreground" />
            </div>
          )}
          {/* Company name — logo alone carries the brand on mobile; full name returns once the sidebar rail does, at md */}
          {brandingLoading ? (
            <div className="hidden h-5 w-40 animate-pulse rounded bg-muted md:block" />
          ) : (
            <span className="hidden truncate text-lg font-semibold tracking-tight md:inline-block">
              {branding?.name ?? "Company"}
            </span>
          )}

          {/* Pushes the search icon + notifications + profile to the right edge on
              mobile; on desktop the search wrapper itself grows instead (see below). */}
          <div className="flex-1 md:hidden" />

          {/* Quick-nav search — jump to any employee page */}
          <div className="flex min-w-0 justify-center px-1 sm:px-6 md:flex-1">
            <div className="w-full max-w-md sm:max-w-xl">
              <EmployeeSearchCommand />
            </div>
          </div>

          {/* Right side: notifications + profile menu (theme + logout) */}
          <div className="flex items-center gap-1">
            <EmployeeNotificationBell />
            <ProfileMenu />
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}
