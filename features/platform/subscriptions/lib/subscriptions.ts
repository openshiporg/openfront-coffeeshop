import type { StatusTone } from "@/features/platform/components/StatusTitle";

/** Statuses staff work with. Checkouts that were never paid (incomplete, expired) are not memberships and stay out of every view. */
export const MEMBER_STATUSES = ["active", "past_due", "cancelled"] as const;
/** "current" (the default view): members whose payment failed first, then active members by next renewal. */
export const SUBSCRIPTION_FILTERS = ["current", ...MEMBER_STATUSES, "all"] as const;
export type SubscriptionFilter = (typeof SUBSCRIPTION_FILTERS)[number];
export const SUBSCRIPTION_VIEWS = ["members", "plans"] as const;
export type SubscriptionView = (typeof SUBSCRIPTION_VIEWS)[number];
export const SUBSCRIPTION_PAGE_SIZE = 25;
/** Rows that were memberships at some point: billed ones and the earlier hand-kept records. */
export const MEMBER_ROW_STATUSES = ["active", "past_due", "cancelled", "trialing", "paused"];

export const BILLING_INTERVALS = ["weekly", "monthly"] as const;
export type BillingInterval = (typeof BILLING_INTERVALS)[number];
export const INTERVAL_LABELS: Record<string, string> = { weekly: "Weekly", monthly: "Monthly" };
export const PER_INTERVAL: Record<string, string> = { weekly: "week", monthly: "month" };

export const SUBSCRIPTION_STATUS_LABELS: Record<string, string> = { active: "Active", past_due: "Payment failed", cancelled: "Cancelled", incomplete: "Checkout started", expired: "Checkout not finished", trialing: "Trialing", paused: "Paused" };
export const SUBSCRIPTION_STATUS_TONES: Record<string, StatusTone> = { active: "emerald", past_due: "amber", cancelled: "red", incomplete: "zinc", expired: "zinc", trialing: "blue", paused: "amber" };
export const PLAN_STATUS_LABELS: Record<string, string> = { draft: "Draft", active: "On sale", archived: "Closed to new members" };
export const PLAN_STATUS_TONES: Record<string, StatusTone> = { draft: "zinc", active: "emerald", archived: "amber" };
export const CHARGE_STATUS_LABELS: Record<string, string> = { paid: "Paid", failed: "Payment failed", open: "Awaiting payment", void: "Voided", refunded: "Refunded" };

export type SubscriptionRecord = {
  id: string;
  subscriptionNumber: string;
  status: string;
  planName: string | null;
  billingInterval: string | null;
  priceCents: number | null;
  customerName: string | null;
  customerEmail: string | null;
  memberCode: string | null;
  startsAt: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean | null;
  renewsAt: string | null;
  cancelledAt: string | null;
  lastReconciledAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  plan: { id: string; name: string | null } | null;
  loyaltyAccount: { id: string; displayName: string | null; customerEmail: string | null } | null;
};

/** A billed membership has a plan behind it; the earlier hand-kept records do not, and grant nothing. */
export function isBilled(subscription: Pick<SubscriptionRecord, "plan">) {
  return Boolean(subscription.plan);
}

export function subscriberName(subscription: Pick<SubscriptionRecord, "customerName" | "customerEmail" | "loyaltyAccount">) {
  return subscription.customerName || subscription.customerEmail || subscription.loyaltyAccount?.displayName || subscription.loyaltyAccount?.customerEmail || "No account";
}

export type PlanRecord = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  sortOrder: number | null;
  priceCents: number;
  billingInterval: string;
  percentOff: number | null;
  itemScope: string;
  extrasPolicy: string;
  dailyLimit: number | null;
  cycleLimit: number | null;
  minMinutesBetween: number | null;
  eligibleItems: Array<{ id: string; name: string }>;
  members: number;
};

export type PlanInput = {
  planId?: string;
  name: string;
  description: string;
  status: string;
  priceCents: number;
  billingInterval: string;
  percentOff: number;
  itemScope: string;
  eligibleItemIds: string[];
  extrasPolicy: string;
  dailyLimit: number | null;
  cycleLimit: number | null;
  minMinutesBetween: number;
};

export type MenuItemOption = { id: string; name: string; category: string | null };

export type ProgramState = {
  enabled: boolean; billingReady: boolean; plansOnSale: number; planCount: number; liveMembers: number; pastDueMembers: number;
  canEnable: boolean; blockers: string[]; webhook: string; missingEvents: string[]; currencyCode: string; timezone: string;
};

export type SubscriptionActionResult = { success: true; id?: string } | { success: false; error: string };

export function subscriptionListHref(view: { view?: SubscriptionView; search?: string; status?: SubscriptionFilter; page?: number }) {
  const params = new URLSearchParams();
  if (view.view === "plans") params.set("view", "plans");
  if (view.search) params.set("search", view.search);
  if (view.status && view.status !== "current") params.set("status", view.status);
  if (view.page && view.page > 1) params.set("page", String(view.page));
  const query = params.toString();
  return `/dashboard/platform/subscriptions${query ? `?${query}` : ""}`;
}
