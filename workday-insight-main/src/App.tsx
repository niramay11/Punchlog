import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { SuperadminRoute } from "@/components/SuperadminRoute";
import { EmployeeRoute } from "@/components/EmployeeRoute";
import { HRRoute } from "@/components/HRRoute";
import { ThemeProvider } from "@/components/theme-provider";
import { EmployeeLayout } from "@/components/layout/EmployeeLayout";
import { HRLayout } from "@/components/layout/HRLayout";
import LandingPage from "@/landing";
import { FeaturesPage, WhyChooseUsPage, PricingPage, FaqPage, ContactPage, TermsPage, PrivacyPage } from "@/landing/pages";
import { AboutPage } from "@/landing/AboutPage";
import { IndustriesPage } from "@/landing/IndustriesPage";
import { BlogIndexPage } from "@/landing/BlogIndexPage";
import { BlogPostPage } from "@/landing/BlogPostPage";
import { BLOG_POSTS } from "@/landing/blog";
import Auth from "./pages/Auth";
import AdminOverview from "./pages/Overview";
import Organization from "./pages/Organization";
import EmployeeProfile from "./pages/EmployeeProfile";
import Reports from "./pages/Reports";
import AppUsage from "./pages/AppUsage";
import Payroll from "./pages/Payroll";
import AiUsage from "./pages/AiUsage";
import LiveMonitoring from "./pages/LiveMonitoring";
import ActivityLogs from "./pages/ActivityLogs";
import Screenshots from "./pages/Screenshots";
import Settings from "./pages/Settings";
import Guide from "./pages/Guide";
import ResetPassword from "./pages/ResetPassword";
import AgentManagement from "./pages/AgentManagement";
import NotFound from "./pages/NotFound";
import SuperadminOverview from "./pages/superadmin/Overview";
import SuperadminCompanies from "./pages/superadmin/Companies";
import SuperadminEmployees from "./pages/superadmin/Employees";
import SuperadminAgentRelease from "./pages/superadmin/AgentRelease";
import SuperadminIssueReports from "./pages/superadmin/IssueReports";
import EmployeeDashboard from "./pages/employee/Dashboard";
import EmployeeAttendance from "./pages/employee/Attendance";
import HROverview from "./pages/hr/Overview";
import HRRequests from "./pages/hr/Requests";
import HRLiveMonitor from "./pages/hr/LiveMonitor";
import AdminRequests from "./pages/Requests";

const queryClient = new QueryClient();

/** Standalone landing section pages — real URLs (not just anchors) so Google
 * can index them individually and build sitelinks for branded searches. */
const LANDING_SECTION_PATHS = [
  "/features",
  "/why-choose-us",
  "/pricing",
  "/faq",
  "/contact",
  "/terms",
  "/privacy",
  "/industries",
  "/blog",
  // Blog posts (see src/landing/blog.ts)
  ...BLOG_POSTS.map((p) => `/blog/${p.slug}`),
];

/** Public, marketing-facing routes that should always render in the light brand
 * palette (matching the landing page), regardless of the app's dark default. */
function isPublicRoute(pathname: string): boolean {
  // Netlify serves the prerendered section pages at trailing-slash URLs
  // (/pricing/ etc.) — normalize so the exact-match checks below still hit.
  if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
  return (
    pathname === "/" ||
    LANDING_SECTION_PATHS.includes(pathname) ||
    pathname === "/auth" ||
    pathname === "/reset-password" ||
    // Legacy role-login entries — now redirect to /auth, but keep them light
    // so there's no dark flash while the redirect resolves.
    pathname === "/admin" ||
    pathname === "/hr" ||
    pathname === "/employee"
  );
}

/** Employee + HR *portals* (the signed-in app) use the same dark-default
 * palette as the admin panel. Matches the sub-paths only — the bare /hr and
 * /employee paths are login entries (kept light by isPublicRoute above). */
function isEmployeeOrHRRoute(pathname: string): boolean {
  return pathname.startsWith("/employee/") || pathname.startsWith("/hr/");
}

/** Default theme follows the clock: light during working hours (7:00–18:59),
 * dark in the evening/night. Only the *default* — the moment a user picks a
 * theme with the toggle, next-themes persists that choice and it wins. */
function timeOfDayTheme(): "light" | "dark" {
  const hour = new Date().getHours();
  return hour >= 7 && hour < 19 ? "light" : "dark";
}

/**
 * Theme is global (next-themes writes a single class on <html>). The admin and
 * superadmin dashboards default by time of day and stay toggleable; the public
 * landing and auth screens are forced light so they match the marketing site.
 */
