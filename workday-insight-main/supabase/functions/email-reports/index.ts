import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { encodeBase64 } from "https://deno.land/std@0.224.0/encoding/base64.ts";

// email-reports — sends the two report emails the Settings → "Notifications &
// Email" toggles promise, to every company admin's account email:
//
//   { job: "daily" }   → per-company daily attendance summary, once the
//                        company's shift has ended (+30 min settle). Invoked
//                        every 30 min by pg_cron (see migration
//                        20260706001000_email_reports.sql); the per-(company,
//                        day) row in email_report_log makes re-runs no-ops.
//   { job: "monthly" } → payroll CSV for the previous month, sent on the 1st.
//
// Auth: requires the x-cron-key header to match app_settings.email_cron_key
// (global row) — this function is for the scheduler, not browsers/agents.
//
// Env (same secrets the send-password-reset function already uses — nothing
// new to configure):
//   RESEND_API_KEY — required; no mail is sent without it.
//   RESEND_FROM    — verified sender, e.g. "PunchLog <noreply@yourdomain>".
//
// Deploy: supabase functions deploy email-reports --no-verify-jwt
//
// All "day" boundaries use IST (Asia/Kolkata) — the product standardizes on
// IST clocks (see the Help Desk first-time setup guidelines). Night shifts
// that cross midnight get their records attributed to the punch-in day.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key",
};

const IST_OFFSET_MINUTES = 330;

/** Current time shifted to IST — use UTC getters on the result. */
function istNow(): Date {
  return new Date(Date.now() + IST_OFFSET_MINUTES * 60_000);
}

function istDateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** UTC ISO window covering an IST calendar day. */
function istDayWindowUtc(dateStr: string): { start: string; end: string } {
  const startUtc = new Date(new Date(`${dateStr}T00:00:00Z`).getTime() - IST_OFFSET_MINUTES * 60_000);
  const endUtc = new Date(startUtc.getTime() + 24 * 3600_000 - 1000);
  return { start: startUtc.toISOString(), end: endUtc.toISOString() };
}

