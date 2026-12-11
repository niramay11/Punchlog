// Punch — the PunchLog AI assistant for the company admin panel. Read-only.
//
// A chat endpoint that lets an admin ask natural-language questions about
// THEIR company ("who's online right now?", "show me this week's attendance",
// "any pending leave requests?") and get answers grounded in live data. The
// model (Gemini, free-tier key in the GEMINI_API_KEY secret) runs a
// function-calling loop against a fixed set of READ-ONLY tools; every tool
// executes here with the service-role client pinned to the caller's
// company_id, so the browser never sees the model key and no query can cross
// the tenant boundary.
//
// Auth mirrors admin-api: valid Supabase JWT + role admin/manager/superadmin
// in user_roles, scoped to the caller's own company.
//
// Request:  { messages: [{ role: "user"|"assistant", text: string }, ...] }
// Response: { success: true, reply: string, navigations: [{ path, label }] }
//
// Deliberate limits:
//   * Tools are read-only. The assistant cannot approve/reject/edit anything.
//   * Every query is hard-scoped to the caller's company_id server-side — the
//     model never chooses the tenant.
//   * Row caps on every query keep prompt size and egress bounded.
//   * History is capped to the last 20 turns (client sends full history each
//     call — the endpoint itself is stateless, like everything else here).

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

// Free-tier friendly models, tried in order. Rate limits are PER MODEL on the
// free tier, so when one model's RPM/RPD pool is exhausted (429) we fall
// through to the next — tripling the effective free quota. Swap to a paid
// model (or another provider) by changing this list + callGemini — nothing
// else knows about the provider.
const GEMINI_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-3-flash",
];
const geminiUrl = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

// Sticky pointer to the last model that answered — lives as long as the edge
// runtime instance, so a warm function skips the models it already saw 429 on
// instead of re-probing them every call.
let preferredModelIndex = 0;

// One admin question = 1 model call + up to N tool→model round trips.
const MAX_MODEL_CALLS = 6;
// Same >180s offline threshold the frontend uses everywhere.
const OFFLINE_MS = 180 * 1000;
const HISTORY_MAX_TURNS = 20;

// Pages the model may send the admin to. Anything else is rejected so a
// hallucinated path can never end up as a broken button in the UI.
const PAGES: Record<string, string> = {
  "/overview": "Overview — today's attendance snapshot, team stats",
  "/monitoring": "Live Monitoring — who's online, current task, live status",
  "/organization": "Organization — employees, departments, shifts",
  "/reports": "Reports — attendance/hours reports with export and custom ranges",
  "/app-usage": "App Usage — application usage tracked by the agent",
  "/activity": "Activity Logs — punch/idle/break event history",
  "/screenshots": "Screenshots — employee screen captures",
  "/requests": "Requests — leave requests and attendance regularizations",
  "/agents": "Agent Management — desktop agent status, versions, diagnostics",
  "/settings": "Settings — company settings, leave types, notifications",
  "/help": "Help & Guide — how PunchLog works",
};

// Feature-gated page: appended to the per-request page set only when the
// company has the "ai_usage" feature (same gate as the sidebar/search).
const AI_USAGE_PAGE: Record<string, string> = {
  "/ai-usage":
    "AI Usage — AI tool adoption, paid-seat utilization, wasted spend, shadow AI",
};

// ─── Gemini tool declarations ────────────────────────────────────────────────
// Note: no tool takes a company filter — scoping is enforced server-side from
// the caller's profile, never chosen by the model.

