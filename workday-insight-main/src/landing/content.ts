/**
 * Central content + configuration for the marketing landing page.
 *
 * Everything a non-developer is likely to tweak (copy, contact details, the
 * client name, feature blurbs) lives here so the rest of the landing code can
 * stay purely presentational. Icons are referenced by their lucide-react name
 * (see `iconMap` in components) to keep this file free of JSX.
 *
 * This whole `src/landing/` folder is intentionally self-contained so it can be
 * lifted into its own marketing project later with minimal surgery.
 */

// ── Brand / contact — edit these first ──────────────────────────────────────
export const BRAND = {
  name: "PunchLog",
  tagline: "Automated attendance & employee productivity tracking",
  /** Shown in the contact section + used for the mailto form. Change to your business inbox. */
  contactEmail: "punchlogofficial@gmail.com",
  /** Social links shown in the footer. */
  linkedinUrl: "https://www.linkedin.com/company/punchlog27/",
  instagramUrl: "https://www.instagram.com/punchlog_2026?igsh=ZW9hZDRlM3RsOHI1",
} as const;

// ── Social proof ─────────────────────────────────────────────────────────────
// PLACEHOLDER QUOTES — replace with real, approved customer quotes before this
// goes public. `logo` falls back to the generic placeholder until a real logo
// file is dropped into public/ and swapped in here.
export interface Testimonial {
  company: string;
  role: string;
  quote: string;
  logo: string;
}

export const TESTIMONIALS: Testimonial[] = [
  {
    company: "MintexTech",
    role: "Director",
    quote:
      "Since PunchLog, we can finally see exactly where the hours go — idle time we never even knew about is gone, deadlines are getting hit more consistently, and productivity across the whole team has visibly gone up.",
    logo: "/mintexlogo.jpg",
  },
  {
    company: "Soham Automation",
    role: "CEO",
    quote:
      "Since we moved to PunchLog, our teams show up and just get to work — no more attendance registers to chase. We can finally back up 'we're more productive' with real data, every single day.",
    logo: "/soham-automation.jpg",
  },
];

// ── Product mega-menu ────────────────────────────────────────────────────────
// Powers the "Product" dropdown in the navbar (Hubstaff-style: a left rail of
// categories, a right grid of items). `anchor` (optional) scrolls to a
// Showcase row id on "/features" via SectionLink; omit it for items that just
// point at a standalone route. `badge: "New"` flags items with no dedicated
// page/section yet (Payroll, AI usage) — they route to /contact until their
// own marketing content is written.
export interface MegaMenuItem {
  icon: string; // lucide-react icon name, see iconMap
  title: string;
  desc: string;
  href: string;
  anchor?: string;
  badge?: "New" | "Coming soon";
  /** Served from public/industries/ — only used by the /industries page cards. */
  image?: string;
}

export interface ProductMenuCategory {
  id: string;
  label: string;
  /** Header shown above the item grid when this category is active, e.g. "Attendance tracking software". */
  headline: string;
  /** One-line subtitle under the headline. */
  blurb: string;
  /** Where the headline itself links to. */
  href: string;
  anchor?: string;
  items: MegaMenuItem[];
}

