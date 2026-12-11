import { supabase } from "@/integrations/supabase/client";

/**
 * Shared client for the `employee-api` edge function. Attaches the caller's
 * Supabase JWT and surfaces backend errors as thrown Errors so callers can
 * try/catch uniformly.
 *
 * IMPORTANT: Supabase returns a non-2xx response as `res.error` (a
 * FunctionsHttpError) with `res.data === null` — the JSON body that carries our
 * `{ error: "..." }` message lives on `res.error.context` (a Response). If we
 * only checked `res.data.error`, a rejected request (e.g. overlapping leave,
 * insufficient balance, validation failure) would look like success and the
 * caller would wrongly report "done" while nothing was saved.
 */
export const callEmployeeApi = async (action: string, data?: Record<string, unknown>) => {
  const { data: { session } } = await supabase.auth.getSession();
  const res = await supabase.functions.invoke("employee-api", {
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

  // Some handlers return 200 with an explicit { success:false, error } payload.
  if (res.data && res.data.success === false && res.data.error) {
    throw new Error(res.data.error);
  }

  return res.data;
};