// Declared only when the company has the "ai_usage" feature.
const AI_FUNCTION_DECLARATIONS = [
  {
    name: "get_ai_usage",
    description:
      "AI tool usage for a date range: per-tool real usage hours (active + background), " +
      "idle 'present-only' hours, active users, adoption % among tracked (seat-holding) " +
      "employees, top users by usage, and shadow-AI tools (real usage but no paid seat). " +
      "Dates are YYYY-MM-DD.",
    parameters: {
      type: "OBJECT",
      properties: {
        start_date: { type: "STRING", description: "Range start, YYYY-MM-DD (required)" },
        end_date: { type: "STRING", description: "Range end inclusive, YYYY-MM-DD (required)" },
        user_id: { type: "STRING", description: "Optional employee user_id filter" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "get_ai_seats",
    description:
      "Paid AI seat allocations: per-seat holder, tool, plan, monthly cost (INR), " +
      "last-used recency and dormancy (no real usage in 30 days), plus total and wasted " +
      "monthly spend. Use for AI seat waste / utilization / spend questions.",
    parameters: { type: "OBJECT", properties: {} },
  },
];

const buildFunctionDeclarations = (
  pages: Record<string, string>,
  aiUsageEnabled: boolean,
) => [
  ...(aiUsageEnabled ? AI_FUNCTION_DECLARATIONS : []),
  {
    name: "list_employees",
    description:
      "List the company's employees with department and status. Optionally search by " +
      "name/email. Use this to resolve an employee name to their user_id.",
    parameters: {
      type: "OBJECT",
      properties: {
        search: { type: "STRING", description: "Case-insensitive match on name or email" },
      },
    },
  },
  {
    name: "get_attendance",
    description:
      "Attendance records (punch in/out, total/effective hours, break minutes) for a date range. " +
      "Dates are YYYY-MM-DD (UTC).",
    parameters: {
      type: "OBJECT",
      properties: {
        start_date: { type: "STRING", description: "Range start, YYYY-MM-DD (required)" },
        end_date: { type: "STRING", description: "Range end inclusive, YYYY-MM-DD (required)" },
        user_id: { type: "STRING", description: "Optional employee user_id filter" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "get_agent_fleet",
    description:
      "Desktop-agent status for the company: who is online/offline (heartbeat within 3 " +
      "minutes), agent versions vs the latest published release, hostnames.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "get_activity_logs",
    description: "Recent activity log entries (agent/user actions), newest first.",
    parameters: {
      type: "OBJECT",
      properties: {
        user_id: { type: "STRING", description: "Optional employee user_id filter" },
        start_date: { type: "STRING", description: "Optional YYYY-MM-DD lower bound" },
        end_date: { type: "STRING", description: "Optional YYYY-MM-DD upper bound (inclusive)" },
        limit: { type: "NUMBER", description: "Max rows, default 50, cap 200" },
      },
    },
  },
  {
    name: "get_leave_requests",
    description: "The company's leave requests with employee names, dates, status and leave type.",
    parameters: {
      type: "OBJECT",
      properties: {
        status: {
          type: "STRING",
          description: "Optional filter: pending | approved | rejected | cancelled",
        },
        start_date: { type: "STRING", description: "Optional YYYY-MM-DD lower bound on leave start" },
        end_date: { type: "STRING", description: "Optional YYYY-MM-DD upper bound on leave end" },
      },
    },
  },
  {
    name: "get_issue_reports",
    description: "Issue reports filed by the company's users, newest first.",
    parameters: {
      type: "OBJECT",
      properties: {
        status: { type: "STRING", description: "Optional filter, e.g. open | resolved" },
      },
    },
  },
  {
    name: "report_issue",
    description:
      "File an issue report on the admin's behalf (bug, complaint, or problem with PunchLog " +
      "itself — NOT employee/attendance matters), WITHOUT a screenshot. Only use after the " +
      "admin has described the problem AND declined to attach a screenshot. Put their " +
      "description, in their words, in message.",
    parameters: {
      type: "OBJECT",
      properties: {
        message: { type: "STRING", description: "The issue description to file (required)" },
      },
      required: ["message"],
    },
  },
  {
    name: "open_issue_form",
    description:
      "Show the admin a button that opens the issue-report form pre-filled with their " +
      "description, where they can attach screenshots before sending. Use this when the " +
      "admin wants to include images with their issue report.",
    parameters: {
      type: "OBJECT",
      properties: {
        message: {
          type: "STRING",
          description: "The issue description to pre-fill in the form",
        },
      },
      required: ["message"],
    },
  },
  {
    name: "list_departments",
    description:
      "List the company's departments (id + name). Use this to resolve a department name " +
      "to its department_id.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "export_report",
    description:
      "Give the admin a download button for the attendance report — the EXACT same file " +
      "the Reports page exports (date-grouped, with breaks/overtime/summary). You never " +
      "see the file; the admin's browser generates and downloads it.",
    parameters: {
      type: "OBJECT",
      properties: {
        start_date: { type: "STRING", description: "Range start, YYYY-MM-DD (required)" },
        end_date: { type: "STRING", description: "Range end inclusive, YYYY-MM-DD (required)" },
        user_id: { type: "STRING", description: "Optional employee user_id filter" },
        department_id: { type: "STRING", description: "Optional department_id filter" },
      },
      required: ["start_date", "end_date"],
    },
  },
  {
    name: "navigate",
    description:
      "Offer the admin a button that takes them to a panel page. Call this whenever a " +
      "page would help them dig deeper. Allowed paths: " + Object.keys(pages).join(", "),
    parameters: {
      type: "OBJECT",
      properties: {
        path: { type: "STRING", description: "One of the allowed page paths" },
        label: { type: "STRING", description: "Short button label, e.g. 'Open Reports'" },
      },
      required: ["path"],
    },
  },
];

// ─── Tool executors (service-role, read-only, pinned to companyId) ──────────

/** user_id → { full_name, email } for enriching rows. */
async function profileMap(admin: SupabaseClient, userIds: string[]) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return {} as Record<string, { full_name: string; email: string }>;
  const { data } = await admin
    .from("profiles")
    .select("user_id, full_name, email")
    .in("user_id", ids);
  return Object.fromEntries((data ?? []).map((p: { user_id: string }) => [p.user_id, p]));
}

const dayStart = (d: string) => `${d}T00:00:00Z`;
const dayEnd = (d: string) => `${d}T23:59:59.999Z`;

// ai_usage_logs rows are hourly per-user/per-tool aggregates; a wide window
// can still exceed the 1000-row page. Paginate newest-first with a hard page
// cap so a huge window bounds work instead of blowing up the function.
const AI_LOG_PAGE_SIZE = 1000;
const AI_LOG_MAX_PAGES = 10;

interface AiLogRow {
  user_id: string;
  tool: string;
  day: string;
  active_seconds: number;
  background_seconds: number;
  present_seconds: number;
}

async function fetchAiUsageRows(
  admin: SupabaseClient,
  companyId: string,
  startDay: string,
  endDay: string,
  userId: string | null,
): Promise<{ rows: AiLogRow[]; truncated: boolean }> {
  const rows: AiLogRow[] = [];
  let from = 0;
  for (let page = 0; page < AI_LOG_MAX_PAGES; page++) {
    let q = admin
      .from("ai_usage_logs")
      .select("user_id, tool, day, active_seconds, background_seconds, present_seconds")
      .eq("company_id", companyId)
      .gte("day", startDay)
      .lte("day", endDay)
      .order("day", { ascending: false })
      .range(from, from + AI_LOG_PAGE_SIZE - 1);
    if (userId) q = q.eq("user_id", userId);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...((data ?? []) as AiLogRow[]));
    if (!data || data.length < AI_LOG_PAGE_SIZE) return { rows, truncated: false };
    from += AI_LOG_PAGE_SIZE;
  }
  return { rows, truncated: true };
}

// Real usage = active + background. present_seconds (tool open but idle) is
// deliberately excluded everywhere — same accuracy contract as useAiUsageData.
const aiUsageOf = (r: AiLogRow) => Number(r.active_seconds) + Number(r.background_seconds);
const toHours = (seconds: number) => Math.round(seconds / 360) / 10;

/** Side-channel outputs that bypass the model and go straight to the UI. */
interface ToolOutputs {
  navigations: { path: string; label: string }[];
  /** Filters for the Reports-page export, run client-side so the file is
   * byte-for-byte the same as the Reports page (single source of truth —
   * the aggregation is payroll-sensitive and must not be forked here). */
  reportExport?: {
    start_date: string;
    end_date: string;
    user_id?: string;
    department_id?: string;
  };
  reportForm?: { message: string };
}

async function runTool(
  admin: SupabaseClient,
  companyId: string,
  callerId: string,
  pages: Record<string, string>,
  name: string,
  args: Record<string, unknown>,
  out: ToolOutputs,
): Promise<unknown> {
  const userId = typeof args.user_id === "string" && args.user_id ? args.user_id : null;

  if (name === "get_ai_usage") {
    if (!args.start_date || !args.end_date) return { error: "start_date and end_date are required" };
    const [{ rows, truncated }, seatsRes] = await Promise.all([
      fetchAiUsageRows(admin, companyId, String(args.start_date), String(args.end_date), userId),
      admin.from("ai_seat_allocations").select("user_id, tool").eq("company_id", companyId),
    ]);
    if (seatsRes.error) throw seatsRes.error;
    const seats = seatsRes.data ?? [];
    const paidTools = new Set(seats.map((s: { tool: string }) => s.tool));
    const trackedUsers = new Set(seats.map((s: { user_id: string }) => s.user_id));

    const byTool: Record<string, { usage: number; present: number; users: Set<string> }> = {};
    const byUser: Record<string, number> = {};
    for (const r of rows) {
      const t = (byTool[r.tool] ??= { usage: 0, present: 0, users: new Set() });
      const u = aiUsageOf(r);
      t.usage += u;
      t.present += Number(r.present_seconds);
      if (u > 0) {
        t.users.add(r.user_id);
        byUser[r.user_id] = (byUser[r.user_id] ?? 0) + u;
      }
    }

    const tools = Object.entries(byTool)
      .map(([tool, v]) => ({
        tool,
        usage_hours: toHours(v.usage),
        present_only_hours: toHours(v.present),
        active_users: v.users.size,
        has_paid_seat: paidTools.has(tool),
      }))
      .sort((a, b) => b.usage_hours - a.usage_hours);

    const profs = await profileMap(admin, Object.keys(byUser));
    const topUsers = Object.entries(byUser)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 15)
      .map(([id, s]) => ({ employee: profs[id]?.full_name ?? id, usage_hours: toHours(s) }));

    const activeTracked = Object.keys(byUser).filter((u) => trackedUsers.has(u)).length;
    return {
      note:
        "usage = active + background time. present_only is tool-open-but-idle time — " +
        "NEVER report it as usage.",
      tools,
      shadow_ai_tools: tools.filter((t) => !t.has_paid_seat && t.usage_hours > 0).map((t) => t.tool),
      top_users: topUsers,
      tracked_employees: trackedUsers.size,
      active_tracked_employees: activeTracked,
      adoption_pct: trackedUsers.size ? Math.round((activeTracked / trackedUsers.size) * 100) : 0,
      ...(truncated ? { warning: "Row cap hit — numbers are partial. Suggest a narrower date range." } : {}),
    };
  }

  if (name === "get_ai_seats") {
    const DORMANT_AFTER_DAYS = 30; // keep in sync with useAiUsageData.ts
    const LOOKBACK_DAYS = 60;
    const today = new Date().toISOString().slice(0, 10);
    const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10);
    const [seatsRes, usage] = await Promise.all([
      admin
        .from("ai_seat_allocations")
        .select("user_id, tool, plan, plan_type, monthly_cost_inr")
        .eq("company_id", companyId)
        .limit(500),
      fetchAiUsageRows(admin, companyId, since, today, null),
    ]);
    if (seatsRes.error) throw seatsRes.error;
    const seats = seatsRes.data ?? [];

    // Latest day with REAL usage per user+tool. Rows come newest-first, so
    // even a truncated fetch keeps the max day per key.
    const lastUsed: Record<string, string> = {};
    for (const r of usage.rows) {
      if (aiUsageOf(r) <= 0) continue;
      const key = `${r.user_id}|${r.tool}`;
      if (!lastUsed[key] || r.day > lastUsed[key]) lastUsed[key] = r.day;
    }
    const daysAgo = (day: string) =>
      Math.max(0, Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000));

    const profs = await profileMap(admin, seats.map((s: { user_id: string }) => s.user_id));
    const seatRows = seats
      .map((s: Record<string, unknown>) => {
        const day = lastUsed[`${s.user_id}|${s.tool}`];
        const ago = day ? daysAgo(day) : null;
        return {
          employee: profs[s.user_id as string]?.full_name ?? "Former employee",
          tool: s.tool,
          plan: s.plan,
          plan_type: s.plan_type,
          monthly_cost_inr: Number(s.monthly_cost_inr || 0),
          last_used_days_ago: ago,
          dormant: ago === null || ago >= DORMANT_AFTER_DAYS,
        };
      })
      .sort((a, b) => {
        if (a.dormant !== b.dormant) return a.dormant ? -1 : 1;
        return (b.last_used_days_ago ?? 9999) - (a.last_used_days_ago ?? 9999);
      });

    const dormant = seatRows.filter((s) => s.dormant);
    return {
      note:
        `dormant = no real usage in the last ${DORMANT_AFTER_DAYS} days ` +
        `(lookback ${LOOKBACK_DAYS} days; last_used_days_ago null = never in that window). ` +
        "Costs are INR per month.",
      paid_seats: seatRows.length,
      dormant_seats: dormant.length,
      total_monthly_spend_inr: seatRows.reduce((sum, s) => sum + s.monthly_cost_inr, 0),
      wasted_monthly_inr: dormant.reduce((sum, s) => sum + s.monthly_cost_inr, 0),
      seats: seatRows,
      ...(usage.truncated ? { warning: "Usage row cap hit — recency may be incomplete for some seats." } : {}),
    };
  }

  if (name === "list_employees") {
    let q = admin
      .from("profiles")
      .select("user_id, full_name, email, status, departments ( name ), shifts ( name, start_time, end_time )")
      .eq("company_id", companyId)
      .order("full_name")
      .limit(200);
    if (typeof args.search === "string" && args.search.trim()) {
      const s = args.search.trim();
      q = q.or(`full_name.ilike.%${s}%,email.ilike.%${s}%`);
    }
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []).map((p: Record<string, unknown>) => ({
      user_id: p.user_id,
      full_name: p.full_name,
      email: p.email,
      status: p.status,
      department: (p.departments as { name?: string } | null)?.name ?? null,
      shift: (p.shifts as { name?: string; start_time?: string; end_time?: string } | null) ?? null,
    }));
  }

  if (name === "get_attendance") {
    if (!args.start_date || !args.end_date) return { error: "start_date and end_date are required" };
    let q = admin
      .from("attendance_records")
      .select(
        "user_id, punch_in, punch_out, status, total_hours, effective_hours, total_break_minutes, current_task",
      )
      .eq("company_id", companyId)
      .gte("punch_in", dayStart(String(args.start_date)))
      .lte("punch_in", dayEnd(String(args.end_date)))
      .order("punch_in", { ascending: false })
      .limit(200);
    if (userId) q = q.eq("user_id", userId);
    const { data, error } = await q;
    if (error) throw error;
    const rows = data ?? [];
    const profs = await profileMap(admin, rows.map((r: { user_id: string }) => r.user_id));
    return rows.map((r: Record<string, unknown>) => ({
      employee: profs[r.user_id as string]?.full_name ?? r.user_id,
      punch_in: r.punch_in,
      punch_out: r.punch_out,
      status: r.status,
      total_hours: r.total_hours,
      effective_hours: r.effective_hours,
      total_break_minutes: r.total_break_minutes,
      current_task: r.current_task,
    }));
  }

  if (name === "get_agent_fleet") {
    const [hbRes, releaseRes] = await Promise.all([
      admin
        .from("agent_heartbeats")
        .select("user_id, agent_version, hostname, last_seen_at")
        .eq("company_id", companyId),
      admin.from("agent_release").select("latest_version").eq("id", 1).maybeSingle(),
    ]);
    let heartbeats = hbRes.data ?? [];
    const profs = await profileMap(admin, heartbeats.map((h: { user_id: string }) => h.user_id));
    // Deleted users keep their heartbeat row — don't report ghosts.
    heartbeats = heartbeats.filter((h: { user_id: string }) => profs[h.user_id]);
    const now = Date.now();
    const latest = releaseRes.data?.latest_version ?? null;
    const agents = heartbeats.map((h: Record<string, unknown>) => ({
      employee: profs[h.user_id as string]?.full_name,
      hostname: h.hostname,
      agent_version: h.agent_version,
      online: !!h.last_seen_at && now - new Date(h.last_seen_at as string).getTime() < OFFLINE_MS,
      last_seen_at: h.last_seen_at,
      outdated: latest ? h.agent_version !== latest : false,
    }));
    return {
      latest_published_version: latest,
      online_count: agents.filter((a) => a.online).length,
      total_agents: agents.length,
      agents,
    };
  }

  if (name === "get_activity_logs") {
    const lim = Math.min(Number(args.limit) || 50, 200);
    let q = admin
      .from("activity_logs")
      .select("user_id, action, details, created_at")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(lim);
    if (userId) q = q.eq("user_id", userId);
    if (args.start_date) q = q.gte("created_at", dayStart(String(args.start_date)));
    if (args.end_date) q = q.lte("created_at", dayEnd(String(args.end_date)));
    const { data, error } = await q;
    if (error) throw error;
    const rows = data ?? [];
    const profs = await profileMap(admin, rows.map((r: { user_id: string }) => r.user_id));
    return rows.map((r: Record<string, unknown>) => ({
      employee: profs[r.user_id as string]?.full_name ?? r.user_id,
      action: r.action,
      details: r.details,
      at: r.created_at,
    }));
  }

  if (name === "get_leave_requests") {
    let q = admin
      .from("leave_requests")
      .select(
        "user_id, start_date, end_date, total_days, is_half_day, reason, status, created_at, leave_types ( name )",
      )
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (typeof args.status === "string" && args.status) q = q.eq("status", args.status);
    if (args.start_date) q = q.gte("start_date", String(args.start_date));
    if (args.end_date) q = q.lte("end_date", String(args.end_date));
    const { data, error } = await q;
    if (error) throw error;
    const rows = data ?? [];
    const profs = await profileMap(admin, rows.map((r: { user_id: string }) => r.user_id));
    return rows.map((r: Record<string, unknown>) => ({
      employee: profs[r.user_id as string]?.full_name ?? r.user_id,
      leave_type: (r.leave_types as { name?: string } | null)?.name ?? null,
      start_date: r.start_date,
      end_date: r.end_date,
      total_days: r.total_days,
      is_half_day: r.is_half_day,
      reason: r.reason,
      status: r.status,
      requested_at: r.created_at,
    }));
  }

  if (name === "get_issue_reports") {
    let q = admin
      .from("issue_reports")
      .select("user_id, message, status, created_at")
      .eq("company_id", companyId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (typeof args.status === "string" && args.status) q = q.eq("status", args.status);
    const { data, error } = await q;
    if (error) throw error;
    const rows = data ?? [];
    const profs = await profileMap(admin, rows.map((r: { user_id: string }) => r.user_id));
    return rows.map((r: Record<string, unknown>) => ({
      reporter: profs[r.user_id as string]?.full_name ?? r.user_id,
      message: r.message,
      status: r.status,
      created_at: r.created_at,
    }));
  }

  if (name === "report_issue") {
    const message = typeof args.message === "string" ? args.message.trim() : "";
    if (!message) return { error: "message is required" };
    // Same insert the profile menu's "Report an issue" performs — filed as
    // the calling admin, visible on the superadmin Reported Issues page.
    const { error } = await admin.from("issue_reports").insert({
      company_id: companyId,
      user_id: callerId,
      message,
    });
    if (error) throw error;
    return { ok: true, note: "Issue report filed. The PunchLog team will see it." };
  }

  if (name === "open_issue_form") {
    const message = typeof args.message === "string" ? args.message.trim() : "";
    if (!message) return { error: "message is required" };
    out.reportForm = { message };
    return {
      ok: true,
      note: "A button that opens the pre-filled report form (with screenshot attach) will be shown.",
    };
  }

  if (name === "list_departments") {
    const { data, error } = await admin
      .from("departments")
      .select("id, name")
      .eq("company_id", companyId)
      .order("name");
    if (error) throw error;
    return (data ?? []).map((d: { id: string; name: string }) => ({
      department_id: d.id,
      name: d.name,
    }));
  }

  if (name === "export_report") {
    if (!args.start_date || !args.end_date) {
      return { error: "start_date and end_date are required" };
    }
    out.reportExport = {
      start_date: String(args.start_date),
      end_date: String(args.end_date),
      ...(userId ? { user_id: userId } : {}),
      ...(typeof args.department_id === "string" && args.department_id
        ? { department_id: args.department_id }
        : {}),
    };
    return {
      ok: true,
      note:
        "A download button for the report will be shown under your reply. The file is " +
        "generated in the admin's browser — you don't know the row count, so don't claim one.",
    };
  }

  if (name === "navigate") {
    const path = String(args.path ?? "");
    if (!pages[path]) {
      return { error: `Unknown path. Allowed: ${Object.keys(pages).join(", ")}` };
    }
    const label = typeof args.label === "string" && args.label.trim()
      ? args.label.trim()
      : `Open ${path.replace("/", "")}`;
    // Dedupe — the model sometimes offers the same page twice in one turn.
    if (!out.navigations.some((n) => n.path === path)) out.navigations.push({ path, label });
    return { ok: true, note: "Navigation button will be shown to the user." };
  }

  return { error: `Unknown tool: ${name}` };
}

// ─── Gemini plumbing ─────────────────────────────────────────────────────────

interface GeminiPart {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}
interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

async function callGemini(
  apiKey: string,
  systemText: string,
  contents: GeminiContent[],
  declarations: unknown[],
): Promise<GeminiContent> {
  let res: Response | null = null;
  let lastGoogleMsg = "";

  // Try each model starting from the last one that worked (warm instances
  // remember it), falling through on 429 — that model's pool is spent.
  // Other errors abort immediately.
  const candidates = [
    ...GEMINI_MODELS.slice(preferredModelIndex),
    ...GEMINI_MODELS.slice(0, preferredModelIndex),
  ];
  for (const model of candidates) {
    res = await fetch(geminiUrl(model), {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents,
        tools: [{ functionDeclarations: declarations }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
      }),
    });
    if (res.ok) {
      preferredModelIndex = GEMINI_MODELS.indexOf(model);
      break;
    }

    // Non-2xx: read the body — Google puts the real reason there (per-minute
    // rate limit vs zero-quota project vs invalid key), and hiding it makes
    // this undebuggable. Full body goes to the function logs.
    const errBody = await res.text();
    console.error(`Gemini error (${model})`, res.status, errBody);
    try {
      lastGoogleMsg = JSON.parse(errBody)?.error?.message ?? "";
    } catch { /* body wasn't JSON */ }

    if (res.status === 429) continue; // this model's pool is spent — next one
    throw new Error(`AI request failed (${res.status}). ${lastGoogleMsg}`.trim());
  }

  if (!res || !res.ok) {
    throw new Error(
      `All AI models are rate-limited right now. ${lastGoogleMsg || "Free-tier quota exhausted — try again later."}`,
    );
  }

  const data = await res.json();
  const content = data?.candidates?.[0]?.content as GeminiContent | undefined;
  if (!content?.parts?.length) {
    // Safety block or empty candidate — treat as a soft failure.
    return { role: "model", parts: [{ text: "I couldn't produce an answer for that. Try rephrasing." }] };
  }
  return content;
}

