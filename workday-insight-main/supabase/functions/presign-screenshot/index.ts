// Issues short-lived presigned PUT URLs to R2 for a screenshot (full + thumbnail).
//
// Two auth paths:
//   1. JWT Bearer (admin/test) — user_id is pulled from the token.
//   2. Agent API key (Bearer value matches app_settings.agent_api_key) —
//      the caller must supply { user_id } in the request body.
//
// Response (default, periodic-screenshot path): {
//   id: "<uuid>",
//   full:  { url: "<presigned PUT>", key: "<r2 key>" },
//   thumb: { url: "<presigned PUT>", key: "<r2 key>" },
//   expires_at: "<iso>"
// }
//
// Response (live view path, body includes `live: true` — see
// LIVE_SCREEN_VIEW_PLAN.md): {
//   live: { url: "<presigned PUT>", key: "<r2 key>" },
//   expires_at: "<iso>"
// }
// The live-view key is FIXED per employee (no uuid, no date segment) — the
// standalone TimeTrackLiveView process overwrites the same object on every
// frame, so this is requested once per session, not once per frame, and
// nothing is ever persisted to the `screenshots` table for it.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const PRESIGN_TTL_SECONDS = 300; // 5 minutes
// Covers one full live-view session (5 min, per LIVE_SCREEN_VIEW_PLAN.md) plus buffer.
const LIVE_PRESIGN_TTL_SECONDS = 360;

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
    const bearer = authHeader.replace("Bearer ", "");

    const adminClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // Body is optional for JWT path; required for agent-api-key path
    let body: Record<string, unknown> = {};
    try { body = await req.json(); } catch { body = {}; }

    // ─── 1a. Try agent API key first (cheaper, no JWT decode) ──────────
    // Matched by value (unique per company_id now, see BUGS.md #2) so this
    // also tells us which tenant the key belongs to, for the cross-check
    // below.
    let userId: string | null = null;
    let agentKeyCompanyId: string | null = null;
    const { data: keySetting } = await adminClient
      .from("app_settings")
      .select("company_id")
      .eq("key", "agent_api_key")
      .eq("value", bearer)
      .maybeSingle();

    if (keySetting) {
      // Agent path: user_id must come from body
      if (!body.user_id || typeof body.user_id !== "string") {
        return new Response(
          JSON.stringify({ error: "user_id required for agent auth" }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      userId = body.user_id;
      agentKeyCompanyId = keySetting.company_id;
    } else {
      // ─── 1b. Fall back to JWT (admin/test path) ───────────────────────
      const anonClient = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_ANON_KEY")!,
        { global: { headers: { Authorization: authHeader } } },
      );
      const { data: claimsData, error: claimsError } = await anonClient.auth.getClaims(bearer);
      if (claimsError || !claimsData?.claims) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      userId = claimsData.claims.sub as string;
    }

    // ─── 2. Resolve caller's company (needed for the R2 key prefix) ────
    const { data: profile, error: profileError } = await adminClient
      .from("profiles")
      .select("company_id")
      .eq("user_id", userId)
      .single();

    if (profileError || !profile?.company_id) {
      return new Response(
        JSON.stringify({ error: "Profile or company not found" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Cap blast radius on the agent-key path: a leaked Company A key can't
    // be used to presign uploads for a Company B employee just by naming
    // their user_id in the body (see BUGS.md #2).
    if (agentKeyCompanyId !== null && profile.company_id !== agentKeyCompanyId) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const companyId = profile.company_id as string;
    const isLive = body.live === true;

    // ─── 3. Build the key(s) ────────────────────────────────────────────
    // Periodic screenshots: {company_id}/{user_id}/{yyyy-mm-dd}/{uuid}.jpg
    // Live view (fixed, overwritten in place, never persisted to a table):
    //   {company_id}/{user_id}/live/current.jpg
    const today = new Date().toISOString().slice(0, 10);
    const id = crypto.randomUUID();
    const fullKey = isLive ? `${companyId}/${userId}/live/current.jpg` : `${companyId}/${userId}/${today}/${id}.jpg`;
    const thumbKey = `${companyId}/${userId}/${today}/${id}_thumb.jpg`;

    // ─── 4. Sign presigned PUT URLs with aws4fetch ────────────────────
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
      region: "auto", // R2 expects "auto"
    });

    const ttl = isLive ? LIVE_PRESIGN_TTL_SECONDS : PRESIGN_TTL_SECONDS;
    const sign = async (key: string): Promise<string> => {
      const url = `${r2Endpoint}/${r2Bucket}/${key}?X-Amz-Expires=${ttl}`;
      const signed = await aws.sign(
        new Request(url, { method: "PUT" }),
        { aws: { signQuery: true } },
      );
      return signed.url;
    };

    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();

    if (isLive) {
      const liveUrl = await sign(fullKey);
      return new Response(
        JSON.stringify({
          live: { url: liveUrl, key: fullKey },
          expires_at: expiresAt,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const [fullUrl, thumbUrl] = await Promise.all([sign(fullKey), sign(thumbKey)]);

    return new Response(
      JSON.stringify({
        id,
        full: { url: fullUrl, key: fullKey },
        thumb: { url: thumbUrl, key: thumbKey },
        expires_at: expiresAt,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: (err as Error).message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
