import { NavLink, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  Building2,
  FileBarChart,
  Settings,
  Activity,
  Monitor,
  Cpu,
  ClipboardList,
  Image,
  AppWindow,
  LifeBuoy,
  Wallet,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PunchLogLogo } from "@/components/PunchLogLogo";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";
import type { FeatureKey } from "@/lib/features";

type NavItem = {
  to: string;
  icon: typeof LayoutDashboard;
  label: string;
  /** When set, the item is only shown if the company has this feature enabled
   * (superadmin-controlled). Ungated items always show. */
  feature?: FeatureKey;
};

export const adminNav: NavItem[] = [
  { to: "/overview", icon: LayoutDashboard, label: "Overview" },
  { to: "/organization", icon: Building2, label: "Organization" },
  { to: "/monitoring", icon: Monitor, label: "Live Monitor", feature: "live_view" },
  { to: "/activity", icon: Activity, label: "Activity Logs" },
  { to: "/screenshots", icon: Image, label: "Screenshots" },
  { to: "/reports", icon: FileBarChart, label: "Reports" },
  { to: "/app-usage", icon: AppWindow, label: "App Usage", feature: "app_usage" },
  { to: "/payroll", icon: Wallet, label: "Payroll", feature: "payroll" },
  { to: "/ai-usage", icon: Sparkles, label: "AI Usage", feature: "ai_usage" },
  { to: "/agents", icon: Cpu, label: "Agents" },
  { to: "/requests", icon: ClipboardList, label: "Requests" },
  { to: "/help", icon: LifeBuoy, label: "Guide" },
  { to: "/settings", icon: Settings, label: "Settings" },
];

/** Filter feature-gated nav items against the company's enabled features. */
export function useVisibleAdminNav(): NavItem[] {
  const { has } = useCompanyFeatures();
  return adminNav.filter((item) => !item.feature || has(item.feature));
}

export function AppSidebar() {
  const location = useLocation();
  const nav = useVisibleAdminNav();

  return (
    <TooltipProvider delayDuration={0}>
      {/* Sidebar — icons only, always collapsed. Hover a tab for its label. */}
      <aside className="hidden md:flex fixed left-0 top-0 bottom-0 w-16 bg-card border-r flex-col z-30 overflow-hidden">
        {/* Logo */}
        <div className="flex items-center justify-center h-14 shrink-0 border-b">
          <PunchLogLogo size={24} chip />
        </div>

        {/* Nav */}
        <nav className="flex-1 p-3 space-y-1">
          {nav.map((item) => {
            const active = location.pathname === item.to;
            return (
              <Tooltip key={item.to}>
                <TooltipTrigger asChild>
                  <NavLink
                    to={item.to}
                    className={cn(
                      "flex items-center justify-center rounded-lg px-0 py-2.5 text-sm font-medium transition-colors",
                      active
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                  </NavLink>
                </TooltipTrigger>
                <TooltipContent side="right" sideOffset={8}>
                  {item.label}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </nav>
      </aside>
    </TooltipProvider>
  );
}
