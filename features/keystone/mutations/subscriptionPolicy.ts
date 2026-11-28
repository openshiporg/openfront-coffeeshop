/**
 * Membership plan terms, entitlement and benefit arithmetic. Pure: no database, no clock of its own, and no
 * server-only imports, so the plan editor in the browser shows the same sentences the server enforces.
 * The order command and the quote both call these, so the customer sees the total the server will charge.
 * Design and sources: docs/subscriptions-design.md.
 */
import { DRINK_STATIONS } from "./drinkStations";

export const SUBSCRIPTION_INTERVALS = ["weekly", "monthly"] as const;
export type SubscriptionInterval = (typeof SUBSCRIPTION_INTERVALS)[number];
export const SUBSCRIPTION_ITEM_SCOPES = ["all_drinks", "selected_items"] as const;
export const SUBSCRIPTION_EXTRAS_POLICIES = ["included", "charged"] as const;
/** Statuses that can still bill or grant benefits. Everything else is finished or never started. */
export const LIVE_SUBSCRIPTION_STATUSES = ["active", "past_due"] as const;
/** Stripe moves its own period forward about an hour before it charges a renewal; benefits ride out that window. */
export const SUBSCRIPTION_RENEWAL_GRACE_MS = 6 * 3_600_000;
export const SUBSCRIPTION_PRICE_LIMITS = { min: 100, max: 100_000 } as const;
const MAX_ELIGIBLE_ITEMS = 500;
const MAX_UNITS_PER_ORDER = 50;

export type SubscriptionTerms = {
  planId: string;
  planName: string;
  priceCents: number;
  billingInterval: SubscriptionInterval;
  currencyCode: string;
  /** 100 means the drink is included. */
  percentOff: number;
  itemScope: (typeof SUBSCRIPTION_ITEM_SCOPES)[number];
  eligibleItemIds: string[];
  /** included: the benefit covers the drink as built. charged: it covers the menu price; options are paid in full. */
  extrasPolicy: (typeof SUBSCRIPTION_EXTRAS_POLICIES)[number];
  dailyLimit: number | null;
  cycleLimit: number | null;
  minMinutesBetween: number;
};

type PlanRecord = {
  id?: unknown; name?: unknown; priceCents?: unknown; billingInterval?: unknown; percentOff?: unknown; itemScope?: unknown;
  extrasPolicy?: unknown; dailyLimit?: unknown; cycleLimit?: unknown; minMinutesBetween?: unknown;
};

const wholeOrNull = (value: unknown) => (value === null || value === undefined || value === "" ? null : Number(value));

/** Every problem with a plan as the merchant would read it. Empty means the plan can be saved. */
export function subscriptionPlanErrors(plan: PlanRecord, eligibleItemCount: number): string[] {
  const errors: string[] = [];
  const name = typeof plan.name === "string" ? plan.name.trim() : "";
  if (!name) errors.push("Give the plan a name");
  if (name.length > 80) errors.push("Keep the plan name under 80 characters");
  const price = Number(plan.priceCents);
  if (!Number.isSafeInteger(price) || price < SUBSCRIPTION_PRICE_LIMITS.min || price > SUBSCRIPTION_PRICE_LIMITS.max) errors.push("Price must be between $1 and $1,000");
  if (!(SUBSCRIPTION_INTERVALS as readonly unknown[]).includes(plan.billingInterval)) errors.push("Choose weekly or monthly billing");
  const percent = Number(plan.percentOff);
  if (!Number.isSafeInteger(percent) || percent < 1 || percent > 100) errors.push("The discount must be a whole percent from 1 to 100");
  if (!(SUBSCRIPTION_ITEM_SCOPES as readonly unknown[]).includes(plan.itemScope)) errors.push("Choose which items the plan covers");
  if (plan.itemScope === "selected_items" && eligibleItemCount < 1) errors.push("Choose at least one item the plan covers");
  if (eligibleItemCount > MAX_ELIGIBLE_ITEMS) errors.push(`A plan can cover at most ${MAX_ELIGIBLE_ITEMS} chosen items`);
  if (!(SUBSCRIPTION_EXTRAS_POLICIES as readonly unknown[]).includes(plan.extrasPolicy)) errors.push("Choose how size, milk and extras are charged");
  const daily = wholeOrNull(plan.dailyLimit);
  if (daily !== null && (!Number.isSafeInteger(daily) || daily < 1 || daily > 50)) errors.push("Drinks per day must be between 1 and 50, or blank for no daily limit");
  const cycle = wholeOrNull(plan.cycleLimit);
  if (cycle !== null && (!Number.isSafeInteger(cycle) || cycle < 1 || cycle > 2000)) errors.push("Drinks per billing period must be between 1 and 2000, or blank for no limit");
  const gap = Number(plan.minMinutesBetween ?? 0);
  if (!Number.isSafeInteger(gap) || gap < 0 || gap > 1440) errors.push("Time between drinks must be between 0 and 1440 minutes");
  if (daily === null && cycle === null && gap === 0 && percent === 100) errors.push("An included-drink plan needs at least one limit: per day, per billing period, or time between drinks");
  return errors;
}