function ThemedShell() {
  const { pathname } = useLocation();
  const forcedTheme = isPublicRoute(pathname) && !isEmployeeOrHRRoute(pathname) ? "light" : undefined;
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme={timeOfDayTheme()}
      enableSystem
      forcedTheme={forcedTheme}
      disableTransitionOnChange
    >
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <AuthProvider>
          <Routes>
              {/* Public marketing landing page (self-contained under src/landing/) */}
              <Route path="/" element={<LandingPage />} />
              {/* Standalone section pages — reuse the landing sections under
                  their own crawlable URLs (see src/landing/pages.tsx) */}
              <Route path="/features" element={<FeaturesPage />} />
              <Route path="/why-choose-us" element={<WhyChooseUsPage />} />
              <Route path="/about-us" element={<AboutPage />} />
              <Route path="/pricing" element={<PricingPage />} />
              <Route path="/faq" element={<FaqPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/terms" element={<TermsPage />} />
              <Route path="/privacy" element={<PrivacyPage />} />
              <Route path="/industries" element={<IndustriesPage />} />
              {/* Blog — informational guides (see src/landing/blog.ts) */}
              <Route path="/blog" element={<BlogIndexPage />} />
              {BLOG_POSTS.map((p) => (
                <Route key={p.slug} path={`/blog/${p.slug}`} element={<BlogPostPage post={p} />} />
              ))}
              <Route path="/auth" element={<Auth />} />
              {/* Legacy role-login bookmarks — there's one sign-in for all
                  roles now (Auth routes by account role after login). Auth
                  also forwards already-signed-in visitors to their portal. */}
              <Route path="/admin" element={<Navigate to="/auth" replace />} />
              <Route path="/reset-password" element={<ResetPassword />} />
              <Route path="/overview" element={<ProtectedRoute><AdminOverview /></ProtectedRoute>} />
              <Route path="/monitoring" element={<ProtectedRoute><LiveMonitoring /></ProtectedRoute>} />
              <Route path="/organization" element={<ProtectedRoute><Organization /></ProtectedRoute>} />
              <Route path="/employees" element={<Navigate to="/organization" replace />} />
              <Route path="/employees/:id" element={<ProtectedRoute><EmployeeProfile /></ProtectedRoute>} />
              <Route path="/departments" element={<Navigate to="/organization" replace />} />
              <Route path="/reports" element={<ProtectedRoute><Reports /></ProtectedRoute>} />
              <Route path="/app-usage" element={<ProtectedRoute><AppUsage /></ProtectedRoute>} />
              <Route path="/payroll" element={<ProtectedRoute><Payroll /></ProtectedRoute>} />
              <Route path="/ai-usage" element={<ProtectedRoute><AiUsage /></ProtectedRoute>} />
              <Route path="/activity" element={<ProtectedRoute><ActivityLogs /></ProtectedRoute>} />
              <Route path="/screenshots" element={<ProtectedRoute><Screenshots /></ProtectedRoute>} />
              {/* Leave + regularization reviews merged into one Requests page */}
              <Route path="/requests" element={<ProtectedRoute><AdminRequests /></ProtectedRoute>} />
              <Route path="/leaves" element={<Navigate to="/requests" replace />} />
              <Route path="/regularizations" element={<Navigate to="/requests?tab=regularizations" replace />} />
              <Route path="/settings" element={<ProtectedRoute><Settings /></ProtectedRoute>} />
              <Route path="/help" element={<ProtectedRoute><Guide /></ProtectedRoute>} />
              <Route path="/agents" element={<ProtectedRoute><AgentManagement /></ProtectedRoute>} />

              {/* Superadmin routes */}
              <Route path="/superadmin" element={<Navigate to="/superadmin/overview" replace />} />
              <Route path="/superadmin/overview" element={<SuperadminRoute><SuperadminOverview /></SuperadminRoute>} />
              <Route path="/superadmin/companies" element={<SuperadminRoute><SuperadminCompanies /></SuperadminRoute>} />
              <Route path="/superadmin/employees" element={<SuperadminRoute><SuperadminEmployees /></SuperadminRoute>} />
              <Route path="/superadmin/agent-release" element={<SuperadminRoute><SuperadminAgentRelease /></SuperadminRoute>} />
              <Route path="/superadmin/issues" element={<SuperadminRoute><SuperadminIssueReports /></SuperadminRoute>} />

              {/* Employee self-service portal — the dashboard is the bento "command
                  center". Attendance is its own page (reached via "View attendance");
                  Leaves and Apply-for-Leave open as right-side slide-overs. The old
                  leaves routes redirect to the dashboard for backwards-compatible links. */}
              <Route path="/employee" element={<Navigate to="/auth" replace />} />
              <Route path="/employee/dashboard" element={<EmployeeRoute><EmployeeLayout><EmployeeDashboard /></EmployeeLayout></EmployeeRoute>} />
              <Route path="/employee/attendance" element={<EmployeeRoute><EmployeeLayout><EmployeeAttendance /></EmployeeLayout></EmployeeRoute>} />
              <Route path="/employee/leaves" element={<Navigate to="/employee/dashboard" replace />} />
              <Route path="/employee/leaves/new" element={<Navigate to="/employee/dashboard" replace />} />

              {/* HR portal — defaults to the Overview on login */}
              <Route path="/hr" element={<Navigate to="/auth" replace />} />
              <Route path="/hr/overview" element={<HRRoute><HRLayout><HROverview /></HRLayout></HRRoute>} />
              <Route path="/hr/monitor" element={<HRRoute><HRLayout><HRLiveMonitor /></HRLayout></HRRoute>} />
              <Route path="/hr/activity" element={<HRRoute><ActivityLogs portal="hr" /></HRRoute>} />
              {/* Leave + regularization reviews merged into one Requests page */}
              <Route path="/hr/requests" element={<HRRoute><HRLayout><HRRequests /></HRLayout></HRRoute>} />
              <Route path="/hr/leaves" element={<Navigate to="/hr/requests" replace />} />
              <Route path="/hr/regularizations" element={<Navigate to="/hr/requests?tab=regularizations" replace />} />

              {/* Redirect old routes */}
              <Route path="/dashboard" element={<Navigate to="/monitoring" replace />} />
              <Route path="/timesheet" element={<Navigate to="/monitoring" replace />} />
              <Route path="*" element={<NotFound />} />
            </Routes>
          </AuthProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}

const App = () => (
  <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <ThemedShell />
    </BrowserRouter>
  </QueryClientProvider>
);

export default App;
