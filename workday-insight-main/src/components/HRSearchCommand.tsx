import { LayoutDashboard, Monitor, Activity, ClipboardList } from "lucide-react";
import { PortalSearchCommand, type SearchPage } from "@/components/PortalSearchCommand";

// HR only has 4 pages, so all of them are "suggested" — the empty-query
// state is just the full list, no curation needed.
const HR_PAGES: SearchPage[] = [
  { to: "/hr/overview", icon: LayoutDashboard, label: "Overview", description: "Your team and system at a glance", category: "Main", suggested: true },
  { to: "/hr/monitor", icon: Monitor, label: "Live Monitor", description: "Real-time attendance & activity status", category: "Monitoring", suggested: true },
  { to: "/hr/activity", icon: Activity, label: "Activity Logs", description: "Review employee activity history", category: "Monitoring", suggested: true },
  { to: "/hr/requests", icon: ClipboardList, label: "Requests", description: "Review leave & regularization requests", category: "People", suggested: true },
];

/** Top-bar quick-nav for the HR portal. See PortalSearchCommand for the shared UI/behavior. */
export function HRSearchCommand() {
  return <PortalSearchCommand pages={HR_PAGES} />;
}
