import {
  LayoutDashboard, Building2, FileBarChart, Settings, Activity, Monitor, Cpu,
  ClipboardList, Image, AppWindow, LifeBuoy, Wallet, Sparkles,
} from "lucide-react";
import { PortalSearchCommand, type SearchPage } from "@/components/PortalSearchCommand";
import { useCompanyFeatures } from "@/hooks/useCompanyFeatures";
import type { FeatureKey } from "@/lib/features";

const ADMIN_PAGES: (SearchPage & { feature?: FeatureKey })[] = [
  { to: "/overview", icon: LayoutDashboard, label: "Overview", description: "Your team and system at a glance", category: "Main", suggested: true },
  { to: "/monitoring", icon: Monitor, label: "Live Monitor", description: "Real-time attendance & activity status", category: "Monitoring", suggested: true },
  { to: "/screenshots", icon: Image, label: "Screenshots", description: "Browse every employee's captured screenshots", category: "Monitoring", suggested: true },
  { to: "/settings", icon: Settings, label: "Settings", description: "Company preferences & configuration", category: "System", suggested: true },
  { to: "/requests", icon: ClipboardList, label: "Requests", description: "Review leave & regularization requests", category: "People" },
  { to: "/organization", icon: Building2, label: "Organization", description: "Manage employees, departments & shifts", category: "People" },
  { to: "/activity", icon: Activity, label: "Activity Logs", description: "Review employee activity history", category: "Monitoring" },
  { to: "/reports", icon: FileBarChart, label: "Reports", description: "Attendance & productivity reports", category: "Analytics" },
  { to: "/app-usage", icon: AppWindow, label: "App Usage", description: "Which apps & sites employees used", category: "Analytics", feature: "app_usage" },
  { to: "/payroll", icon: Wallet, label: "Payroll", description: "Attendance-driven salary runs & payslips", category: "People", feature: "payroll" },
  { to: "/ai-usage", icon: Sparkles, label: "AI Usage", description: "AI tool adoption, unused paid seats & trends", category: "Analytics", feature: "ai_usage" },
  { to: "/agents", icon: Cpu, label: "Agents", description: "Monitor desktop agent fleet health", category: "System" },
  { to: "/help", icon: LifeBuoy, label: "Guide", description: "Setup guide & product help", category: "System" },
];

/** Top-bar quick-nav for the admin portal. See PortalSearchCommand for the shared UI/behavior. */
export function AdminSearchCommand() {
  // Same gate as the sidebar: feature-flagged pages only appear when the
  // company has the feature enabled.
  const { has } = useCompanyFeatures();
  const pages = ADMIN_PAGES.filter((p) => !p.feature || has(p.feature));
  return <PortalSearchCommand pages={pages} />;
}
