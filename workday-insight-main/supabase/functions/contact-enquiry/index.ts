// Landing-page "Send enquiry" form submissions.
//
// This endpoint is intentionally PUBLIC (the visitor isn't logged in). Deploy with
//   supabase functions deploy contact-enquiry --no-verify-jwt
//
// The lead is always persisted to `contact_enquiries` first — that's the part
// that must not fail. Emailing a notification via Resend is best-effort on
// top of that: if it fails we log it but still tell the visitor it worked,
// since the lead is safely captured either way.
//
// Optional function secrets:
//   RESEND_API_KEY      — Resend API key (notification email skipped if unset)
//   RESEND_FROM         — verified sender, e.g. "PunchLog <noreply@yourdomain>"
//   CONTACT_NOTIFY_EMAIL — inbox to notify (defaults to punchlogofficial@gmail.com)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const MAX_LEN = { name: 200, company: 200, email: 320, teamSize: 50, message: 5000 };

function clip(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function notifyHtml(lead: { name: string; company: string; email: string; teamSize: string; message: string }): string {
  const row = (label: string, value: string) =>
    value ? `<p style="margin:0 0 8px;font-size:14px;"><strong>${label}:</strong> ${value}</p>` : "";
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f4f4f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f2937;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 0;">
      <tr><td align="center">
        <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
          <tr><td style="padding:28px 32px 8px;">
            <h1 style="margin:0;font-size:20px;font-weight:700;">New PunchLog enquiry</h1>
          </td></tr>
          <tr><td style="padding:8px 32px 28px;">
            ${row("Name", lead.name)}
            ${row("Company", lead.company)}
            ${row("Email", lead.email)}
            ${row("Team size", lead.teamSize)}
            ${lead.message ? `<p style="margin:14px 0 0;font-size:14px;line-height:1.6;white-space:pre-wrap;">${lead.message}</p>` : ""}
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const raw = await req.json().catch(() => ({}));
    const lead = {
      name: clip(raw.name, MAX_LEN.name),
      company: clip(raw.company, MAX_LEN.company),
      email: clip(raw.email, MAX_LEN.email),
      teamSize: clip(raw.teamSize, MAX_LEN.teamSize),
      message: clip(raw.message, MAX_LEN.message),
    };

    if (!lead.name || !lead.email || !lead.email.includes("@")) {
      return json({ error: "Name and a valid email are required" }, 400);
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const { error: insertError } = await admin.from("contact_enquiries").insert({
      name: lead.name,
      company: lead.company || null,
      email: lead.email,
      team_size: lead.teamSize || null,
      message: lead.message || null,
    });

    if (insertError) {
      console.error("contact_enquiries insert failed:", insertError.message);
      return json({ error: "Could not submit your enquiry. Please try again later." }, 500);
    }

    const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
    const RESEND_FROM = Deno.env.get("RESEND_FROM");
    const notifyTo = Deno.env.get("CONTACT_NOTIFY_EMAIL") || "punchlogofficial@gmail.com";

    if (RESEND_API_KEY && RESEND_FROM) {
      try {
        const sendRes = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${RESEND_API_KEY}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: RESEND_FROM,
            to: [notifyTo],
            reply_to: lead.email,
            subject: `PunchLog enquiry — ${lead.company || lead.name}`,
            html: notifyHtml(lead),
          }),
        });
        if (!sendRes.ok) {
          console.error("Resend notify failed:", sendRes.status, await sendRes.text().catch(() => ""));
        }
      } catch (notifyErr) {
        console.error("Resend notify threw:", notifyErr);
      }
    }

    return json({ success: true });
  } catch (err) {
    console.error("contact-enquiry error:", err);
    return json({ error: (err as Error).message }, 500);
  }
});
