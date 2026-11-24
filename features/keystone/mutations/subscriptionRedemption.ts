/**
 * Membership benefit at checkout and at the counter. The quote previews it; the order command applies it
 * inside the order's own transaction, the way a rewards free drink is spent (drinkCreditRedemption).
 *
 * - The server finds the membership: the signed-in customer's own, or the one staff attached at the POS.
 *   The client never says who is a member or what a drink costs.
 * - Entitlement and limits are re-read under the subscription lock, so two orders placed at once cannot
 *   both take the last drink of the day.
 * - Each covered drink is one SubscriptionRedemption row on the order. Cancelling, closing out or fully
 *   refunding the order marks its rows reversed, which gives the drinks back.
 */
import {
  LIVE_SUBSCRIPTION_STATUSES,
  readSubscriptionTerms,
  storeDayKey,
  subscriptionBenefit,
  subscriptionEntitlement,
  type BenefitLine,
  type EntitlementReason,
  type SubscriptionBenefit,
  type SubscriptionTerms,
} from "./subscriptionPolicy";

type Db = Record<string, any>;
type Tx = Db & { $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number> };

export type MembershipSelector = { customerId?: string | null; subscriptionId?: string | null };
export type MembershipQuote = {
  subscriptionId: string;
  planName: string;
  entitled: boolean;
  reason: EntitlementReason;
  terms: SubscriptionTerms | null;
  benefit: SubscriptionBenefit | null;
  periodStart: Date | null;
  dayKey: string;
};

export const subscriptionLockKey = (subscriptionId: string) => `coffee-subscription:${subscriptionId}`;

/** The membership a ticket may draw on: the one staff attached, else the customer's own live one. */
export async function findMembership(db: Db, storeId: string, selector: MembershipSelector) {
  if (selector.subscriptionId) {
    const row = await db.subscription.findUnique({ where: { id: selector.subscriptionId } });
    return row && row.storeId === storeId ? row : null;
  }
  if (!selector.customerId) return null;
  return db.subscription.findFirst({
    where: { storeId, customerId: selector.customerId, status: { in: [...LIVE_SUBSCRIPTION_STATUSES] } },
    orderBy: { createdAt: "desc" },
  });
}

export async function subscriptionUsage(db: Db, subscriptionId: string, dayKey: string, periodStart: Date | null) {
  const redeemed = { subscriptionId, status: "redeemed" };
  const [today, period, last] = await Promise.all([
    db.subscriptionRedemption.count({ where: { ...redeemed, storeDay: dayKey } }),
    periodStart ? db.subscriptionRedemption.count({ where: { ...redeemed, periodStart } }) : Promise.resolve(0),
    db.subscriptionRedemption.findFirst({ where: redeemed, orderBy: { redeemedAt: "desc" }, select: { redeemedAt: true } }),
  ]);
  return { today, period, lastRedeemedAt: last?.redeemedAt ? new Date(last.redeemedAt) : null };
}

async function quoteFor(db: Db, row: Db, lines: readonly BenefitLine[], timezone: string | null | undefined, now: Date): Promise<MembershipQuote> {
  const entitlement = subscriptionEntitlement(row, now);
  const terms = readSubscriptionTerms(row.termsSnapshot);
  const dayKey = storeDayKey(now, timezone);
  const base = { subscriptionId: String(row.id), planName: String(terms?.planName || row.planName || "Membership"), reason: entitlement.reason, terms, periodStart: entitlement.periodStart, dayKey };
  if (!entitlement.entitled || !terms) return { ...base, entitled: false, benefit: null };
  const usage = await subscriptionUsage(db, String(row.id), dayKey, entitlement.periodStart);
  return { ...base, entitled: true, benefit: subscriptionBenefit(terms, lines, usage, now) };
}

/** Read-only preview for a quote. Null when there is no membership to draw on. */
export async function previewMembershipBenefit(db: Db, input: { storeId: string; selector: MembershipSelector; lines: readonly BenefitLine[]; timezone?: string | null; now: Date }) {
  const row = await findMembership(db, input.storeId, input.selector);
  return row ? quoteFor(db, row, input.lines, input.timezone, input.now) : null;
}

/** Inside the order transaction: takes the subscription lock, then re-reads the membership and its counts. */
export async function lockMembershipBenefit(tx: Tx, input: { storeId: string; selector: MembershipSelector; lines: readonly BenefitLine[]; timezone?: string | null; now: Date }) {
  const found = await findMembership(tx, input.storeId, input.selector);
  if (!found) return null;
  await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", subscriptionLockKey(String(found.id)));
  const row = await tx.subscription.findUnique({ where: { id: found.id } });
  if (!row || row.storeId !== input.storeId) return null;
  return quoteFor(tx, row, input.lines, input.timezone, input.now);
}

/** Writes one row per covered drink. Call with the quote from lockMembershipBenefit, in the same transaction. */
export async function recordMembershipRedemptions(tx: Tx, quote: MembershipQuote, input: { storeId: string; orderId: string; channel: "online" | "pos"; recordedById?: string | null; itemNames: ReadonlyMap<number, string>; now: Date }) {
  const units = quote.benefit?.units || [];
  for (const unit of units) {
    await tx.subscriptionRedemption.create({
      data: {
        storeId: input.storeId,
        subscriptionId: quote.subscriptionId,
        orderId: input.orderId,
        menuItemId: unit.menuItemId,
        itemName: input.itemNames.get(unit.lineIndex) || "",
        unitPriceCents: unit.unitPrice,
        discountCents: unit.discountCents,
        status: "redeemed",
        channel: input.channel,
        storeDay: quote.dayKey,
        periodStart: quote.periodStart,
        redeemedAt: input.now,
        recordedById: input.recordedById || null,
      },
    });
  }
  return units.length;
}

/** Gives an order's membership drinks back (cancelled, closed out or fully refunded). Safe to repeat. */
export async function restoreMembershipRedemptions(tx: Db, orderId: string, why: string) {
  const reversed = await tx.subscriptionRedemption.updateMany({
    where: { orderId, status: "redeemed" },
    data: { status: "reversed", reversedAt: new Date(), reverseReason: why.slice(0, 200) },
  });
  return reversed.count;
}

/** What the customer or the cashier is told when the benefit did not apply, or applied to fewer drinks. */
export function membershipNote(quote: MembershipQuote): string {
  if (!quote.entitled) {
    if (quote.reason === "past_due") return "Membership payment failed, so the benefit is on hold until it is paid.";
    if (quote.reason === "ended" || quote.reason === "period_ended") return "This membership has ended.";
    return "This membership isn't active yet.";
  }
  const benefit = quote.benefit;
  if (!benefit) return "";
  if (benefit.limitedBy === "none_eligible") return "Nothing on this order is covered by the plan.";
  if (benefit.limitedBy === "gap") return benefit.units.length ? "The plan covers one drink per order." : `The plan covers the next drink in ${benefit.waitMinutes} min.`;
  if (benefit.limitedBy === "daily") return benefit.units.length ? "Today's limit covers part of this order." : "Today's drinks on the plan are used up.";
  if (benefit.limitedBy === "period") return benefit.units.length ? "This billing period's limit covers part of this order." : "This billing period's drinks on the plan are used up.";
  return "";
}
