export type FeatureKey = "screenshots" | "live_view" | "app_usage" | "ai_chatbot" | "jiggler_detection" | "payroll" | "ai_usage";

export const AVAILABLE_FEATURES: { key: FeatureKey; label: string; description: string }[] = [
  {
    key: "screenshots",
    label: "Screenshots",
    description: "Periodic desktop screenshots captured by the agent.",
  },
  {
    key: "live_view",
    label: "Live Screen View",
    description: "Admins can view a near-real-time feed of an online employee's screen on demand, from Live Monitoring. Opt-in — off by default.",
  },
  {
    key: "app_usage",
    label: "App & Website Usage",
    description: "Track which apps and websites employees use during their shift (e.g. VS Code 4h, Chrome 2h). Captured only in-shift while active. Opt-in — off by default.",
  },
  {
    key: "ai_chatbot",
    label: "AI Chatbot (Punch)",
    description: "Automated AI chatbot support in the admin panel — answers questions from the company's live data (attendance, agents, leaves) and navigates admins to the right page. Opt-in — off by default.",
  },
  {
    key: "payroll",
    label: "Payroll",
    description: "In-house payroll: salaries, attendance/leave-prorated monthly runs, adjustments, payslips. Admin & HR only. Opt-in — off by default.",
  },
  {
    key: "jiggler_detection",
    label: "Jiggler Detection",
    description: "Detect mouse-jigglers / activity simulators: the agent tells genuine hardware input from injected (synthetic) input, warns the employee, and flags the day on Activity Logs. Existing companies were backfilled on; off for new companies.",
  },
  {
    key: "ai_usage",
    label: "AI Usage Insights (Preview)",
    description: "Visibility into how the team uses AI tools (ChatGPT, Copilot, Cursor…): adoption, unused paid seats, and trends. Preview — the page currently shows a sample dataset; agent-side collection is not built yet. Opt-in — off by default.",
  },
];

export const DEFAULT_FEATURES: FeatureKey[] = ["screenshots"];
