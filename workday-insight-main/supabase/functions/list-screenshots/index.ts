// Returns signed GET URLs for screenshots belonging to a set of attendance IDs.
// Admin auth via JWT; only screenshots from the caller's own company are returned
// (superadmins see all).
//
// Request:  POST { attendance_ids: string[] }
// Response: { screenshots: [{ id, captured_at, full_url, thumb_url }] }

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const SIGN_TTL_SECONDS = 900; // 15 minutes — thumbs + full URLs

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const token = authHeader.replace("Bearer ", "");

    const anonClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } },
    );
    const { data: claimsData, error: claimsError } = await anonClient.auth.getClaims(token);
    if (claimsError || !claimsData?.claims) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const callerId = claimsData.claims.sub as string;

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Check role + company
    const [roleRes, profileRes] = await Promise.all([
      adminClient.from("user_roles").select("role").eq("user_id", callerId),
      adminClient.from("profiles").select("company_id").eq("user_id", callerId).maybeSingle(),
    ]);
    const roles = (roleRes.data ?? []).map((r: any) => r.role);
    const isSuperadmin = roles.includes("superadmin");
    const isAdmin = roles.includes("admin");
    if (!isSuperadmin && !isAdmin) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const callerCompanyId = profileRes.data?.company_id ?? null;

    const body = await req.json().catch(() => ({}));
    const attendanceIds: string[] = Array.isArray(body.attendance_ids) ? body.attendance_ids : [];
    if (attendanceIds.length === 0) {
      return new Response(JSON.stringify({ screenshots: [] }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    let q = adminClient
      .from("screenshots")
      .select("id, attendance_id, captured_at, image_url, company_id, user_id")
      .in("attendance_id", attendanceIds)
      .order("captured_at", { ascending: true });

    if (!isSuperadmin && callerCompanyId) {
      q = q.eq("company_id", callerCompanyId);
    }

    const { data: rows, error } = await q;
    if (error) throw error;

    // Sign URLs
    const r2AccessKey = Deno.env.get("R2_ACCESS_KEY_ID");
    const r2Secret = Deno.env.get("R2_SECRET_ACCESS_KEY");
    const r2Endpoint = Deno.env.get("R2_ENDPOINT");
    const r2Bucket = Deno.env.get("R2_BUCKET");
    if (!r2AccessKey || !r2Secret || !r2Endpoint || !r2Bucket) {
      return new Response(
        JSON.stringify({ error: "R2 is not configured on the server" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    const aws = new AwsClient({
      accessKeyId: r2AccessKey,
      secretAccessKey: r2Secret,
      service: "s3",
      region: "auto",
    });

    const signGet = async (key: string): Promise<string> => {
      const url = `${r2Endpoint}/${r2Bucket}/${key}?X-Amz-Expires=${SIGN_TTL_SECONDS}`;
      const signed = await aws.sign(
        new Request(url, { method: "GET" }),
        { aws: { signQuery: true } },
      );
      return signed.url;
    };

    const toThumbKey = (key: string) => key.replace(/\.jpg$/i, "_thumb.jpg");

    const screenshots = await Promise.all(
      (rows ?? []).map(async (r: any) => {
        const fullKey = r.image_url as string;
        const thumbKey = toThumbKey(fullKey);
        const [full_url, thumb_url] = await Promise.all([
          signGet(fullKey),
          signGet(thumbKey),
        ]);
        return {
          id: r.id,
          attendance_id: r.attendance_id,
          captured_at: r.captured_at,
          full_url,
          thumb_url,
        };
      }),
    );

    return new Response(
      JSON.stringify({ screenshots }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: (err as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