export const PRODUCT_MENU: ProductMenuCategory[] = [
  {
    id: "time-tracking",
    label: "Time tracking",
    headline: "Time tracking software",
    blurb: "Shift-aware punch in/out that runs itself.",
    href: "/features/",
    anchor: "#time-tracking",
    items: [
      {
        icon: "Clock",
        title: "Automatic punch in/out",
        desc: "Shift-aware attendance that records itself — zero clicks.",
        href: "/features/",
        anchor: "#time-tracking",
      },
      {
        icon: "AlarmClockCheck",
        title: "Late grace & overtime",
        desc: "Handled automatically by the shift engine.",
        href: "/features/",
        anchor: "#time-tracking",
      },
      {
        icon: "CalendarCheck",
        title: "Calendar-aware tracking",
        desc: "Working days, holidays and off-days, built in.",
        href: "/features/",
        anchor: "#time-tracking",
      },
      {
        icon: "Coffee",
        title: "Break tracking",
        desc: "Every break logged and subtracted from paid hours automatically.",
        href: "/features/",
        anchor: "#time-tracking",
      },
      {
        icon: "FileEdit",
        title: "Attendance regularization",
        desc: "Employees request corrections; managers approve in one click.",
        href: "/contact/",
        badge: "New",
      },
      {
        icon: "WifiOff",
        title: "Offline-safe punches",
        desc: "Punches queue locally and sync the moment connectivity returns.",
        href: "/features/",
        anchor: "#time-tracking",
      },
    ],
  },
  {
    id: "productivity-monitoring",
    label: "Productivity monitoring",
    headline: "Productivity monitoring software",
    blurb: "See where the workday actually goes, automatically.",
    href: "/features/",
    anchor: "#productivity-monitoring",
    items: [
      {
        icon: "MonitorDot",
        title: "Real-time team status",
        desc: "Active, idle or offline the instant it changes.",
        href: "/features/",
        anchor: "#monitoring",
      },
      {
        icon: "AppWindow",
        title: "App activity tracking",
        desc: "Productive vs distracting time, per person, per day.",
        href: "/features/",
        anchor: "#productivity-monitoring",
      },
      {
        icon: "Camera",
        title: "Screenshot evidence",
        desc: "Retention-controlled, audit-grade record.",
        href: "/features/",
        anchor: "#screenshots",
      },
      {
        icon: "ScreenShare",
        title: "Live screen view",
        desc: "On-demand view of an employee's screen.",
        href: "/features/",
        anchor: "#monitoring",
      },
      {
        icon: "ShieldAlert",
        title: "Fake-activity detection",
        desc: "Catches mouse-jigglers and auto-clickers.",
        href: "/features/",
        anchor: "#productivity-monitoring",
      },
      {
        icon: "PauseCircle",
        title: "Idle time detection",
        desc: "Automatically flags inactive stretches during the shift.",
        href: "/features/",
        anchor: "#monitoring",
      },
    ],
  },
  {
    id: "workforce-analytics",
    label: "Workforce analytics",
    headline: "Workforce analytics software",
    blurb: "Turn attendance and activity data into decisions.",
    href: "/features/",
    anchor: "#reports",
    items: [
      {
        icon: "BarChart3",
        title: "Payroll-ready reports",
        desc: "Trends, effective hours, one-click CSV export.",
        href: "/features/",
        anchor: "#reports",
      },
      {
        icon: "FileText",
        title: "Automated payslips",
        desc: "Payslip generation, rolling out to every plan.",
        href: "/contact/",
        badge: "New",
      },
      {
        icon: "Landmark",
        title: "Bank-transfer export",
        desc: "Send payroll straight to the bank.",
        href: "/contact/",
        badge: "New",
      },
      {
        icon: "Sparkles",
        title: "AI assistant",
        desc: "A chat-based bot that pulls and exports reports on request.",
        href: "/features/",
      },
      {
        icon: "BrainCircuit",
        title: "AI usage tracking",
        desc: "Measure ROI on the AI tools your team already uses.",
        href: "/contact/",
        badge: "New",
      },
      {
        icon: "Users",
        title: "Department & team breakdowns",
        desc: "Slice attendance and productivity by department or manager.",
        href: "/features/",
        anchor: "#reports",
      },
    ],
  },
];

/** Right-column promo panel in the Product mega-menu (desktop only). */
export const PRODUCT_MENU_DEMO = {
  title: "Free interactive demo",
  desc: "See how PunchLog runs your team's day automatically.",
  ctaLabel: "Book a demo",
  image: "/appactivity.png",
  imageAlt: "PunchLog app activity breakdown, per app, per person",
} as const;

