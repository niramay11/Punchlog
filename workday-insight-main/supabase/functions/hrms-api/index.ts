// Read-only feed for the Mintex HRMS.
//
//   GET /functions/v1/hrms-api?from=2026-12-01&to=2026-12-18
//   Authorization: Bearer <hrms read key>
//
// Returns the key's company's people and its attendance sessions whose punch-in
// falls between `from` − 1 day and `to` + 1 day (India dates). Nothing is
// written. The key is checked against a SHA-256 hash in integration_keys.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MAX_DAYS = 62;
const PAGE = 1000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function isDate(v: string | null): v is string {
  return !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

/** Midnight India time of a date, shifted by some days, as an ISO instant. */
function istMidnight(date: string, addDays: number) {
  const t = Date.parse(`${date}T00:00:00+05:30`) + addDays * 86_400_000;
  return new Date(t).toISOString();
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return json({ error: "Use GET" }, 405);

  const auth = req.headers.get("authorization") ?? "";
  const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (key.length < 32) return json({ error: "Missing key" }, 401);

  const url = new URL(req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!isDate(from) || !isDate(to) || from > to) return json({ error: "Give from and to as YYYY-MM-DD" }, 400);
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 > MAX_DAYS) return json({ error: `At most ${MAX_DAYS} days at a time` }, 400);

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  const { data: link } = await supabase
    .from("integration_keys")
    .select("company_id")
    .eq("purpose", "hrms_read")
    .eq("key_hash", await sha256Hex(key))
    .maybeSingle();
  if (!link) return json({ error: "Invalid key" }, 403);
  const companyId = link.company_id as string;

  const [{ data: company }, { data: profiles, error: peopleError }, { data: departments }] = await Promise.all([
    supabase.from("companies").select("name").eq("id", companyId).single(),
    supabase.from("profiles").select("user_id, full_name, email, status, department_id, created_at").eq("company_id", companyId),
    supabase.from("departments").select("id, name").eq("company_id", companyId),
  ]);
  if (peopleError) return json({ error: "Couldn't read people" }, 500);

  // Admins / superadmins are PunchLog's own logins, not employees (PunchLog's
  // Organization page hides them too).
  const userIds = (profiles ?? []).map((p) => p.user_id as string);
  const { data: roles } = userIds.length
    ? await supabase.from("user_roles").select("user_id, role").in("user_id", userIds)
    : { data: [] };
  const admins = new Set((roles ?? []).filter((r) => r.role === "admin" || r.role === "superadmin").map((r) => r.user_id as string));

  const deptName = new Map((departments ?? []).map((d) => [d.id as string, d.name as string]));
  const people = (profiles ?? []).map((p) => ({
    id: p.user_id,
    name: p.full_name,
    email: p.email,
    admin: admins.has(p.user_id),
    active: p.status === "active",
    department: p.department_id ? (deptName.get(p.department_id) ?? null) : null,
    created_at: p.created_at,
  }));

  // Sessions of this company's people only.
  const ids = people.map((p) => p.id);
  const sessions: { id: string; user_id: string; in: string; out: string | null }[] = [];
  if (ids.length) {
    for (let start = 0; ; start += PAGE) {
      const { data, error } = await supabase
        .from("attendance_records")
        .select("id, user_id, punch_in, punch_out")
        .in("user_id", ids)
        .gte("punch_in", istMidnight(from, -1))
        .lt("punch_in", istMidnight(to, 2))
        .order("punch_in")
        .range(start, start + PAGE - 1);
      if (error) return json({ error: "Couldn't read attendance" }, 500);
      for (const r of data ?? []) sessions.push({ id: r.id, user_id: r.user_id, in: r.punch_in, out: r.punch_out });
      if (!data || data.length < PAGE) break;
    }
  }

  return json({ company: company?.name ?? null, from, to, people, sessions });
});
