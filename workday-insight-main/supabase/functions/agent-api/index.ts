  import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
  import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";

  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  };

  // Upload URLs in pending_commands expire 1h after the agent fetches them.
  // We generate them at poll time (here), not at command-insert time, so a
  // slow agent doesn't time out before it sees the command.
  const UPLOAD_PRESIGN_TTL_SECONDS = 3600;

  // ── AI tool detection catalog (served to the TimeTrackAiUsage process) ──
  //
  // Shipped from the server so a NEW AI TOOL NEEDS NO AGENT REBUILD — deploy
  // this function and every tracker picks the entry up on its next
  // check_ai_usage (~5 min). The agent carries a copy of this same list as a
  // fallback for when the server is unreachable at boot.
  //
  // `tool` MUST match the canonical names in src/lib/aiTools.ts (and hence the
  // `tool` column on ai_seat_allocations) or usage won't join against seats.
  //
  // How each field is matched by the agent — see agent/ai_usage_process.py:
  //   processes      exe basename (no .exe), case-insensitive exact match
  //   path_contains  when present, the process's FULL exe path must also
  //                  contain one of these fragments. This is what tells two
  //                  tools that ship the same exe name apart — Claude Code
  //                  (…\npm\claude.exe) vs the Claude desktop app
  //                  (…\AnthropicClaude\…\claude.exe). Without it a single
  //                  process matches both entries and its time is counted
  //                  twice under two tool names.
  //   cmdline        substring of the process command line, ONLY for processes
  //                  whose exe is in `hosts` (node/python-hosted CLIs). The
  //                  command line is matched then DISCARDED — never stored.
  //   hosts          exe basenames that may host a CLI (node, python, …)
  //   titles         substrings of the foreground window title. For browsers
  //                  this is how a ChatGPT/Claude tab is recognized WITHOUT
  //                  reading any URL (tab titles only).
  //   trace_globs    local trace/session files the tool writes on every turn.
  //                  The agent stats mtime ONLY — contents are never read.
  //   kind           "app"    → foreground focus counts as ACTIVE usage
  //                  "ide"    → foreground focus counts as PRESENT (AI-enabled
  //                             time), never active: an open editor is not
  //                             proof of AI use. CPU-active/trace hits still
  //                             promote it to background.
  //                  "daemon" → never foreground (language servers); presence
  //                             only, CPU activity promotes to background.
  //
  // ORDER IS SIGNIFICANT — the agent takes the FIRST matching entry per
  // process, so the most specific entry for an ambiguous exe name goes first.
  // Claude Desktop and Claude Code both run a "claude.exe": the desktop app
  // has one stable install dir (…\AnthropicClaude\…) while Claude Code ships
  // from several (VS Code extension native-binary, npm, ~/.local/bin), so the
  // DESKTOP is pinned by path and Claude Code is the catch-all. Verified on a
  // real machine, where Claude Code lives at …\.vscode\extensions\
  // anthropic.claude-code-*\resources\native-binary\claude.exe.
  const AI_TOOL_CATALOG = [
    {
      tool: "Claude",
      kind: "app",
      processes: ["claude"],
      path_contains: ["anthropicclaude"],
      titles: ["claude"],
      trace_globs: [],
    },
    {
      tool: "Claude Code",
      kind: "app",
      processes: ["claude"],
      hosts: ["node"],
      cmdline: ["claude-code", "@anthropic-ai/claude"],
      titles: ["claude code"],
      trace_globs: ["~/.claude/projects/**/*.jsonl"],
    },
    {
      tool: "ChatGPT",
      kind: "app",
      processes: ["chatgpt"],
      titles: ["chatgpt"],
      trace_globs: [],
    },
    {
      tool: "GitHub Copilot",
      kind: "daemon",
      // The Copilot language server / agent sits resident inside the editor.
      // Presence is NOT usage — this is why `kind: daemon` exists.
      processes: ["copilot-language-server", "copilot-agent"],
      hosts: ["node"],
      cmdline: ["copilot-language-server", "copilot-agent", "github.copilot"],
      titles: [],
      trace_globs: [],
    },
    {
      tool: "Cursor",
      kind: "ide",
      processes: ["cursor"],
      titles: ["cursor"],
      trace_globs: [],
    },
    {
      tool: "Windsurf",
      kind: "ide",
      processes: ["windsurf"],
      titles: ["windsurf"],
      trace_globs: [],
    },
    {
      tool: "Gemini",
      kind: "app",
      processes: [],
      titles: ["gemini"],
      trace_globs: [],
    },
    {
      tool: "Perplexity",
      kind: "app",
      processes: ["perplexity"],
      titles: ["perplexity"],
      trace_globs: [],
    },
  ];

  // Foreground window titles are only trusted as AI-tool evidence when the
  // foreground app is one of these browsers (a tab title) or the tool's own
  // process. Without this, an editor with "chatgpt-client.ts" open would be
  // counted as ChatGPT usage.
  const AI_BROWSER_PROCESSES = ["chrome", "msedge", "firefox", "brave", "opera", "arc", "vivaldi"];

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

  async function signR2PutUrl(
    r2: { aws: AwsClient; endpoint: string; bucket: string },
    key: string,
    ttlSeconds: number,
  ): Promise<string> {
    const url = `${r2.endpoint}/${r2.bucket}/${key}?X-Amz-Expires=${ttlSeconds}`;
    const signed = await r2.aws.sign(
      new Request(url, { method: "PUT" }),
      { aws: { signQuery: true } },
    );
    return signed.url;
  }

  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    try {
      const authHeader = req.headers.get("authorization");
      if (!authHeader?.startsWith("Bearer ")) {
        return new Response(JSON.stringify({ error: "Missing API key" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const apiKey = authHeader.replace("Bearer ", "");

      const supabase = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
      );

      // Validate API key. agent_api_key is now unique per (company_id, key)
      // — matching by value (instead of a fixed key='agent_api_key' single
      // global row) is what lets this resolve straight to the tenant the
      // key belongs to, with no company_id needed from the agent itself.
      const { data: setting } = await supabase
        .from("app_settings")
        .select("company_id")
        .eq("key", "agent_api_key")
        .eq("value", apiKey)
        .maybeSingle();

      if (!setting) {
        return new Response(JSON.stringify({ error: "Invalid API key" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const body = await req.json();
      const { action, user_id, data: payload } = body;

      if (!action || !user_id) {
        return new Response(JSON.stringify({ error: "Missing action or user_id" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Cap blast radius: confirm user_id actually belongs to the tenant this
      // key authenticates for. Without this, a leaked Company A key could
      // still be used to post data as any Company B employee just by naming
      // their user_id in the body — the key alone doesn't scope anything
      // unless it's cross-checked against who it's claiming to act as.
      const { data: callerProfile } = await supabase
        .from("profiles")
        .select("company_id")
        .eq("user_id", user_id)
        .maybeSingle();

      if (!callerProfile || callerProfile.company_id !== setting.company_id) {
        return new Response(JSON.stringify({ error: "Invalid API key" }), {
          status: 403,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Skip the heartbeat upsert for pure-read actions called once at agent
      // startup, before the heartbeat loop begins. Real check_status follows
      // within HEARTBEAT_INTERVAL_SECONDS and will update last_seen_at then.
      // check_live_view is polled every 3-5s by the *separate*
      // TimeTrackLiveView process, not the main agent — if it bumped
      // last_seen_at, a dead/crashed main agent could look "online" purely
      // because the live-view process is still polling. Keep it excluded.
      // check_app_usage / log_app_usage come from the *separate*
      // TimeTrackAppUsage process for the same reason: liveness is the main
      // agent's heartbeat's job, and a background tracker must never make a
      // dead main agent look alive. check_ai_usage / log_ai_usage are the
      // same story again for the TimeTrackAiUsage process.
      const HEARTBEAT_SKIP = new Set([
        "get_break_types",
        "get_config",
        "check_live_view",
        "live_view_ack",
        "check_app_usage",
        "log_app_usage",
        "check_ai_usage",
        "log_ai_usage",
      ]);
      if (!HEARTBEAT_SKIP.has(action)) {
        // agent_state lets the admin panel distinguish "agent installed and
        // waiting for shift" from "agent crashed" — older agents that don't
        // send it leave the column null, which the frontend treats as
        // "tracking" (back-compat default).
        const heartbeatRow: Record<string, any> = {
          user_id,
          last_seen_at: new Date().toISOString(),
          agent_version: payload?.agent_version ?? null,
          hostname: payload?.hostname ?? null,
        };
        if (typeof payload?.agent_state === "string") {
          heartbeatRow.agent_state = payload.agent_state;
        }
        await supabase.from("agent_heartbeats").upsert(heartbeatRow, {
          onConflict: "user_id",
        });
      }

      let result: any = null;

      // ─── GET_BREAK_TYPES ───
      if (action === "get_break_types") {
        // Get the employee's company_id
        const { data: profile } = await supabase
          .from("profiles")
          .select("company_id")
          .eq("user_id", user_id)
          .single();

        let q = supabase
          .from("break_types")
          .select("id, name")
          .eq("is_active", true);
        if (profile?.company_id) q = q.eq("company_id", profile.company_id);
        const { data: breakTypes, error } = await q.order("name");
        if (error) throw error;
        result = breakTypes;

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── GET_CONFIG ───
      if (action === "get_config") {
        const { data: settings, error } = await supabase
          .from("app_settings")
          .select("key, value")
          .in("key", ["daily_break_allowance_minutes", "idle_threshold_minutes", "screenshot_interval_minutes", "screenshot_random_enabled", "shift_start_time", "shift_end_time", "expected_hours_per_day"]);
        if (error) throw error;

        const config: Record<string, any> = {};
        for (const s of settings ?? []) {
          // Convert minutes to seconds for the agent
          if (s.key === "idle_threshold_minutes") {
            config["idle_threshold_seconds"] = String(Number(s.value) * 60);
          } else if (s.key === "screenshot_interval_minutes") {
            config["screenshot_interval_seconds"] = String(Number(s.value) * 60);
          } else {
            config[s.key] = s.value;  // shift_start_time, shift_end_time, expected_hours_per_day, etc.
          }
        }

        // Per-company feature flags + per-employee calendar
        const { data: profile } = await supabase
          .from("profiles")
          .select("company_id, shift_id")
          .eq("user_id", user_id)
          .single();

        // Screenshots feature flag + per-company shift grace windows.
        // Grace columns live on `companies` (not `app_settings`) so they're
        // properly per-tenant by primary-key scoping. Defaults below match
        // the column defaults on the migration — kept here so older DBs
        // without the columns still produce a working response.
        if (profile?.company_id) {
          const { data: company } = await supabase
            .from("companies")
            .select("features, shift_early_grace_minutes, shift_late_grace_minutes, shift_overtime_extension_minutes, agent_enabled, agent_disabled_reason, min_supported_agent_version")
            .eq("id", profile.company_id)
            .single();
          const features: string[] = company?.features ?? [];
          config["screenshots_enabled"] = features.includes("screenshots") ? "true" : "false";
          // Jiggler (injected-input) detection is a per-company feature.
          // Off → agent mode "off" (no detection, toasts, or flags). On →
          // default "shadow"; an explicit app_settings row (copied into
          // `config` by the settings loop above) can still raise it to
          // "enforce" — only the kill takes precedence over it.
          if (!features.includes("jiggler_detection")) {
            config["injected_input_detection_mode"] = "off";
          } else if (!config["injected_input_detection_mode"]) {
            config["injected_input_detection_mode"] = "shadow";
          }
          // Read once at boot by the *separate* TimeTrackLiveView process
          // (not this loop) to decide whether to poll check_live_view at
          // all. See LIVE_SCREEN_VIEW_PLAN.md.
          config["live_view_enabled"] = features.includes("live_view") ? "true" : "false";
          config["shift_early_grace_minutes"] = company?.shift_early_grace_minutes ?? 30;
          config["shift_late_grace_minutes"] = company?.shift_late_grace_minutes ?? 60;
          config["shift_overtime_extension_minutes"] = company?.shift_overtime_extension_minutes ?? 60;
          // Superadmin kill-switch. agent_enabled === false → agent goes dormant
          // (stops tracking) but stays installed + polling so it auto-resumes
          // when re-enabled. Older DBs without the column return undefined →
          // defaults to active, so behavior is unchanged.
          config["agent_active"] = company?.agent_enabled === false ? "false" : "true";
          config["agent_disabled_reason"] = company?.agent_disabled_reason ?? null;
          config["min_supported_agent_version"] = company?.min_supported_agent_version ?? null;
        } else {
          config["screenshots_enabled"] = "true";
          config["live_view_enabled"] = "false";
          config["injected_input_detection_mode"] = "off";
          config["shift_early_grace_minutes"] = 30;
          config["shift_late_grace_minutes"] = 60;
          config["shift_overtime_extension_minutes"] = 60;
          config["agent_active"] = "true";
          config["agent_disabled_reason"] = null;
          config["min_supported_agent_version"] = null;
        }

        // Current agent release (published by superadmin). The latest_version
        // comes from the singleton agent_release table — there's one binary
        // per release for all tenants. min_supported_agent_version lives on
        // `companies` (read above) so each company controls when their
        // employees get forced to update, scoped by the agent's company_id.
        const { data: release } = await supabase
          .from("agent_release")
          .select("latest_version, download_url, download_size_bytes")
          .eq("id", 1)
          .maybeSingle();
        if (release) {
          config["latest_agent_version"] = release.latest_version ?? null;

          // The download served here is what the updater INSTALLS when the
          // force-update path fires — and that path is gated per company by
          // min_supported_agent_version. Serve the binary for THAT version,
          // not blindly the latest: otherwise a company pinned to 1.1.6
          // whose agent hits the force path (fresh install, machine off
          // during the rollout) gets pushed to a version its admin never
          // applied — and then loops, since the installed version still
          // ≠ min_supported.
          const targetVersion =
            typeof config["min_supported_agent_version"] === "string"
              ? (config["min_supported_agent_version"] as string).trim()
              : null;
          if (!targetVersion || targetVersion === (release.latest_version ?? "").trim()) {
            config["agent_download_url"] = release.download_url ?? null;
            // Expected file size — used by the updater to detect "wrong
            // file uploaded" before swapping the live binary. Null if
            // publish-time HEAD failed; agent falls back to PE-magic
            // validation alone.
            config["agent_download_size_bytes"] = release.download_size_bytes ?? null;
          } else {
            const { data: hist } = await supabase
              .from("agent_release_history")
              .select("download_url")
              .eq("version", targetVersion)
              .order("published_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            // No archived binary for the pinned version → serve no download
            // at all. The agent's modal flow backs off and retries later;
            // delivering the wrong version is worse than a delayed update.
            config["agent_download_url"] = hist?.download_url ?? null;
            // History rows don't carry a size — agent falls back to
            // PE-magic validation.
            config["agent_download_size_bytes"] = null;
          }
        }

        // Working days + shift times from the employee's assigned shift.
        // Defaults preserve current behavior for employees without an assigned shift_id.
        // Per-employee shift_start_time/shift_end_time override the global app_settings
        // values pulled earlier — important for night-shift employees (e.g., 18:00-03:00)
        // whose anchor day differs from the calendar day.
        let workingDays: string[] = ["mon", "tue", "wed", "thu", "fri"];
        if (profile?.shift_id) {
          const { data: shift } = await supabase
            .from("shifts")
            .select("working_days, start_time, end_time")
            .eq("id", profile.shift_id)
            .single();
          if (shift?.working_days?.length) {
            workingDays = shift.working_days;
          }
          if (shift?.start_time) {
            config["shift_start_time"] = String(shift.start_time).slice(0, 5); // HH:MM
          }
          if (shift?.end_time) {
            config["shift_end_time"] = String(shift.end_time).slice(0, 5);
          }
        }
        config["working_days"] = workingDays;

        // Upcoming holidays for the company (next 90 days from today).
        // Agent caches and re-fetches hourly, so 90 days is plenty of buffer.
        let holidays: { date: string; name: string }[] = [];
        if (profile?.company_id) {
          const today = new Date();
          const horizon = new Date();
          horizon.setDate(today.getDate() + 90);
          const todayStr = today.toISOString().slice(0, 10);
          const horizonStr = horizon.toISOString().slice(0, 10);

          const { data: hols } = await supabase
            .from("company_holidays")
            .select("holiday_date, name")
            .eq("company_id", profile.company_id)
            .gte("holiday_date", todayStr)
            .lte("holiday_date", horizonStr)
            .order("holiday_date");

          holidays = (hols ?? []).map((h: any) => ({
            date: h.holiday_date,
            name: h.name,
          }));
        }
        config["holidays"] = holidays;

        // ── Pending agent commands (upload_logs, force_update) ──────
        // Atomic UPDATE..RETURNING transitions any pending commands for
        // this user to 'running' and stamps picked_up_at. This claim does
        // NOT depend on R2 — only the upload_logs presign step below
        // does — so a force_update command still reaches the agent even
        // if R2 is ever misconfigured (it has nothing to do with R2).
        const { data: picked, error: pickedErr } = await supabase
          .from("agent_commands")
          .update({
            status: "running",
            picked_up_at: new Date().toISOString(),
          })
          .eq("user_id", user_id)
          .eq("status", "pending")
          .gt("expires_at", new Date().toISOString())
          .select("id, command, params, upload_key");

        if (pickedErr) console.error(`[get_config] picked update failed:`, pickedErr);
        console.log(`[get_config] user=${user_id} picked ${picked?.length ?? 0} command(s)`);

        const r2 = makeR2Client();
        const pendingCommands: any[] = [];
        for (const cmd of picked ?? []) {
          console.log(`[get_config] processing cmd=${cmd.id} type=${cmd.command} key=${cmd.upload_key}`);
          if (cmd.command === "force_update") {
            // No presign step needed — the agent just needs to know one
            // is pending; it re-derives the download URL from its own
            // already-fetched config (min_supported_agent_version /
            // agent_download_url), same as the normal update flow.
            pendingCommands.push({ id: cmd.id, command: cmd.command, params: cmd.params ?? {} });
          } else if (cmd.command === "upload_logs" && cmd.upload_key) {
            if (!r2) {
              // Can't presign without R2 — release the claim back to
              // pending so a later poll (once R2 is configured) retries
              // it instead of losing it in 'running' limbo forever.
              console.warn(`[get_config] R2 not configured, releasing cmd=${cmd.id} back to pending`);
              await supabase.from("agent_commands")
                .update({ status: "pending", picked_up_at: null })
                .eq("id", cmd.id);
              continue;
            }
            try {
              const uploadUrl = await signR2PutUrl(
                r2, cmd.upload_key, UPLOAD_PRESIGN_TTL_SECONDS,
              );
              console.log(`[get_config] signed url for cmd=${cmd.id}`);
              pendingCommands.push({
                id: cmd.id,
                command: cmd.command,
                params: cmd.params ?? {},
                upload_url: uploadUrl,
              });
            } catch (e) {
              console.error(`[get_config] signR2PutUrl failed cmd=${cmd.id}:`, e);
              await supabase.from("agent_commands")
                .update({ status: "pending", picked_up_at: null })
                .eq("id", cmd.id);
            }
          } else {
            console.warn(`[get_config] skipped cmd=${cmd.id} — unknown type or missing upload_key`);
          }
        }
        config["pending_commands"] = pendingCommands;
        console.log(`[get_config] returning ${pendingCommands.length} pending_commands`);

        result = config;

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── CHECK_LIVE_VIEW ───
      // Polled every 3-5s by the standalone TimeTrackLiveView process only
      // (never by the main agent). Deliberately its own tiny action rather
      // than folded into get_config, so it stays cheap even at that cadence.
      // See LIVE_SCREEN_VIEW_PLAN.md.
      if (action === "check_live_view") {
        const { data: session } = await supabase
          .from("live_view_sessions")
          .select("id, status, expires_at")
          .eq("target_user_id", user_id)
          .in("status", ["requested", "active"])
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (session) {
          result = { active: true, session_id: session.id, expires_at: session.expires_at };
        } else {
          // Piggyback the per-company feature flag on the no-session branch
          // only (an open session already implies the feature is on, so the
          // in-session path stays a single read). Lets the TimeTrackLiveView
          // process gate itself on this cheap action instead of get_config —
          // get_config has side effects (it claims pending agent_commands),
          // so it must never be polled by anything but the main agent.
          let featureEnabled = false;
          const { data: lvProfile } = await supabase
            .from("profiles")
            .select("company_id")
            .eq("user_id", user_id)
            .maybeSingle();
          if (lvProfile?.company_id) {
            const { data: lvCompany } = await supabase
              .from("companies")
              .select("features")
              .eq("id", lvProfile.company_id)
              .maybeSingle();
            featureEnabled = ((lvCompany?.features as string[] | null) ?? []).includes("live_view");
          }
          result = { active: false, feature_enabled: featureEnabled };
        }

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── LIVE_VIEW_ACK ───
      // Sent once by the TimeTrackLiveView process when a session's FIRST
      // frame actually goes out (WS broadcast or R2 upload). Flips the row
      // from 'requested' to 'active' — the distinction the schema reserved
      // from day one — so the admin panel can tell "agent is streaming"
      // apart from "agent never picked the session up" instead of showing a
      // stale frame with a LIVE badge. In HEARTBEAT_SKIP because it comes
      // from the standalone live-view process: liveness signals must only
      // ever come from the main agent (see comment above).
      if (action === "live_view_ack") {
        const sessionId = payload?.session_id;
        if (sessionId) {
          await supabase
            .from("live_view_sessions")
            .update({ status: "active", started_at: new Date().toISOString() })
            .eq("id", sessionId)
            .eq("target_user_id", user_id)
            .eq("status", "requested");
        }
        return new Response(JSON.stringify({ success: true, data: {} }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── CHECK_APP_USAGE ───
      // Polled at a slow cadence (minutes, not seconds) by the standalone
      // TimeTrackAppUsage process only — never by the main agent. Returns
      // the feature flag plus exactly the calendar-gate inputs the tracker
      // needs to decide "am I inside a shift window right now" locally.
      // Deliberately its own action instead of get_config: get_config has
      // side effects (it claims pending agent_commands), so it must never
      // be polled by anything but the main agent. See APP_USAGE_TRACKING_PLAN.md.
      if (action === "check_app_usage") {
        const { data: auProfile } = await supabase
          .from("profiles")
          .select("company_id, shift_id")
          .eq("user_id", user_id)
          .maybeSingle();

        let featureEnabled = false;
        let agentActive = true;
        let earlyGrace = 30;
        let lateGrace = 60;
        if (auProfile?.company_id) {
          const { data: auCompany } = await supabase
            .from("companies")
            .select("features, agent_enabled, shift_early_grace_minutes, shift_late_grace_minutes")
            .eq("id", auProfile.company_id)
            .maybeSingle();
          featureEnabled = ((auCompany?.features as string[] | null) ?? []).includes("app_usage");
          // Honor the superadmin kill-switch: a soft-disabled company must
          // stop app-usage capture along with everything else.
          agentActive = auCompany?.agent_enabled !== false;
          earlyGrace = auCompany?.shift_early_grace_minutes ?? 30;
          lateGrace = auCompany?.shift_late_grace_minutes ?? 60;
        }

        if (!featureEnabled || !agentActive) {
          // Cheap early exit — dormant trackers poll this branch fleet-wide,
          // so it must not fan out into shift/holiday reads.
          result = { feature_enabled: featureEnabled && agentActive };
          return new Response(JSON.stringify({ success: true, data: result }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // Global defaults (same keys get_config reads), overridden by the
        // employee's assigned shift below — mirrors get_config's precedence.
        const { data: auSettings } = await supabase
          .from("app_settings")
          .select("key, value")
          .in("key", ["shift_start_time", "shift_end_time", "idle_threshold_minutes"]);
        let shiftStart: string | null = null;
        let shiftEnd: string | null = null;
        let idleSeconds = 600;
        for (const s of auSettings ?? []) {
          if (s.key === "shift_start_time") shiftStart = s.value;
          if (s.key === "shift_end_time") shiftEnd = s.value;
          if (s.key === "idle_threshold_minutes") idleSeconds = Number(s.value) * 60 || 600;
        }

        let workingDays: string[] = ["mon", "tue", "wed", "thu", "fri"];
        if (auProfile?.shift_id) {
          const { data: auShift } = await supabase
            .from("shifts")
            .select("working_days, start_time, end_time")
            .eq("id", auProfile.shift_id)
            .maybeSingle();
          if (auShift?.working_days?.length) workingDays = auShift.working_days;
          if (auShift?.start_time) shiftStart = String(auShift.start_time).slice(0, 5);
          if (auShift?.end_time) shiftEnd = String(auShift.end_time).slice(0, 5);
        }

        let holidays: { date: string; name: string }[] = [];
        if (auProfile?.company_id) {
          const today = new Date().toISOString().slice(0, 10);
          const horizon = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
          const { data: hols } = await supabase
            .from("company_holidays")
            .select("holiday_date, name")
            .eq("company_id", auProfile.company_id)
            .gte("holiday_date", today)
            .lte("holiday_date", horizon)
            .order("holiday_date");
          holidays = (hols ?? []).map((h: any) => ({ date: h.holiday_date, name: h.name }));
        }

        result = {
          feature_enabled: true,
          idle_threshold_seconds: idleSeconds,
          shift_start_time: shiftStart,
          shift_end_time: shiftEnd,
          working_days: workingDays,
          holidays,
          shift_early_grace_minutes: earlyGrace,
          shift_late_grace_minutes: lateGrace,
        };

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── LOG_APP_USAGE ───
      // One batched upload every ~5 min per agent from the standalone
      // TimeTrackAppUsage process: { batch_id, buckets: [{day, hour,
      // app_name, seconds, titles}] }. All aggregation/merging/validation
      // lives in the log_app_usage_batch SQL function (additive upserts +
      // batch_id replay dedupe) — see the app_usage_tracking migration.
      if (action === "log_app_usage") {
        const batchId = payload?.batch_id;
        const buckets = payload?.buckets;
        if (typeof batchId !== "string" || !Array.isArray(buckets)) {
          return new Response(JSON.stringify({ error: "Missing batch_id or buckets" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (buckets.length === 0) {
          return new Response(JSON.stringify({ success: true, data: { accepted: true, duplicate: false } }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (buckets.length > 400) {
          return new Response(JSON.stringify({ error: "Too many buckets (max 400)" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const { data: auProfile } = await supabase
          .from("profiles")
          .select("company_id")
          .eq("user_id", user_id)
          .maybeSingle();
        if (!auProfile?.company_id) {
          return new Response(JSON.stringify({ error: "No company for user" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // Gate writes on the feature flag too: a tracker mid-flush when the
        // admin turns the feature off (or with a stale offline queue) must
        // not keep landing data. Accepted-but-dropped, so the agent dequeues.
        const { data: auCompany } = await supabase
          .from("companies")
          .select("features")
          .eq("id", auProfile.company_id)
          .maybeSingle();
        const auEnabled = ((auCompany?.features as string[] | null) ?? []).includes("app_usage");
        if (!auEnabled) {
          return new Response(JSON.stringify({ success: true, data: { accepted: true, dropped: true } }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const { data: inserted, error: auErr } = await supabase.rpc("log_app_usage_batch", {
          p_batch_id: batchId,
          p_company_id: auProfile.company_id,
          p_user_id: user_id,
          p_buckets: buckets,
        });
        if (auErr) throw auErr;

        result = { accepted: true, duplicate: inserted === false };
        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── CHECK_AI_USAGE ───
      // Polled by the standalone TimeTrackAiUsage process. Returns whether
      // this user is tracked, the calendar-gate inputs it needs to decide
      // "am I inside a shift window", and the AI tool detection catalog.
      //
      // TWO gates, both must pass:
      //   1. company has the 'ai_usage' feature flag (superadmin), and the
      //      company isn't soft-disabled by the agent kill-switch;
      //   2. the user holds at least one ai_seat_allocations row — allocating
      //      a seat IS the tracking opt-in (see migration 20260714030000).
      //
      // Deliberately its own action instead of get_config: get_config has side
      // effects (it claims pending agent_commands), so it must never be polled
      // by anything but the main agent. Same rule as check_app_usage.
      if (action === "check_ai_usage") {
        const { data: aiProfile } = await supabase
          .from("profiles")
          .select("company_id, shift_id")
          .eq("user_id", user_id)
          .maybeSingle();

        let featureEnabled = false;
        let agentActive = true;
        let earlyGrace = 30;
        let lateGrace = 60;
        if (aiProfile?.company_id) {
          const { data: aiCompany } = await supabase
            .from("companies")
            .select("features, agent_enabled, shift_early_grace_minutes, shift_late_grace_minutes")
            .eq("id", aiProfile.company_id)
            .maybeSingle();
          featureEnabled = ((aiCompany?.features as string[] | null) ?? []).includes("ai_usage");
          agentActive = aiCompany?.agent_enabled !== false;
          earlyGrace = aiCompany?.shift_early_grace_minutes ?? 30;
          lateGrace = aiCompany?.shift_late_grace_minutes ?? 60;
        }

        // Gate 2: no seat allocated → not tracked, even with the feature on.
        let hasSeat = false;
        if (featureEnabled && agentActive && aiProfile?.company_id) {
          const { data: seat } = await supabase
            .from("ai_seat_allocations")
            .select("id")
            .eq("company_id", aiProfile.company_id)
            .eq("user_id", user_id)
            .limit(1)
            .maybeSingle();
          hasSeat = !!seat;
        }

        if (!featureEnabled || !agentActive || !hasSeat) {
          // Cheap early exit — dormant trackers poll this branch fleet-wide,
          // so it must not fan out into shift/holiday reads.
          result = { feature_enabled: false };
          return new Response(JSON.stringify({ success: true, data: result }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // Global defaults (same keys get_config reads), overridden by the
        // employee's assigned shift below — mirrors get_config's precedence.
        const { data: aiSettings } = await supabase
          .from("app_settings")
          .select("key, value")
          .in("key", ["shift_start_time", "shift_end_time", "idle_threshold_minutes"]);
        let shiftStart: string | null = null;
        let shiftEnd: string | null = null;
        let idleSeconds = 600;
        for (const s of aiSettings ?? []) {
          if (s.key === "shift_start_time") shiftStart = s.value;
          if (s.key === "shift_end_time") shiftEnd = s.value;
          if (s.key === "idle_threshold_minutes") idleSeconds = Number(s.value) * 60 || 600;
        }

        let workingDays: string[] = ["mon", "tue", "wed", "thu", "fri"];
        if (aiProfile?.shift_id) {
          const { data: aiShift } = await supabase
            .from("shifts")
            .select("working_days, start_time, end_time")
            .eq("id", aiProfile.shift_id)
            .maybeSingle();
          if (aiShift?.working_days?.length) workingDays = aiShift.working_days;
          if (aiShift?.start_time) shiftStart = String(aiShift.start_time).slice(0, 5);
          if (aiShift?.end_time) shiftEnd = String(aiShift.end_time).slice(0, 5);
        }

        let holidays: { date: string; name: string }[] = [];
        {
          const today = new Date().toISOString().slice(0, 10);
          const horizon = new Date(Date.now() + 90 * 86400_000).toISOString().slice(0, 10);
          const { data: hols } = await supabase
            .from("company_holidays")
            .select("holiday_date, name")
            .eq("company_id", aiProfile!.company_id)
            .gte("holiday_date", today)
            .lte("holiday_date", horizon)
            .order("holiday_date");
          holidays = (hols ?? []).map((h: any) => ({ date: h.holiday_date, name: h.name }));
        }

        result = {
          feature_enabled: true,
          idle_threshold_seconds: idleSeconds,
          shift_start_time: shiftStart,
          shift_end_time: shiftEnd,
          working_days: workingDays,
          holidays,
          shift_early_grace_minutes: earlyGrace,
          shift_late_grace_minutes: lateGrace,
          // Server-delivered so a new AI tool needs no agent rebuild.
          tool_catalog: AI_TOOL_CATALOG,
          browser_processes: AI_BROWSER_PROCESSES,
        };

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── LOG_AI_USAGE ───
      // One batched upload every ~5 min from the standalone TimeTrackAiUsage
      // process: { batch_id, buckets: [{day, hour, tool, active_seconds,
      // background_seconds, present_seconds}] }. The three counters are stored
      // separately and never blended — see the ai_usage_logs migration.
      // Aggregation/validation/replay-dedupe live in log_ai_usage_batch.
      if (action === "log_ai_usage") {
        const batchId = payload?.batch_id;
        const buckets = payload?.buckets;
        if (typeof batchId !== "string" || !Array.isArray(buckets)) {
          return new Response(JSON.stringify({ error: "Missing batch_id or buckets" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (buckets.length === 0) {
          return new Response(JSON.stringify({ success: true, data: { accepted: true, duplicate: false } }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }
        if (buckets.length > 400) {
          return new Response(JSON.stringify({ error: "Too many buckets (max 400)" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const { data: aiProfile } = await supabase
          .from("profiles")
          .select("company_id")
          .eq("user_id", user_id)
          .maybeSingle();
        if (!aiProfile?.company_id) {
          return new Response(JSON.stringify({ error: "No company for user" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        // Re-check BOTH gates on write: a tracker mid-flush when the admin
        // removes the last seat (or the superadmin kills the feature), or one
        // replaying a stale offline queue, must not keep landing data.
        // Accepted-but-dropped, so the agent dequeues instead of retrying.
        const { data: aiCompany } = await supabase
          .from("companies")
          .select("features")
          .eq("id", aiProfile.company_id)
          .maybeSingle();
        const aiEnabled = ((aiCompany?.features as string[] | null) ?? []).includes("ai_usage");
        let aiHasSeat = false;
        if (aiEnabled) {
          const { data: seat } = await supabase
            .from("ai_seat_allocations")
            .select("id")
            .eq("company_id", aiProfile.company_id)
            .eq("user_id", user_id)
            .limit(1)
            .maybeSingle();
          aiHasSeat = !!seat;
        }
        if (!aiEnabled || !aiHasSeat) {
          return new Response(JSON.stringify({ success: true, data: { accepted: true, dropped: true } }), {
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const { data: aiInserted, error: aiErr } = await supabase.rpc("log_ai_usage_batch", {
          p_batch_id: batchId,
          p_company_id: aiProfile.company_id,
          p_user_id: user_id,
          p_buckets: buckets,
        });
        if (aiErr) throw aiErr;

        result = { accepted: true, duplicate: aiInserted === false };
        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── PUNCH_IN ───
      // Always produce a fresh row + activity_log on every punch_in. If a
      // stale 'active' row is found (unclean shutdown, missed punch_out,
      // network drop during session-end), close it first via the same
      // clamp logic punch_out uses — without this, the handler used to
      // hand back the stale id silently, leaving the agent referencing a
      // row that subsequent idle_start/screenshot calls couldn't act on
      // ("No active attendance session" 400s) and producing orphan
      // sessions that never closed.
      if (action === "punch_in") {
        // Close ALL stale 'active' rows, not just one. A concurrent double
        // punch_in (agent boot race) can leave more than one active row;
        // .maybeSingle() returns null on >1 and would close none, letting
        // duplicates accumulate and breaking every later screenshot/idle
        // lookup. Loop-close each active row before inserting the fresh one.
        const { data: staleRows } = await supabase
          .from("attendance_records")
          .select("id, punch_in")
          .eq("user_id", user_id)
          .eq("status", "active");

        for (const stale of staleRows ?? []) {
          const { data: lastActivity } = await supabase
            .rpc("get_last_activity", { _attendance_id: stale.id });
          const closeTime = lastActivity
            ? new Date(lastActivity as string)
            : new Date();
          const totalHours = Math.max(
            0,
            Math.round(
              ((closeTime.getTime() - new Date(stale.punch_in).getTime()) / 3600000) * 100
            ) / 100
          );

          await supabase
            .from("attendance_records")
            .update({
              punch_out: closeTime.toISOString(),
              punch_out_reason: "auto_replaced",
              status: "completed",
              total_hours: totalHours,
              effective_hours: totalHours,
            })
            .eq("id", stale.id);
        }

        const { data: record, error } = await supabase
          .from("attendance_records")
          .insert({
            user_id,
            punch_in: new Date().toISOString(),
            status: "active",
            current_task: payload?.current_task ?? null,
          })
          .select()
          .single();
        if (error) throw error;
        result = record;

        await supabase.from("activity_logs").insert({
          user_id,
          action: "punch_in",
          details: { source: "agent", ...(payload ?? {}) },
        });

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── PUNCH_OUT ───
      // Reason categorization decides the timestamp source:
      //   • USER_INITIATED — agent observed the close (user clicked logout,
      //     clean WM_QUERYENDSESSION, etc.). Use `now()` — it's accurate.
      //   • Everything else is system-inferred (laptop slept, late grace
      //     expired, overtime popup timed out, next-launch orphan cleanup,
      //     admin force-close). Clamp via get_last_activity() so we don't
      //     credit time the user wasn't actually working.
      if (action === "punch_out") {
        // Most-recent active row gets the real reason/totals. If a boot race
        // left >1 active row, .maybeSingle() returns null and punch_out would
        // silently no-op (session left open) — order by punch_in desc + limit 1.
        const { data: activeRecord } = await supabase
          .from("attendance_records")
          .select("id, punch_in")
          .eq("user_id", user_id)
          .eq("status", "active")
          .order("punch_in", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (activeRecord) {
          const punchIn = new Date(activeRecord.punch_in);
          const now = new Date();
          const reason = (payload?.reason as string) ?? "user_logout";

          const USER_INITIATED = new Set([
            "user_logout",
            "user_logoff",
            "system_shutdown",
            "process_exit",
          ]);
          const isSystemInferred = !USER_INITIATED.has(reason);

          let punchOutTime = now;
          if (isSystemInferred) {
            const { data: lastActivity, error: rpcErr } = await supabase
              .rpc("get_last_activity", { _attendance_id: activeRecord.id });

            if (!rpcErr && lastActivity) {
              punchOutTime = new Date(lastActivity as string);
            } else {
              // Fallback for environments where the function isn't deployed
              // yet (older DB, partial rollout). Mirrors the original
              // heartbeat-only clamp so behavior degrades safely.
              const { data: heartbeat } = await supabase
                .from("agent_heartbeats")
                .select("last_seen_at")
                .eq("user_id", user_id)
                .maybeSingle();
              if (heartbeat?.last_seen_at) {
                const lastSeen = new Date(heartbeat.last_seen_at);
                if (
                  lastSeen.getTime() > punchIn.getTime() &&
                  lastSeen.getTime() < now.getTime()
                ) {
                  punchOutTime = lastSeen;
                }
              }
            }
          }

          const totalHours =
            Math.round(((punchOutTime.getTime() - punchIn.getTime()) / 3600000) * 100) / 100;

          // Calculate total break minutes from break_logs for this session
          const { data: breaks } = await supabase
            .from("break_logs")
            .select("started_at, ended_at")
            .eq("attendance_id", activeRecord.id)
            .eq("status", "completed")
            .not("ended_at", "is", null);

          let totalBreakMs = 0;
          for (const b of breaks ?? []) {
            totalBreakMs += new Date(b.ended_at!).getTime() - new Date(b.started_at).getTime();
          }
          const totalBreakMinutes = Math.round((totalBreakMs / 60000) * 100) / 100;
          const effectiveHours = Math.round((totalHours - totalBreakMinutes / 60) * 100) / 100;

          const { data: updated, error } = await supabase
            .from("attendance_records")
            .update({
              punch_out: punchOutTime.toISOString(),
              punch_out_reason: reason,
              total_hours: Math.max(0, totalHours),
              effective_hours: Math.max(0, effectiveHours),
              total_break_minutes: totalBreakMinutes,
              status: "completed",
            })
            .eq("id", activeRecord.id)
            .select()
            .single();
          if (error) throw error;
          result = updated;

          await supabase.from("activity_logs").insert({
            user_id,
            action: "punch_out",
            details: { source: "agent", ...(payload ?? {}) },
          });

          // Close any straggler active rows (boot-race duplicates) so a
          // shutdown never leaves an orphan 'active' session behind. The
          // primary row above is already 'completed', so this targets only
          // the leftover twins.
          const { data: stragglers } = await supabase
            .from("attendance_records")
            .select("id, punch_in")
            .eq("user_id", user_id)
            .eq("status", "active");
          for (const s of stragglers ?? []) {
            const { data: la } = await supabase
              .rpc("get_last_activity", { _attendance_id: s.id });
            const ct = la ? new Date(la as string) : new Date();
            const th = Math.max(
              0,
              Math.round(((ct.getTime() - new Date(s.punch_in).getTime()) / 3600000) * 100) / 100,
            );
            await supabase
              .from("attendance_records")
              .update({
                punch_out: ct.toISOString(),
                punch_out_reason: "auto_replaced",
                status: "completed",
                total_hours: th,
                effective_hours: th,
              })
              .eq("id", s.id);
          }
        }

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── LOG_BREAK ───
      if (action === "log_break") {
        // Prefer active record (new agents keep session open during breaks).
        // Latest active row guards against a boot-race duplicate (>1 active).
        const { data: activeRecord } = await supabase
          .from("attendance_records")
          .select("id")
          .eq("user_id", user_id)
          .eq("status", "active")
          .order("punch_in", { ascending: false })
          .limit(1)
          .maybeSingle();

        // Fallback: most recent completed record (old agents that punch_out on idle)
        const { data: lastRecord } = !activeRecord
          ? await supabase
              .from("attendance_records")
              .select("id")
              .eq("user_id", user_id)
              .order("punch_out", { ascending: false })
              .limit(1)
              .maybeSingle()
          : { data: null };

        const attendanceId = activeRecord?.id ?? lastRecord?.id;
        if (!attendanceId) {
          return new Response(JSON.stringify({ error: "No attendance record found" }), {
            status: 400,
            headers: { ...corsHeaders, "Content-Type": "application/json" },
          });
        }

        const durationMinutes = payload?.duration_minutes ?? 0;
        // If event_time provided (from retry queue), use it as the end time
        const endedAt = payload?.event_time ? new Date(payload.event_time) : new Date();
        const startedAt = new Date(endedAt.getTime() - durationMinutes * 60000);

        // The agent sends the chosen reason as text only (custom_reason).
        // Link it to the company's break type when the text matches a type
        // name (case/space-insensitive) so reports can group by type.
        // Purely additive: custom_reason is stored exactly as before, and
        // free text that matches nothing ("xyz", typed "Other" notes) keeps
        // break_type_id = null as today. A lookup failure never blocks the
        // break from being saved. (POSSIBLE_BUGS.md bug #8)
        let breakTypeId: string | null = payload?.break_type_id ?? null;
        const reasonText =
          typeof payload?.custom_reason === "string" ? payload.custom_reason.trim().toLowerCase() : "";
        if (!breakTypeId && reasonText) {
          try {
            const { data: prof } = await supabase
              .from("profiles")
              .select("company_id")
              .eq("user_id", user_id)
              .maybeSingle();
            // No company → don't guess (could match another tenant's type).
            const { data: types } = prof?.company_id
              ? await supabase
                  .from("break_types")
                  .select("id, name")
                  .eq("is_active", true)
                  .eq("company_id", prof.company_id)
              : { data: [] };
            const match = (types ?? []).find(
              (t: { id: string; name: string | null }) =>
                (t.name ?? "").trim().toLowerCase() === reasonText,
            );
            if (match) breakTypeId = match.id;
          } catch (e) {
            console.error("break type match failed (break still saved):", e);
          }
        }

        const { data: breakLog, error } = await supabase
          .from("break_logs")
          .insert({
            user_id,
            attendance_id: attendanceId,
            break_type_id: breakTypeId,
            custom_reason: payload?.custom_reason ?? null,
            started_at: startedAt.toISOString(),
            ended_at: endedAt.toISOString(),
            status: "completed",
          })
          .select()
          .single();
        if (error) throw error;
        result = breakLog;

        // Log activity
        await supabase.from("activity_logs").insert({
          user_id,
          action: "log_break",
          details: { source: "agent", ...(payload ?? {}) },
        });

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── CHECK_STATUS (for UI app to check if punched in) ───
      if (action === "check_status") {
        const { data: activeRecord } = await supabase
          .from("attendance_records")
          .select("id, punch_in, current_task")
          .eq("user_id", user_id)
          .eq("status", "active")
          .order("punch_in", { ascending: false })
          .limit(1)
          .maybeSingle();

        result = { punched_in: !!activeRecord, record: activeRecord };

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── IDLE_END (does NOT require active attendance — called after punch_out) ───
      if (action === "idle_end") {
        const { data: openIdle } = await supabase
          .from("idle_events")
          .select("*")
          .eq("user_id", user_id)
          .is("idle_end", null)
          .order("idle_start", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (openIdle) {
          // Back-dated from retry queue: use event_time; otherwise use now
          const idleEndTime = payload?.event_time ? new Date(payload.event_time) : new Date();
          const durationMin = (idleEndTime.getTime() - new Date(openIdle.idle_start).getTime()) / 60000;
          const { data: updated, error } = await supabase
            .from("idle_events")
            .update({
              idle_end: idleEndTime.toISOString(),
              duration_minutes: Math.round(durationMin * 100) / 100,
            })
            .eq("id", openIdle.id)
            .select()
            .single();
          if (error) throw error;
          result = updated;
        }

        await supabase.from("activity_logs").insert({
          user_id,
          action: "idle_end",
          details: { source: "agent", ...(payload ?? {}) },
        });

        return new Response(JSON.stringify({ success: true, data: result }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // ─── COMPLETE_COMMAND ──────────────────────────────────────────────
      // Agent reports back after executing a pending command (upload_logs,
      // force_update, ...) — generic over `command` type. Doesn't require
      // an active attendance session —
      // the agent can complete commands even when dormant outside its
      // shift window. Scoping by `user_id` ensures Agent A can't mark
      // Agent B's commands done.
      //
      // Only transitions `running → done | failed`. Already-expired
      // commands stay expired; admin already saw the "expired" status,
      // so a late completion shouldn't undo that.
      if (action === "complete_command") {
        const cmdId = payload?.command_id;
        const newStatus = payload?.status;
        if (!cmdId || (newStatus !== "done" && newStatus !== "failed")) {
          return new Response(
            JSON.stringify({ error: "command_id and status (done|failed) required" }),
            { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }

        const updateRow: Record<string, unknown> = {
          status: newStatus,
          completed_at: new Date().toISOString(),
        };
        if (payload?.result !== undefined) updateRow.result = payload.result;
        if (payload?.error !== undefined) updateRow.error = payload.error;

        const { data: updated } = await supabase
          .from("agent_commands")
          .update(updateRow)
          .eq("id", cmdId)
          .eq("user_id", user_id)
          .eq("status", "running")
          .select("id, status")
          .maybeSingle();

        return new Response(
          JSON.stringify({ success: true, data: updated }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      // ─── REPORT_UPDATE_FAILURE ──────────────────────────────────────────
      // Called by the updater (or by the agent itself if updater handoff
      // failed) when an update attempt fails. Doesn't require an active
      // attendance session — failures can happen pre-shift or post-shift.
      // Surfaces on the AgentManagement page so admin can see at a glance
      // which devices are stuck and why.
      //
      // Payload: { attempted_version, reason }
      //   attempted_version — what version we tried to update TO
      //   reason            — short human-readable failure description
      //                       (e.g. "Downloaded 36 MB, expected 25 MB —
      //                       likely wrong file uploaded")
      if (action === "report_update_failure") {
        const attemptedVersion = String(payload?.attempted_version ?? "").trim() || null;
        const reason = String(payload?.reason ?? "").trim().slice(0, 500) || "unknown";
        const now = new Date().toISOString();

        // Resolve company_id for downstream tenant scoping on the dashboard.
        const { data: profile } = await supabase
          .from("profiles")
          .select("company_id")
          .eq("user_id", user_id)
          .maybeSingle();

        // The agent_heartbeats row almost certainly exists by now (the
        // upsert at the top of this handler creates one on every call).
        // We just update the failure-tracking columns on the same row.
        await supabase
          .from("agent_heartbeats")
          .upsert(
            {
              user_id,
              company_id: profile?.company_id ?? null,
              update_failure_count: 1,  // single-failure semantics; admin
                                        // republishes a different version
                                        // to reset (handled in clear path)
              update_failure_reason: reason,
              update_failure_attempted_version: attemptedVersion,
              update_failed_at: now,
            },
            { onConflict: "user_id" },
          );

        return new Response(
          JSON.stringify({ success: true }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      // ─── CLEAR_UPDATE_FAILURE ──────────────────────────────────────────
      // Agent calls this on a clean boot where the version finally matches
      // the published latest — i.e., a previous failed update has been
      // resolved (admin republished a different file, or the device was
      // manually reinstalled). Wipes the failure metadata so the
      // dashboard's red icon goes away.
      if (action === "clear_update_failure") {
        await supabase
          .from("agent_heartbeats")
          .update({
            update_failure_count: 0,
            update_failure_reason: null,
            update_failure_attempted_version: null,
            update_failed_at: null,
          })
          .eq("user_id", user_id);

        return new Response(
          JSON.stringify({ success: true }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      // ─── EXISTING ACTIONS (require active attendance) ───
      // Pick the latest active row. A boot-race duplicate (>1 active) would
      // make .maybeSingle() return null → a bogus "No active attendance
      // session" 400 that drops every screenshot/idle for the whole shift.
      const { data: activeRecord } = await supabase
        .from("attendance_records")
        .select("id")
        .eq("user_id", user_id)
        .eq("status", "active")
        .order("punch_in", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!activeRecord) {
        return new Response(JSON.stringify({ error: "No active attendance session" }), {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      if (action === "screenshot") {
        // Metadata-only commit: the agent has already uploaded the JPEG to R2
        // via the presigned URL returned by presign-screenshot. We store the
        // R2 object key in image_url; the admin panel signs a GET URL on view.
        const r2Key = payload?.r2_key;
        if (!r2Key || typeof r2Key !== "string") {
          throw new Error("r2_key required");
        }
        const capturedAt = payload?.captured_at ?? new Date().toISOString();

        // Resolve company_id for tenant isolation
        const { data: profile } = await supabase
          .from("profiles")
          .select("company_id")
          .eq("user_id", user_id)
          .single();

        const { data: screenshot, error } = await supabase
          .from("screenshots")
          .insert({
            user_id,
            attendance_id: activeRecord.id,
            company_id: profile?.company_id ?? null,
            image_url: r2Key,
            source: "agent",
            captured_at: capturedAt,
          })
          .select()
          .single();
        if (error) throw error;
        result = screenshot;
      } else if (action === "idle_start") {
        const insertData: Record<string, unknown> = {
          user_id,
          attendance_id: activeRecord.id,
          source: "agent",
        };
        // Back-dated event from retry queue
        if (payload?.event_time) insertData.idle_start = payload.event_time;

        const { data: idle, error } = await supabase
          .from("idle_events")
          .insert(insertData)
          .select()
          .single();
        if (error) throw error;
        result = idle;
      } else if (action === "flag_injected_input") {
        // Mouse-jiggler / activity-simulator suspected: the agent kept
        // receiving input while NONE of it was genuine hardware input, so the
        // session was being held "active" synthetically. Flag the active day's
        // record so it surfaces on the Activity Logs row. Keep the largest
        // reported idle span — re-reports across the day only grow it.
        const secs = Math.max(0, Math.round(Number(payload?.seconds ?? 0)));
        const { data: cur } = await supabase
          .from("attendance_records")
          .select("injected_input_seconds, injected_input_count")
          .eq("id", activeRecord.id)
          .maybeSingle();
        const nextSecs = Math.max(secs, Number(cur?.injected_input_seconds ?? 0));
        // Count every episode (each ≈ one "Warning X of 3" the employee saw)
        // and stamp the time so the admin badge can fade once detections stop.
        const nextCount = Number(cur?.injected_input_count ?? 0) + 1;
        const { error } = await supabase
          .from("attendance_records")
          .update({
            injected_input_suspected: true,
            injected_input_seconds: nextSecs,
            injected_input_count: nextCount,
            injected_input_last_at: new Date().toISOString(),
          })
          .eq("id", activeRecord.id);
        if (error) throw error;
        result = { flagged: true, injected_input_seconds: nextSecs, injected_input_count: nextCount };
      }

      // Log activity
      await supabase.from("activity_logs").insert({
        user_id,
        action,
        details: { source: "agent", ...(payload ?? {}) },
      });

      return new Response(JSON.stringify({ success: true, data: result }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
  });