export function termsFromPlan(plan: PlanRecord, eligibleItemIds: readonly string[], currencyCode: string): SubscriptionTerms {
  const errors = subscriptionPlanErrors(plan, eligibleItemIds.length);
  if (errors.length) throw new Error(`Subscription plan is not valid: ${errors[0]}`);
  return {
    planId: String(plan.id || ""),
    planName: String(plan.name).trim(),
    priceCents: Number(plan.priceCents),
    billingInterval: plan.billingInterval as SubscriptionInterval,
    currencyCode: String(currencyCode || "USD").toUpperCase(),
    percentOff: Number(plan.percentOff),
    itemScope: plan.itemScope as SubscriptionTerms["itemScope"],
    eligibleItemIds: plan.itemScope === "selected_items" ? [...new Set(eligibleItemIds)].sort() : [],
    extrasPolicy: plan.extrasPolicy as SubscriptionTerms["extrasPolicy"],
    dailyLimit: wholeOrNull(plan.dailyLimit),
    cycleLimit: wholeOrNull(plan.cycleLimit),
    minMinutesBetween: Number(plan.minMinutesBetween ?? 0),
  };
}

/** Reads a stored terms snapshot back. Null when it is missing or not a valid set of terms (grants nothing). */
export function readSubscriptionTerms(value: unknown): SubscriptionTerms | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const ids = Array.isArray(raw.eligibleItemIds) ? raw.eligibleItemIds.filter((id): id is string => typeof id === "string") : [];
  try {
    return { ...termsFromPlan({ ...raw, id: raw.planId, name: raw.planName }, ids, String(raw.currencyCode || "USD")) };
  } catch {
    return null;
  }
}

/** The store's calendar day (YYYY-MM-DD) an instant falls on. Daily limits reset at the store's midnight. */
export function storeDayKey(at: Date, timezone?: string | null) {
  const format = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  try {
    return format(timezone || "America/New_York");
  } catch {
    return format("UTC");
  }
}

export type EntitlementReason = "ok" | "not_started" | "past_due" | "ended" | "no_paid_period" | "period_ended" | "no_terms";
export type SubscriptionEntitlement = { entitled: boolean; reason: EntitlementReason; periodStart: Date | null; periodEnd: Date | null; inGrace: boolean };

type EntitlementRecord = {
  status?: string | null; stripeSubscriptionId?: string | null; currentPeriodStart?: Date | string | null; currentPeriodEnd?: Date | string | null;
  cancelAtPeriodEnd?: boolean | null; termsSnapshot?: unknown;
};

const toDate = (value: Date | string | null | undefined) => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

/**
 * Benefits apply only inside a period a paid invoice established. Status alone is never enough:
 * a record typed in by staff, an unpaid checkout and a failed renewal all grant nothing.
 */
