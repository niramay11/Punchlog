import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// When a user has multiple user_roles rows, pick the highest-privilege one
const ROLE_PRIORITY: Record<string, number> = {
  superadmin: 3,
  admin: 2,
  employee: 1,
};

function buildRoleMap(rows: any[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const r of rows) {
    const existing = m.get(r.user_id);
    if (!existing || (ROLE_PRIORITY[r.role] ?? 0) > (ROLE_PRIORITY[existing] ?? 0)) {
      m.set(r.user_id, r.role);
    }
  }
  return m;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // JWT-based auth: caller must be signed in via Supabase auth AND
    // have a row in user_roles with role='superadmin'. The hardcoded
    // password gate this replaced was effectively public — the password
    // was shipped in the frontend JS bundle.
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Missing JWT" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const bearer = authHeader.replace("Bearer ", "");

    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: claimsData, error: claimsErr } = await anonClient.auth.getClaims(bearer);
    if (claimsErr || !claimsData?.claims?.sub) {
      return new Response(JSON.stringify({ error: "Invalid JWT" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const callerId = claimsData.claims.sub as string;

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Role check via service-role client (bypasses RLS so this works
    // even on tightly-locked user_roles tables).
    const { data: roleRows } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", callerId);
    const isSuperadmin = (roleRows ?? []).some((r: any) => r.role === "superadmin");
    if (!isSuperadmin) {
      return new Response(JSON.stringify({ error: "Superadmin only" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = await req.json();
    const { action, data } = body;

    // ─── LIST ALL COMPANIES ───
    if (action === "list_companies") {
      const [companiesRes, subsRes, profilesRes, excludedRes] = await Promise.all([
        supabase.from("companies").select("*").order("created_at", { ascending: false }),
        supabase.from("company_subscriptions").select("*"),
        supabase.from("profiles").select("user_id, company_id, status"),
        supabase.from("user_roles").select("user_id").in("role", ["admin", "superadmin"]),
      ]);

      // Employee counts should exclude admins and superadmins
      const excludedIds = new Set((excludedRes.data ?? []).map((r: any) => r.user_id));
      const employeeProfiles = (profilesRes.data ?? []).filter(
        (p: any) => !excludedIds.has(p.user_id),
      );

      return new Response(
        JSON.stringify({
          companies: companiesRes.data ?? [],
          subscriptions: subsRes.data ?? [],
          profiles: employeeProfiles,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // ─── OVERVIEW STATS (cross-tenant fleet + support snapshot) ───
    // Everything else the superadmin Overview page needs (company/subscription/
    // employee counts) is cheaply derivable client-side from list_companies —
    // this action exists only for the pieces that would otherwise require
    // shipping every tenant's heartbeat/issue rows to the browser just to count
    // them: fleet online/offline/outdated, open issue reports, latest release.
    if (action === "get_overview_stats") {
      const [heartbeatsRes, profilesRes, releaseRes, issueStatusRes] = await Promise.all([
        supabase.from("agent_heartbeats").select("user_id, agent_version, last_seen_at"),
        supabase.from("profiles").select("user_id"),
        supabase.from("agent_release").select("latest_version, released_at").eq("id", 1).maybeSingle(),
        supabase.from("issue_reports").select("status"),
      ]);

      // Only count heartbeats that still belong to a current profile — deleting
      // a user removes their profile row but not their heartbeat row, so
      // without this filter orphaned agents inflate the fleet counts.
      const validUserIds = new Set((profilesRes.data ?? []).map((p: any) => p.user_id));
      const heartbeats = (heartbeatsRes.data ?? []).filter((h: any) => validUserIds.has(h.user_id));

      // Same >180s offline threshold the frontend uses everywhere else
      // (useMonitoring, the Employees page online/offline column).
      const OFFLINE_MS = 180 * 1000;
      const now = Date.now();
      const agentOnline = heartbeats.filter(
        (h: any) => h.last_seen_at && now - new Date(h.last_seen_at).getTime() < OFFLINE_MS,
      ).length;

      const release = (releaseRes.data ?? null) as { latest_version: string | null; released_at: string | null } | null;
      const latestVersion = release?.latest_version ?? null;
      const outdatedHeartbeats = latestVersion
        ? heartbeats.filter((h: any) => h.agent_version && h.agent_version !== latestVersion)
        : [];

      // Detail rows for the Overview page's "Agent fleet" card — who's
      // actually outdated, not just a count. Capped since this is a
      // glance-level card; the Employees page's version filter is where a
      // superadmin goes for the full, filterable list.
      const OUTDATED_DETAIL_LIMIT = 8;
      const outdatedSample = outdatedHeartbeats.slice(0, OUTDATED_DETAIL_LIMIT);
      const outdatedUserIds = outdatedSample.map((h: any) => h.user_id);
      const { data: outdatedProfiles } = outdatedUserIds.length
        ? await supabase.from("profiles").select("user_id, full_name, email, company_id").in("user_id", outdatedUserIds)
        : { data: [] as any[] };
      const outdatedCompanyIds = [...new Set((outdatedProfiles ?? []).map((p: any) => p.company_id).filter(Boolean))];
      const { data: outdatedCompanies } = outdatedCompanyIds.length
        ? await supabase.from("companies").select("id, name").in("id", outdatedCompanyIds)
        : { data: [] as any[] };
      const outdatedCompanyMap = new Map((outdatedCompanies ?? []).map((c: any) => [c.id, c.name]));
      const outdatedProfileMap = new Map((outdatedProfiles ?? []).map((p: any) => [p.user_id, p]));
      const outdatedAgentDetails = outdatedSample.map((h: any) => {
        const p = outdatedProfileMap.get(h.user_id);
        return {
          name: p?.full_name || p?.email || "Unknown",
          company: p ? (outdatedCompanyMap.get(p.company_id) ?? "—") : "—",
          version: h.agent_version,
          last_seen_at: h.last_seen_at,
        };
      });

      const issueStatusCounts: Record<string, number> = {};
      for (const r of (issueStatusRes.data ?? [])) {
        issueStatusCounts[r.status] = (issueStatusCounts[r.status] ?? 0) + 1;
      }

      return new Response(
        JSON.stringify({
          fleet: {
            online: agentOnline,
            offline: heartbeats.length - agentOnline,
            total: heartbeats.length,
            outdated: outdatedHeartbeats.length,
          },
          outdatedAgentDetails,
          latestVersion,
          releasedAt: release?.released_at ?? null,
          openIssues: issueStatusCounts["open"] ?? 0,
          inProgressIssues: issueStatusCounts["in_progress"] ?? 0,
          resolvedIssues: issueStatusCounts["resolved"] ?? 0,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // ─── NEW / UNCONFIGURED COMPANIES (cross-tenant) ───
    // Self-registration (Auth.tsx "Register Your Company") and superadmin's
    // own create_company both go through the same handle_new_user trigger,
    // which creates the company row but never a company_subscriptions row —
    // that's superadmin's job via "Add Subscription". So "no subscription
    // yet" is exactly "new company waiting on me" regardless of which path
    // created it. Powers the sidebar notification bell (with detail rows, not
    // just a count) and Overview's "Pending setup" tile / Companies.tsx's
    // pending-setup banner use the same concept computed client-side from
    // list_companies.
    if (action === "get_new_companies") {
      const [companiesRes, subsRes] = await Promise.all([
        supabase.from("companies").select("id, name, created_at").order("created_at", { ascending: false }),
        supabase.from("company_subscriptions").select("company_id"),
      ]);
      const withSub = new Set((subsRes.data ?? []).map((s: any) => s.company_id));
      const companies = (companiesRes.data ?? []).filter((c: any) => !withSub.has(c.id));
      return new Response(JSON.stringify({ companies }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── LIST EMPLOYEES (cross-company, paginated, filtered) ───
    if (action === "list_employees") {
      const {
        page = 1,
        pageSize = 50,
        search = "",
        company_id = null,
        subscription_status = null,
        agent_version = null, // specific version string, "__none__" (never connected), or null/omitted for all
      } = data ?? {};

      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      // Exclude admins and superadmins — this page shows only "employee" role
      const { data: excludedRows } = await supabase
        .from("user_roles")
        .select("user_id")
        .in("role", ["admin", "superadmin"]);
      const excludedIds = [...new Set((excludedRows ?? []).map((s: any) => s.user_id))];
      const excludedSet = new Set(excludedIds);

      // Version dropdown options — restricted to versions actually running
      // among CURRENT employees (a company_id set, not admin/superadmin), not
      // stale versions left behind by deleted accounts or orphaned heartbeats.
      // Computed unconditionally (like allCompaniesRes below) so the dropdown
      // doesn't lose options when some other filter currently yields zero rows.
      const [validProfileIdsRes, allVersionRows] = await Promise.all([
        supabase.from("profiles").select("user_id").not("company_id", "is", null),
        supabase.from("agent_heartbeats").select("user_id, agent_version"),
      ]);
      const validEmployeeIds = new Set(
        (validProfileIdsRes.data ?? [])
          .map((p: any) => p.user_id)
          .filter((id: string) => !excludedSet.has(id)),
      );
      const versionSet = new Set<string>();
      for (const h of (allVersionRows.data ?? [])) {
        if (h.agent_version && validEmployeeIds.has(h.user_id)) versionSet.add(String(h.agent_version));
      }
      const versions = [...versionSet].sort((a, b) => {
        const parse = (v: string) => v.split(".").map((n) => Number.parseInt(n, 10) || 0);
        const av = parse(a);
        const bv = parse(b);
        for (let i = 0; i < Math.max(av.length, bv.length); i++) {
          const diff = (bv[i] ?? 0) - (av[i] ?? 0);
          if (diff !== 0) return diff;
        }
        return 0;
      });

      const empty = { employees: [], companies: [], versions, total: 0 };

      // Pre-filter: if subscription_status set, get matching company_ids
      let companyIdsFilter: string[] | null = null;
      if (subscription_status) {
        const { data: subs } = await supabase
          .from("company_subscriptions")
          .select("company_id")
          .eq("status", subscription_status);
        const ids = (subs ?? []).map((s: any) => s.company_id);
        if (ids.length === 0) {
          return new Response(JSON.stringify(empty), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        companyIdsFilter = ids;
      }

      // Pre-filter: agent_version lives on agent_heartbeats, not profiles, so
      // resolve it to a set of user_ids before the main profiles query.
      let versionUserIdsFilter: string[] | null = null;
      let excludeConnectedIds: string[] | null = null;
      if (agent_version === "__none__") {
        // "Never connected" = no heartbeat row at all.
        const { data: everConnected } = await supabase.from("agent_heartbeats").select("user_id");
        excludeConnectedIds = [...new Set((everConnected ?? []).map((h: any) => h.user_id))];
      } else if (agent_version) {
        const { data: versionRows } = await supabase
          .from("agent_heartbeats")
          .select("user_id")
          .eq("agent_version", agent_version);
        const ids = [...new Set((versionRows ?? []).map((h: any) => h.user_id))];
        if (ids.length === 0) {
          return new Response(JSON.stringify(empty), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        versionUserIdsFilter = ids;
      }

      // Main profiles query with pagination + filters
      // - Only profiles attached to a company (company_id IS NOT NULL)
      // - Exclude admin + superadmin user_roles
      let q = supabase
        .from("profiles")
        .select("*", { count: "exact" })
        .not("company_id", "is", null)
        .order("created_at", { ascending: false })
        .range(from, to);

      if (company_id) q = q.eq("company_id", company_id);
      if (search && search.trim()) {
        const term = search.trim().replace(/[%,]/g, "");
        q = q.or(`full_name.ilike.%${term}%,email.ilike.%${term}%`);
      }
      if (companyIdsFilter) q = q.in("company_id", companyIdsFilter);
      if (versionUserIdsFilter) q = q.in("user_id", versionUserIdsFilter);
      if (excludeConnectedIds && excludeConnectedIds.length > 0) {
        q = q.not("user_id", "in", `(${excludeConnectedIds.join(",")})`);
      }
      if (excludedIds.length > 0) {
        q = q.not("user_id", "in", `(${excludedIds.join(",")})`);
      }

      const { data: profiles, count, error: pErr } = await q;
      if (pErr) throw pErr;

      const profs = profiles ?? [];
      const companyIds = [...new Set(profs.map((p: any) => p.company_id).filter(Boolean))];
      const userIds = profs.map((p: any) => p.user_id);

      // Fetch related data for the returned page + a lightweight company list for the filter dropdown.
      // agent_heartbeats.last_seen_at drives the online/offline indicator — the
      // frontend treats >180s since last_seen_at as offline (matches useMonitoring).
      const [companiesPageRes, subsRes, rolesRes, heartbeatsRes, allCompaniesRes] = await Promise.all([
        companyIds.length
          ? supabase.from("companies").select("id, name").in("id", companyIds)
          : Promise.resolve({ data: [] }),
        companyIds.length
          ? supabase.from("company_subscriptions").select("company_id, plan, status").in("company_id", companyIds)
          : Promise.resolve({ data: [] }),
        userIds.length
          ? supabase.from("user_roles").select("user_id, role").in("user_id", userIds)
          : Promise.resolve({ data: [] }),
        userIds.length
          ? supabase.from("agent_heartbeats").select("user_id, last_seen_at, agent_version").in("user_id", userIds)
          : Promise.resolve({ data: [] }),
        supabase.from("companies").select("id, name").order("name"),
      ]);

      const companyMap = new Map((companiesPageRes.data ?? []).map((c: any) => [c.id, c]));
      const subMap = new Map((subsRes.data ?? []).map((s: any) => [s.company_id, s]));
      const roleMap = buildRoleMap(rolesRes.data ?? []);
      const heartbeatMap = new Map((heartbeatsRes.data ?? []).map((h: any) => [h.user_id, h]));

      const employees = profs.map((p: any) => ({
        ...p,
        company: companyMap.get(p.company_id) ?? null,
        subscription: subMap.get(p.company_id) ?? null,
        role: roleMap.get(p.user_id) ?? "employee",
        last_seen_at: heartbeatMap.get(p.user_id)?.last_seen_at ?? null,
        agent_version: heartbeatMap.get(p.user_id)?.agent_version ?? null,
      }));

      return new Response(
        JSON.stringify({
          employees,
          companies: allCompaniesRes.data ?? [],
          versions,
          total: count ?? 0,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // ─── UPDATE SUBSCRIPTION ───
    if (action === "update_subscription") {
      const { error } = await supabase
        .from("company_subscriptions")
        .upsert({
          company_id: data.company_id,
          plan: data.plan,
          status: data.status,
          current_period_start: data.current_period_start,
          current_period_end: data.current_period_end,
          notes: data.notes ?? null,
          max_employees: data.max_employees ?? 0,
          updated_at: new Date().toISOString(),
        });
      if (error) throw error;
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── CREATE COMPANY (via admin auth) ───
    if (action === "create_company") {
      const { company_name, full_name, email, password, features } = data;

      if (!company_name || !full_name || !email || !password) {
        return new Response(JSON.stringify({ error: "All fields are required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Creates auth user — handle_new_user trigger creates company + profile + admin role
      const { data: created, error: authErr } = await supabase.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { full_name, company_name },
      });

      if (authErr) throw authErr;

      // Wait briefly for the trigger to fire, then fetch the new company
      await new Promise((r) => setTimeout(r, 500));
      const { data: profile } = await supabase
        .from("profiles")
        .select("company_id")
        .eq("user_id", created.user.id)
        .single();

      // Apply feature selection (overwrites the default) if provided
      if (profile?.company_id && Array.isArray(features)) {
        await supabase
          .from("companies")
          .update({ features })
          .eq("id", profile.company_id);
      }

      return new Response(
        JSON.stringify({ success: true, company_id: profile?.company_id ?? null }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // ─── DELETE COMPANY (cascades everything + wipes R2) ───
    if (action === "delete_company") {
      const { company_id, confirm_name } = data ?? {};
      if (!company_id) {
        return new Response(JSON.stringify({ error: "company_id required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Verify the typed confirmation matches the actual company name.
      const { data: companyRow, error: cErr } = await supabase
        .from("companies")
        .select("id, name")
        .eq("id", company_id)
        .single();
      if (cErr || !companyRow) throw new Error("Company not found");
      if (!confirm_name || confirm_name !== companyRow.name) {
        return new Response(
          JSON.stringify({ error: "Confirmation name does not match" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const result = {
        auth_users_deleted: 0,
        auth_users_failed: 0,
        r2_objects_deleted: 0,
        r2_objects_failed: 0,
      };

      // 1. Delete every auth.users row tied to this company.
      //    auth.users cascade-deletes the owning profiles + user_roles rows.
      const { data: profs } = await supabase
        .from("profiles")
        .select("user_id")
        .eq("company_id", company_id);
      for (const p of profs ?? []) {
        const { error } = await supabase.auth.admin.deleteUser(p.user_id);
        if (error) result.auth_users_failed += 1;
        else result.auth_users_deleted += 1;
      }

      // 2. Wipe R2 objects under `{company_id}/` prefix.
      //    Best-effort — failures fall back to the bucket's retention policy.
      const r2AccessKey = Deno.env.get("R2_ACCESS_KEY_ID");
      const r2Secret = Deno.env.get("R2_SECRET_ACCESS_KEY");
      const r2Endpoint = Deno.env.get("R2_ENDPOINT");
      const r2Bucket = Deno.env.get("R2_BUCKET");
      if (r2AccessKey && r2Secret && r2Endpoint && r2Bucket) {
        const aws = new AwsClient({
          accessKeyId: r2AccessKey,
          secretAccessKey: r2Secret,
          service: "s3",
          region: "auto",
        });

        const prefix = `${company_id}/`;
        let continuationToken: string | undefined;
        try {
          do {
            const qs = new URLSearchParams({
              "list-type": "2",
              prefix,
              "max-keys": "1000",
            });
            if (continuationToken) qs.set("continuation-token", continuationToken);
            const listUrl = `${r2Endpoint}/${r2Bucket}?${qs.toString()}`;
            const listRes = await aws.fetch(listUrl, { method: "GET" });
            if (!listRes.ok) break;
            const xml = await listRes.text();

            const keys = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]);
            const tokMatch = xml.match(/<NextContinuationToken>([^<]+)</);
            continuationToken = tokMatch ? tokMatch[1] : undefined;

            if (keys.length > 0) {
              // S3/R2 DeleteObjects — up to 1000 keys per call.
              const xmlBody =
                `<?xml version="1.0" encoding="UTF-8"?><Delete><Quiet>true</Quiet>` +
                keys
                  .map((k) => `<Object><Key>${k.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</Key></Object>`)
                  .join("") +
                `</Delete>`;
              const md5 = await crypto.subtle.digest("MD5", new TextEncoder().encode(xmlBody));
              const md5B64 = btoa(String.fromCharCode(...new Uint8Array(md5)));
              const delRes = await aws.fetch(`${r2Endpoint}/${r2Bucket}?delete`, {
                method: "POST",
                body: xmlBody,
                headers: {
                  "Content-Type": "application/xml",
                  "Content-MD5": md5B64,
                },
              });
              if (delRes.ok) result.r2_objects_deleted += keys.length;
              else result.r2_objects_failed += keys.length;
            }
          } while (continuationToken);
        } catch (_) {
          // Swallow — DB delete still proceeds; lifecycle rules are the backstop.
        }
      }

      // 3. Delete the company row. Cascades profiles (remaining, if any),
      //    departments, attendance_records, activity_logs, idle_events,
      //    screenshots, agent_heartbeats, notifications, break_logs,
      //    break_types, app_settings, shifts, company_subscriptions,
      //    attendance_regularizations.
      const { error: delErr } = await supabase.from("companies").delete().eq("id", company_id);
      if (delErr) throw delErr;

      return new Response(JSON.stringify({ success: true, ...result }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── UPDATE COMPANY FEATURES ───
    if (action === "update_company_features") {
      const { company_id, features } = data;
      if (!company_id || !Array.isArray(features)) {
        return new Response(JSON.stringify({ error: "company_id and features[] required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { error } = await supabase
        .from("companies")
        .update({ features })
        .eq("id", company_id);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── STOP / START A COMPANY'S AGENTS (remote kill-switch) ───
    // Flips companies.agent_enabled. Connected agents read this via get_config
    // (~60s) and go dormant when false — they stop tracking but stay installed
    // and keep polling, so flipping it back to true auto-resumes them. No
    // uninstall, fully reversible.
    if (action === "set_company_agent_enabled") {
      const { company_id, enabled, reason } = data ?? {};
      if (!company_id || typeof enabled !== "boolean") {
        return new Response(JSON.stringify({ error: "company_id and enabled (boolean) required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const update = enabled
        ? { agent_enabled: true, agent_disabled_reason: null, agent_disabled_at: null, agent_disabled_by: null }
        : {
            agent_enabled: false,
            agent_disabled_reason: (typeof reason === "string" && reason.trim()) || "Disabled by administrator",
            agent_disabled_at: new Date().toISOString(),
            agent_disabled_by: callerId,
          };
      const { error } = await supabase
        .from("companies")
        .update(update)
        .eq("id", company_id);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── GET CURRENT AGENT RELEASE ───
    // Reads the singleton row from agent_release. Used by the superadmin
    // UI to pre-fill the publish form with whatever's currently live.
    if (action === "get_release") {
      const { data: release, error } = await supabase
        .from("agent_release")
        .select("latest_version, download_url, release_notes, released_at, updated_by, download_size_bytes, download_sha256")
        .eq("id", 1)
        .maybeSingle();
      if (error) throw error;
      return new Response(JSON.stringify({ success: true, data: release }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── PUBLISH AGENT RELEASE ───
    // Upserts the singleton agent_release row AND appends a row to
    // agent_release_history for audit + rollback. All connected agents
    // pick up the new latest_version + download_url on their next ~5-min
    // get_config refresh. Until a company admin bumps THEIR
    // min_supported_agent_version, employees see this as available but
    // not forced.
    if (action === "publish_release") {
      const { latest_version, download_url, release_notes, confirm_size, download_sha256 } = data ?? {};
      if (!latest_version || !download_url) {
        return new Response(JSON.stringify({
          error: "latest_version and download_url required",
        }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const v = String(latest_version).trim();
      const u = String(download_url).trim();
      const notes = release_notes ? String(release_notes) : null;
      const now = new Date().toISOString();

      // ── SHA-256 (optional) ───────────────────────────────────────────
      // Not computed here — hashing the full binary server-side on every
      // publish would mean downloading it through the edge function just
      // for this. build.py already prints it after building; the admin
      // pastes it in. Purely informational: lets a customer's IT team
      // pre-approve this exact file in their Application Control (WDAC/
      // AppLocker) policy by hash BEFORE rollout. Loosely validated (64
      // hex chars) so a typo doesn't quietly become a useless hash.
      let sha256: string | null = null;
      if (download_sha256) {
        const candidate = String(download_sha256).trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(candidate)) {
          return new Response(JSON.stringify({
            error: "download_sha256 must be a 64-character hex string (SHA-256).",
          }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        sha256 = candidate;
      }

      // ── HEAD request the URL to capture expected file size ──────────
      // Agent's updater compares this against the downloaded byte count
      // before swapping; if they disagree we know the wrong file is at
      // that URL (the classic mistake: uploading TimeTrackSetup.exe,
      // which is ~35 MB, in place of TimeTrackAgent.exe at ~25 MB).
      //
      // Sanity-range check at publish time too — refuses obviously-wrong
      // file sizes unless admin explicitly confirms with confirm_size:true.
      // Bounds are generous so legitimate growth doesn't get blocked,
      // but tight enough to catch "uploaded the installer by mistake".
      const MIN_REASONABLE_BYTES = 10 * 1024 * 1024;  // 10 MB
      const MAX_REASONABLE_BYTES = 50 * 1024 * 1024;  // 50 MB

      let downloadSizeBytes: number | null = null;
      try {
        const headRes = await fetch(u, { method: "HEAD", redirect: "follow" });
        if (headRes.ok) {
          const cl = headRes.headers.get("content-length");
          if (cl) downloadSizeBytes = Number(cl);
        }
      } catch (_) {
        // HEAD might not be allowed by the storage backend; we just
        // don't get a size. Agent-side validation still catches a
        // wrong file later if download succeeds.
      }

      if (
        downloadSizeBytes != null
        && (downloadSizeBytes < MIN_REASONABLE_BYTES || downloadSizeBytes > MAX_REASONABLE_BYTES)
        && !confirm_size
      ) {
        const mb = (downloadSizeBytes / (1024 * 1024)).toFixed(1);
        return new Response(
          JSON.stringify({
            error: `File at this URL is ${mb} MB, outside the expected 10–50 MB range. `
              + `Check you uploaded TimeTrackAgent.exe (not TimeTrackSetup.exe). `
              + `Resubmit with confirm_size: true to override.`,
            size_bytes: downloadSizeBytes,
          }),
          {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          },
        );
      }

      const { error: upErr } = await supabase
        .from("agent_release")
        .upsert({
          id: 1,
          latest_version: v,
          download_url: u,
          release_notes: notes,
          released_at: now,
          download_size_bytes: downloadSizeBytes,
          download_sha256: sha256,
        }, { onConflict: "id" });
      if (upErr) throw upErr;

      // History is LOAD-BEARING: agent-api serves pinned-version downloads
      // (company min_supported ≠ latest) from this table. A silently-missing
      // row would leave companies pinned to this version unable to ever
      // download it — fail the publish loudly instead of swallowing.
      const { error: histErr } = await supabase.from("agent_release_history").insert({
        version: v,
        download_url: u,
        release_notes: notes,
        published_at: now,
        download_sha256: sha256,
      });
      if (histErr) throw histErr;

      return new Response(
        JSON.stringify({ success: true, size_bytes: downloadSizeBytes, sha256 }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // ─── LIST RELEASE HISTORY ───
    // Returns every publish event, newest first. Powers the "Previous releases"
    // section in the superadmin UI for one-click rollback.
    if (action === "list_releases") {
      const limit = Math.min(Number(data?.limit ?? 50), 200);
      const { data: rows, error } = await supabase
        .from("agent_release_history")
        .select("id, version, download_url, release_notes, published_at, download_sha256")
        .order("published_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true, data: rows ?? [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─── LIST ISSUE REPORTS (cross-tenant) ───
    // User-submitted "Report an issue" entries from every portal (employee /
    // HR / admin). Enriched with the reporter's identity + role + company name
    // so the superadmin can triage and see which portal each report came from.
    // Goes through the service-role client → bypasses the company-scoped RLS on
    // issue_reports (there's deliberately no cross-tenant SELECT policy).
    if (action === "list_issue_reports") {
      const {
        page = 1,
        pageSize = 50,
        status = null,
        company_id = null,
        search = "",
      } = data ?? {};

      const from = (page - 1) * pageSize;
      const to = from + pageSize - 1;

      let q = supabase
        .from("issue_reports")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false })
        .range(from, to);
      if (status) q = q.eq("status", status);
      if (company_id) q = q.eq("company_id", company_id);
      if (search && search.trim()) {
        const term = search.trim().replace(/[%,]/g, "");
        q = q.ilike("message", `%${term}%`);
      }

      const { data: reports, count, error: rErr } = await q;
      if (rErr) throw rErr;

      const rows = reports ?? [];
      const userIds = [...new Set(rows.map((r: any) => r.user_id).filter(Boolean))];
      const companyIds = [...new Set(rows.map((r: any) => r.company_id).filter(Boolean))];

      const [profilesRes, rolesRes, companiesRes, allCompaniesRes, statusRes] = await Promise.all([
        userIds.length
          ? supabase.from("profiles").select("user_id, full_name, email").in("user_id", userIds)
          : Promise.resolve({ data: [] }),
        userIds.length
          ? supabase.from("user_roles").select("user_id, role").in("user_id", userIds)
          : Promise.resolve({ data: [] }),
        companyIds.length
          ? supabase.from("companies").select("id, name").in("id", companyIds)
          : Promise.resolve({ data: [] }),
        supabase.from("companies").select("id, name").order("name"),
        // Status counts across ALL reports (unfiltered) for the summary chips.
        supabase.from("issue_reports").select("status"),
      ]);

      const profileMap = new Map((profilesRes.data ?? []).map((p: any) => [p.user_id, p]));
      const companyMap = new Map((companiesRes.data ?? []).map((c: any) => [c.id, c]));

      // Highest-privilege role decides which "portal" we attribute the report
      // to (a user can hold more than one role). buildRoleMap above omits
      // hr/manager, so use a local priority that ranks them.
      const ISSUE_ROLE_PRIORITY: Record<string, number> = {
        superadmin: 4, admin: 3, hr: 2, manager: 1, employee: 0,
      };
      const roleMap = new Map<string, string>();
      for (const r of (rolesRes.data ?? [])) {
        const cur = roleMap.get(r.user_id);
        if (!cur || (ISSUE_ROLE_PRIORITY[r.role] ?? -1) > (ISSUE_ROLE_PRIORITY[cur] ?? -1)) {
          roleMap.set(r.user_id, r.role);
        }
      }

      const statusCounts: Record<string, number> = {};
      for (const r of (statusRes.data ?? [])) {
        statusCounts[r.status] = (statusCounts[r.status] ?? 0) + 1;
      }

      const enriched = rows.map((r: any) => {
        const prof = profileMap.get(r.user_id) ?? null;
        return {
          ...r,
          reporter_name: prof?.full_name ?? "Unknown",
          reporter_email: prof?.email ?? null,
          reporter_role: roleMap.get(r.user_id) ?? "employee",
          company_name: companyMap.get(r.company_id)?.name ?? "—",
        };
      });

      return new Response(
        JSON.stringify({
          reports: enriched,
          companies: allCompaniesRes.data ?? [],
          total: count ?? 0,
          statusCounts,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // ─── UPDATE ISSUE REPORT STATUS ───
    if (action === "update_issue_report_status") {
      const { id, status } = data ?? {};
      const ALLOWED = ["open", "in_progress", "resolved"];
      if (!id || !ALLOWED.includes(status)) {
        return new Response(JSON.stringify({ error: "id and a valid status are required" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      const { error } = await supabase
        .from("issue_reports")
        .update({ status })
        .eq("id", id);
      if (error) throw error;
      return new Response(JSON.stringify({ success: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unknown action" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
