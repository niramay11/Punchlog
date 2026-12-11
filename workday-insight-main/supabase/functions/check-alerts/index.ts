import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Auth: scheduler-only, via the shared cron key (same app_settings row and
// pattern as email-reports/index.ts — see BUGS.md #11). This function was
// missing any auth check of its own, and its pg_cron job ("auto-punch-out")
// sent no Authorization/apikey header, so every single invocation was
// rejected by the platform gateway (UNAUTHORIZED_NO_AUTH_HEADER) before this
// code ever ran — the stale-session auto-close it implements had never
// actually executed since being scheduled.
//
// Deploy: supabase functions deploy check-alerts --no-verify-jwt

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: keyRow } = await supabase
      .from("app_settings")
      .select("value")
      .eq("key", "email_cron_key")
      .is("company_id", null)
      .maybeSingle();
    const providedKey = req.headers.get("x-cron-key");
    if (!keyRow?.value || !providedKey || providedKey !== keyRow.value) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const now = new Date();
    let autoClosed = 0;

    // ─── AUTO PUNCH-OUT: Shift End Passed ───
    // Find all active attendance records
    const { data: activeRecords } = await supabase
      .from("attendance_records")
      .select("id, user_id, punch_in, company_id")
      .eq("status", "active");

    for (const record of (activeRecords ?? [])) {
      // Get employee's assigned shift end time
      const { data: profile } = await supabase
        .from("profiles")
        .select("shift_id")
        .eq("user_id", record.user_id)
        .single();

      let shiftEndHour = 18;
      let shiftEndMinute = 0;

      if (profile?.shift_id) {
        const { data: shift } = await supabase
          .from("shifts")
          .select("end_time")
          .eq("id", profile.shift_id)
          .single();
        if (shift?.end_time) {
          const parts = shift.end_time.split(":");
          shiftEndHour = parseInt(parts[0]);
          shiftEndMinute = parseInt(parts[1] || "0");
        }
      } else if (record.company_id) {
        const { data: setting } = await supabase
          .from("app_settings")
          .select("value")
          .eq("company_id", record.company_id)
          .eq("key", "shift_end_time")
          .single();
        if (setting?.value) {
          const parts = setting.value.split(":");
          shiftEndHour = parseInt(parts[0]);
          shiftEndMinute = parseInt(parts[1] || "0");
        }
      }

      // Calculate shift end as a real UTC instant. The shift end time
      // (shiftEndHour:shiftEndMinute) is an IST wall-clock value, but this
      // function runs in UTC — using Date.setHours() here would interpret it
      // as UTC and land the cutoff ~5.5h late for IST shifts (a 3 AM IST
      // shift end wouldn't trigger until ~9 AM IST). So we compute the
      // boundary explicitly in IST (UTC+5:30, no DST) and convert back.
      // NOTE: India-only today; revisit if a tenant runs in another timezone.
      const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
      const punchIn = new Date(record.punch_in);

      // Shift the instant by the IST offset so the UTC getters/setters read
      // and write IST wall-clock values.
      const punchInIst = new Date(punchIn.getTime() + IST_OFFSET_MS);
      const shiftEndIst = new Date(punchInIst);
      shiftEndIst.setUTCHours(shiftEndHour, shiftEndMinute, 0, 0);

      // Night shift: if the IST shift-end is at/before the IST punch-in, the
      // shift crosses midnight, so the end is the next calendar day.
      if (shiftEndIst.getTime() <= punchInIst.getTime()) {
        shiftEndIst.setUTCDate(shiftEndIst.getUTCDate() + 1);
      }

      // Back to a real UTC instant for the comparison + the fallback below.
      const shiftEnd = new Date(shiftEndIst.getTime() - IST_OFFSET_MS);

      // Only auto-close AFTER shift end + 30 min grace period
      // Never auto-close during shift (employee could be on break)
      const gracePeriodMs = 30 * 60 * 1000;
      if (now.getTime() <= shiftEnd.getTime() + gracePeriodMs) continue;

      // ─── Determine the most accurate punch-out time ───
      // Delegate to the get_last_activity() SQL function — it consolidates
      // the heartbeat / last-screenshot / last-idle lookup with clamping to
      // [punch_in + 1m, now()]. Falls back to shift_end if the function is
      // unavailable (older DB) or returns NULL.
      let punchOutTime: Date = shiftEnd;
      const reason = "shift_end_auto";

      const { data: lastActivity, error: rpcErr } = await supabase
        .rpc("get_last_activity", { _attendance_id: record.id });
      if (!rpcErr && lastActivity) {
        punchOutTime = new Date(lastActivity as string);
      }

      // Final defensive cap (get_last_activity already does this internally,
      // but the fallback path could leave us with shift_end > now).
      if (punchOutTime.getTime() < punchIn.getTime()) punchOutTime = shiftEnd;
      if (punchOutTime.getTime() > now.getTime()) punchOutTime = now;

      const totalHours = Math.max(0, (punchOutTime.getTime() - punchIn.getTime()) / 3600000);

      // Calculate break minutes for effective hours
      const { data: breaks } = await supabase
        .from("break_logs")
        .select("started_at, ended_at")
        .eq("attendance_id", record.id)
        .eq("status", "completed")
        .not("ended_at", "is", null);

      let totalBreakMs = 0;
      for (const b of (breaks ?? [])) {
        totalBreakMs += new Date(b.ended_at!).getTime() - new Date(b.started_at).getTime();
      }
      const totalBreakMinutes = Math.round((totalBreakMs / 60000) * 100) / 100;
      const effectiveHours = Math.max(0, Math.round((totalHours - totalBreakMinutes / 60) * 100) / 100);

      // Close the session
      await supabase
        .from("attendance_records")
        .update({
          punch_out: punchOutTime.toISOString(),
          punch_out_reason: reason,
          total_hours: Math.round(totalHours * 100) / 100,
          effective_hours: effectiveHours,
          total_break_minutes: totalBreakMinutes,
          status: "completed",
        })
        .eq("id", record.id);

      // Close any open idle events
      await supabase
        .from("idle_events")
        .update({
          idle_end: punchOutTime.toISOString(),
          duration_minutes: 0,
        })
        .eq("attendance_id", record.id)
        .is("idle_end", null);

      // Log the auto punch-out
      await supabase.from("activity_logs").insert({
        user_id: record.user_id,
        company_id: record.company_id,
        action: "punch_out",
        details: { reason, source: "auto_close", attendance_id: record.id },
      });

      autoClosed++;
    }

    return new Response(
      JSON.stringify({
        success: true,
        autoClosed,
        totalProcessed: (activeRecords ?? []).length,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: (err as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
