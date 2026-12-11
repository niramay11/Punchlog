import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

function generatePassword(length = 12): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$%";
  let pw = "";
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  for (const byte of arr) pw += chars[byte % chars.length];
  return pw;
}

function welcomeEmailHtml(fullName: string, email: string, tempPassword: string, loginUrl: string): string {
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
            <h2 style="margin:0 0 8px;font-size:18px;">Welcome, ${fullName}</h2>
            <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#4b5563;">
              An account has been created for you on PunchLog. Use the credentials below to sign in — you'll be asked to change your password after first login.
            </p>
            <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:14px 16px;margin:0 0 20px;font-size:13px;line-height:1.8;">
              <strong>Email:</strong> ${email}<br>
              <strong>Temporary password:</strong> <code style="background:#eef2ff;padding:2px 6px;border-radius:4px;">${tempPassword}</code>
            </div>
            <a href="${loginUrl}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 22px;border-radius:8px;">
              Sign in
            </a>
            <p style="margin:22px 0 4px;font-size:12px;line-height:1.6;color:#9ca3af;">
              If you weren't expecting this, you can ignore this email.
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

// Best-effort — a failed send should never fail the invite itself, since the
// temp password is still returned to the admin to share manually. Mirrors
// send-password-reset's Resend integration (same secrets, same provider).
async function sendWelcomeEmail(fullName: string, email: string, tempPassword: string): Promise<boolean> {
  const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
  const RESEND_FROM = Deno.env.get("RESEND_FROM");
  const SITE_URL = Deno.env.get("SITE_URL") ?? "";
  if (!RESEND_API_KEY || !RESEND_FROM) {
    console.error("Email service is not configured (RESEND_API_KEY/RESEND_FROM) — skipping welcome email");
    return false;
  }
  const loginUrl = `${SITE_URL.replace(/\/$/, "")}/auth`;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: RESEND_FROM,
        to: [email],
        subject: "Welcome to PunchLog — your login details",
        html: welcomeEmailHtml(fullName, email, tempPassword, loginUrl),
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.error("Resend send failed:", res.status, detail);
      return false;
    }
    return true;
  } catch (err) {
    console.error("Welcome email send threw:", err);
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Verify caller is admin
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const token = authHeader.replace("Bearer ", "");
    const { data: claimsData, error: claimsError } = await anonClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const callerId = claimsData.claims.sub as string;

    // Check admin role
    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: roleData } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", callerId)
      .single();

    if (roleData?.role !== "admin") {
      return new Response(JSON.stringify({ error: "Admin access required" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { full_name, email, department_id, shift_id, role, company_id, send_email, reports_to, designation } = await req.json();
    if (!full_name || !email) {
      return new Response(JSON.stringify({ error: "full_name and email are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Get admin's company_id if not provided
    let resolvedCompanyId = company_id;
    if (!resolvedCompanyId) {
      const { data: adminProfile } = await adminClient
        .from("profiles")
        .select("company_id")
        .eq("user_id", callerId)
        .single();
      resolvedCompanyId = adminProfile?.company_id;
    }

    // ── Subscription seat check ──────────────────────────────────────────────
    if (resolvedCompanyId) {
      const { data: sub } = await adminClient
        .from("company_subscriptions")
        .select("max_employees")
        .eq("company_id", resolvedCompanyId)
        .maybeSingle();

      const maxEmployees: number = sub?.max_employees ?? 0;

      if (maxEmployees > 0) {
        // Count only "employee" profiles — exclude admins and superadmins
        const { data: excludedRoleRows } = await adminClient
          .from("user_roles")
          .select("user_id")
          .in("role", ["admin", "superadmin"]);
        const excludedIds = (excludedRoleRows ?? []).map((x: any) => x.user_id);
        const excludeList = excludedIds.length
          ? excludedIds.join(",")
          : "00000000-0000-0000-0000-000000000000";

        const { count } = await adminClient
          .from("profiles")
          .select("user_id", { count: "exact", head: true })
          .eq("company_id", resolvedCompanyId)
          .not("user_id", "in", `(${excludeList})`);

        if ((count ?? 0) >= maxEmployees) {
          return new Response(
            JSON.stringify({
              error: `Employee limit reached. Your plan allows ${maxEmployees} employee${maxEmployees === 1 ? "" : "s"}. Please upgrade your subscription to add more.`,
              code: "SEAT_LIMIT_REACHED",
              max_employees: maxEmployees,
            }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }
      }
    }
    // ─────────────────────────────────────────────────────────────────────────

    const tempPassword = generatePassword();

    // Create user via admin API
    const { data: newUser, error: createError } = await adminClient.auth.admin.createUser({
      email,
      password: tempPassword,
      email_confirm: true,
      user_metadata: { full_name },
    });

    if (createError) {
      return new Response(JSON.stringify({ error: createError.message }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const userId = newUser.user.id;

    // Update profile with department and company_id (profile + default role created by handle_new_user trigger)
    const profileUpdate: Record<string, unknown> = {};
    if (department_id) profileUpdate.department_id = department_id;
    if (shift_id) profileUpdate.shift_id = shift_id;
    if (resolvedCompanyId) profileUpdate.company_id = resolvedCompanyId;
    // Reporting line + designation (Keka-style hierarchy). company_id must be
    // set in the same UPDATE — the check_reports_to trigger rejects
    // cross-company reporting lines.
    if (reports_to) profileUpdate.reports_to = reports_to;
    if (designation) profileUpdate.designation = designation;
    if (Object.keys(profileUpdate).length > 0) {
      await adminClient
        .from("profiles")
        .update(profileUpdate)
        .eq("user_id", userId);
    }

    // Update role (trigger defaults to 'admin', so always set to requested role)
    const targetRole = role || "employee";
    if (targetRole !== "admin") {
      await adminClient
        .from("user_roles")
        .update({ role: targetRole })
        .eq("user_id", userId);
    }

    const emailSent = send_email ? await sendWelcomeEmail(full_name, email, tempPassword) : false;

    return new Response(
      JSON.stringify({
        user_id: userId,
        email,
        temp_password: tempPassword,
        email_sent: emailSent,
      }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