// ── Solutions mega-menu ──────────────────────────────────────────────────────
// Powers the "Solutions" dropdown — flat columns (no rail/switching, unlike
// Product's), plus a customer-stories promo panel. Columns are grouped by
// who's buying (industry) and who's being tracked (workforce type). PunchLog
// is desk/computer-only, so "By workforce" is framed around where/how that
// desk work happens (in-office, remote, freelance) rather than Hubstaff's
// office/remote/field split.
export interface SolutionsMenuColumn {
  id: string;
  label: string;
  items: MegaMenuItem[];
}

export const SOLUTIONS_MENU: SolutionsMenuColumn[] = [
  {
    id: "industry",
    label: "By industry",
    items: [
      {
        icon: "Code2",
        title: "IT & software",
        desc: "Track focus time and app usage across dev teams without micromanaging.",
        href: "/features/",
        anchor: "#productivity-monitoring",
        image: "/industries/it-software.jpg",
      },
      {
        icon: "Headset",
        title: "BPO & call centers",
        desc: "Verify seat utilization and productive time across large desk-based teams.",
        href: "/features/",
        anchor: "#productivity-monitoring",
        image: "/industries/call-center.jpg",
      },
      {
        icon: "Briefcase",
        title: "Agencies & consulting",
        desc: "Turn tracked hours into billable, client-ready reports.",
        href: "/features/",
        anchor: "#reports",
        image: "/industries/consulting.jpg",
      },
      {
        icon: "Calculator",
        title: "Accounting & finance",
        desc: "Audit-grade evidence and accurate hours for compliance-heavy client work.",
        href: "/features/",
        anchor: "#screenshots",
        image: "/industries/finance.jpg",
      },
      {
        icon: "Scale",
        title: "Legal & professional services",
        desc: "Confidential, tamper-proof records for accurate billable hours.",
        href: "/features/",
        anchor: "#screenshots",
        image: "/industries/legal.jpg",
      },
      {
        icon: "Users",
        title: "Virtual assistant services",
        desc: "Prove exactly what your remote VAs delivered, hour by hour.",
        href: "/features/",
        anchor: "#productivity-monitoring",
        image: "/industries/virtual-assistant.jpg",
      },
    ],
  },
  {
    id: "workforce",
    label: "By workforce",
    items: [
      {
        icon: "Building2",
        title: "In-office teams",
        desc: "Automatic attendance and activity data for teams working from a shared office.",
        href: "/features/",
        anchor: "#time-tracking",
      },
      {
        icon: "Laptop",
        title: "Remote teams",
        desc: "The same visibility as an in-office team, wherever their laptop is.",
        href: "/features/",
        anchor: "#productivity-monitoring",
      },
      {
        icon: "Handshake",
        title: "Freelancing agencies",
        desc: "Verified hours and evidence-backed reports for billing clients with confidence.",
        href: "/features/",
        anchor: "#reports",
      },
    ],
  },
];

// ── Company mega-menu ────────────────────────────────────────────────────────
// Powers the "Company" dropdown — 3 columns: the flat resource list below
// (same href/anchor pairs as the Footer's "Explore" column, NAV_LINKS above,
// so both stay in sync without literally sharing one array), other products
// from the same maker, and how to reach us.
export const RESOURCES_MENU: MegaMenuItem[] = [
  {
    icon: "Award",
    title: "About us",
    desc: "Why we built PunchLog, and what we believe in.",
    href: "/about-us/",
  },
  {
    icon: "HelpCircle",
    title: "FAQ",
    desc: "Answers to common questions, upfront.",
    href: "/faq/",
  },
  {
    icon: "Mail",
    title: "Contact",
    desc: "Talk to us about your team's setup.",
    href: "/contact/",
    anchor: "#contact",
  },
  {
    icon: "Newspaper",
    title: "Blog",
    desc: "Guides on employee productivity, tracking and activity.",
    href: "/blog/",
  },
];

/** "Other products" column in the Company dropdown. `href` opens the
 * product's own site in a new tab; omit it (and set `comingSoon`) for
 * products with no live site yet. */