export function subscriptionEntitlement(record: EntitlementRecord | null | undefined, now: Date): SubscriptionEntitlement {
  const periodStart = toDate(record?.currentPeriodStart);
  const periodEnd = toDate(record?.currentPeriodEnd);
  const none = (reason: EntitlementReason): SubscriptionEntitlement => ({ entitled: false, reason, periodStart, periodEnd, inGrace: false });
  if (!record) return none("not_started");
  if (record.status === "past_due") return none("past_due");
  if (record.status === "cancelled" || record.status === "expired") return none("ended");
  if (record.status !== "active" || !record.stripeSubscriptionId) return none("not_started");
  if (!periodStart || !periodEnd || periodEnd <= periodStart) return none("no_paid_period");
  if (!readSubscriptionTerms(record.termsSnapshot)) return none("no_terms");
  if (now < periodStart) return none("no_paid_period");
  if (now < periodEnd) return { entitled: true, reason: "ok", periodStart, periodEnd, inGrace: false };
  // Renewal in progress: the next invoice has not been confirmed yet. A membership set to end has no grace.
  if (!record.cancelAtPeriodEnd && now.getTime() < periodEnd.getTime() + SUBSCRIPTION_RENEWAL_GRACE_MS) return { entitled: true, reason: "ok", periodStart, periodEnd, inGrace: true };
  return none("period_ended");
}

export type BenefitLine = { index: number; menuItemId: string; basePrice: number; unitPrice: number; quantity: number; barStation?: string | null };
export type BenefitUsage = { today: number; period: number; lastRedeemedAt: Date | null };
export type BenefitUnit = { lineIndex: number; menuItemId: string; unitPrice: number; discountCents: number };
export type SubscriptionBenefit = {
  units: BenefitUnit[];
  discount: number;
  /** Eligible drinks on the ticket, whether or not a limit let them through. */
  eligibleUnits: number;
  remainingToday: number | null;
  remainingPeriod: number | null;
  /** Minutes until the time gap allows the next drink; 0 when it does now. */
  waitMinutes: number;
  limitedBy: "none_eligible" | "daily" | "period" | "gap" | null;
};

export function isEligibleLine(terms: SubscriptionTerms, line: Pick<BenefitLine, "menuItemId" | "barStation">) {
  if (terms.itemScope === "selected_items") return terms.eligibleItemIds.includes(line.menuItemId);
  return (DRINK_STATIONS as readonly string[]).includes(String(line.barStation || "espresso_bar"));
}

/** What one unit of a line gets off, in cents. */
export function unitBenefitCents(terms: SubscriptionTerms, line: Pick<BenefitLine, "basePrice" | "unitPrice">) {
  const covered = terms.extrasPolicy === "included" ? line.unitPrice : Math.min(line.basePrice, line.unitPrice);
  if (!Number.isSafeInteger(covered) || covered <= 0) return 0;
  return Math.min(line.unitPrice, Math.round(covered * terms.percentOff / 100));
}

/**
 * Which drinks on this ticket get the benefit and how much comes off. The dearest eligible drinks go first,
 * one unit each, up to what is left today, this billing period and the time gap. With a time gap, one drink per order.
 */
export function subscriptionBenefit(terms: SubscriptionTerms, lines: readonly BenefitLine[], usage: BenefitUsage, now: Date): SubscriptionBenefit {
  const remainingToday = terms.dailyLimit === null ? null : Math.max(0, terms.dailyLimit - usage.today);
  const remainingPeriod = terms.cycleLimit === null ? null : Math.max(0, terms.cycleLimit - usage.period);
  const sinceLast = usage.lastRedeemedAt ? (now.getTime() - usage.lastRedeemedAt.getTime()) / 60_000 : Infinity;
  const waitMinutes = terms.minMinutesBetween > 0 && sinceLast < terms.minMinutesBetween ? Math.max(1, Math.ceil(terms.minMinutesBetween - sinceLast)) : 0;

  const candidates: BenefitUnit[] = [];
  for (const line of lines) {
    if (!isEligibleLine(terms, line)) continue;
    const discountCents = unitBenefitCents(terms, line);
    if (discountCents <= 0) continue;
    for (let unit = 0; unit < line.quantity && candidates.length < MAX_UNITS_PER_ORDER * 4; unit += 1) {
      candidates.push({ lineIndex: line.index, menuItemId: line.menuItemId, unitPrice: line.unitPrice, discountCents });
    }
  }
  candidates.sort((a, b) => b.discountCents - a.discountCents || a.lineIndex - b.lineIndex);

  const caps: Array<{ limit: number; by: NonNullable<SubscriptionBenefit["limitedBy"]> }> = [];
  if (remainingToday !== null) caps.push({ limit: remainingToday, by: "daily" });
  if (remainingPeriod !== null) caps.push({ limit: remainingPeriod, by: "period" });
  if (terms.minMinutesBetween > 0) caps.push({ limit: waitMinutes > 0 ? 0 : 1, by: "gap" });
  const tightest = caps.sort((a, b) => a.limit - b.limit)[0];
  const allowed = Math.min(MAX_UNITS_PER_ORDER, tightest ? tightest.limit : MAX_UNITS_PER_ORDER);
  const units = candidates.slice(0, allowed);
  return {
    units,
    discount: units.reduce((sum, unit) => sum + unit.discountCents, 0),
    eligibleUnits: candidates.length,
    remainingToday,
    remainingPeriod,
    waitMinutes,
    limitedBy: !candidates.length ? "none_eligible" : units.length < candidates.length && tightest ? tightest.by : null,
  };
}

