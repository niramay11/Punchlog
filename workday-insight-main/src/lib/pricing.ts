export type SubscriptionPlan = "free" | "monthly" | "quarterly" | "yearly";

export const PLAN_PRICE_PER_EMPLOYEE: Record<SubscriptionPlan, number> = {
  free: 0,
  monthly: 2.5,
  quarterly: 2.0,
  yearly: 1.75,
};

export const PLAN_PERIOD_MONTHS: Record<SubscriptionPlan, number> = {
  free: 0,
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

export const PLAN_LABEL: Record<SubscriptionPlan, string> = {
  free: "Free",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Yearly",
};

/**
 * Total billed amount for a period = employees × price × months.
 * Trial status is always free regardless of plan — the company hasn't
 * committed yet, so nothing is billed.
 */
export function calculateAmount(
  employees: number,
  plan: SubscriptionPlan,
  status?: string | null,
): number {
  if (status === "trial") return 0;
  return employees * PLAN_PRICE_PER_EMPLOYEE[plan] * PLAN_PERIOD_MONTHS[plan];
}

export function formatCurrency(amount: number, currency = "USD"): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(amount);
}

// Approximate USD→INR rate for display only. Plan prices are stored in USD;
// the Indian-market UI also shows the rupee equivalent. This is a static
// display rate — a real billing engine would use the agreed/live rate at
// invoice time, not this constant.
export const USD_TO_INR = 86;

/** Format a USD amount as its approximate INR equivalent (e.g. "₹1,075"). */
export function formatINR(usdAmount: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(usdAmount * USD_TO_INR);
}

export interface ProrationResult {
  addedSeats: number;
  daysRemaining: number;
  totalDays: number;
  fraction: number; // daysRemaining / totalDays, clamped to [0, 1]
  amount: number;   // one-time prorated add-on (USD) for the remaining period
}

/**
 * Anniversary-aligned proration for seats added mid-period.
 *
 * New seats are charged only for the days left until the company's shared
 * period_end (not a fresh full period), at the plan's per-seat rate. They then
 * renew together with everyone else at period_end — so there's still just one
 * renewal date for the whole company.
 *
 * Returns null when proration doesn't apply (no seats added, free plan, or the
 * period has no days left). Display/quote helper only — the actual charge is
 * issued manually (pilots) or by the payment provider once billing is built.
 */
export function calculateProration(
  addedSeats: number,
  plan: SubscriptionPlan,
  periodStart: string, // yyyy-MM-dd
  periodEnd: string,   // yyyy-MM-dd
  asOf: string,        // yyyy-MM-dd (today)
): ProrationResult | null {
  if (addedSeats <= 0 || plan === "free") return null;

  const MS_PER_DAY = 86_400_000;
  const start = new Date(periodStart).getTime();
  const end = new Date(periodEnd).getTime();
  const today = new Date(asOf).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isFinite(today)) return null;

  const totalDays = Math.round((end - start) / MS_PER_DAY);
  const daysRemaining = Math.round((end - today) / MS_PER_DAY);
  if (totalDays <= 0 || daysRemaining <= 0) return null;

  const fraction = Math.min(1, Math.max(0, daysRemaining / totalDays));
  // Full-period per-seat price = monthly rate × months in the period.
  const fullPeriodPerSeat = PLAN_PRICE_PER_EMPLOYEE[plan] * PLAN_PERIOD_MONTHS[plan];
  const amount = addedSeats * fullPeriodPerSeat * fraction;

  return { addedSeats, daysRemaining, totalDays, fraction, amount };
}
