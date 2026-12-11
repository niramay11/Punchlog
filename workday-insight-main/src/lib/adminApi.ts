import { supabase } from "@/integrations/supabase/client";

/**
 * Shared client for the `admin-api` edge function (used by admin + HR surfaces).
 * Attaches the caller's Supabase JWT and surfaces backend errors as thrown
 * Errors so callers can try/catch uniformly.
 *
 * IMPORTANT: a non-2xx response comes back as `res.error` (FunctionsHttpError)
 * with `res.data === null` — the JSON body that carries our `{ error }` message
 * lives on `res.error.context` (a Response). Without reading that, a rejected
 * action (e.g. approve over balance) would look like success.
 */
export const callAdminApi = async (action: string, data?: Record<string, unknown>) => {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await supabase.functions.invoke("admin-api", {
    body: { action, data },
    headers: { Authorization: `Bearer ${session?.access_token}` },
  });

  if (res.error) {
    let message = res.error.message || "Request failed";
    try {
      const ctx = (res.error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        const body = (await ctx.json()) as { error?: string };
        if (body?.error) message = body.error;
      }
    } catch {
      /* response body wasn't JSON — keep the generic message */
    }
    throw new Error(message);
  }

  if (res.data && res.data.success === false && res.data.error) {
    throw new Error(res.data.error);
  }

  return res.data;
};
