// Frontend wrapper for the ai-assistant Edge Function (Punch, the PunchLog
// AI). The user's JWT is auto-attached by supabase.functions.invoke; the
// function enforces the admin/manager role and pins every query to the
// caller's company server-side, and the Gemini key never leaves the backend.

import { supabase } from "@/integrations/supabase/client";

export interface AssistantTurn {
  role: "user" | "assistant";
  text: string;
}

export interface AssistantNavigation {
  path: string;
  label: string;
}

/** Filters for the Reports-page export — the file itself is generated
 * client-side by the same code the Reports page uses. */
export interface AssistantReportExport {
  start_date: string;
  end_date: string;
  user_id?: string;
  department_id?: string;
}

export interface AssistantReply {
  reply: string;
  navigations: AssistantNavigation[];
  /** Set when Punch wants to hand the admin a report download button. */
  reportExport: AssistantReportExport | null;
  /** Set when Punch wants to open the issue-report form pre-filled. */
  reportForm: { message: string } | null;
}

export async function askAssistant(messages: AssistantTurn[]): Promise<AssistantReply> {
  const { data: res, error } = await supabase.functions.invoke("ai-assistant", {
    body: { messages },
  });

  if (error) {
    // Non-2xx responses land on error.context (a Response) — the JSON body
    // there carries the real message (e.g. "AI is not configured", 429 text).
    let message = error.message || "Assistant request failed";
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === "function") {
        const body = (await ctx.json()) as { error?: string };
        if (body?.error) message = body.error;
      }
    } catch {
      /* body wasn't JSON — keep the generic message */
    }
    throw new Error(message);
  }
  if (res?.error) throw new Error(String(res.error));

  return {
    reply: String(res?.reply ?? ""),
    navigations: Array.isArray(res?.navigations) ? res.navigations : [],
    reportExport:
      res?.report_export?.start_date && res?.report_export?.end_date
        ? (res.report_export as AssistantReportExport)
        : null,
    reportForm: res?.report_form?.message ? { message: String(res.report_form.message) } : null,
  };
}
