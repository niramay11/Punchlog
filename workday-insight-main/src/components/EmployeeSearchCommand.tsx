import { LayoutDashboard, CalendarDays } from "lucide-react";
import { PortalSearchCommand, type SearchPage } from "@/components/PortalSearchCommand";

// Employee portal only has 2 real destinations (Leave/Apply are slide-overs
// on the dashboard, not separate routes) — both are "suggested" by default.
const EMPLOYEE_PAGES: SearchPage[] = [
  { to: "/employee/dashboard", icon: LayoutDashboard, label: "Home", description: "Punch in/out, leave & activity at a glance", category: "Main", suggested: true },
  { to: "/employee/attendance", icon: CalendarDays, label: "Attendance", description: "Your attendance history & activity timeline", category: "Main", suggested: true },
];

/** Top-bar quick-nav for the employee portal. See PortalSearchCommand for the shared UI/behavior. */
export function EmployeeSearchCommand() {
  return <PortalSearchCommand pages={EMPLOYEE_PAGES} />;
}