export interface OtherProduct {
  name: string;
  href?: string;
  comingSoon?: boolean;
}

export const OTHER_PRODUCTS: OtherProduct[] = [
  { name: "Opero", href: "https://tryopero.com" },
  { name: "Rushio", href: "https://ritirivajthal.com" },
  { name: "Sync", comingSoon: true },
];

/** "Talk to us" column in the Company dropdown. */
export const TALK_TO_US = {
  enquiryEmail: BRAND.contactEmail,
  phone: "7517418693",
} as const;

// ── Hero ────────────────────────────────────────────────────────────────────
export const HERO = {
  eyebrow: "Productivity, made visible.",
  titlePrefix: "The smartest",
  // Cycles every second in the headline (see RotatingWord.tsx) — keep entries
  // short and similar in length so the heading doesn't visibly reflow.
  titleWords: ["productivity", "attendance", "monitoring", "performance"],
  titleSuffix: "tool",
  titleEmphasis: "you didn't know you needed.",
  primaryCta: "Get started free",
  trialNote: "Free 14-day trial",
  noCreditCardNote: "No credit card required",
} as const;

// ── About us page ────────────────────────────────────────────────────────────
// Deliberately no founding date, headcount, funding or office-location claims
// here — nothing in this codebase substantiates them. Add real ones when
// they're confirmed rather than inventing placeholders.
export const ABOUT = {
  eyebrow: "About us",
  title: "We built the attendance system we wished existed.",
  subtitle:
    "PunchLog automates the two things every growing team gets wrong the hard way: knowing who's actually working, and proving it without turning managers into clock-watchers.",
  missionTitle: "Why we exist",
  missionBody:
    "Punch machines get shared badges. Honour-system timesheets get rounded up. Spreadsheets bolted together after the fact tell you what happened last week, not what's happening now. We built PunchLog so attendance and productivity data records itself — accurately, automatically, and in a way employees can't quietly work around.",
} as const;

export interface AboutValue {
  icon: string; // lucide-react icon name, see iconMap
  title: string;
  desc: string;
}

export const ABOUT_VALUES: AboutValue[] = [
  {
    icon: "RefreshCw",
    title: "Runs itself, from day one",
    desc: "No timers to start, no timesheets to fill — attendance and activity record themselves.",
  },
  {
    icon: "ShieldAlert",
    title: "Can't be gamed",
    desc: "Tamper-resistant by design — employees can't disable, bypass, or fake it.",
  },
  {
    icon: "BarChart3",
    title: "Real productivity, not just presence",
    desc: "See effective hours and app activity — not just who's logged in.",
  },
  {
    icon: "Award",
    title: "Guaranteed support",
    desc: "Real humans respond within 24 hours — not a ticket queue.",
  },
];

// ── Module showcase tabs (homepage "tap a module, see it live" scroller) ────
// Mirrors the real admin panel's sidebar, module for module, so the tab list
// itself is accurate today. `image`/`video` are filled in as real
// screenshots/clips are ready — undefined shows a "coming soon" placeholder
// in ModuleShowcase.tsx rather than a fabricated screenshot.
export interface ModuleTab {
  id: string;
  label: string;
  icon: string; // lucide-react icon name, see iconMap
  image?: string;
  imageAlt?: string;
  /** Served from public/Videos/. Takes priority over `image` when set — muted,
   * click-to-play (see ModuleShowcase.tsx), never autoplays. */
  video?: string;
}

