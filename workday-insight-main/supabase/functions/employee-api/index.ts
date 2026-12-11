// Employee Self-Service API — JWT-authenticated, scoped to role='employee'.
//
// Employees can view their own attendance and leave data, apply for leave,
// and cancel pending requests. No cross-employee reads are permitted.
//
// Actions:
//   get_my_profile          — name, dept, shift, status
//   get_my_attendance       — own attendance records for a date range
//   get_my_leave_balance    — leave balances for the current year
//   get_my_leaves           — own leave request history
//   apply_leave             — submit a new leave request
//   cancel_leave            — cancel a pending leave request
//   get_leave_types         — active leave types for the company (read-only)
//   get_leave_calendar      — working days + company holidays (for leave day math)
//   request_regularization  — ask admin/HR to correct an attendance record
//   get_my_regularizations  — own regularization requests
//   cancel_regularization   — cancel a pending regularization request

import { createClient, SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// ─── Auth helpers ─────────────────────────────────────────────────────────────

async function resolveCallerId(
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

interface EmployeeContext {
  userId: string;
  companyId: string;
  fullName: string;
}

/** Confirms the caller is an active employee and returns their context. */
async function loadEmployeeContext(
  admin: SupabaseClient,
  userId: string,
): Promise<EmployeeContext | null> {
  // Must have role = 'employee' (not admin, not manager)
  const { data: roleRow } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId)
    .eq("role", "employee")
    .maybeSingle();

  if (!roleRow) return null;

  const { data: profile } = await admin
    .from("profiles")
    .select("company_id, full_name, status")
    .eq("user_id", userId)
    .maybeSingle();

  if (!profile?.company_id) return null;

  return {
    userId,
    companyId: profile.company_id as string,
    fullName: profile.full_name as string,
  };
}

// ─── Leave-calendar helpers ───────────────────────────────────────────────────

/** The employee's working weekdays (from their shift), defaulting to Mon–Fri. */
async function loadWorkingDays(admin: SupabaseClient, userId: string): Promise<string[]> {
  const { data: prof } = await admin
    .from("profiles")
    .select("shift_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (prof?.shift_id) {
    const { data: shift } = await admin
      .from("shifts")
      .select("working_days")
      .eq("id", prof.shift_id)
      .maybeSingle();
    const wd = shift?.working_days as string[] | undefined;
    if (wd && wd.length) return wd;
  }
  return ["mon", "tue", "wed", "thu", "fri"];
}

// Working-day counter — MUST stay in sync with src/lib/leaveDays.ts on the
// frontend. Counts inclusive [start,end] YYYY-MM-DD days that fall on a working
// weekday and aren't a company holiday. Iterates in UTC to avoid TZ rollover.
const WEEKDAY_TOKENS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function countWorkingDays(
  start: string,
  end: string,
  workingDays: string[],
  holidays: Set<string>,
): number {
  if (!start || !end) return 0;
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  if (isNaN(s.getTime()) || isNaN(e.getTime()) || e < s) return 0;

  const work = new Set(workingDays.map((d) => d.toLowerCase()));
  let count = 0;
  for (let d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    const token = WEEKDAY_TOKENS[d.getUTCDay()];
    if (!work.has(token)) continue;
    if (holidays.has(d.toISOString().slice(0, 10))) continue;
    count++;
  }
  return count;
}

/** Company admins + managers — the recipients of employee request notifications. */
async function loadReviewerIds(admin: SupabaseClient, companyId: string): Promise<string[]> {
  const { data: companyProfiles } = await admin
    .from("profiles")
    .select("user_id")
    .eq("company_id", companyId);
  const companyUserIds = (companyProfiles ?? []).map((p: any) => p.user_id);
  if (companyUserIds.length === 0) return [];

  const { data: roleRows } = await admin
    .from("user_roles")
    .select("user_id")
    .in("role", ["admin", "manager"])
    .in("user_id", companyUserIds);

  return [...new Set((roleRows ?? []).map((r: any) => r.user_id))];
}

// ─── Main handler ─────────────────────────────────────────────────────────────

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
    const userId = await resolveCallerId(
      authHeader,
      anonUrl,
      Deno.env.get("SUPABASE_ANON_KEY")!,
    );
    if (!userId) return json({ error: "Invalid JWT" }, 401);

    const admin = createClient(anonUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const ctx = await loadEmployeeContext(admin, userId);
    if (!ctx) return json({ error: "Access denied: employee role required" }, 403);

    const body = await req.json();
    const { action, data: payload } = body ?? {};
    if (!action) return json({ error: "Missing action" }, 400);


    // ─── GET_MY_PROFILE ────────────────────────────────────────────────────
    if (action === "get_my_profile") {
      const { data: profile } = await admin
        .from("profiles")
        .select(`
          full_name, email, status, avatar_url,
          departments ( name ),
          shifts ( name, start_time, end_time )
        `)
        .eq("user_id", ctx.userId)
        .maybeSingle();

      return json({ success: true, data: profile });
    }


    // ─── GET_MY_ATTENDANCE ─────────────────────────────────────────────────
    // Returns attendance records + idle events for a given date range.
    if (action === "get_my_attendance") {
      const { start_date, end_date } = payload ?? {};
      if (!start_date || !end_date) {
        return json({ error: "start_date and end_date required" }, 400);
      }

      const { data: records, error } = await admin
        .from("attendance_records")
        .select(`
          id, punch_in, punch_out, total_hours, effective_hours,
          total_break_minutes, status, notes, is_regularized,
          idle_events ( idle_start, idle_end, duration_minutes, return_reason ),
          break_logs ( started_at, ended_at, break_types ( name ) )
        `)
        .eq("user_id", ctx.userId)
        .gte("punch_in", `${start_date}T00:00:00.000Z`)
        .lte("punch_in", `${end_date}T23:59:59.999Z`)
        .order("punch_in", { ascending: false });

      if (error) throw error;
      return json({ success: true, data: records ?? [] });
    }


    // ─── GET_MY_LEAVE_BALANCE ──────────────────────────────────────────────
    if (action === "get_my_leave_balance") {
      const year = Number(payload?.year) || new Date().getFullYear();

      const { data: balances, error } = await admin
        .from("leave_balances")
        .select(`
          id, year, total_allocated, total_used,
          leave_types ( id, name, color, carry_forward )
        `)
        .eq("user_id", ctx.userId)
        .eq("year", year);

      if (error) throw error;
      return json({ success: true, data: balances ?? [] });
    }


    // ─── GET_MY_LEAVES ─────────────────────────────────────────────────────
    if (action === "get_my_leaves") {
      const { status, year } = payload ?? {};

      let query = admin
        .from("leave_requests")
        .select(`
          id, start_date, end_date, total_days, is_half_day, half_day_period, reason, status,
          reviewed_at, reviewer_note, created_at,
          leave_types ( id, name, color )
        `)
        .eq("user_id", ctx.userId)
        .order("created_at", { ascending: false });

      if (status) query = query.eq("status", status);
      if (year) {
        query = query
          .gte("start_date", `${year}-01-01`)
          .lte("start_date", `${year}-12-31`);
      }

      const { data, error } = await query;
      if (error) throw error;
      return json({ success: true, data: data ?? [] });
    }


    // ─── APPLY_LEAVE ───────────────────────────────────────────────────────
    if (action === "apply_leave") {
      const { leave_type_id, start_date, end_date, reason, is_half_day, half_day_period } = payload ?? {};
      if (!leave_type_id || !start_date || !end_date) {
        return json({ error: "leave_type_id, start_date, end_date required" }, 400);
      }

      const sd = new Date(start_date);
      const ed = new Date(end_date);
      if (isNaN(sd.getTime()) || isNaN(ed.getTime())) {
        return json({ error: "Invalid date format" }, 400);
      }
      if (ed < sd) {
        return json({ error: "end_date must be on or after start_date" }, 400);
      }

      // total_days counts working days only — non-working weekdays (per the
      // employee's shift) and company holidays in the range are excluded. This
      // mirrors src/lib/leaveDays.ts and is the source of truth for the stored
      // total and the balance check below.
      const workingDays = await loadWorkingDays(admin, ctx.userId);
      const { data: holRows } = await admin
        .from("company_holidays")
        .select("holiday_date")
        .eq("company_id", ctx.companyId)
        .gte("holiday_date", start_date)
        .lte("holiday_date", end_date);
      const holidaySet = new Set((holRows ?? []).map((h: any) => h.holiday_date));
      const workingDayCount = countWorkingDays(start_date, end_date, workingDays, holidaySet);

      // Half-day: a single working day counted as 0.5. `half_day_period` records
      // which half (defaults to first_half). Anything else is a full-day request.
      let totalDays = workingDayCount;
      let halfDay = false;
      let halfDayPeriod: string | null = null;
      if (is_half_day) {
        if (start_date !== end_date) {
          return json({ error: "A half-day leave must be a single day" }, 400);
        }
        if (workingDayCount <= 0) {
          return json({ error: "Selected day is a weekend or holiday" }, 422);
        }
        halfDay = true;
        halfDayPeriod = half_day_period === "second_half" ? "second_half" : "first_half";
        totalDays = 0.5;
      } else if (workingDayCount <= 0) {
        return json({ error: "Selected range has no working days (weekends and holidays are excluded)" }, 422);
      }

      // Verify leave_type belongs to this company and is active
      const { data: lt } = await admin
        .from("leave_types")
        .select("id, name")
        .eq("id", leave_type_id)
        .eq("company_id", ctx.companyId)
        .eq("is_active", true)
        .maybeSingle();

      if (!lt) return json({ error: "Leave type not found or inactive" }, 404);

      // Check available balance
      const year = sd.getFullYear();
      const { data: balance } = await admin
        .from("leave_balances")
        .select("total_allocated, total_used")
        .eq("user_id", ctx.userId)
        .eq("leave_type_id", leave_type_id)
        .eq("year", year)
        .maybeSingle();

      const remaining = balance
        ? (balance.total_allocated - balance.total_used)
        : 0;

      if (totalDays > remaining) {
        return json({
          error: `Insufficient balance. Requested ${totalDays} day(s), available ${remaining}.`,
          remaining,
        }, 422);
      }

      // Check for overlapping pending/approved requests
      const { data: overlaps } = await admin
        .from("leave_requests")
        .select("id")
        .eq("user_id", ctx.userId)
        .in("status", ["pending", "approved"])
        .lte("start_date", end_date)
        .gte("end_date", start_date)
        .limit(1);

      if (overlaps && overlaps.length > 0) {
        return json({ error: "You already have a leave request overlapping these dates" }, 409);
      }

      // Insert the request — status is 'pending' by default
      const { data: inserted, error: insertErr } = await admin
        .from("leave_requests")
        .insert({
          user_id: ctx.userId,
          company_id: ctx.companyId,
          leave_type_id,
          start_date,
          end_date,
          total_days: totalDays,
          is_half_day: halfDay,
          half_day_period: halfDayPeriod,
          reason: reason ?? null,
          status: "pending",
        })
        .select("id, status, start_date, end_date, total_days, is_half_day, half_day_period, created_at")
        .single();

      if (insertErr) throw insertErr;

      // Notify company admins + managers
      const allReviewers = await loadReviewerIds(admin, ctx.companyId);

      if (allReviewers.length > 0) {
        await admin.from("notifications").insert(
          allReviewers.map((rid) => ({
            user_id: rid,
            company_id: ctx.companyId,
            title: "New Leave Request",
            message: `${ctx.fullName} applied for ${halfDay ? "a half day" : `${totalDays} day(s)`} of ${lt.name} (${start_date} – ${end_date})`,
            type: "leave_request",
          }))
        );
      }

      return json({ success: true, data: inserted });
    }


    // ─── CANCEL_LEAVE ──────────────────────────────────────────────────────
    if (action === "cancel_leave") {
      const { leave_request_id } = payload ?? {};
      if (!leave_request_id) return json({ error: "leave_request_id required" }, 400);

      const { data: row } = await admin
        .from("leave_requests")
        .select("id, user_id, status")
        .eq("id", leave_request_id)
        .maybeSingle();

      if (!row) return json({ error: "Leave request not found" }, 404);
      if (row.user_id !== ctx.userId) return json({ error: "Not your request" }, 403);
      if (row.status !== "pending") {
        return json({ error: `Cannot cancel a request in '${row.status}' state` }, 409);
      }

      const { data: updated, error: updErr } = await admin
        .from("leave_requests")
        .update({ status: "cancelled" })
        .eq("id", leave_request_id)
        .select("id, status")
        .single();

      if (updErr) throw updErr;
      return json({ success: true, data: updated });
    }


    // ─── GET_LEAVE_TYPES ───────────────────────────────────────────────────
    if (action === "get_leave_types") {
      const { data, error } = await admin
        .from("leave_types")
        .select("id, name, total_days_per_year, carry_forward, max_carry_forward_days, color")
        .eq("company_id", ctx.companyId)
        .eq("is_active", true)
        .order("name");

      if (error) throw error;
      return json({ success: true, data: data ?? [] });
    }


    // ─── GET_LEAVE_CALENDAR ────────────────────────────────────────────────
    // Working days (from the employee's shift) + company holidays so the Apply
    // Leave form can exclude non-working days from the requested-day count.
    if (action === "get_leave_calendar") {
      const working_days = await loadWorkingDays(admin, ctx.userId);
      const currentYear = new Date().getFullYear();
      const { data: holidays } = await admin
        .from("company_holidays")
        .select("holiday_date, name")
        .eq("company_id", ctx.companyId)
        .gte("holiday_date", `${currentYear}-01-01`)
        .order("holiday_date");

      return json({ success: true, data: { working_days, holidays: holidays ?? [] } });
    }


    // ─── REQUEST_REGULARIZATION ────────────────────────────────────────────
    // Employee proposes corrected punch times for one of their own attendance
    // days. Goes to admin/HR for approval (does NOT edit the record directly).
    if (action === "request_regularization") {
      const {
        attendance_id, merge_ids, shift_date,
        requested_punch_in, requested_punch_out, requested_break_minutes,
        reason_category, reason_note,
      } = payload ?? {};

      if (!attendance_id || !shift_date || !requested_punch_in || !reason_category) {
        return json({ error: "attendance_id, shift_date, requested_punch_in and reason_category are required" }, 400);
      }
      if (!reason_note?.trim()) {
        return json({ error: "A reason note is required" }, 400);
      }

      const pin = new Date(requested_punch_in);
      const pout = requested_punch_out ? new Date(requested_punch_out) : null;
      if (isNaN(pin.getTime()) || (pout && isNaN(pout.getTime()))) {
        return json({ error: "Invalid punch time" }, 400);
      }
      if (pout && pout <= pin) {
        return json({ error: "Punch out must be after punch in" }, 400);
      }

      let breakMinutes: number | null = null;
      if (requested_break_minutes !== undefined && requested_break_minutes !== null && requested_break_minutes !== "") {
        breakMinutes = Number(requested_break_minutes);
        if (!Number.isFinite(breakMinutes) || breakMinutes < 0) {
          return json({ error: "Break minutes must be a non-negative number" }, 400);
        }
      }

      // The target record must belong to the caller.
      const { data: rec } = await admin
        .from("attendance_records")
        .select("id, user_id, is_regularized")
        .eq("id", attendance_id)
        .maybeSingle();
      if (!rec || rec.user_id !== ctx.userId) {
        return json({ error: "Attendance record not found" }, 404);
      }
      // Already corrected — nothing left to request. Without this, an
      // employee can keep requesting after approval, leaving the day showing
      // "Regularized" and "Requested" at the same time.
      if (rec.is_regularized) {
        return json({ error: "This day has already been regularized" }, 409);
      }

      // One open request per shift-day.
      const { data: existing } = await admin
        .from("regularization_requests")
        .select("id")
        .eq("user_id", ctx.userId)
        .eq("shift_date", shift_date)
        .eq("status", "pending")
        .limit(1);
      if (existing && existing.length > 0) {
        return json({ error: "You already have a pending regularization request for this day" }, 409);
      }

      const { data: inserted, error: insErr } = await admin
        .from("regularization_requests")
        .insert({
          attendance_id,
          merge_ids: Array.isArray(merge_ids) && merge_ids.length ? merge_ids : [attendance_id],
          user_id: ctx.userId,
          company_id: ctx.companyId,
          shift_date,
          requested_punch_in: pin.toISOString(),
          requested_punch_out: pout ? pout.toISOString() : null,
          requested_break_minutes: breakMinutes,
          reason_category,
          reason_note: reason_note.trim(),
          status: "pending",
        })
        .select("id, status, shift_date, created_at")
        .single();

      if (insErr) throw insErr;

      // Notify company admins + managers
      const reviewers = await loadReviewerIds(admin, ctx.companyId);
      if (reviewers.length > 0) {
        await admin.from("notifications").insert(
          reviewers.map((rid) => ({
            user_id: rid,
            company_id: ctx.companyId,
            title: "Attendance Regularization Request",
            message: `${ctx.fullName} requested a correction for ${shift_date}.`,
            type: "regularization_request",
          }))
        );
      }

      return json({ success: true, data: inserted });
    }


    // ─── GET_MY_REGULARIZATIONS ────────────────────────────────────────────
    if (action === "get_my_regularizations") {
      const { status } = payload ?? {};
      let query = admin
        .from("regularization_requests")
        .select(`
          id, attendance_id, shift_date, status,
          requested_punch_in, requested_punch_out, requested_break_minutes,
          reason_category, reason_note, reviewer_note, reviewed_at, created_at
        `)
        .eq("user_id", ctx.userId)
        .order("created_at", { ascending: false });

      if (status) query = query.eq("status", status);

      const { data, error } = await query;
      if (error) throw error;
      return json({ success: true, data: data ?? [] });
    }


    // ─── CANCEL_REGULARIZATION ─────────────────────────────────────────────
    if (action === "cancel_regularization") {
      const { regularization_request_id } = payload ?? {};
      if (!regularization_request_id) return json({ error: "regularization_request_id required" }, 400);

      const { data: row } = await admin
        .from("regularization_requests")
        .select("id, user_id, status")
        .eq("id", regularization_request_id)
        .maybeSingle();

      if (!row) return json({ error: "Request not found" }, 404);
      if (row.user_id !== ctx.userId) return json({ error: "Not your request" }, 403);
      if (row.status !== "pending") {
        return json({ error: `Cannot cancel a request in '${row.status}' state` }, 409);
      }

      const { data: updated, error: updErr } = await admin
        .from("regularization_requests")
        .update({ status: "cancelled" })
        .eq("id", regularization_request_id)
        .select("id, status")
        .single();

      if (updErr) throw updErr;
      return json({ success: true, data: updated });
    }


    return json({ error: "Unknown action" }, 400);
  } catch (err) {
    return json({ error: (err as Error).message }, 500);
  }
});


function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
