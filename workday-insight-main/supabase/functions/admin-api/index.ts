// Admin-tier API. JWT-authenticated, scoped to the caller's company.
//
// Unlike superadmin-api (cross-tenant, password-gated), this Edge Function
// serves regular company admins and managers for company-scoped operations.
// Superadmins are also accepted and can act across tenants.
//
// Superadmin-only actions (log diagnostics):
//   request_log_upload      — queue an upload_logs command for an employee
//   get_log_download_url    — pre-sign a GET URL for a completed log
//
// Admin-only actions (agent_commands — force update + shared status/cancel,
// also used to poll/cancel the log-diagnostics commands above):
//   request_force_update    — queue a force_update command for a stuck/outdated agent
//   get_command_status      — poll a command's current status
//   list_recent_commands    — list recent commands for an employee (history)
//   cancel_command          — cancel a pending/running command
//
// Admin + Manager actions (leave management):
//   get_leave_requests      — list all company leave requests (filterable)
//   approve_leave           — approve a pending request, deduct balance
//   reject_leave            — reject a pending request (reviewer_note required)
//   get_leave_types         — list company leave types
//   create_leave_type       — add a new leave type
//   update_leave_type       — edit an existing leave type
//   get_employee_leave_balance   — admin views any employee's balance
//   update_leave_balance    — admin sets annual allocation for an employee
//
// Admin + Manager actions (attendance regularization requests):
//   get_regularization_requests  — list company regularization requests
//   approve_regularization  — approve + apply the proposed correction
//   reject_regularization   — reject a pending request (reviewer_note required)
//
// Admin-only actions:
//   update_employee_email   — sync an email change to auth.users (not just profiles)
//
// Admin-only actions (live screen view — see LIVE_SCREEN_VIEW_PLAN.md):
//   start_live_view         — request a live-view session for an online employee
//   stop_live_view          — end an active/requested session early
//   get_live_view_frame_url — sign a short-TTL GET url for the employee's current live frame
//
// Security model:
//   * Caller must present a valid Supabase user JWT in Authorization.
//   * Caller must have role 'admin' or 'superadmin' in user_roles.
//   * For admin (non-superadmin) callers, the target employee must be in
//     the same company as the caller. Superadmins can cross tenants.
//   * The agent never sees R2 credentials. We pre-sign one-shot URLs
//     (PUT for upload, GET for download) with short TTLs.

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// Download URLs are short-lived — admin clicks Download, browser fetches
// within seconds. 1 hour is generous and matches the upload TTL so the
// expiry model is consistent across the feature.
const DOWNLOAD_TTL_SECONDS = 3600;

// Hard cap on how many recent commands the history view returns. Keeps
// payloads bounded — the UI shows last few anyway.
const HISTORY_MAX = 50;


// ─── Auth helpers ────────────────────────────────────────────────────────────

/** Resolve the caller's user_id from the JWT in Authorization. */
async function getCallerUserId(
  authHeader: string,
  anonUrl: string,
  anonKey: string,
): Promise<string | null> {
  const bearer = authHeader.replace("Bearer ", "");
  const anon = createClient(anonUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data, error } = await anon.auth.getClaims(bearer);
  if (error || !data?.claims?.sub) return null;
  return data.claims.sub as string;
}

interface CallerContext {
  callerId: string;
  companyId: string | null;  // null only for superadmins without a profile
  isSuperadmin: boolean;
  isAdmin: boolean;
  isManager: boolean;
  isHR: boolean;
}

/** Look up the caller's role + company. Returns null if not an admin. */
async function loadCallerContext(
  admin: SupabaseClient,
  callerId: string,
): Promise<CallerContext | null> {
  const { data: roles } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", callerId);

  const roleNames = (roles ?? []).map((r: any) => r.role);
  const isAdmin = roleNames.includes("admin");
  const isSuperadmin = roleNames.includes("superadmin");
  const isManager = roleNames.includes("manager");
  const isHR = roleNames.includes("hr");
  if (!isAdmin && !isSuperadmin && !isManager && !isHR) return null;

  const { data: profile } = await admin
    .from("profiles")
    .select("company_id")
    .eq("user_id", callerId)
    .maybeSingle();

  return {
    callerId,
    companyId: (profile?.company_id as string | null) ?? null,
    isSuperadmin,
    isAdmin,
    isManager,
    isHR,
  };
}

/** Verify caller can act on target. Returns the target's company_id on success. */
async function authorizeTarget(
  admin: SupabaseClient,
  caller: CallerContext,
  targetUserId: string,
): Promise<{ ok: true; companyId: string } | { ok: false; status: number; error: string }> {
  const { data: target } = await admin
    .from("profiles")
    .select("company_id")
    .eq("user_id", targetUserId)
    .maybeSingle();

  if (!target?.company_id) {
    return { ok: false, status: 404, error: "Target employee not found" };
  }

  // Superadmins skip the same-company check.
  if (!caller.isSuperadmin && target.company_id !== caller.companyId) {
    return { ok: false, status: 403, error: "Cross-tenant access denied" };
  }

  return { ok: true, companyId: target.company_id as string };
}


// ─── R2 helpers ──────────────────────────────────────────────────────────────

function makeR2Client(): { aws: AwsClient; endpoint: string; bucket: string } | null {
  const accessKey = Deno.env.get("R2_ACCESS_KEY_ID");
  const secret = Deno.env.get("R2_SECRET_ACCESS_KEY");
  const endpoint = Deno.env.get("R2_ENDPOINT");
  const bucket = Deno.env.get("R2_BUCKET");
  if (!accessKey || !secret || !endpoint || !bucket) return null;
  return {
    aws: new AwsClient({
      accessKeyId: accessKey,
      secretAccessKey: secret,
      service: "s3",
      region: "auto",
    }),
    endpoint,
    bucket,
  };
}

/** Pre-sign a one-shot R2 URL. Same shape as presign-screenshot. */
async function signR2Url(
  r2: { aws: AwsClient; endpoint: string; bucket: string },
  method: "PUT" | "GET",
  key: string,
  ttlSeconds: number,
): Promise<string> {
  const url = `${r2.endpoint}/${r2.bucket}/${key}?X-Amz-Expires=${ttlSeconds}`;
  const signed = await r2.aws.sign(
    new Request(url, { method }),
    { aws: { signQuery: true } },
  );
  return signed.url;
}


// ─── CTC helpers ─────────────────────────────────────────────────────────────
// Mirrors src/hooks/usePayroll.ts (computeCtc). Salary breakdowns are resolved
// HERE, not trusted from the client, so a tampered request can't inflate basic
// (which PF will key off) or produce a breakdown that doesn't sum to gross.

type CtcCalc = "percent_of_gross" | "percent_of_basic" | "flat" | "remainder";

interface CtcComponent {
  id: string;
  name: string;
  calc: CtcCalc;
  value?: number;
}