export const MODULE_TABS: ModuleTab[] = [
  { id: "overview", label: "Overview", icon: "LayoutDashboard", video: "/Videos/overview.mp4" },
  { id: "organization", label: "Organization", icon: "Building2", video: "/Videos/organization.mp4" },
  {
    id: "live-monitoring",
    label: "Live Monitoring",
    icon: "MonitorDot",
    image: "/landing/livepulse.webp",
    imageAlt: "PunchLog live monitoring board grouped by department with a live activity feed",
    video: "/Videos/monitoring.mp4",
  },
  { id: "activity-logs", label: "Activity Logs", icon: "History", video: "/Videos/activity.mp4" },
  {
    id: "screenshots",
    label: "Screenshots",
    icon: "Camera",
    image: "/landing/screenshot.webp",
    imageAlt: "PunchLog screenshot gallery with timestamped thumbnails and a full-size viewer",
    video: "/Videos/screenshots.mp4",
  },
  {
    id: "reports",
    label: "Reports",
    icon: "BarChart3",
    image: "/landing/report.webp",
    imageAlt: "PunchLog reports dashboard with attendance trends, hours charts and CSV export",
    video: "/Videos/reports.mp4",
  },
  {
    id: "app-usage",
    label: "App Usage",
    icon: "AppWindow",
    image: "/landing/appactivity.webp",
    imageAlt: "PunchLog app activity timeline showing per-application usage with a productivity breakdown",
    video: "/Videos/appusage.mp4",
  },
  { id: "payroll", label: "Payroll", icon: "Landmark", video: "/Videos/payroll.mp4" },
  { id: "ai-usage", label: "AI usage", icon: "BrainCircuit", video: "/Videos/aiusage.mp4" },
];

// ── FAQ ─────────────────────────────────────────────────────────────────────
export const FAQ = [
  {
    q: "Is it free?",
    a: "Yes — every plan starts with a free 14-day trial, no credit card required.",
  },
  {
    q: "Will it slow down employees' computers?",
    a: "No. The system is a lightweight background process that samples activity and sends small heartbeats. It's built to run quietly on standard office hardware.",
  },
  {
    q: "Can an employee just close or uninstall it?",
    a: "Not without IT. The system installs to a protected location, persists via the registry and a scheduled task, hardens its own process and is revived by a watchdog. Employees run as standard users, so they can't disable it.",
  },
  {
    q: "What happens if the internet drops?",
    a: "Nothing is lost. Events are queued to disk with their original timestamps and sync automatically when connectivity returns, so your records stay accurate.",
  },
  {
    q: "How are breaks and idle time handled in payroll?",
    a: "Idle time triggers a break-reason prompt and is measured separately. Final hours are split into effective, break and offline time, so you pay for real work — not time-at-desk.",
  },
  {
    q: "How do we deploy it across the team?",
    a: "Download a pre-configured installer from the admin panel and run it once per PC. After that, the system updates itself when you publish a new version.",
  },
  {
    q: "Is my company's data isolated from other companies?",
    a: "Yes. Every record is scoped to your company at the database level via row-level security — there's no code path that lets one tenant read another's data.",
  },
  {
    q: "Can managers see the whole company, or just their team?",
    a: "Managers only see their own department. Company-wide visibility is reserved for admins and superadmins.",
  },
  {
    q: "How long are screenshots kept?",
    a: "You control it. Retention is configurable per company from 7 to 90 days, after which screenshots are automatically deleted.",
  },
  {
    q: "Do I need a credit card to get started?",
    a: "No. Create your company and start tracking for free — you're only billed per employee once you're ready to roll out to your team.",
  },
] as const;

// ── Free-trial launch offer (one-liner under the hero CTAs) ─────────────────
/**
 * Bump `claimed` as companies enroll. The line hides itself automatically
 * once all spots are claimed (or set `enabled: false` to pull the offer).
 */
export const TRIAL_OFFER = {
  enabled: true,
  totalSpots: 10,
  claimed: 7,
} as const;

// ── Pricing (contact-for-quote) ─────────────────────────────────────────────
export const PRICING = {
  heading: "Plans built around what your team needs",
  subtitle: "Priced per employee, per month. Pick the plan that matches what you want to track — upgrade any time.",
  cta: "Choose",
} as const;

export interface PricingPlan {
  name: string;
  /** Per-employee, per-month price shown on the card ($X). */
  price: number;
  blurb: string;
  popular?: boolean;
}

