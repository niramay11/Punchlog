import { supabase } from "@/integrations/supabase/client";

// New companies get no company_subscriptions row until a superadmin explicitly
// adds one (see 20260423000000_drop_subscription_trigger.sql) — that's the
// pending-approval gate. These statuses are also blocking once a subscription
// exists (payment lapsed / manually suspended / cancelled).
const BLOCKED_SUBSCRIPTION_STATUSES = ["pending_payment", "suspended", "cancelled"];

export interface CompanySubscriptionRow {
  status: string;
  current_period_end: string | null;
}

/** Returns a user-facing block message, or null if the company may log in. */
export function subscriptionBlockReason(sub: CompanySubscriptionRow | null): string | null {
  if (!sub) {
    return "Your company is being reviewed by our team. You'll be able to log in once setup is complete.";
  }

  if (BLOCKED_SUBSCRIPTION_STATUSES.includes(sub.status)) {
    const statusLabel = sub.status === "pending_payment" ? "pending payment" : sub.status;
    return `Your subscription is ${statusLabel}. Please renew to continue.`;
  }

  const today = new Date().toISOString().slice(0, 10);
  if (sub.current_period_end && sub.current_period_end < today) {
    const endDate = new Date(sub.current_period_end).toLocaleDateString(undefined, {
      year: "numeric", month: "short", day: "numeric",
    });
    return `Your subscription ended on ${endDate}. Please renew to continue.`;
  }

  return null;
}

/** Fetches the company's subscription and returns a block reason, or null if clear. */
export async function getCompanyBlockReason(companyId: string): Promise<string | null> {
  const { data: sub } = await supabase
    .from("company_subscriptions")
    .select("status, current_period_end")
    .eq("company_id", companyId)
    .maybeSingle();
  return subscriptionBlockReason(sub);
}
