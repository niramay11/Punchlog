// Password-reset email — delivered via Resend, NOT Supabase's built-in SMTP
// (which is rate-limited to a few mails/hour and unfit for production).
//
// Flow: we still let Supabase Auth mint the secure recovery link
// (admin.generateLink, type=recovery) — it does NOT send an email — then we
// deliver that link ourselves through Resend with a branded template. The
// receiving end (src/pages/ResetPassword.tsx) is unchanged.
//
// This endpoint is intentionally PUBLIC (callers aren't logged in). Deploy with
//   supabase functions deploy send-password-reset --no-verify-jwt
//
// Required function secrets:
//   RESEND_API_KEY   — Resend API key
//   RESEND_FROM      — verified sender, e.g. "PunchLog <noreply@yourdomain>"
//   SITE_URL         — app origin used to build/whitelist the reset redirect,
//                      e.g. https://app.punchlog... (no trailing slash)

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

/** Only allow redirects back to our own app origin(s). Falls back to SITE_URL.
 *  Supabase Auth also enforces its own redirect allow-list as a second gate. */
function resolveRedirect(requested: unknown, siteUrl: string): string {
  const fallback = `${siteUrl.replace(/\/$/, "")}/reset-password`;
  if (typeof requested !== "string" || !requested) return fallback;
  try {
    const u = new URL(requested);
    const allowedOrigins = [siteUrl, "http://localhost:8080", "http://localhost:5173"]
      .filter(Boolean)
      .map((o) => new URL(o).origin);
    return allowedOrigins.includes(u.origin) ? requested : fallback;
  } catch {
    return fallback;
  }
}

function resetEmailHtml(actionLink: string): string {
  return `<!doctype html>
<html>
  <body style="margin:0;background:#f4f4f7;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#1f2937;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 0;">
      <tr><td align="center">
        <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb;">
          <tr><td style="padding:28px 32px 8px;">
            <h1 style="margin:0;font-size:20px;font-weight:700;">PunchLog</h1>
          </td></tr>
          <tr><td style="padding:8px 32px 0;">
            <h2 style="margin:0 0 8px;font-size:18px;">Reset your password</h2>
            <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#4b5563;">
              We received a request to set a new password for your PunchLog account.
              Click the button below to choose a new password. This link expires in 1 hour.
            </p>
            <a href="${actionLink}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 22px;border-radius:8px;">
              Reset password
            </a>
            <p style="margin:22px 0 0;font-size:12px;line-height:1.6;color:#6b7280;">
              If the button doesn't work, copy and paste this link into your browser:<br>
              <a href="${actionLink}" style="color:#4f46e5;word-break:break-all;">${actionLink}</a>
            </p>
            <p style="margin:22px 0 4px;font-size:12px;line-height:1.6;color:#9ca3af;">
              If you didn't request this, you can safely ignore this email — your password won't change.
            </p>
          </td></tr>
          <tr><td style="padding:20px 32px 28px;border-top:1px solid #f3f4f6;">
            <p style="margin:0;font-size:11px;color:#9ca3af;">PunchLog · automated attendance & monitoring</p>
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
    const { email, redirectTo } = (await req.json().catch(() => ({}))) as {
      email?: string;
      redirectTo?: string;
    };

    if (!email || typeof email !== "string" || !email.includes("@")) {
      return json({ error: "A valid email is required" }, 400);
    }

    const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
    const RESEND_FROM = Deno.env.get("RESEND_FROM");
    const SITE_URL = Deno.env.get("SITE_URL") ?? "";
    if (!RESEND_API_KEY || !RESEND_FROM) {
      // Config problem, not an account problem — safe to surface.
      return json({ error: "Email service is not configured" }, 500);
    }

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const emailRedirectTo = resolveRedirect(redirectTo, SITE_URL);

    // Mint the recovery link WITHOUT sending Supabase's own email.
    const { data, error } = await admin.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo: emailRedirectTo },
    });

    const actionLink = data?.properties?.action_link;

    // Don't reveal whether the email maps to an account (anti-enumeration):
    // if there's no user / no link, return the same generic success to the
    // client — but log the real reason so we can debug from function logs.
    if (error || !actionLink) {
      console.error("generateLink produced no action_link", {
        email,
        redirectTo: emailRedirectTo,
        error: error?.message ?? null,
        hasData: !!data,
      });
      return json({ success: true });
    }

    const sendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: RESEND_FROM,
        to: [email],
        subject: "Reset your PunchLog password",
        html: resetEmailHtml(actionLink),
      }),
    });

    if (!sendRes.ok) {
      const detail = await sendRes.text().catch(() => "");
      console.error("Resend send failed:", sendRes.status, detail);
      return json({ error: "Could not send the reset email. Please try again later." }, 502);
    }

    return json({ success: true });
  } catch (err) {
    console.error("send-password-reset error:", err);
    return json({ error: (err as Error).message }, 500);
  }
});