// Card-level summary — the detailed, row-by-row breakdown lives in
// PRICING_MATRIX_GROUPS below so the two never fall out of sync in different words.
export const PRICING_PLANS: PricingPlan[] = [
  {
    name: "Launch",
    price: 4,
    blurb: "Automated attendance and reporting for small teams getting started.",
  },
  {
    name: "Grow",
    price: 5,
    blurb: "Everything in Launch, plus app & website activity tracking and deeper reporting.",
    popular: true,
  },
  {
    name: "Peak",
    price: 6,
    blurb: "Full in-house payroll, AI usage insights and anti-cheat detection for teams that want it all.",
  },
];

export interface PricingMatrixRow {
  label: string;
  /** lucide-react name (see iconMap in icons.tsx) — also used by
   * ProblemSolution.tsx's "PunchLog way" panel, so this list is the single
   * source of truth for "everything PunchLog does" across both sections. */
  icon: string;
  /** One entry per PRICING_PLANS index. `true`/`false` render as check/dash;
   * a string renders as a graduated label (e.g. "Basic" vs "Advanced"). */
  included: (boolean | string)[];
}

// Row-by-row capability matrix — every row maps to a real, shipped feature
// flag (see src/lib/features.ts) so this can't drift into advertising
// vaporware. Keep in sync if a flag is added/removed there.
//
// `ai_usage` (Advanced row "AI Tool usage tracking") is currently PREVIEW ONLY in
// the product — sample dataset, agent-side collection not built yet. Flagging
// here so it isn't sold as fully working without a conscious call to do so.
//
// Grouped into sections rather than one flat table (Hubstaff's pricing page
// does the same) — each `categoryId` matches a PRODUCT_MENU category id so
// Pricing.tsx can pull that category's label/blurb for the section heading
// instead of duplicating the copy here.
export interface PricingMatrixGroup {
  categoryId: string;
  rows: PricingMatrixRow[];
}

export const PRICING_MATRIX_GROUPS: PricingMatrixGroup[] = [
  {
    categoryId: "time-tracking",
    rows: [
      { label: "Automated attendance with accurate break tracking", icon: "Clock", included: [true, true, true] },
    ],
  },
  {
    categoryId: "productivity-monitoring",
    rows: [
      { label: "Live team dashboard", icon: "MonitorDot", included: [true, true, true] },
      { label: "Screenshot evidence", icon: "Camera", included: [true, true, true] },
      { label: "App & website activity tracking", icon: "AppWindow", included: [false, true, true] },
      { label: "Live CCTV screen view", icon: "ScreenShare", included: [false, false, true] },
      { label: "Fake-activity / jiggler detection", icon: "ShieldAlert", included: [false, false, true] },
    ],
  },
  {
    categoryId: "workforce-analytics",
    rows: [
      { label: "Reports", icon: "BarChart3", included: ["Basic", "Standard", "Fully customizable"] },
      { label: "Payroll", icon: "Landmark", included: ["CSV export", "CSV export", "End-to-end"] },
      { label: "AI review on emails per day", icon: "Mail", included: [false, false, true] },
      { label: "AI Tool usage tracking", icon: "BrainCircuit", included: [false, false, true] },
      { label: "Operational AI Assistant", icon: "Bot", included: [false, false, true] },
    ],
  },
];