interface ComputedCtcLine extends CtcComponent {
  amount: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Resolve a component list against a gross package. `percent_of_basic` lines
 * key off the component with id `basic`; the single `remainder` line absorbs
 * what's left, so the breakdown always sums exactly to gross. */
function computeCtc(gross: number, components: CtcComponent[]) {
  const g = Math.max(0, Number(gross) || 0);

  const amountOf = (c: CtcComponent, basic: number): number => {
    const v = Number(c.value) || 0;
    if (c.calc === "percent_of_gross") return round2((g * v) / 100);
    if (c.calc === "percent_of_basic") return round2((basic * v) / 100);
    if (c.calc === "flat") return round2(v);
    return 0; // remainder — filled in below
  };

  const basicComp = components.find((c) => c.id === "basic");
  const basicAmount = basicComp ? amountOf(basicComp, 0) : 0;

  const lines: ComputedCtcLine[] = components.map((c) => ({
    ...c,
    amount: amountOf(c, basicAmount),
  }));

  const fixedTotal = round2(
    lines.filter((l) => l.calc !== "remainder").reduce((s, l) => s + l.amount, 0),
  );
  const leftover = round2(g - fixedTotal);

  for (const line of lines) {
    if (line.calc === "remainder") line.amount = Math.max(0, leftover);
  }

  return {
    lines,
    total: round2(lines.reduce((s, l) => s + l.amount, 0)),
    /** > 0 when the fixed components exceed the gross package. */
    overrun: leftover < 0 ? round2(-leftover) : 0,
  };
}


// ─── Main handler ────────────────────────────────────────────────────────────

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return json({ error: "Missing JWT" }, 401);
    }

    const anonUrl = Deno.env.get("SUPABASE_URL")!;
    const callerId = await getCallerUserId(
      authHeader,
      anonUrl,
      Deno.env.get("SUPABASE_ANON_KEY")!,
    );
    if (!callerId) return json({ error: "Invalid JWT" }, 401);

    const admin = createClient(
      anonUrl,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const caller = await loadCallerContext(admin, callerId);
    if (!caller) return json({ error: "Unauthorized" }, 403);

    const body = await req.json();
    const { action, data: payload } = body ?? {};
    if (!action) return json({ error: "Missing action" }, 400);

    // Superadmin-only gate: agent log diagnostics are platform-level access only.
    const SUPERADMIN_ONLY_ACTIONS = new Set([
      "request_log_upload", "get_log_download_url",
    ]);
    if (SUPERADMIN_ONLY_ACTIONS.has(action) && !caller.isSuperadmin) {
      return json({ error: "Superadmin only" }, 403);
    }

    // Forcing an agent update remote-restarts an employee's machine agent —
    // same trust boundary as live view, admin-only (not manager/HR). The
    // status/cancel actions are generic agent_commands helpers also used
    // by the log-diagnostics actions above; opening them here just adds
    // read/cancel visibility for admins into commands scoped to their own
    // company (authorizeTarget still enforces that), it doesn't let them
    // create upload_logs commands (request_log_upload stays superadmin-only).
    const FORCE_UPDATE_ACTIONS = new Set([
      "request_force_update", "get_command_status",
      "list_recent_commands", "cancel_command",
    ]);
    if (FORCE_UPDATE_ACTIONS.has(action) && !caller.isAdmin && !caller.isSuperadmin) {
      return json({ error: "Admin access required" }, 403);
    }

    // Leave management actions are accessible to admin, superadmin, manager, or hr roles.
    const ADMIN_OR_MANAGER_ACTIONS = new Set([
      "get_leave_requests", "approve_leave", "reject_leave",
      "get_leave_types", "create_leave_type", "update_leave_type", "delete_leave_type",
      "get_employee_leave_balance", "update_leave_balance",
      "get_regularization_requests", "approve_regularization", "reject_regularization",
    ]);
    if (ADMIN_OR_MANAGER_ACTIONS.has(action) && !caller.isAdmin && !caller.isSuperadmin && !caller.isManager && !caller.isHR) {
      return json({ error: "Admin, HR, or manager access required" }, 403);
    }

    // Payroll touches salary data — admin/hr only, deliberately tighter than
    // the leave set above (no manager access).
    const PAYROLL_ACTIONS = new Set([
      "get_employee_compensation", "set_employee_compensation",
      "generate_payroll_preview", "get_payroll_register",
      "add_payroll_adjustment", "remove_payroll_adjustment",
      "finalize_payroll", "reopen_payroll_period",
    ]);
    if (PAYROLL_ACTIONS.has(action) && !caller.isAdmin && !caller.isSuperadmin && !caller.isHR) {
      return json({ error: "Admin or HR access required" }, 403);
    }

    // Live screen view is admin-only — same boundary as screenshots today
    // (HR's live monitor explicitly excludes screenshots; this stays inside
    // that existing line rather than opening a new one).
    const LIVE_VIEW_ACTIONS = new Set([
      "start_live_view", "stop_live_view", "get_live_view_frame_url",
    ]);
    if (LIVE_VIEW_ACTIONS.has(action) && !caller.isAdmin && !caller.isSuperadmin) {
      return json({ error: "Admin access required" }, 403);
    }


    // ─── REQUEST_LOG_UPLOAD ────────────────────────────────────────────
    if (action === "request_log_upload") {
      const { target_user_id, tail_mb, start_date, end_date, file } = payload ?? {};
      if (!target_user_id) return json({ error: "target_user_id required" }, 400);

      // Which log to pull. Whitelisted — this selects a filename on the
      // employee's device, so it must never pass through as a free string.
      // "agent" is the main agent log; live_view / app_usage / ai_usage are
      // the standalone processes' own logs (understood by agents ≥ 1.2.0,
      // ai_usage ≥ 1.2.2; older agents ignore the param and upload agent.log
      // — the panel detects that via the `file` the agent echoes back).
      const LOG_FILE_KEYS = new Set(["agent", "live_view", "app_usage", "ai_usage"]);
      const logFile = typeof file === "string" && file ? file : "agent";
      if (!LOG_FILE_KEYS.has(logFile)) {
        return json({ error: "file must be one of: agent, live_view, app_usage, ai_usage" }, 400);
      }

      const auth = await authorizeTarget(admin, caller, target_user_id);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      // Server-set upload_key. Layout mirrors screenshots:
      //   {company_id}/agent_logs/{user_id}/{ISO}_{id}_{file}.log.gz
      // The 'agent_logs/' segment lets the R2 lifecycle rule prefix-match
      // independent of the company_id (which varies per tenant).
      const cmdId = crypto.randomUUID();
      const iso = new Date().toISOString().replace(/[:.]/g, "-");
      const uploadKey = `${auth.companyId}/agent_logs/${target_user_id}/${iso}_${cmdId.slice(0, 8)}_${logFile}.log.gz`;

      // Two selection modes. Date-range when valid dates are supplied,
      // otherwise the legacy tail-by-size. The agent reads the device's
      // local-time date prefix on each log line, capped at the most recent
      // 100 MB so a wide range can't blow R2 egress on a multi-GB log.
      const sd = validLogDate(start_date);
      const ed = validLogDate(end_date);
      let params: Record<string, unknown>;
      if (sd || ed) {
        if (!sd || !ed) {
          return json({ error: "start_date and end_date must both be valid YYYY-MM-DD dates" }, 400);
        }
        const [from, to] = sd <= ed ? [sd, ed] : [ed, sd];
        params = { mode: "date_range", start_date: from, end_date: to, max_mb: 100, file: logFile };
      } else {
        // Clamp tail_mb defensively — UI should already do this, but a
        // hostile payload shouldn't be able to ask the agent to read its
        // entire 5 GB log file.
        params = { tail_mb: clampTailMb(tail_mb), file: logFile };
      }

      const { data: inserted, error } = await admin
        .from("agent_commands")
        .insert({
          id: cmdId,
          company_id: auth.companyId,
          user_id: target_user_id,
          command: "upload_logs",
          params,
          upload_key: uploadKey,
          requested_by: caller.callerId,
          status: "pending",
        })
        .select("id, status, created_at, expires_at")
        .single();
      if (error) throw error;

      return json({ success: true, data: inserted });
    }


    // ─── REQUEST_FORCE_UPDATE ───────────────────────────────────────────
    // Queues a force_update command for one employee's agent — the manual
    // trigger for devices stuck on an old version after a failed/suppressed
    // auto-update (see agent/APPLICATION_CONTROL_UPDATE_FAILURES.md and
    // agent/CLAUDE.md's 1-strike suppression). If the agent process is
    // actually running, it picks this up on its next get_config poll
    // (~1 min) and updates silently in the background — no popup, no
    // employee action. If the device is fully offline (process not
    // running), there's no live agent to receive it; the command just
    // sits 'pending' until it expires in 24h — that case still needs a
    // manual reinstall via TimeTrackSetup.exe on the machine itself.
    if (action === "request_force_update") {
      const { target_user_id } = payload ?? {};
      if (!target_user_id) return json({ error: "target_user_id required" }, 400);

      const auth = await authorizeTarget(admin, caller, target_user_id);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      // Force-update only ever steers a device toward the company's OWN
      // min_supported_agent_version (companies.min_supported_agent_version,
      // set via Settings -> Agent Updates -> Apply stable + Save) — never
      // the platform's bare "latest". If the admin hasn't applied one yet,
      // there's nothing approved to force this device onto; refuse rather
      // than queue a command that would just no-op a minute later on the
      // agent side (agent/core/version_check.py::is_force_update_required
      // returns False when min_supported is unset).
      const { data: company } = await admin
        .from("companies")
        .select("min_supported_agent_version")
        .eq("id", auth.companyId)
        .maybeSingle();
      const minSupported = (company?.min_supported_agent_version as string | null)?.trim() || null;
      if (!minSupported) {
        return json({
          error: "Your company hasn't applied a minimum supported agent version yet. "
            + "Set one under Settings -> Agent Updates (Apply stable + Save) before forcing an update.",
        }, 400);
      }

      // If this employee's last-known version already matches what's
      // applied, forcing an update would be a no-op — tell the admin now
      // instead of making them wait ~1 min for the agent to report the
      // same thing back.
      const { data: heartbeat } = await admin
        .from("agent_heartbeats")
        .select("agent_version")
        .eq("user_id", target_user_id)
        .maybeSingle();
      if (heartbeat?.agent_version && heartbeat.agent_version.trim() === minSupported) {
        return json({
          success: true,
          data: null,
          note: `Already on the applied version (v${minSupported}) — nothing to force.`,
        });
      }

      // Don't pile up duplicate commands if one's already in flight for
      // this employee (double-click, or a prior one the agent hasn't
      // picked up yet) — hand back the existing row instead.
      const { data: existing } = await admin
        .from("agent_commands")
        .select("id, status, created_at, expires_at")
        .eq("user_id", target_user_id)
        .eq("command", "force_update")
        .in("status", ["pending", "running"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (existing) {
        return json({
          success: true,
          data: existing,
          note: "An update is already queued/in progress for this device.",
        });
      }

      const { data: inserted, error } = await admin
        .from("agent_commands")
        .insert({
          company_id: auth.companyId,
          user_id: target_user_id,
          command: "force_update",
          params: {},
          requested_by: caller.callerId,
          status: "pending",
        })
        .select("id, status, created_at, expires_at")
        .single();
      if (error) throw error;

      return json({ success: true, data: inserted });
    }


    // ─── GET_COMMAND_STATUS ─────────────────────────────────────────────
    if (action === "get_command_status") {
      const { command_id } = payload ?? {};
      if (!command_id) return json({ error: "command_id required" }, 400);

      const { data: row, error } = await admin
        .from("agent_commands")
        .select(
          "id, company_id, user_id, command, params, status, result, error, " +
          "requested_by, created_at, picked_up_at, completed_at, expires_at",
        )
        .eq("id", command_id)
        .maybeSingle();
      if (error) throw error;
      if (!row) return json({ error: "Command not found" }, 404);

      // Cross-tenant safety: admins can only read commands in their own
      // company. Superadmins skip this check.
      if (!caller.isSuperadmin && row.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }

      return json({ success: true, data: row });
    }


    // ─── LIST_RECENT_COMMANDS ───────────────────────────────────────────
    if (action === "list_recent_commands") {
      const { target_user_id, limit } = payload ?? {};
      if (!target_user_id) return json({ error: "target_user_id required" }, 400);

      const auth = await authorizeTarget(admin, caller, target_user_id);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      const cap = Math.min(Math.max(1, Number(limit) || 5), HISTORY_MAX);
      const { data: rows, error } = await admin
        .from("agent_commands")
        .select(
          "id, command, params, status, result, error, created_at, picked_up_at, completed_at",
        )
        .eq("user_id", target_user_id)
        .order("created_at", { ascending: false })
        .limit(cap);
      if (error) throw error;

      return json({ success: true, data: rows ?? [] });
    }


    // ─── GET_LOG_DOWNLOAD_URL ───────────────────────────────────────────
    if (action === "get_log_download_url") {
      const { command_id } = payload ?? {};
      if (!command_id) return json({ error: "command_id required" }, 400);

      const { data: row, error } = await admin
        .from("agent_commands")
        .select("id, company_id, status, upload_key, result")
        .eq("id", command_id)
        .maybeSingle();
      if (error) throw error;
      if (!row) return json({ error: "Command not found" }, 404);

      if (!caller.isSuperadmin && row.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }
      if (row.status !== "done" || !row.upload_key) {
        return json({ error: "Log not ready yet" }, 409);
      }

      const r2 = makeR2Client();
      if (!r2) return json({ error: "R2 not configured" }, 500);

      const downloadUrl = await signR2Url(r2, "GET", row.upload_key, DOWNLOAD_TTL_SECONDS);
      const expiresAt = new Date(Date.now() + DOWNLOAD_TTL_SECONDS * 1000).toISOString();

      return json({
        success: true,
        data: {
          download_url: downloadUrl,
          expires_at: expiresAt,
          size_bytes: (row.result as any)?.size_bytes ?? null,
        },
      });
    }


    // ─── CANCEL_COMMAND ─────────────────────────────────────────────────
    // Flip a pending/running command to 'cancelled'. The agent's
    // complete_command path only matches status='running', so if the
    // agent later finishes the work it becomes a no-op — admin's
    // cancel decision sticks. Rows already in terminal states reject
    // with 409 so callers don't accidentally "uncancel" history.
    if (action === "cancel_command") {
      const { command_id } = payload ?? {};
      if (!command_id) return json({ error: "command_id required" }, 400);

      const { data: row } = await admin
        .from("agent_commands")
        .select("id, company_id, status")
        .eq("id", command_id)
        .maybeSingle();
      if (!row) return json({ error: "Command not found" }, 404);

      if (!caller.isSuperadmin && row.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }
      if (row.status !== "pending" && row.status !== "running") {
        return json({ error: `Cannot cancel from ${row.status} state` }, 409);
      }

      const { data: updated } = await admin
        .from("agent_commands")
        .update({
          status: "cancelled",
          completed_at: new Date().toISOString(),
          error: "Cancelled by admin",
        })
        .eq("id", command_id)
        .in("status", ["pending", "running"])
        .select("id, status, completed_at")
        .maybeSingle();

      return json({ success: true, data: updated });
    }


    // ─── GET_LEAVE_REQUESTS ────────────────────────────────────────────────
    if (action === "get_leave_requests") {
      const { status, user_id, leave_type_id, start_date, end_date, limit: lim } = payload ?? {};
      const companyId = caller.companyId!;

      let query = admin
        .from("leave_requests")
        .select(`
          id, user_id, start_date, end_date, total_days, is_half_day, half_day_period, reason, status,
          reviewed_at, reviewer_note, created_at,
          leave_types ( id, name, color )
        `)
        .eq("company_id", companyId)
        .order("created_at", { ascending: false })
        .limit(Math.min(Number(lim) || 100, 500));

      if (status)        query = query.eq("status", status);
      if (user_id)       query = query.eq("user_id", user_id);
      if (leave_type_id) query = query.eq("leave_type_id", leave_type_id);
      if (start_date)    query = query.gte("start_date", start_date);
      if (end_date)      query = query.lte("end_date", end_date);

      const { data, error } = await query;
      if (error) throw error;
      const rows = data ?? [];

      // Resolve employee profiles manually — leave_requests.user_id references
      // auth.users, NOT profiles, so PostgREST can't embed profiles directly
      // (the embed hint silently fails the whole query → empty list for admin/HR).
      const userIds = [...new Set(rows.map((r: any) => r.user_id))];
      let profById: Record<string, any> = {};
      if (userIds.length) {
        const { data: profs } = await admin
          .from("profiles")
          .select("user_id, full_name, email, department_id, departments ( name )")
          .in("user_id", userIds);
        profById = Object.fromEntries((profs ?? []).map((p: any) => [p.user_id, p]));
      }

      const enriched = rows.map((r: any) => {
        const p = profById[r.user_id];
        return {
          ...r,
          profiles: p
            ? { full_name: p.full_name, email: p.email, department_id: p.department_id, departments: p.departments ?? null }
            : null,
        };
      });

      return json({ success: true, data: enriched });
    }


    // ─── APPROVE_LEAVE ─────────────────────────────────────────────────────
    if (action === "approve_leave") {
      const { leave_request_id, reviewer_note } = payload ?? {};
      if (!leave_request_id) return json({ error: "leave_request_id required" }, 400);

      const { data: req_row } = await admin
        .from("leave_requests")
        .select("id, user_id, company_id, leave_type_id, total_days, status, start_date, end_date")
        .eq("id", leave_request_id)
        .maybeSingle();

      if (!req_row) return json({ error: "Leave request not found" }, 404);
      if (!caller.isSuperadmin && req_row.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }
      if (req_row.status !== "pending") {
        return json({ error: `Cannot approve from '${req_row.status}' state` }, 409);
      }

      // Update request status
      const { data: updated, error: updErr } = await admin
        .from("leave_requests")
        .update({
          status: "approved",
          reviewed_by: caller.callerId,
          reviewed_at: new Date().toISOString(),
          reviewer_note: reviewer_note ?? null,
        })
        .eq("id", leave_request_id)
        .select("id, status, reviewed_at")
        .single();

      if (updErr) throw updErr;

      // Deduct from leave_balances
      const year = new Date(req_row.start_date).getFullYear();
      await admin.rpc("increment_leave_used", {
        p_user_id: req_row.user_id,
        p_leave_type_id: req_row.leave_type_id,
        p_year: year,
        p_days: req_row.total_days,
      });

      // Notify employee
      await admin.from("notifications").insert({
        user_id: req_row.user_id,
        company_id: req_row.company_id,
        title: "Leave Approved",
        message: `Your leave request (${req_row.start_date} – ${req_row.end_date}) has been approved.`,
        type: "leave_approved",
      });

      return json({ success: true, data: updated });
    }


    // ─── REJECT_LEAVE ──────────────────────────────────────────────────────
    if (action === "reject_leave") {
      const { leave_request_id, reviewer_note } = payload ?? {};
      if (!leave_request_id) return json({ error: "leave_request_id required" }, 400);
      if (!reviewer_note?.trim()) return json({ error: "reviewer_note is required when rejecting" }, 400);

      const { data: req_row } = await admin
        .from("leave_requests")
        .select("id, user_id, company_id, status, start_date, end_date")
        .eq("id", leave_request_id)
        .maybeSingle();

      if (!req_row) return json({ error: "Leave request not found" }, 404);
      if (!caller.isSuperadmin && req_row.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }
      if (req_row.status !== "pending") {
        return json({ error: `Cannot reject from '${req_row.status}' state` }, 409);
      }

      const { data: updated, error: updErr } = await admin
        .from("leave_requests")
        .update({
          status: "rejected",
          reviewed_by: caller.callerId,
          reviewed_at: new Date().toISOString(),
          reviewer_note: reviewer_note.trim(),
        })
        .eq("id", leave_request_id)
        .select("id, status, reviewed_at")
        .single();

      if (updErr) throw updErr;

      // Notify employee
      await admin.from("notifications").insert({
        user_id: req_row.user_id,
        company_id: req_row.company_id,
        title: "Leave Request Rejected",
        message: `Your leave request (${req_row.start_date} – ${req_row.end_date}) was not approved. Reason: ${reviewer_note.trim()}`,
        type: "leave_rejected",
      });

      return json({ success: true, data: updated });
    }


    // ─── GET_REGULARIZATION_REQUESTS ───────────────────────────────────────
    if (action === "get_regularization_requests") {
      const { status, user_id } = payload ?? {};
      const companyId = caller.companyId!;

      let query = admin
        .from("regularization_requests")
        .select(`
          id, user_id, attendance_id, shift_date, status,
          requested_punch_in, requested_punch_out, requested_break_minutes,
          reason_category, reason_note, reviewer_note, reviewed_at, created_at
        `)
        .eq("company_id", companyId)
        .order("created_at", { ascending: false })
        .limit(200);

      if (status)  query = query.eq("status", status);
      if (user_id) query = query.eq("user_id", user_id);

      const { data, error } = await query;
      if (error) throw error;
      const rows = data ?? [];

      // Resolve employee profiles (user_id → auth.users, so we look up profiles
      // directly rather than relying on a PostgREST embed).
      const userIds = [...new Set(rows.map((r: any) => r.user_id))];
      let profById: Record<string, any> = {};
      if (userIds.length) {
        const { data: profs } = await admin
          .from("profiles")
          .select("user_id, full_name, email, departments ( name )")
          .in("user_id", userIds);
        profById = Object.fromEntries((profs ?? []).map((p: any) => [p.user_id, p]));
      }

      // Attach the record's current punch in/out so the UI can show a
      // before → after diff. The record may have changed since the request.
      const attIds = [...new Set(rows.map((r: any) => r.attendance_id).filter(Boolean))];
      let currentById: Record<string, any> = {};
      if (attIds.length) {
        const { data: recs } = await admin
          .from("attendance_records")
          .select("id, punch_in, punch_out, total_break_minutes")
          .in("id", attIds);
        currentById = Object.fromEntries((recs ?? []).map((r: any) => [r.id, r]));
      }

      const enriched = rows.map((r: any) => {
        const p = profById[r.user_id];
        return {
          ...r,
          profiles: p
            ? { full_name: p.full_name, email: p.email, departments: p.departments ?? null }
            : null,
          current: currentById[r.attendance_id] ?? null,
        };
      });

      return json({ success: true, data: enriched });
    }


    // ─── APPROVE_REGULARIZATION ────────────────────────────────────────────
    if (action === "approve_regularization") {
      const { regularization_request_id, reviewer_note } = payload ?? {};
      if (!regularization_request_id) return json({ error: "regularization_request_id required" }, 400);

      const { data: reqRow } = await admin
        .from("regularization_requests")
        .select("id, user_id, company_id, status, shift_date")
        .eq("id", regularization_request_id)
        .maybeSingle();

      if (!reqRow) return json({ error: "Request not found" }, 404);
      if (!caller.isSuperadmin && reqRow.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }
      if (reqRow.status !== "pending") {
        return json({ error: `Cannot approve from '${reqRow.status}' state` }, 409);
      }

      // Atomic: applies the correction + flips the request to approved.
      const { error: rpcErr } = await admin.rpc("review_regularization_request", {
        _request_id: regularization_request_id,
        _approve: true,
        _reviewer: caller.callerId,
        _reviewer_note: reviewer_note ?? null,
      });
      if (rpcErr) throw rpcErr;

      await admin.from("notifications").insert({
        user_id: reqRow.user_id,
        company_id: reqRow.company_id,
        title: "Regularization Approved",
        message: `Your attendance correction request for ${reqRow.shift_date} was approved.`,
        type: "regularization_approved",
      });

      return json({ success: true });
    }


    // ─── REJECT_REGULARIZATION ─────────────────────────────────────────────
    if (action === "reject_regularization") {
      const { regularization_request_id, reviewer_note } = payload ?? {};
      if (!regularization_request_id) return json({ error: "regularization_request_id required" }, 400);
      if (!reviewer_note?.trim()) return json({ error: "reviewer_note is required when rejecting" }, 400);

      const { data: reqRow } = await admin
        .from("regularization_requests")
        .select("id, user_id, company_id, status, shift_date")
        .eq("id", regularization_request_id)
        .maybeSingle();

      if (!reqRow) return json({ error: "Request not found" }, 404);
      if (!caller.isSuperadmin && reqRow.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }
      if (reqRow.status !== "pending") {
        return json({ error: `Cannot reject from '${reqRow.status}' state` }, 409);
      }

      const { error: rpcErr } = await admin.rpc("review_regularization_request", {
        _request_id: regularization_request_id,
        _approve: false,
        _reviewer: caller.callerId,
        _reviewer_note: reviewer_note.trim(),
      });
      if (rpcErr) throw rpcErr;

      await admin.from("notifications").insert({
        user_id: reqRow.user_id,
        company_id: reqRow.company_id,
        title: "Regularization Rejected",
        message: `Your attendance correction request for ${reqRow.shift_date} was not approved. Reason: ${reviewer_note.trim()}`,
        type: "regularization_rejected",
      });

      return json({ success: true });
    }


    // ─── GET_LEAVE_TYPES ───────────────────────────────────────────────────
    if (action === "get_leave_types") {
      const { include_inactive } = payload ?? {};
      const companyId = caller.companyId!;

      let query = admin
        .from("leave_types")
        .select("id, name, total_days_per_year, carry_forward, max_carry_forward_days, color, is_active, is_paid, created_at")
        .eq("company_id", companyId)
        .order("name");

      if (!include_inactive) query = query.eq("is_active", true);

      const { data, error } = await query;
      if (error) throw error;
      return json({ success: true, data: data ?? [] });
    }


    // ─── CREATE_LEAVE_TYPE ─────────────────────────────────────────────────
    if (action === "create_leave_type") {
      if (!caller.isAdmin && !caller.isSuperadmin) {
        return json({ error: "Only admins can create leave types" }, 403);
      }
      const { name, total_days_per_year, carry_forward, max_carry_forward_days, color, is_paid } = payload ?? {};
      if (!name?.trim()) return json({ error: "name required" }, 400);
      if (!total_days_per_year || total_days_per_year < 1) {
        return json({ error: "total_days_per_year must be ≥ 1" }, 400);
      }

      const { data, error } = await admin
        .from("leave_types")
        .insert({
          company_id: caller.companyId!,
          name: name.trim(),
          total_days_per_year,
          carry_forward: carry_forward ?? false,
          max_carry_forward_days: max_carry_forward_days ?? 0,
          color: color ?? "#3B82F6",
          is_active: true,
          // Paid by default — unpaid (LOP) types are the explicit choice.
          is_paid: is_paid ?? true,
        })
        .select("id, name, total_days_per_year, carry_forward, color, is_active, is_paid")
        .single();

      if (error) throw error;
      return json({ success: true, data });
    }


    // ─── UPDATE_LEAVE_TYPE ─────────────────────────────────────────────────
    if (action === "update_leave_type") {
      if (!caller.isAdmin && !caller.isSuperadmin) {
        return json({ error: "Only admins can update leave types" }, 403);
      }
      const { leave_type_id, name, total_days_per_year, carry_forward, max_carry_forward_days, color, is_active, is_paid } = payload ?? {};
      if (!leave_type_id) return json({ error: "leave_type_id required" }, 400);

      const updates: Record<string, unknown> = {};
      if (name !== undefined)                  updates.name = name.trim();
      if (total_days_per_year !== undefined)   updates.total_days_per_year = total_days_per_year;
      if (carry_forward !== undefined)         updates.carry_forward = carry_forward;
      if (max_carry_forward_days !== undefined) updates.max_carry_forward_days = max_carry_forward_days;
      if (color !== undefined)                 updates.color = color;
      if (is_active !== undefined)             updates.is_active = is_active;
      if (is_paid !== undefined)               updates.is_paid = is_paid;

      const { data, error } = await admin
        .from("leave_types")
        .update(updates)
        .eq("id", leave_type_id)
        .eq("company_id", caller.companyId!)
        .select("id, name, total_days_per_year, carry_forward, color, is_active, is_paid")
        .single();

      if (error) throw error;
      return json({ success: true, data });
    }


    // ─── DELETE_LEAVE_TYPE ─────────────────────────────────────────────────
    if (action === "delete_leave_type") {
      if (!caller.isAdmin && !caller.isSuperadmin) {
        return json({ error: "Only admins can delete leave types" }, 403);
      }
      const { leave_type_id } = payload ?? {};
      if (!leave_type_id) return json({ error: "leave_type_id required" }, 400);

      const { data: lt } = await admin
        .from("leave_types")
        .select("id, company_id, name")
        .eq("id", leave_type_id)
        .maybeSingle();
      if (!lt) return json({ error: "Leave type not found" }, 404);
      if (!caller.isSuperadmin && lt.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }

      // Historical leave requests must be preserved — if any reference this type,
      // refuse the delete and steer the admin to deactivate it instead.
      const { count } = await admin
        .from("leave_requests")
        .select("id", { count: "exact", head: true })
        .eq("leave_type_id", leave_type_id);
      if ((count ?? 0) > 0) {
        return json({
          error: `Can't delete "${lt.name}" — it has ${count} leave request(s). Turn it off (Inactive) instead to hide it from employees while keeping history.`,
        }, 409);
      }

      // Safe to delete. Per-employee leave_balances rows cascade automatically.
      const { error: delErr } = await admin
        .from("leave_types")
        .delete()
        .eq("id", leave_type_id);
      if (delErr) throw delErr;

      return json({ success: true });
    }


    // ─── GET_EMPLOYEE_LEAVE_BALANCE ────────────────────────────────────────
    if (action === "get_employee_leave_balance") {
      const { user_id, year } = payload ?? {};
      if (!user_id) return json({ error: "user_id required" }, 400);

      const targetYear = Number(year) || new Date().getFullYear();

      const { data, error } = await admin
        .from("leave_balances")
        .select(`
          id, year, total_allocated, total_used,
          leave_types ( id, name, color )
        `)
        .eq("user_id", user_id)
        .eq("company_id", caller.companyId!)
        .eq("year", targetYear);

      if (error) throw error;
      return json({ success: true, data: data ?? [] });
    }


    // ─── GET_EMPLOYEE_COMPENSATION ─────────────────────────────────────────
    // Full version history, newest first. The open version (effective_to null)
    // is the current salary.
    if (action === "get_employee_compensation") {
      const { user_id } = payload ?? {};
      if (!user_id) return json({ error: "user_id required" }, 400);

      const auth = await authorizeTarget(admin, caller, user_id);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      const { data, error } = await admin
        .from("employee_compensation")
        .select("id, user_id, monthly_gross, basic_amount, hra_amount, special_allowance_amount, effective_from, effective_to, created_at, salary_structure_id, salary_structure_name, components_snapshot")
        .eq("user_id", user_id)
        .eq("company_id", auth.companyId)
        .order("effective_from", { ascending: false });

      if (error) throw error;
      return json({ success: true, data: data ?? [] });
    }


    // ─── SET_EMPLOYEE_COMPENSATION ─────────────────────────────────────────
    // Versioned write: closes the current open version the day before the new
    // effective_from and inserts a fresh open row. Same-date write replaces
    // the current version in place (a correction, not a revision). History is
    // never rewritten, so finalized payroll periods stay snapshot-accurate.
    //
    // Breakdown: admin supplies gross (+ optional basic/HRA); the special
    // allowance is always the remainder, so the payslip always sums to gross.
    //
    // The applied salary structure is SNAPSHOTTED onto the row (id, name at
    // the time, and the resolved components with their rupee amounts). Nothing
    // recomputes from `salary_structures` afterwards — reassigning an employee
    // to another structure, or renaming/deleting one, must never rewrite an
    // existing version's breakdown. The structure is resolved server-side from
    // the employee's profile so the client can't desync it; the client may
    // pass `salary_structure_id` to apply a different one in the same call.
    if (action === "set_employee_compensation") {
      const { user_id, monthly_gross, basic_amount, hra_amount, effective_from, salary_structure_id } = payload ?? {};
      if (!user_id) return json({ error: "user_id required" }, 400);
      const gross = Number(monthly_gross);
      if (!Number.isFinite(gross) || gross <= 0) {
        return json({ error: "monthly_gross must be a positive number" }, 400);
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(effective_from ?? ""))) {
        return json({ error: "effective_from must be yyyy-MM-dd" }, 400);
      }

      const auth = await authorizeTarget(admin, caller, user_id);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      // ── Resolve the structure this version is written under ──────────────
      // Explicit id (the dialog's picker) wins; else the employee's assignment;
      // else the company default. A structure from another company is rejected.
      let structure: { id: string; name: string; components: CtcComponent[] } | null = null;

      const explicitId: string | null = salary_structure_id ?? null;
      let wantedId = explicitId;
      if (!wantedId) {
        const { data: prof } = await admin
          .from("profiles")
          .select("salary_structure_id")
          .eq("user_id", user_id)
          .eq("company_id", auth.companyId)
          .maybeSingle();
        wantedId = prof?.salary_structure_id ?? null;
      }

      // Scoped to the caller's company, so a structure id from another tenant
      // simply isn't in the list.
      const { data: structures } = await admin
        .from("salary_structures")
        .select("id, name, components, is_default")
        .eq("company_id", auth.companyId);

      const defaultStructure = ((structures ?? []).find((s: any) => s.is_default) ?? null) as any;
      const match = wantedId
        ? ((structures ?? []).find((s: any) => s.id === wantedId) ?? null)
        : null;

      if (explicitId && !match) {
        // An id the admin explicitly picked must exist — don't silently
        // write the package under a different structure than they chose.
        return json({ error: "Salary structure not found" }, 404);
      }
      // A stale assignment on the profile falls back to the default rather
      // than blocking the save.
      structure = (match ?? defaultStructure) as any;

      // Derive every component from the structure. The client's basic/HRA are
      // only a fallback for pre-structure callers.
      let components: ComputedCtcLine[] | null = null;
      let basic: number, hra: number;

      if (structure) {
        const computed = computeCtc(gross, (structure.components ?? []) as CtcComponent[]);
        if (computed.overrun > 0) {
          return json({
            error: `Structure "${structure.name}" needs at least ${round2(gross + computed.overrun)} — its fixed components exceed this package by ${computed.overrun}.`,
          }, 400);
        }
        components = computed.lines;
        basic = computed.lines.find((l) => l.id === "basic")?.amount ?? 0;
        hra = computed.lines.find((l) => l.id === "hra")?.amount ?? 0;
      } else {
        basic = Math.max(0, Number(basic_amount) || 0);
        hra = Math.max(0, Number(hra_amount) || 0);
      }

      if (basic + hra > gross) {
        return json({ error: "basic + HRA can't exceed monthly gross" }, 400);
      }
      const special = round2(gross - basic - hra);

      const { data: current } = await admin
        .from("employee_compensation")
        .select("id, effective_from")
        .eq("user_id", user_id)
        .eq("company_id", auth.companyId)
        .is("effective_to", null)
        .maybeSingle();

      // Persist the assignment so future versions default to the same structure.
      if (structure && salary_structure_id) {
        await admin
          .from("profiles")
          .update({ salary_structure_id: structure.id })
          .eq("user_id", user_id)
          .eq("company_id", auth.companyId);
      }

      const amounts = {
        monthly_gross: gross,
        basic_amount: basic,
        hra_amount: hra,
        special_allowance_amount: special,
        salary_structure_id: structure?.id ?? null,
        salary_structure_name: structure?.name ?? null,
        components_snapshot: components,
      };

      if (current && effective_from === current.effective_from) {
        // In-place correction of the current version.
        const { data, error } = await admin
          .from("employee_compensation")
          .update(amounts)
          .eq("id", current.id)
          .select()
          .single();
        if (error) throw error;
        return json({ success: true, data });
      }

      if (current) {
        if (effective_from < current.effective_from) {
          return json({
            error: `effective_from must be on or after the current version's start (${current.effective_from})`,
          }, 400);
        }
        // Close the current version the day before the new one starts.
        const prevDay = new Date(new Date(`${effective_from}T00:00:00Z`).getTime() - 86_400_000)
          .toISOString().slice(0, 10);
        const { error: closeErr } = await admin
          .from("employee_compensation")
          .update({ effective_to: prevDay })
          .eq("id", current.id);
        if (closeErr) throw closeErr;
      }

      const { data, error } = await admin
        .from("employee_compensation")
        .insert({
          user_id,
          company_id: auth.companyId,
          ...amounts,
          effective_from,
          effective_to: null,
          created_by: caller.callerId,
        })
        .select()
        .single();
      if (error) throw error;
      return json({ success: true, data });
    }


    // ─── GENERATE_PAYROLL_PREVIEW ──────────────────────────────────────────
    // Computes (or recomputes) the draft register for a month straight from
    // attendance + approved paid leave + versioned compensation. Always lands
    // as a DRAFT the admin reviews; finalize is a separate, explicit step.
    //
    // Day math (v1, documented simplifications):
    //   total_days   = calendar days in month, or 30 (fixed_30 basis)
    //   payable      = days of the month covered by a compensation version
    //                  (prorates mid-month joiners/leavers). A mid-month
    //                  REVISION applies its amount to the whole month.
    //   present      = distinct punch-in dates with worked hours (UTC date of
    //                  punch_in — correct for IST, the target market)
    //   paid leave   = approved requests on is_paid types, total_days spread
    //                  evenly across the request span, clipped to the window
    //   lop          = payable − min(payable, present + paid leave)
    //   net          = daily_rate × earned days + additions − deductions
    if (action === "generate_payroll_preview") {
      const { year, month, pay_days_basis } = payload ?? {};
      const y = Number(year), m = Number(month);
      if (!Number.isInteger(y) || y < 2020 || y > 2100) return json({ error: "year invalid" }, 400);
      if (!Number.isInteger(m) || m < 1 || m > 12) return json({ error: "month must be 1-12" }, 400);
      const companyId = caller.companyId!;

      const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const pad = (n: number) => String(n).padStart(2, "0");
      const periodStart = `${y}-${pad(m)}-01`;
      const periodEnd = `${y}-${pad(m)}-${pad(daysInMonth)}`;
      const dayNum = (d: string) => Number(d.slice(8, 10));

      // Period row: create or reuse; a finalized month must be reopened first.
      const { data: existing } = await admin
        .from("payroll_periods")
        .select("id, status, pay_days_basis")
        .eq("company_id", companyId)
        .eq("period_year", y)
        .eq("period_month", m)
        .maybeSingle();
      if (existing?.status === "finalized") {
        return json({ error: "This month is finalized. Reopen it to regenerate." }, 409);
      }
      const basis = (pay_days_basis === "fixed_30" || pay_days_basis === "calendar_days")
        ? pay_days_basis
        : (existing?.pay_days_basis ?? "calendar_days");
      const totalDays = basis === "fixed_30" ? 30 : daysInMonth;

      let periodId = existing?.id as string | undefined;
      if (periodId) {
        await admin.from("payroll_periods")
          .update({ pay_days_basis: basis, generated_at: new Date().toISOString() })
          .eq("id", periodId);
      } else {
        const { data: created, error: perErr } = await admin
          .from("payroll_periods")
          .insert({
            company_id: companyId, period_year: y, period_month: m,
            status: "draft", pay_days_basis: basis, generated_at: new Date().toISOString(),
          })
          .select("id")
          .single();
        if (perErr) throw perErr;
        periodId = created.id;
      }

      // Inputs, fetched in parallel.
      const [profilesRes, rolesRes, compsRes, attRes, leavesRes, ltypesRes, adjsRes] = await Promise.all([
        admin.from("profiles").select("user_id, full_name").eq("company_id", companyId).eq("status", "active"),
        admin.from("user_roles").select("user_id, role"),
        admin.from("employee_compensation").select("user_id, monthly_gross, effective_from, effective_to")
          .eq("company_id", companyId)
          .lte("effective_from", periodEnd)
          .or(`effective_to.is.null,effective_to.gte.${periodStart}`),
        admin.from("attendance_records").select("user_id, punch_in, effective_hours, total_hours, status")
          .eq("company_id", companyId)
          .gte("punch_in", `${periodStart}T00:00:00`)
          .lte("punch_in", `${periodEnd}T23:59:59.999`),
        admin.from("leave_requests").select("user_id, start_date, end_date, total_days, leave_type_id")
          .eq("company_id", companyId).eq("status", "approved")
          .lte("start_date", periodEnd).gte("end_date", periodStart),
        admin.from("leave_types").select("id, is_paid").eq("company_id", companyId),
        admin.from("payroll_adjustments").select("user_id, type, amount").eq("payroll_period_id", periodId),
      ]);

      // Payroll covers everyone except admins (company owners), same exclusion
      // as the monitoring/activity views.
      const adminIds = new Set((rolesRes.data ?? []).filter((r: any) => r.role === "admin").map((r: any) => r.user_id));
      const employees = (profilesRes.data ?? []).filter((p: any) => !adminIds.has(p.user_id));
      const paidTypeIds = new Set((ltypesRes.data ?? []).filter((t: any) => t.is_paid).map((t: any) => t.id));
      const round2 = (n: number) => Math.round(n * 100) / 100;

      const items: Record<string, unknown>[] = [];
      const missingCompensation: { user_id: string; full_name: string }[] = [];

      for (const emp of employees) {
        const comps = (compsRes.data ?? []).filter((c: any) => c.user_id === emp.user_id);
        if (comps.length === 0) {
          missingCompensation.push({ user_id: emp.user_id, full_name: emp.full_name });
          continue;
        }
        // Latest overlapping version sets the amount; the covered span of the
        // month (across all overlapping versions) sets the payable window.
        comps.sort((a: any, b: any) => (a.effective_from < b.effective_from ? 1 : -1));
        const gross = Number(comps[0].monthly_gross);
        const coverStart = comps.reduce((min: string, c: any) => (c.effective_from < min ? c.effective_from : min), comps[0].effective_from);
        const openEnded = comps.some((c: any) => c.effective_to === null);
        const coverEnd = openEnded
          ? periodEnd
          : comps.reduce((max: string, c: any) => (c.effective_to > max ? c.effective_to : max), comps[0].effective_to);

        const payStartDay = coverStart > periodStart ? dayNum(coverStart) : 1;
        const payEndDay = coverEnd < periodEnd ? dayNum(coverEnd) : daysInMonth;
        let payableDays = Math.max(0, payEndDay - payStartDay + 1);
        if (basis === "fixed_30") payableDays = Math.min(payableDays, 30);

        // Present: distinct punch-in dates with any worked time.
        const presentDates = new Set(
          (attRes.data ?? [])
            .filter((a: any) => a.user_id === emp.user_id
              && (Number(a.effective_hours) > 0 || Number(a.total_hours) > 0 || a.status === "active"))
            .map((a: any) => String(a.punch_in).slice(0, 10)),
        );
        const presentDays = [...presentDates].filter((d) => {
          const n = dayNum(d as string);
          return n >= payStartDay && n <= payEndDay;
        }).length;

        // Overtime (informational): hours beyond 8/day, summed.
        const overtimeHours = round2(
          (attRes.data ?? [])
            .filter((a: any) => a.user_id === emp.user_id)
            .reduce((s: number, a: any) => s + Math.max(0, Number(a.effective_hours ?? a.total_hours ?? 0) - 8), 0),
        );

        // Paid leave: spread each request's total_days evenly over its span,
        // count only the days inside the payable window.
        let paidLeaveDays = 0;
        for (const lr of (leavesRes.data ?? []).filter((l: any) => l.user_id === emp.user_id)) {
          if (!paidTypeIds.has(lr.leave_type_id)) continue;
          const spanStart = new Date(`${lr.start_date}T00:00:00Z`).getTime();
          const spanEnd = new Date(`${lr.end_date}T00:00:00Z`).getTime();
          const spanDays = Math.round((spanEnd - spanStart) / 86_400_000) + 1;
          const perDay = Number(lr.total_days) / spanDays;
          const clipStart = lr.start_date > periodStart ? dayNum(lr.start_date) : 1;
          const clipEnd = lr.end_date < periodEnd ? dayNum(lr.end_date) : daysInMonth;
          const overlap = Math.max(0, Math.min(clipEnd, payEndDay) - Math.max(clipStart, payStartDay) + 1);
          paidLeaveDays += perDay * overlap;
        }
        paidLeaveDays = round2(paidLeaveDays);

        const earnedDays = Math.min(payableDays, presentDays + paidLeaveDays);
        const lopDays = round2(payableDays - earnedDays);
        const dailyRate = gross / totalDays;
        const lopAmount = round2(lopDays * dailyRate);

        const empAdjs = (adjsRes.data ?? []).filter((a: any) => a.user_id === emp.user_id);
        const additions = round2(empAdjs.filter((a: any) => a.type === "addition").reduce((s: number, a: any) => s + Number(a.amount), 0));
        const deductions = round2(empAdjs.filter((a: any) => a.type === "deduction").reduce((s: number, a: any) => s + Number(a.amount), 0));
        const netPay = round2(dailyRate * earnedDays + additions - deductions);

        items.push({
          payroll_period_id: periodId,
          user_id: emp.user_id,
          company_id: companyId,
          gross_salary: gross,
          total_days_in_period: totalDays,
          payable_days: payableDays,
          present_days: presentDays,
          paid_leave_days: paidLeaveDays,
          lop_days: lopDays,
          lop_amount: lopAmount,
          overtime_hours: overtimeHours,
          additions_total: additions,
          deductions_total: deductions,
          net_pay: netPay,
        });
      }

      // Replace the draft's items wholesale (adjustments are keyed by
      // period+user, not item id, so they survive regeneration).
      const { error: delErr } = await admin.from("payroll_items").delete().eq("payroll_period_id", periodId);
      if (delErr) throw delErr;
      if (items.length > 0) {
        const { error: insErr } = await admin.from("payroll_items").insert(items);
        if (insErr) throw insErr;
      }

      return json({
        success: true,
        data: { period_id: periodId, item_count: items.length, missing_compensation: missingCompensation },
      });
    }


    // ─── GET_PAYROLL_REGISTER ──────────────────────────────────────────────
    // Full month view: period, items joined with names/departments and their
    // adjustments, plus active employees with no salary set (exception list).
    if (action === "get_payroll_register") {
      const { year, month } = payload ?? {};
      const y = Number(year), m = Number(month);
      if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
        return json({ error: "year/month invalid" }, 400);
      }
      const companyId = caller.companyId!;

      const { data: period } = await admin
        .from("payroll_periods")
        .select("*")
        .eq("company_id", companyId)
        .eq("period_year", y)
        .eq("period_month", m)
        .maybeSingle();

      const [profilesRes, rolesRes, deptsRes] = await Promise.all([
        admin.from("profiles").select("user_id, full_name, department_id").eq("company_id", companyId).eq("status", "active"),
        admin.from("user_roles").select("user_id, role"),
        admin.from("departments").select("id, name").eq("company_id", companyId),
      ]);
      const adminIds = new Set((rolesRes.data ?? []).filter((r: any) => r.role === "admin").map((r: any) => r.user_id));
      const deptName = new Map((deptsRes.data ?? []).map((d: any) => [d.id, d.name]));
      const employees = (profilesRes.data ?? []).filter((p: any) => !adminIds.has(p.user_id));
      const profileOf = new Map(employees.map((p: any) => [p.user_id, p]));

      if (!period) {
        return json({
          success: true,
          data: { period: null, items: [], missing_compensation: [], employee_count: employees.length },
        });
      }

      const [itemsRes, adjsRes] = await Promise.all([
        admin.from("payroll_items").select("*").eq("payroll_period_id", period.id),
        admin.from("payroll_adjustments").select("*").eq("payroll_period_id", period.id).order("created_at"),
      ]);

      const items = (itemsRes.data ?? []).map((it: any) => {
        const p = profileOf.get(it.user_id);
        return {
          ...it,
          full_name: p?.full_name ?? "Unknown",
          department: p?.department_id ? (deptName.get(p.department_id) ?? null) : null,
          adjustments: (adjsRes.data ?? []).filter((a: any) => a.user_id === it.user_id),
        };
      }).sort((a: any, b: any) => a.full_name.localeCompare(b.full_name));

      const covered = new Set(items.map((it: any) => it.user_id));
      const missing = employees
        .filter((p: any) => !covered.has(p.user_id))
        .map((p: any) => ({ user_id: p.user_id, full_name: p.full_name }));

      return json({
        success: true,
        data: { period, items, missing_compensation: missing, employee_count: employees.length },
      });
    }


    // ─── ADD / REMOVE PAYROLL ADJUSTMENT ───────────────────────────────────
    // Free-form line items on a draft month. Item totals are recomputed from
    // the stored base (net − additions + deductions) so the row updates
    // without a full regenerate.
    if (action === "add_payroll_adjustment" || action === "remove_payroll_adjustment") {
      const companyId = caller.companyId!;
      let periodId: string, userId: string;

      if (action === "add_payroll_adjustment") {
        const { period_id, user_id, type, label, amount, note } = payload ?? {};
        if (!period_id || !user_id) return json({ error: "period_id and user_id required" }, 400);
        if (type !== "addition" && type !== "deduction") return json({ error: "type must be addition|deduction" }, 400);
        if (!label?.trim()) return json({ error: "label required" }, 400);
        const amt = Number(amount);
        if (!Number.isFinite(amt) || amt <= 0) return json({ error: "amount must be positive" }, 400);
        periodId = period_id; userId = user_id;

        const { data: period } = await admin.from("payroll_periods").select("id, company_id, status").eq("id", periodId).maybeSingle();
        if (!period || period.company_id !== companyId) return json({ error: "Period not found" }, 404);
        if (period.status !== "draft") return json({ error: "Month is finalized — reopen it to adjust" }, 409);

        const { error } = await admin.from("payroll_adjustments").insert({
          payroll_period_id: periodId, user_id: userId, company_id: companyId,
          type, label: label.trim(), amount: amt, note: note?.trim() || null,
          created_by: caller.callerId,
        });
        if (error) throw error;
      } else {
        const { adjustment_id } = payload ?? {};
        if (!adjustment_id) return json({ error: "adjustment_id required" }, 400);
        const { data: adj } = await admin.from("payroll_adjustments")
          .select("id, payroll_period_id, user_id, company_id").eq("id", adjustment_id).maybeSingle();
        if (!adj || adj.company_id !== companyId) return json({ error: "Adjustment not found" }, 404);
        const { data: period } = await admin.from("payroll_periods").select("status").eq("id", adj.payroll_period_id).single();
        if (period.status !== "draft") return json({ error: "Month is finalized — reopen it to adjust" }, 409);
        periodId = adj.payroll_period_id; userId = adj.user_id;
        const { error } = await admin.from("payroll_adjustments").delete().eq("id", adjustment_id);
        if (error) throw error;
      }

      // Recompute the affected item's totals.
      const { data: item } = await admin.from("payroll_items")
        .select("id, net_pay, additions_total, deductions_total")
        .eq("payroll_period_id", periodId).eq("user_id", userId).maybeSingle();
      if (item) {
        const { data: adjs } = await admin.from("payroll_adjustments")
          .select("type, amount").eq("payroll_period_id", periodId).eq("user_id", userId);
        const round2 = (n: number) => Math.round(n * 100) / 100;
        const additions = round2((adjs ?? []).filter((a: any) => a.type === "addition").reduce((s: number, a: any) => s + Number(a.amount), 0));
        const deductions = round2((adjs ?? []).filter((a: any) => a.type === "deduction").reduce((s: number, a: any) => s + Number(a.amount), 0));
        const base = Number(item.net_pay) - Number(item.additions_total) + Number(item.deductions_total);
        const { error: updErr } = await admin.from("payroll_items").update({
          additions_total: additions,
          deductions_total: deductions,
          net_pay: round2(base + additions - deductions),
        }).eq("id", item.id);
        if (updErr) throw updErr;
      }
      return json({ success: true });
    }


    // ─── FINALIZE / REOPEN PAYROLL ─────────────────────────────────────────
    if (action === "finalize_payroll") {
      const { period_id } = payload ?? {};
      if (!period_id) return json({ error: "period_id required" }, 400);
      const { data: period } = await admin.from("payroll_periods")
        .select("id, company_id, status").eq("id", period_id).maybeSingle();
      if (!period || period.company_id !== caller.companyId) return json({ error: "Period not found" }, 404);
      if (period.status === "finalized") return json({ error: "Already finalized" }, 409);
      const { count } = await admin.from("payroll_items")
        .select("id", { count: "exact", head: true }).eq("payroll_period_id", period_id);
      if (!count) return json({ error: "Nothing to finalize — generate the register first" }, 400);

      const { error } = await admin.from("payroll_periods").update({
        status: "finalized", finalized_at: new Date().toISOString(), finalized_by: caller.callerId,
      }).eq("id", period_id);
      if (error) throw error;
      return json({ success: true });
    }

    if (action === "reopen_payroll_period") {
      // Admin only (not HR) — unlocking a paid month is the sensitive edge.
      if (!caller.isAdmin && !caller.isSuperadmin) {
        return json({ error: "Only admins can reopen a finalized month" }, 403);
      }
      const { period_id, reason } = payload ?? {};
      if (!period_id) return json({ error: "period_id required" }, 400);
      if (!reason?.trim()) return json({ error: "A reason is required to reopen" }, 400);
      const { data: period } = await admin.from("payroll_periods")
        .select("id, company_id, status").eq("id", period_id).maybeSingle();
      if (!period || period.company_id !== caller.companyId) return json({ error: "Period not found" }, 404);
      if (period.status !== "finalized") return json({ error: "Period is not finalized" }, 409);

      const { error } = await admin.from("payroll_periods").update({
        status: "draft", reopened_at: new Date().toISOString(),
        reopened_by: caller.callerId, reopen_reason: reason.trim(),
      }).eq("id", period_id);
      if (error) throw error;
      return json({ success: true });
    }


    // ─── UPDATE_LEAVE_BALANCE ──────────────────────────────────────────────
    if (action === "update_leave_balance") {
      if (!caller.isAdmin && !caller.isSuperadmin) {
        return json({ error: "Only admins can update leave balances" }, 403);
      }
      const { user_id, leave_type_id, year, total_allocated } = payload ?? {};
      if (!user_id || !leave_type_id || !year || total_allocated === undefined) {
        return json({ error: "user_id, leave_type_id, year, total_allocated required" }, 400);
      }

      const { data, error } = await admin
        .from("leave_balances")
        .upsert({
          user_id,
          company_id: caller.companyId!,
          leave_type_id,
          year: Number(year),
          total_allocated: Number(total_allocated),
        }, { onConflict: "user_id,leave_type_id,year" })
        .select("id, year, total_allocated, total_used")
        .single();

      if (error) throw error;
      return json({ success: true, data });
    }


    // ─── UPDATE_EMPLOYEE_EMAIL ───────────────────────────────────────────────
    // Organization.tsx's edit-employee dialog updates profiles.email directly
    // via the client (RLS-scoped) — that never touches auth.users, so the
    // employee ends up unable to log in with the email shown in the panel
    // (Supabase Auth checks auth.users.email, not profiles.email). Updating
    // auth.users requires the service-role key, hence this action.
    if (action === "update_employee_email") {
      if (!caller.isAdmin && !caller.isSuperadmin) {
        return json({ error: "Only admins can change employee email" }, 403);
      }
      const { user_id, email } = payload ?? {};
      if (!user_id || !email) return json({ error: "user_id and email required" }, 400);

      const auth = await authorizeTarget(admin, caller, user_id);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      const { error: authErr } = await admin.auth.admin.updateUserById(user_id, {
        email: String(email).trim(),
        email_confirm: true,
      });
      if (authErr) throw authErr;

      return json({ success: true });
    }


    // ─── START_LIVE_VIEW ───────────────────────────────────────────────────
    // Creates (or reuses) a short-lived signal row. The standalone
    // TimeTrackLiveView agent process — not the main agent — polls for this
    // via agent-api's check_live_view action and starts uploading frames to
    // a fixed R2 key when it sees it. See LIVE_SCREEN_VIEW_PLAN.md.
    if (action === "start_live_view") {
      const { target_user_id } = payload ?? {};
      if (!target_user_id) return json({ error: "target_user_id required" }, 400);

      const auth = await authorizeTarget(admin, caller, target_user_id);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      const { data: company } = await admin
        .from("companies")
        .select("features")
        .eq("id", auth.companyId)
        .maybeSingle();
      const features: string[] = company?.features ?? [];
      if (!features.includes("live_view")) {
        return json({ error: "Live view is not enabled for this company" }, 403);
      }

      // Must be a real-time signal, not a stale one — reuse the existing
      // 180s "online" threshold the Live Monitoring page already applies.
      const { data: heartbeat } = await admin
        .from("agent_heartbeats")
        .select("last_seen_at")
        .eq("user_id", target_user_id)
        .maybeSingle();
      const lastSeenMs = heartbeat?.last_seen_at ? new Date(heartbeat.last_seen_at).getTime() : 0;
      if (Date.now() - lastSeenMs > 180_000) {
        return json({ error: "Employee is not currently online" }, 409);
      }

      // Reuse an already-open session instead of stacking duplicates — but
      // ONLY the admin who started it (e.g. their own second tab, or a
      // double click). Without the requested_by check, a second admin
      // opening live view on the same employee would silently get handed
      // the first admin's session id, and closing their own modal would
      // then call stop_live_view on it — killing the first admin's session
      // out from under them with no error shown to either side.
      const { data: openSessions } = await admin
        .from("live_view_sessions")
        .select("id, status, expires_at, requested_by")
        .eq("target_user_id", target_user_id)
        .in("status", ["requested", "active"])
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false });

      const ownSession = (openSessions ?? []).find((s) => s.requested_by === caller.callerId);
      if (ownSession) {
        // reused=true tells the viewer this session belongs to another of
        // this admin's own viewers (grid tile / second tab) — it may watch,
        // but must NOT stop_live_view it on close, or it kills the other
        // viewer's stream out from under it.
        return json({ success: true, data: { ...ownSession, reused: true } });
      }
      if (openSessions && openSessions.length > 0) {
        return json({ error: "This employee's screen is already being viewed by another admin. Try again in a few minutes." }, 409);
      }

      const { data: session, error } = await admin
        .from("live_view_sessions")
        .insert({
          company_id: auth.companyId,
          target_user_id,
          requested_by: caller.callerId,
        })
        .select("id, status, expires_at")
        .single();
      if (error) throw error;

      return json({ success: true, data: session });
    }


    // ─── STOP_LIVE_VIEW ─────────────────────────────────────────────────────
    if (action === "stop_live_view") {
      const { session_id } = payload ?? {};
      if (!session_id) return json({ error: "session_id required" }, 400);

      const { data: session } = await admin
        .from("live_view_sessions")
        .select("id, company_id, status")
        .eq("id", session_id)
        .maybeSingle();
      if (!session) return json({ error: "Session not found" }, 404);
      if (!caller.isSuperadmin && session.company_id !== caller.companyId) {
        return json({ error: "Cross-tenant access denied" }, 403);
      }

      if (session.status === "requested" || session.status === "active") {
        const { error } = await admin
          .from("live_view_sessions")
          .update({ status: "ended", ended_at: new Date().toISOString() })
          .eq("id", session_id);
        if (error) throw error;
      }

      return json({ success: true });
    }


    // ─── GET_LIVE_VIEW_FRAME_URL ────────────────────────────────────────────
    // Signs a fresh GET url on every call (rather than one long-lived url the
    // client cache-busts) because a presigned R2 url can't have extra query
    // params appended after signing without breaking the signature. The
    // admin panel is expected to call this every ~1-2s while a session is
    // open and swap the <img> src to the new url each time.
    if (action === "get_live_view_frame_url") {
      const { target_user_id } = payload ?? {};
      if (!target_user_id) return json({ error: "target_user_id required" }, 400);

      const auth = await authorizeTarget(admin, caller, target_user_id);
      if (!auth.ok) return json({ error: auth.error }, auth.status);

      const { data: session } = await admin
        .from("live_view_sessions")
        .select("id, status")
        .eq("target_user_id", target_user_id)
        .in("status", ["requested", "active"])
        .gt("expires_at", new Date().toISOString())
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!session) return json({ error: "No active live view session" }, 409);

      const r2 = makeR2Client();
      if (!r2) return json({ error: "R2 is not configured on the server" }, 500);

      const key = `${auth.companyId}/${target_user_id}/live/current.jpg`;
      const url = await signR2Url(r2, "GET", key, 30);

      // status lets the panel tell "agent is streaming" ('active', set by
      // live_view_ack on the first frame) from "agent never picked this
      // session up" ('requested') — instead of presenting a stale R2 frame
      // as live.
      return json({ success: true, data: { url, session_id: session.id, status: session.status } });
    }


    return json({ error: "Unknown action" }, 400);
  } catch (err) {
    return json({ error: (err as Error).message }, 500);
  }
});


// ─── small utilities ─────────────────────────────────────────────────────────

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Validate a 'YYYY-MM-DD' log date. Returns the normalized string or null.
 * Rejects calendar-invalid values (e.g. 2026-13-40) that pass the regex but
 * roll over when parsed. */
function validLogDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10) === s ? s : null;
}

/** Tail size bounds. Default 5 MB, hard cap 100 MB so a runaway request
 * can't blow R2 egress on a multi-GB log file. */
function clampTailMb(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 5;
  return Math.min(100, Math.max(1, Math.floor(n)));
}