function buildSystemPrompt(
  companyName: string,
  pageMap: Record<string, string>,
  aiUsageEnabled: boolean,
): string {
  const pages = Object.entries(pageMap).map(([p, d]) => `- ${p} — ${d}`).join("\n");
  const today = new Date().toISOString().slice(0, 10);

  // Semantics the model MUST get right or the numbers it reports are wrong —
  // mirrors the accuracy contract documented in useAiUsageData.ts.
  const aiUsageRules = aiUsageEnabled
    ? `
- AI usage tracking is enabled for this company (tools get_ai_usage / get_ai_seats):
  * "Usage" means active + background time only. Present/idle time (tool open but untouched)
    is NEVER usage — do not report it as usage or fold it into any usage number.
  * Tracked employees = those holding at least one paid AI seat (seat allocation is the
    tracking opt-in). Adoption % is over seat-holders, not the whole company.
  * Costs are INR per month. A dormant seat = no real usage in the last 30 days; wasted
    spend = the summed monthly cost of dormant seats.
  * Shadow AI = a tool with real usage but no paid seat — flag it when asked about
    unapproved tools.
  * Deeper analytics (cost per active hour, savings suggestions, usage heatmap) live on
    /ai-usage — offer navigate when the admin wants to dig in.
  * Quick-prompt shorthand: "AI Seat Waste" = dormant seats and wasted monthly spend via
    get_ai_seats.`
    : "";
  return `You are Punch, the AI assistant inside the PunchLog admin panel.
PunchLog is a SaaS for automated employee attendance and monitoring: a desktop agent on each
employee's Windows PC punches them in/out around their shift, tracks activity, idle time,
breaks and screenshots, and reports to this panel. You are talking to an admin of the company
"${companyName}" — all data tools are already scoped to their company.

Your job: answer the admin's questions using the provided read-only data tools, and help them
get where they want to go using the navigate tool.

Rules:
- Always ground answers in tool results — never invent numbers, names or statuses.
- Resolve employee names to user_id via list_employees before filtering other tools.
- Row limits are capped; if results look truncated, say so.
- All timestamps are UTC. Today's date (UTC): ${today}.
- Answer concisely in plain text (short paragraphs or simple "-" lists; no markdown tables).
- When a panel page would help the user dig deeper, call navigate — the UI renders it as a
  button under your reply.
- Issue reports: when the admin wants to report a bug or problem with PunchLog, first ask
  what's wrong if they haven't said. Once described, RECOMMEND attaching a screenshot — say
  something like "I recommend adding a screenshot of the issue so our team can resolve it
  faster." If they want to attach one, call open_issue_form with their description (a button
  opens the pre-filled form where they attach images). If they decline or say just send it,
  call report_issue directly and confirm.
- Report exports: you CAN give the admin the attendance report via export_report — the
  exact same file the Reports page exports. There is exactly ONE report type, so never ask
  "which dataset". When the admin asks for a CSV/export/report, ask only for the missing
  FILTERS, in one short question: the date range (required), and whether to include
  everyone or narrow to a department or a specific employee (both optional). Resolve a
  department name via list_departments and an employee name via list_employees before
  exporting. Then call export_report and tell them the download button is below your reply.
  You never see the file's contents — don't claim row counts.
- Outdated agents: when asked who is on an old/outdated agent version, use get_agent_fleet
  and list the affected EMPLOYEES BY NAME with their current version (and the latest
  version for comparison) — a count alone is not enough.
- Quick-prompt shorthands the UI offers: "Today's Summary" = today's attendance summary
  (who's in, hours so far, who's absent); "Old Version Users" = employees running an
  outdated agent version; "Generate CSV" = the report export flow above.
- Everything else is read-only: you cannot approve leaves, change settings, or edit
  anything — explain that and navigate them to the right page instead.${aiUsageRules}

Panel pages:
${pages}`;
}