function fmtIstTime(iso: string): string {
  const d = new Date(new Date(iso).getTime() + IST_OFFSET_MINUTES * 60_000);
  let h = d.getUTCHours();
  const m = String(d.getUTCMinutes()).padStart(2, "0");
  const period = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${String(h).padStart(2, "0")}:${m} ${period}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtDateLabel(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

interface AttendanceRow {
  user_id: string;
  punch_in: string;
  punch_out: string | null;
  total_hours: number | null;
  effective_hours: number | null;
}

interface PerUserAgg {
  userId: string;
  firstIn: string;
  lastOut: string | null;
  hasOpen: boolean;
  gross: number;
  effective: number;
  idleMinutes: number;
  days: Set<string>;
}

/** Aggregates attendance + idle rows per user (days keyed by IST punch-in day). */
function aggregate(records: AttendanceRow[], idle: { user_id: string; duration_minutes: number | null }[]): Map<string, PerUserAgg> {
  const byUser = new Map<string, PerUserAgg>();
  for (const r of records) {
    let u = byUser.get(r.user_id);
    if (!u) {
      u = { userId: r.user_id, firstIn: r.punch_in, lastOut: null, hasOpen: false, gross: 0, effective: 0, idleMinutes: 0, days: new Set() };
      byUser.set(r.user_id, u);
    }
    if (r.punch_in < u.firstIn) u.firstIn = r.punch_in;
    if (r.punch_out) {
      if (!u.lastOut || r.punch_out > u.lastOut) u.lastOut = r.punch_out;
    } else {
      u.hasOpen = true;
    }
    u.gross += Number(r.total_hours ?? 0);
    u.effective += Number(r.effective_hours ?? r.total_hours ?? 0);
    u.days.add(istDateStr(new Date(new Date(r.punch_in).getTime() + IST_OFFSET_MINUTES * 60_000)));
  }
  for (const e of idle) {
    const u = byUser.get(e.user_id);
    if (u) u.idleMinutes += Number(e.duration_minutes ?? 0);
  }
  return byUser;
}

async function sendEmail(opts: {
  to: string[];
  subject: string;
  html: string;
  attachments?: { filename: string; content: string }[];
}): Promise<void> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  if (!apiKey) throw new Error("RESEND_API_KEY is not set");
  // Same verified sender the password-reset emails already go out from.
  const from = Deno.env.get("RESEND_FROM");
  if (!from) throw new Error("RESEND_FROM is not set");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: opts.to, subject: opts.subject, html: opts.html, attachments: opts.attachments }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

/** Minimal inline-styled email shell — email clients ignore stylesheets. */
function emailShell(title: string, subtitle: string, bodyHtml: string): string {
  return `
  <div style="font-family:Arial,Helvetica,sans-serif;color:#1e293b;max-width:680px;margin:0 auto">
    <div style="background:#1F2A6B;color:#fff;padding:18px 24px;border-radius:8px 8px 0 0">
      <div style="font-size:18px;font-weight:bold">PunchLog</div>
      <div style="font-size:13px;opacity:.85;margin-top:2px">${title}</div>
    </div>
    <div style="border:1px solid #e2e8f0;border-top:0;padding:20px 24px;border-radius:0 0 8px 8px">
      <p style="margin:0 0 14px;font-size:13px;color:#64748b">${subtitle}</p>
      ${bodyHtml}
      <p style="margin:18px 0 0;font-size:11px;color:#94a3b8">
        Automated report from PunchLog. Manage these emails in Settings → Notifications &amp; Email.
      </p>
    </div>
  </div>`;
}

const td = 'style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-size:13px"';
const tdRight = 'style="padding:6px 10px;border-bottom:1px solid #e2e8f0;font-size:13px;text-align:right"';
const th = 'style="padding:6px 10px;background:#E6E9F5;color:#1F2A6B;font-size:12px;text-align:left"';
const thRight = 'style="padding:6px 10px;background:#E6E9F5;color:#1F2A6B;font-size:12px;text-align:right"';

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  try {
    // ── Auth: scheduler-only, via the shared cron key ─────────────────────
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

    const { job } = await req.json().catch(() => ({ job: null }));

    // Shared per-company context: names + admin recipient emails.
    const loadPeople = async (companyId: string) => {
      const [{ data: profiles }, { data: roles }] = await Promise.all([
        supabase.from("profiles").select("user_id, full_name, email").eq("company_id", companyId),
        supabase.from("user_roles").select("user_id, role").eq("role", "admin"),
      ]);
      const adminIds = new Set((roles ?? []).map((r: { user_id: string }) => r.user_id));
      const names: Record<string, string> = {};
      const adminEmails: string[] = [];
      for (const p of profiles ?? []) {
        names[p.user_id] = p.full_name ?? "Unknown";
        if (adminIds.has(p.user_id) && p.email) adminEmails.push(p.email);
      }
      return { names, adminEmails, adminIds };
    };

    // ─────────────────────────────────────────────────────────────────────
    if (job === "daily") {
      const { data: companies } = await supabase
        .from("companies")
        .select("id, name, email_daily_report")
        .eq("email_daily_report", true);

      const now = istNow();
      const today = istDateStr(now);
      const nowMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
      const results: Record<string, string> = {};

      // One fetch for every tenant's shift-end setting (rows are per-company
      // with a global fallback row — see the app_settings caveat in CLAUDE.md).
      const { data: settingRows } = await supabase
        .from("app_settings")
        .select("value, company_id")
        .eq("key", "shift_end_time");
      const globalRow = (settingRows ?? []).find((r: { company_id: string | null }) => r.company_id === null);

      for (const company of companies ?? []) {
        // Send 30 min after the company's shift end (company row in
        // app_settings, else the global row, else 18:00).
        const companyRow = (settingRows ?? []).find((r: { company_id: string | null }) => r.company_id === company.id);
        const shiftEnd = companyRow?.value ?? globalRow?.value ?? "18:00";
        const [eh, em] = shiftEnd.split(":").map(Number);
        const sendAfter = eh * 60 + (em || 0) + 30;
        if (nowMinutes < sendAfter) {
          results[company.name] = "shift not ended yet";
          continue;
        }

        const { data: already } = await supabase
          .from("email_report_log")
          .select("id")
          .eq("company_id", company.id)
          .eq("kind", "daily")
          .eq("period", today)
          .maybeSingle();
        if (already) {
          results[company.name] = "already sent";
          continue;
        }

        const window = istDayWindowUtc(today);
        const [{ data: records }, { data: idle }] = await Promise.all([
          supabase
            .from("attendance_records")
            .select("user_id, punch_in, punch_out, total_hours, effective_hours")
            .eq("company_id", company.id)
            .gte("punch_in", window.start)
            .lte("punch_in", window.end),
          supabase
            .from("idle_events")
            .select("user_id, duration_minutes")
            .eq("company_id", company.id)
            .gte("idle_start", window.start)
            .lte("idle_start", window.end),
        ]);
        if (!records?.length) {
          // Nothing to report (holiday / weekend). Not logged, so a late
          // punch-in later today still produces a report on a later tick.
          results[company.name] = "no attendance today";
          continue;
        }

        const { names, adminEmails } = await loadPeople(company.id);
        if (!adminEmails.length) {
          results[company.name] = "no admin emails";
          continue;
        }

        const users = [...aggregate(records, idle ?? []).values()]
          .sort((a, b) => b.effective - a.effective);
        const totals = users.reduce(
          (t, u) => ({ gross: t.gross + u.gross, eff: t.eff + u.effective, idle: t.idle + u.idleMinutes }),
          { gross: 0, eff: 0, idle: 0 },
        );

        const rowsHtml = users
          .map((u) => `
            <tr>
              <td ${td}>${names[u.userId] ?? "Unknown"}</td>
              <td ${td}>${fmtIstTime(u.firstIn)}</td>
              <td ${td}>${u.hasOpen ? "Active" : u.lastOut ? fmtIstTime(u.lastOut) : "—"}</td>
              <td ${tdRight}>${round1(u.gross)}h</td>
              <td ${tdRight}><b>${round1(u.effective)}h</b></td>
              <td ${tdRight}>${round1(Math.max(0, u.gross - u.effective))}h</td>
              <td ${tdRight}>${Math.round(u.idleMinutes)}m</td>
            </tr>`)
          .join("");

        const html = emailShell(
          `Daily report — ${fmtDateLabel(today)}`,
          `${company.name} · ${users.length} employee${users.length === 1 ? "" : "s"} tracked today`,
          `<table style="border-collapse:collapse;width:100%">
            <tr>
              <th ${th}>Employee</th><th ${th}>In</th><th ${th}>Out</th>
              <th ${thRight}>Gross</th><th ${thRight}>Effective</th><th ${thRight}>Break</th><th ${thRight}>Idle</th>
            </tr>
            ${rowsHtml}
            <tr>
              <td ${td}><b>Total</b></td><td ${td}></td><td ${td}></td>
              <td ${tdRight}><b>${round1(totals.gross)}h</b></td>
              <td ${tdRight}><b>${round1(totals.eff)}h</b></td>
              <td ${tdRight}><b>${round1(Math.max(0, totals.gross - totals.eff))}h</b></td>
              <td ${tdRight}><b>${Math.round(totals.idle)}m</b></td>
            </tr>
          </table>`,
        );

        await sendEmail({
          to: adminEmails,
          subject: `PunchLog daily report — ${company.name} — ${fmtDateLabel(today)}`,
          html,
        });
        await supabase.from("email_report_log").insert({
          company_id: company.id,
          kind: "daily",
          period: today,
          recipients: adminEmails,
        });
        results[company.name] = `sent to ${adminEmails.length} admin(s)`;
      }

      return new Response(JSON.stringify({ success: true, results }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // ─────────────────────────────────────────────────────────────────────
    if (job === "monthly") {
      const now = istNow();
      if (now.getUTCDate() !== 1) {
        return new Response(JSON.stringify({ success: true, skipped: "not the 1st (IST)" }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      // Previous month window (IST).
      const year = now.getUTCFullYear();
      const month = now.getUTCMonth(); // 0-based; current month → prev = month-1
      const prev = new Date(Date.UTC(year, month - 1, 1));
      const prevYear = prev.getUTCFullYear();
      const prevMonth = prev.getUTCMonth();
      const periodStart = `${prevYear}-${String(prevMonth + 1).padStart(2, "0")}-01`;
      const lastDay = new Date(Date.UTC(prevYear, prevMonth + 1, 0)).getUTCDate();
      const periodEnd = `${prevYear}-${String(prevMonth + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
      const window = {
        start: istDayWindowUtc(periodStart).start,
        end: istDayWindowUtc(periodEnd).end,
      };
      const monthLabel = `${MONTHS[prevMonth]} ${prevYear}`;

      const { data: companies } = await supabase
        .from("companies")
        .select("id, name, email_monthly_payroll_csv")
        .eq("email_monthly_payroll_csv", true);

      const results: Record<string, string> = {};

      for (const company of companies ?? []) {
        const { data: already } = await supabase
          .from("email_report_log")
          .select("id")
          .eq("company_id", company.id)
          .eq("kind", "monthly")
          .eq("period", periodStart)
          .maybeSingle();
        if (already) {
          results[company.name] = "already sent";
          continue;
        }

        const [{ data: records }, { data: idle }, { data: leaves }] = await Promise.all([
          supabase
            .from("attendance_records")
            .select("user_id, punch_in, punch_out, total_hours, effective_hours")
            .eq("company_id", company.id)
            .gte("punch_in", window.start)
            .lte("punch_in", window.end),
          supabase
            .from("idle_events")
            .select("user_id, duration_minutes")
            .eq("company_id", company.id)
            .gte("idle_start", window.start)
            .lte("idle_start", window.end),
          supabase
            .from("leave_requests")
            .select("user_id, total_days, start_date")
            .eq("company_id", company.id)
            .eq("status", "approved")
            .gte("start_date", periodStart)
            .lte("start_date", periodEnd),
        ]);

        const { names, adminEmails, adminIds } = await loadPeople(company.id);
        if (!adminEmails.length) {
          results[company.name] = "no admin emails";
          continue;
        }

        const leaveDays: Record<string, number> = {};
        for (const l of leaves ?? []) {
          leaveDays[l.user_id] = (leaveDays[l.user_id] ?? 0) + Number(l.total_days ?? 0);
        }

        // Everyone with attendance or approved leave appears; admins excluded
        // (they aren't tracked employees).
        const byUser = aggregate(records ?? [], idle ?? []);
        const userIds = new Set([...byUser.keys(), ...Object.keys(leaveDays)]);
        const csvRows: string[] = ["Employee,Days Present,Gross Hours,Effective Hours,Break Hours,Idle Minutes,Approved Leave Days"];
        const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
        let anyRow = false;
        for (const userId of userIds) {
          if (adminIds.has(userId)) continue;
          const u = byUser.get(userId);
          csvRows.push([
            esc(names[userId] ?? "Unknown"),
            u ? u.days.size : 0,
            u ? round1(u.gross) : 0,
            u ? round1(u.effective) : 0,
            u ? round1(Math.max(0, u.gross - u.effective)) : 0,
            u ? Math.round(u.idleMinutes) : 0,
            leaveDays[userId] ?? 0,
          ].join(","));
          anyRow = true;
        }
        if (!anyRow) {
          results[company.name] = "no activity last month";
          continue;
        }

        const csv = csvRows.join("\r\n");
        const filename = `punchlog-payroll-${prevYear}-${String(prevMonth + 1).padStart(2, "0")}.csv`;
        const html = emailShell(
          `Monthly payroll CSV — ${monthLabel}`,
          `${company.name} · ${csvRows.length - 1} employee${csvRows.length === 2 ? "" : "s"}`,
          `<p style="font-size:13px;margin:0">The payroll-ready CSV for <b>${monthLabel}</b> is attached
           (<code>${filename}</code>) — days present, gross/effective/break hours, idle time and approved
           leave days per employee.</p>`,
        );

        await sendEmail({
          to: adminEmails,
          subject: `PunchLog payroll CSV — ${company.name} — ${monthLabel}`,
          html,
          attachments: [{ filename, content: encodeBase64(new TextEncoder().encode(csv)) }],
        });
        await supabase.from("email_report_log").insert({
          company_id: company.id,
          kind: "monthly",
          period: periodStart,
          recipients: adminEmails,
        });
        results[company.name] = `sent to ${adminEmails.length} admin(s)`;
      }

      return new Response(JSON.stringify({ success: true, results }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unknown job" }), {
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