// ── Competitor comparison (Why-choose-us) ───────────────────────────────────
// The row-by-row proof point for buyers doing due diligence, replacing the
// old before/after image slider in ProblemSolution.tsx.
//
// The "PunchLog" column only claims what's true for *some* real plan in
// PRICING_MATRIX_GROUPS above (never vaporware) — check that list before
// adding or upgrading a row here so the two never drift into advertising
// different things.
//
// "Competitor 1" / "Competitor 2" / "Competitor 3" are intentionally generic
// placeholders, each standing in for a distinct real-world category so the
// row-by-row differences stay honest instead of three interchangeable
// columns of "no":
//   1. Legacy/manual tracking — punch cards, sign-in sheets, spreadsheets.
//   2. A typical single-purpose monitoring point-solution — screen/app
//      monitoring bolted on, no attendance/payroll/HR integration.
//   3. A global remote-work cloud tool — per PRD.md's problem statement,
//      "built for remote/gig workforces, priced in USD, and require
//      trust-based self-installation." Genuinely strong on live monitoring,
//      weak on office-shift rules, tamper-resistant install and India payroll.
// Do NOT swap any of these for a real, named competitor's product without
// first verifying their actual current feature set. Publishing a false claim
// about a real company's software is a legal risk (false advertising), not
// just a content tweak.
export const COMPARISON = {
  eyebrow: "Why teams switch",
  title: "See exactly what you're getting",
  subtitle:
    "The same workday, four very different records. Here's how PunchLog stacks up against manual tracking, a typical monitoring point-solution, and a global remote-work tool.",
  columns: ["PunchLog", "Competitor 1", "Competitor 2", "Competitor 3"] as const,
} as const;

export interface ComparisonRow {
  label: string;
  /** lucide-react name (see iconMap in icons.tsx). */
  icon: string;
  /** [PunchLog, Competitor 1, Competitor 2, Competitor 3]. `true`/`false`
   * render as check/dash; a string renders as a graduated label (e.g. "Basic"). */
  values: (boolean | string)[];
}

export const COMPARISON_MATRIX: ComparisonRow[] = [
  { label: "Automated attendance & break tracking", icon: "Clock", values: [true, false, "Basic", true] },
  { label: "Live team monitoring dashboard", icon: "MonitorDot", values: [true, false, true, true] },
  { label: "Screenshot evidence with retention control", icon: "Camera", values: [true, false, "Limited", true] },
  { label: "App & website activity tracking", icon: "AppWindow", values: [true, false, true, true] },
  { label: "Payroll-ready reports & export", icon: "Landmark", values: ["End-to-end", false, false, false] },
  { label: "Tamper-resistant install (safe for standard-user PCs)", icon: "ShieldAlert", values: [true, false, false, false] },
  { label: "Shift, grace period & overtime automation", icon: "AlarmClockCheck", values: [true, false, "Manual config", false] },
  { label: "Multi-tenant admin panel with role-based access", icon: "Users", values: [true, false, true, true] },
  { label: "Built for Indian office & hybrid teams (native INR payroll)", icon: "Building2", values: [true, false, false, false] },
];

// ── Final CTA ───────────────────────────────────────────────────────────────
export const FINAL_CTA = {
  heading: "See your team's real productivity — this week",
  subtitle:
    "Set up your company in minutes and roll the system out to your first team. No credit card to get started.",
  primaryCta: "Create your company",
  secondaryCta: "Book now",
} as const;

// ── Contact ─────────────────────────────────────────────────────────────────
export const CONTACT = {
  heading: "Let's get your team set up",
  subtitle:
    "Tell us a little about your company and we'll get back to you — usually within one business day.",
} as const;

// ── Booking (Book a demo) ───────────────────────────────────────────────────
/**
 * Scheduling link opened in the booking modal (see BookingModal.tsx) by the
 * "Book a demo" CTA and the chat widget's "Book a call" button. Works with
 * any embeddable scheduling page (Calendly, Cal.com, etc) — the modal is a
 * plain iframe, not tied to a specific provider's SDK.
 */
export const BOOKING_URL = "https://cal.id/punchlog/product-walkthrough?user=punchlog";

// ── WhatsApp chat ───────────────────────────────────────────────────────────
/**
 * Direct WhatsApp deep link ("Chat on WhatsApp" in the chat widget).
 * wa.me needs the number in international format without "+" — this is
 * +91 98986 62889 — and opens the app on mobile / WhatsApp Web on desktop.
 */
export const WHATSAPP_URL =
  "https://wa.me/919898662889?text=" +
  encodeURIComponent("Hi! I'd like to know more about PunchLog.");