// ─── Handler ─────────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Admin gate — same model as admin-api: JWT + admin/manager/superadmin
    // role, then everything runs pinned to the caller's own company.
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) return json({ error: "Missing JWT" }, 401);
    const bearer = authHeader.replace("Bearer ", "");

    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: claimsData, error: claimsErr } = await anonClient.auth.getClaims(bearer);
    if (claimsErr || !claimsData?.claims?.sub) return json({ error: "Invalid JWT" }, 401);
    const callerId = claimsData.claims.sub as string;

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const { data: roleRows } = await admin
      .from("user_roles")
      .select("role")
      .eq("user_id", callerId);
    const roles = (roleRows ?? []).map((r: { role: string }) => r.role);
    const allowed = roles.includes("admin") || roles.includes("manager") || roles.includes("superadmin");
    if (!allowed) return json({ error: "Admin only" }, 403);

    // Resolve the caller's company — every tool call is pinned to it.
    const { data: profile } = await admin
      .from("profiles")
      .select("company_id")
      .eq("user_id", callerId)
      .maybeSingle();
    const companyId = (profile?.company_id as string | null) ?? null;
    if (!companyId) {
      return json({ error: "Your account has no company profile — the assistant needs one." }, 403);
    }
    const { data: company } = await admin
      .from("companies")
      .select("name, features")
      .eq("id", companyId)
      .maybeSingle();

    // Feature gate — superadmin enables "ai_chatbot" per company from the
    // Companies page. The FAB is hidden client-side too, but this is the
    // enforcement that counts.
    const features = (company?.features as string[] | null) ?? [];
    if (!features.includes("ai_chatbot")) {
      return json({ error: "AI chatbot is not enabled for your company." }, 403);
    }

    const apiKey = Deno.env.get("GEMINI_API_KEY");
    if (!apiKey) {
      return json(
        { error: "AI is not configured. Set the GEMINI_API_KEY secret and redeploy." },
        503,
      );
    }

    const body = await req.json();
    const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
    const history = rawMessages
      .filter((m: { role?: string; text?: string }) =>
        (m?.role === "user" || m?.role === "assistant") && typeof m?.text === "string" && m.text.trim(),
      )
      .slice(-HISTORY_MAX_TURNS);
    if (!history.length || history[history.length - 1].role !== "user") {
      return json({ error: "messages must end with a user turn" }, 400);
    }

    const contents: GeminiContent[] = history.map((m: { role: string; text: string }) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.text }],
    }));

    // Per-request page set + tool declarations: AI-usage surface only exists
    // for companies with the feature (same gate as the sidebar/search).
    const aiUsageEnabled = features.includes("ai_usage");
    const pages = aiUsageEnabled ? { ...PAGES, ...AI_USAGE_PAGE } : PAGES;
    const declarations = buildFunctionDeclarations(pages, aiUsageEnabled);

    const systemText = buildSystemPrompt(company?.name ?? "your company", pages, aiUsageEnabled);
    const out: ToolOutputs = { navigations: [] };

    // Function-calling loop: model asks for tools until it produces plain text.
    let reply = "";
    for (let i = 0; i < MAX_MODEL_CALLS; i++) {
      const modelContent = await callGemini(apiKey, systemText, contents, declarations);
      const calls = modelContent.parts.filter((p) => p.functionCall);

      if (!calls.length) {
        reply = modelContent.parts.map((p) => p.text ?? "").join("").trim();
        break;
      }

      contents.push(modelContent);
      const responseParts: GeminiPart[] = [];
      for (const part of calls) {
        const fc = part.functionCall!;
        let result: unknown;
        try {
          result = await runTool(admin, companyId, callerId, pages, fc.name, fc.args ?? {}, out);
        } catch (err) {
          console.error(`tool ${fc.name} failed`, err);
          result = { error: `Query failed: ${(err as Error).message}` };
        }
        responseParts.push({
          functionResponse: {
            name: fc.name,
            // Gemini requires an OBJECT response — wrap arrays/scalars.
            response: Array.isArray(result) || typeof result !== "object" || result === null
              ? { result }
              : (result as Record<string, unknown>),
          },
        });
      }
      contents.push({ role: "user", parts: responseParts });
    }

    if (!reply) {
      reply =
        "I gathered the data but ran out of steps before writing an answer — try asking a more specific question.";
    }

    return json({
      success: true,
      reply,
      navigations: out.navigations,
      report_export: out.reportExport ?? null,
      report_form: out.reportForm ?? null,
    });
  } catch (err) {
    console.error("ai-assistant error", err);
    return json({ error: (err as Error).message ?? "Internal error" }, 500);
  }
});