const perInterval = (interval: SubscriptionInterval) => (interval === "weekly" ? "week" : "month");
const drinks = (count: number) => (count === 1 ? "1 drink" : `${count} drinks`);

export function formatGap(minutes: number) {
  if (minutes % 60 === 0) return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

/**
 * The plan in plain sentences, in the order a member needs them. The storefront, the member's account
 * and the plan editor all show these exact lines, so what is sold is what is enforced.
 */
export function describeSubscriptionTerms(terms: SubscriptionTerms, eligibleItemNames: readonly string[] = []): string[] {
  const what = terms.itemScope === "all_drinks"
    ? "every drink on the menu"
    : eligibleItemNames.length && eligibleItemNames.length <= 6
      ? eligibleItemNames.join(", ")
      : `${terms.eligibleItemIds.length} chosen menu items`;
  const lines = [terms.percentOff === 100 ? `Included: ${what}` : `${terms.percentOff}% off ${what}`];
  if (terms.itemScope === "all_drinks") lines.push("Food, beans and retail items are not part of the plan");
  lines.push(terms.extrasPolicy === "included"
    ? "Size, milk and extras are covered the same way"
    : terms.percentOff === 100 ? "Size, milk and extras are charged at menu price" : "The discount applies to the menu price; size, milk and extras are charged in full");
  if (terms.dailyLimit !== null) lines.push(`Up to ${drinks(terms.dailyLimit)} a day`);
  if (terms.cycleLimit !== null) lines.push(`Up to ${drinks(terms.cycleLimit)} each ${perInterval(terms.billingInterval)}`);
  if (terms.minMinutesBetween > 0) lines.push(`One drink per order, at least ${formatGap(terms.minMinutesBetween)} apart`);
  lines.push("Online and at the counter. Not combined with a rewards free drink on the same order");
  return lines;
}

export function describeSubscriptionBilling(terms: Pick<SubscriptionTerms, "billingInterval">) {
  return [
    `Billed every ${perInterval(terms.billingInterval)} to your card until you cancel`,
    "Cancel any time; your plan stays until the end of the period you paid for",
    "No refunds for unused time",
    "If a payment fails, the benefit stops until it is paid",
  ];
}

/** Stripe subscription status to ours. Stripe's paused and unpaid both mean nothing is being collected. */
export function subscriptionStatusFromStripe(status: string): "incomplete" | "active" | "past_due" | "cancelled" | "expired" {
  if (status === "active" || status === "trialing") return "active";
  if (status === "past_due" || status === "unpaid" || status === "paused") return "past_due";
  if (status === "canceled") return "cancelled";
  if (status === "incomplete_expired") return "expired";
  return "incomplete";
}

/** Member code shown on the account page and read to the barista: 8 characters, no look-alikes. */
export const MEMBER_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function normalizeMemberCode(value: string) {
  const raw = String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return raw.length === 8 && [...raw].every((char) => MEMBER_CODE_ALPHABET.includes(char)) ? `${raw.slice(0, 4)}-${raw.slice(4)}` : "";
}

/** This site's own Stripe webhook address, on either path the app answers. Other sites share the Stripe account, so the host must match. */
export function isOwnWebhookUrl(url: string, siteOrigin: string) {
  try {
    const endpoint = new URL(url);
    if (endpoint.host !== new URL(siteOrigin).host) return false;
    return /^\/api\/(payment-webhooks\/(stripe|pp_stripe_stripe)|payment-providers\/(stripe|pp_stripe_stripe)\/webhook)\/?$/.test(endpoint.pathname);
  } catch {
    return false;
  }
}
