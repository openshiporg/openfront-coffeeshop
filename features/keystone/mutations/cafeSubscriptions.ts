/**
 * Memberships: plans the cafe sells, the customer's own membership, and its billing.
 * Design, sources and decisions: docs/subscriptions-design.md.
 *
 * Billing truth lives at Stripe. Every path that learns something changed (the signed webhook, the
 * customer's return from Stripe, a staff or member action, a read that finds a lapsed period) calls
 * reconcileCafeSubscription, which reads the subscription and its latest invoice back from Stripe under
 * the subscription lock and stores what they say. Duplicate and out-of-order events are therefore harmless,
 * and nothing runs on a timer.
 */
import { randomBytes, randomInt } from "node:crypto";

import { GraphQLError } from "graphql";

import type { StripeInvoiceView } from "../../integrations/payment/stripeSubscriptions";
import { permissions, type Session } from "../access";
import { cafeCustomerError } from "../lib/cafeCustomerError";
import { getPrimaryCoffeeStoreId, recordCoffeeCommandReceipt } from "../lib/coffeeCommandReceipt";
import { onlinePaymentReady, stripeKeysPresent } from "../lib/onlinePayment";
import { requireCurrentCoffeeCapability } from "./coffeeKdsAuthority";
import { buildScopedIdempotencyKey, normalizeIdempotencyKey } from "./idempotency";
import {
  LIVE_SUBSCRIPTION_STATUSES,
  MEMBER_CODE_ALPHABET,
  describeSubscriptionBilling,
  describeSubscriptionTerms,
  normalizeMemberCode,
  readSubscriptionTerms,
  storeDayKey,
  subscriptionEntitlement,
  subscriptionPlanErrors,
  subscriptionStatusFromStripe,
  termsFromPlan,
  type SubscriptionTerms, isOwnWebhookUrl } from "./subscriptionPolicy";
import { membershipNote, previewMembershipBenefit, subscriptionLockKey, subscriptionUsage } from "./subscriptionRedemption";

type Prisma = any;
type Context = { session?: Session; prisma: Prisma; sudo(): { prisma: Prisma } };
type Row = Record<string, any>;

const RECONCILE_TX = { maxWait: 10_000, timeout: 30_000, isolationLevel: "ReadCommitted" };
const SHORT_TX = { maxWait: 5000, timeout: 10_000, isolationLevel: "ReadCommitted" };
/** A read repairs a missed webhook at most this often per subscription. */
const READ_RECONCILE_INTERVAL_MS = 2 * 60_000;
const PLAN_STATUSES = ["draft", "active", "archived"] as const;
const TERMINAL = new Set(["cancelled", "expired"]);
const iso = (value: unknown) => (value ? new Date(value as string).toISOString() : null);

async function stripeBilling() {
  return import("../../integrations/payment/stripeSubscriptions");
}

async function primaryStore(prisma: Prisma) {
  const store = await prisma.storeSetting.findUnique({ where: { singletonKey: "primary" }, select: { id: true, name: true, timezone: true, currencyCode: true, subscriptionsEnabled: true } });
  if (!store) throw new Error("Primary coffee store is not configured");
  return store as { id: string; name: string; timezone: string | null; currencyCode: string; subscriptionsEnabled: boolean | null };
}

function customerId(session?: Session) {
  return session?.listKey === "User" && session.itemId ? session.itemId : null;
}

function newMemberCode() {
  let code = "";
  for (let index = 0; index < 8; index += 1) code += MEMBER_CODE_ALPHABET[randomInt(MEMBER_CODE_ALPHABET.length)];
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function subscriptionNumber(timezone: string | null | undefined, at = new Date()) {
  return `SUB-${storeDayKey(at, timezone).slice(2).replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

/** The hosted page may only return to this site's account page. */
function accountReturnBase(value: unknown) {
  if (typeof value !== "string" || value.length > 2000) return null;
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol) || url.pathname !== "/account" || url.username || url.password) return null;
    url.search = "";
    url.hash = "";
    return url;
  } catch {
    return null;
  }
}

async function planWithItems(prisma: Prisma, planId: string) {
  return prisma.subscriptionPlan.findUnique({ where: { id: planId }, include: { eligibleItems: { select: { id: true, name: true }, orderBy: { name: "asc" } } } }) as Promise<Row | null>;
}

function planTerms(plan: Row, currencyCode: string) {
  return termsFromPlan(plan, (plan.eligibleItems || []).map((item: { id: string }) => item.id), currencyCode);
}

async function eligibleNames(prisma: Prisma, terms: SubscriptionTerms) {
  if (terms.itemScope !== "selected_items" || !terms.eligibleItemIds.length || terms.eligibleItemIds.length > 6) return [];
  const items = await prisma.menuItem.findMany({ where: { id: { in: terms.eligibleItemIds } }, select: { name: true }, orderBy: { name: "asc" } });
  return items.map((item: { name: string }) => item.name);
}

/* ------------------------------------------------------------------ reconcile */

type InvoiceFacts = StripeInvoiceView;

function chargeStatus(invoice: InvoiceFacts) {
  if (invoice.status === "paid") return "paid";
  if (invoice.status === "void") return "void";
  if (invoice.status === "uncollectible") return "failed";
  if (invoice.status === "open") return invoice.attempted ? "failed" : "open";
  return null; // a draft is not a charge yet
}

async function upsertCharge(tx: Prisma, row: Row, invoice: InvoiceFacts) {
  const status = chargeStatus(invoice);
  if (!invoice.id || !status) return;
  const existing = await tx.subscriptionCharge.findUnique({ where: { stripeInvoiceId: invoice.id } });
  if (existing && existing.subscriptionId !== row.id) throw new Error("Stripe invoice is recorded against another membership");
  const data = {
    // A refund we recorded stays recorded; Stripe still calls the invoice paid.
    status: existing?.status === "refunded" ? "refunded" : status,
    amountCents: status === "paid" ? invoice.amountPaid : invoice.amountDue,
    currencyCode: invoice.currency || "USD",
    billingReason: invoice.billingReason,
    stripePaymentIntentId: invoice.paymentIntentId || existing?.stripePaymentIntentId || "",
    hostedInvoiceUrl: invoice.hostedInvoiceUrl || "",
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
    paidAt: invoice.paidAt,
  };
  if (existing) await tx.subscriptionCharge.update({ where: { id: existing.id }, data });
  else await tx.subscriptionCharge.create({ data: { ...data, storeId: row.storeId, subscriptionId: row.id, stripeInvoiceId: invoice.id } });
}

/**
 * Reads this membership back from Stripe and stores what it says. Safe to call any number of times, from
 * any trigger. Returns the stored row, or null when no membership matches.
 */
export async function reconcileCafeSubscription(prisma: Prisma, input: { subscriptionId?: string | null; stripeSubscriptionId?: string | null; invoiceId?: string | null }): Promise<Row | null> {
  const located = input.subscriptionId
    ? await prisma.subscription.findUnique({ where: { id: input.subscriptionId }, select: { id: true } })
    : input.stripeSubscriptionId
      ? await prisma.subscription.findUnique({ where: { stripeSubscriptionId: input.stripeSubscriptionId }, select: { id: true } })
      : null;
  if (!located) return null;
  const stripe = await stripeBilling();
  const after: { saveCardFor: string | null } = { saveCardFor: null };

  const id = await prisma.$transaction(async (tx: Prisma) => {
    await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", subscriptionLockKey(located.id));
    let row: Row = await tx.subscription.findUnique({ where: { id: located.id } });
    if (!row) return null;
    const now = new Date();

    if (!row.stripeSubscriptionId) {
      if (!row.checkoutSessionId) return row.id;
      const session = await stripe.readSubscriptionCheckout(row.checkoutSessionId);
      if (session.clientReferenceId !== row.id || session.purpose !== stripe.SUBSCRIPTION_PURPOSE) throw new Error("Stripe checkout does not belong to this membership");
      if (!session.subscriptionId) {
        // An unpaid page that expired never became a membership.
        await tx.subscription.update({ where: { id: row.id }, data: { lastReconciledAt: now, ...(session.status === "expired" && row.status === "incomplete" ? { status: "expired" } : {}) } });
        return row.id;
      }
      row = await tx.subscription.update({ where: { id: row.id }, data: { stripeSubscriptionId: session.subscriptionId, stripeCustomerId: session.customerId || row.stripeCustomerId || "" } });
    }

    const remote = await stripe.readStripeSubscription(row.stripeSubscriptionId);
    if (remote.metadata.subscriptionId !== row.id || remote.metadata.purpose !== stripe.SUBSCRIPTION_PURPOSE) throw new Error("Stripe subscription does not belong to this membership");

    const invoices: InvoiceFacts[] = [];
    if (remote.latestInvoice) invoices.push(remote.latestInvoice);
    if (input.invoiceId && input.invoiceId !== remote.latestInvoice?.id) {
      const named = await stripe.readStripeInvoice(input.invoiceId);
      if (named.subscriptionId === remote.id) invoices.push(named);
    }
    for (const invoice of invoices) await upsertCharge(tx, row, invoice);

    const data: Row = { lastReconciledAt: now, cancelAtPeriodEnd: remote.cancelAtPeriodEnd };

    // A new paid period: the newest plan invoice Stripe reports as paid, never the subscription's own
    // period (Stripe moves that forward before it charges).
    const paid = invoices.filter(stripe.invoiceGrantsPeriod).sort((a, b) => b.periodEnd!.getTime() - a.periodEnd!.getTime())[0];
    const knownEnd = row.currentPeriodEnd ? new Date(row.currentPeriodEnd).getTime() : 0;
    if (paid && paid.periodEnd!.getTime() > knownEnd) {
      data.currentPeriodStart = paid.periodStart;
      data.currentPeriodEnd = paid.periodEnd;
      if (!row.startsAt) data.startsAt = paid.periodStart;
      // Renewal: the plan's current terms apply from this period on; the accepted price stays.
      if (row.currentPeriodEnd && row.planId) {
        const plan = await tx.subscriptionPlan.findUnique({ where: { id: row.planId }, include: { eligibleItems: { select: { id: true } } } });
        const accepted = readSubscriptionTerms(row.acceptedTerms);
        if (plan && accepted && subscriptionPlanErrors(plan, plan.eligibleItems.length).length === 0) {
          data.termsSnapshot = { ...planTerms(plan, accepted.currencyCode), priceCents: accepted.priceCents, billingInterval: accepted.billingInterval };
        }
      }
      await recordCoffeeCommandReceipt(tx as never, {
        storeId: row.storeId, eventKey: `subscription:${row.id}:period:${paid.id}:v1`, eventType: "subscription.period_paid", aggregateType: "subscription", aggregateId: row.id, occurredAt: paid.paidAt || now,
        payload: { subscriptionId: row.id, invoiceId: paid.id, amount: paid.amountPaid, currencyCode: paid.currency, periodStart: paid.periodStart!.toISOString(), periodEnd: paid.periodEnd!.toISOString() },
      });
    }

    // Stripe's status is followed, except that a cancelled membership never comes back. (A row marked
    // "checkout not finished" that Stripe says was paid after all does become a membership: money was taken.)
    const status = row.status === "cancelled" ? "cancelled" : subscriptionStatusFromStripe(remote.status);
    data.status = status;
    if (status === "cancelled") {
      data.cancelledAt = row.cancelledAt || remote.endedAt || remote.canceledAt || now;
      data.renewsAt = null;
      data.paymentProblemUrl = "";
      if (row.status !== "cancelled") {
        await recordCoffeeCommandReceipt(tx as never, {
          storeId: row.storeId, eventKey: `subscription:${row.id}:ended:v1`, eventType: "subscription.ended", aggregateType: "subscription", aggregateId: row.id, occurredAt: now,
          payload: { subscriptionId: row.id, stripeSubscriptionId: remote.id, endedAt: new Date(data.cancelledAt).toISOString() },
        });
      }
    } else {
      const startsAt = data.startsAt || row.startsAt;
      const nextCharge = remote.cancelAtPeriodEnd ? null : remote.currentPeriodEnd;
      // Subscription_window_check: renewsAt is never before startsAt.
      data.renewsAt = nextCharge && (!startsAt || nextCharge >= new Date(startsAt)) ? nextCharge : null;
      const unpaid = status === "past_due" ? invoices.find((invoice) => invoice.status === "open" && invoice.hostedInvoiceUrl) : null;
      data.paymentProblemUrl = unpaid?.hostedInvoiceUrl || "";
    }
    await tx.subscription.update({ where: { id: row.id }, data });
    if (status === "active" && !remote.savesPaidCard) after.saveCardFor = remote.id;
    return row.id;
  }, RECONCILE_TX);

  if (after.saveCardFor) {
    // After the commit and never required for it: the member can still pay a failed invoice either way.
    await stripe.saveCardThatPaysInvoices(after.saveCardFor).catch((error: unknown) => console.error("Membership card-saving setting was not applied:", error instanceof Error ? error.message : "unknown"));
  }
  return id ? prisma.subscription.findUnique({ where: { id } }) : null;
}

/** A Stripe dashboard refund of a membership charge is recorded on that charge. Monotonic; safe to repeat. */
async function recordChargeRefund(prisma: Prisma, refund: { paymentIntentId: string; amountRefunded: number }) {
  const charge = await prisma.subscriptionCharge.findFirst({ where: { stripePaymentIntentId: refund.paymentIntentId } });
  if (!charge) return null;
  const refunded = Math.min(charge.amountCents, Math.max(Number(charge.refundedAmountCents || 0), refund.amountRefunded));
  if (refunded > Number(charge.refundedAmountCents || 0)) {
    await prisma.subscriptionCharge.update({ where: { id: charge.id }, data: { refundedAmountCents: refunded, refundedAt: charge.refundedAt || new Date(), ...(refunded >= charge.amountCents ? { status: "refunded" } : {}) } });
  }
  return String(charge.subscriptionId);
}

/**
 * The membership half of the payment webhook. `handled: false` means the event is not about one of our
 * memberships and the caller records it as ignored.
 */
export async function handleCafeSubscriptionEvent(prisma: Prisma, event: { localSubscriptionId: string | null; stripeSubscriptionId: string | null; invoiceId: string | null; refund: { paymentIntentId: string; amountRefunded: number } | null }) {
  if (event.refund) {
    const subscriptionId = await recordChargeRefund(prisma, event.refund);
    return { handled: Boolean(subscriptionId), subscriptionId };
  }
  const storeId = await getPrimaryCoffeeStoreId(prisma);
  // The local id comes from metadata this app set at checkout; it is accepted only for a row of this store.
  const byLocal = event.localSubscriptionId ? await prisma.subscription.findUnique({ where: { id: event.localSubscriptionId }, select: { id: true, storeId: true } }) : null;
  const target = byLocal && byLocal.storeId === storeId ? { subscriptionId: byLocal.id } : event.stripeSubscriptionId ? { stripeSubscriptionId: event.stripeSubscriptionId } : null;
  if (!target) return { handled: false, subscriptionId: null };
  const row = await reconcileCafeSubscription(prisma, { ...target, invoiceId: event.invoiceId });
  return { handled: Boolean(row), subscriptionId: row ? String(row.id) : null };
}

/** Repairs a missed webhook on a read, at most once every two minutes per subscription. Never throws. */
export const refreshMembershipIfStale = (prisma: Prisma, row: Row | null) => reconcileOnRead(prisma, row);

async function reconcileOnRead(prisma: Prisma, row: Row | null, force = false): Promise<Row | null> {
  if (!row || TERMINAL.has(row.status) || (!row.stripeSubscriptionId && !row.checkoutSessionId) || !stripeKeysPresent()) return row;
  const now = Date.now();
  const lapsed = row.status === "active" && row.currentPeriodEnd && now >= new Date(row.currentPeriodEnd).getTime();
  const due = row.status === "incomplete" || row.status === "past_due" || lapsed;
  const recent = row.lastReconciledAt && now - new Date(row.lastReconciledAt).getTime() < READ_RECONCILE_INTERVAL_MS;
  if (!force && (!due || recent)) return row;
  try {
    return (await reconcileCafeSubscription(prisma, { subscriptionId: row.id })) || row;
  } catch (error) {
    console.error("Membership could not be checked with Stripe:", error instanceof Error ? error.message : "unknown");
    return row;
  }
}

/* ------------------------------------------------------------------ storefront */

function planView(plan: Row, terms: SubscriptionTerms) {
  const names = terms.itemScope === "selected_items" ? (plan.eligibleItems || []).map((item: { name: string }) => item.name) : [];
  return { id: plan.id, name: plan.name, description: plan.description || "", priceCents: plan.priceCents, billingInterval: plan.billingInterval, benefits: describeSubscriptionTerms(terms, names), billing: describeSubscriptionBilling(terms) };
}

/** Public. Empty and `enabled: false` unless the merchant turned memberships on, card billing works and a plan is on sale. */
export async function getCafeMembershipPlans(_root: unknown, _args: unknown, context: Context) {
  const prisma = context.sudo().prisma;
  const store = await primaryStore(prisma);
  const off = { enabled: false, currencyCode: store.currencyCode, plans: [] as ReturnType<typeof planView>[] };
  if (!store.subscriptionsEnabled || !(await onlinePaymentReady(prisma))) return off;
  const plans: Row[] = await prisma.subscriptionPlan.findMany({ where: { storeId: store.id, status: "active" }, orderBy: [{ sortOrder: "asc" }, { priceCents: "asc" }], take: 12, include: { eligibleItems: { select: { id: true, name: true }, orderBy: { name: "asc" } } } });
  const views = plans.filter((plan) => subscriptionPlanErrors(plan, plan.eligibleItems.length).length === 0).map((plan) => planView(plan, planTerms(plan, store.currencyCode)));
  return views.length ? { enabled: true, currencyCode: store.currencyCode, plans: views } : off;
}

async function ownSubscription(prisma: Prisma, storeId: string, userId: string): Promise<Row | null> {
  const where = { storeId, customerId: userId };
  return (await prisma.subscription.findFirst({ where: { ...where, status: { in: [...LIVE_SUBSCRIPTION_STATUSES] } }, orderBy: { createdAt: "desc" } }))
    || (await prisma.subscription.findFirst({ where: { ...where, status: "incomplete", createdAt: { gte: new Date(Date.now() - 86_400_000) } }, orderBy: { createdAt: "desc" } }))
    || (await prisma.subscription.findFirst({ where: { ...where, status: "cancelled" }, orderBy: { cancelledAt: "desc" } }));
}

async function membershipView(prisma: Prisma, store: Awaited<ReturnType<typeof primaryStore>>, row: Row) {
  const now = new Date();
  const terms = readSubscriptionTerms(row.termsSnapshot) || readSubscriptionTerms(row.acceptedTerms);
  const entitlement = subscriptionEntitlement(row, now);
  const preview = entitlement.entitled ? await previewMembershipBenefit(prisma, { storeId: store.id, selector: { subscriptionId: row.id }, lines: [], timezone: store.timezone, now }) : null;
  const usage = entitlement.entitled ? await subscriptionUsage(prisma, row.id, storeDayKey(now, store.timezone), entitlement.periodStart) : null;
  const charges: Row[] = await prisma.subscriptionCharge.findMany({ where: { subscriptionId: row.id, status: { in: ["paid", "failed", "refunded"] } }, orderBy: { createdAt: "desc" }, take: 6 });
  const live = (LIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(row.status);
  return {
    id: row.id,
    subscriptionNumber: row.subscriptionNumber,
    status: row.status,
    planName: row.planName,
    priceCents: row.priceCents || 0,
    billingInterval: row.billingInterval || "monthly",
    currencyCode: terms?.currencyCode || store.currencyCode,
    timezone: store.timezone || "America/New_York",
    memberCode: live ? row.memberCode || null : null,
    entitled: entitlement.entitled,
    startedAt: iso(row.startsAt),
    currentPeriodEnd: iso(row.currentPeriodEnd),
    renewsAt: iso(row.renewsAt),
    cancelAtPeriodEnd: Boolean(row.cancelAtPeriodEnd),
    cancelledAt: iso(row.cancelledAt),
    benefits: terms ? describeSubscriptionTerms(terms, await eligibleNames(prisma, terms)) : [],
    billing: terms ? describeSubscriptionBilling(terms) : [],
    usedToday: usage?.today ?? 0,
    remainingToday: preview?.benefit?.remainingToday ?? null,
    usedThisPeriod: usage?.period ?? 0,
    remainingThisPeriod: preview?.benefit?.remainingPeriod ?? null,
    waitMinutes: preview?.benefit?.waitMinutes ?? 0,
    // Stripe's own invoice page, for this member's unpaid renewal only.
    payNowUrl: row.status === "past_due" && row.paymentProblemUrl ? row.paymentProblemUrl : null,
    charges: charges.map((charge) => ({ id: charge.id, status: charge.status, amountCents: charge.amountCents, refundedAmountCents: charge.refundedAmountCents || 0, paidAt: iso(charge.paidAt), periodStart: iso(charge.periodStart), periodEnd: iso(charge.periodEnd) })),
  };
}

/** The signed-in customer's own membership, or null. */
export async function getCafeMembership(_root: unknown, _args: unknown, context: Context) {
  const userId = customerId(context.session);
  if (!userId) return null;
  const prisma = context.sudo().prisma;
  const store = await primaryStore(prisma);
  const row = await reconcileOnRead(prisma, await ownSubscription(prisma, store.id, userId));
  return row && row.status !== "expired" ? membershipView(prisma, store, row) : null;
}

/** Called when the customer comes back from Stripe: reads the checkout back now instead of waiting for the webhook. */
export async function confirmCafeSubscription(_root: unknown, _args: unknown, context: Context) {
  const userId = customerId(context.session);
  if (!userId) throw cafeCustomerError("Sign in to see your membership.");
  const prisma = context.sudo().prisma;
  const store = await primaryStore(prisma);
  const row = await reconcileOnRead(prisma, await ownSubscription(prisma, store.id, userId), true);
  return row && row.status !== "expired" ? membershipView(prisma, store, row) : null;
}

export async function startCafeSubscriptionCheckout(_root: unknown, args: { planId: string; expectedPriceCents: number; returnUrl: string; idempotencyKey: string }, context: Context) {
  const userId = customerId(context.session);
  if (!userId) throw cafeCustomerError("Sign in or create an account to join.");
  const key = normalizeIdempotencyKey(args.idempotencyKey);
  if (!key) throw new Error("Membership idempotency key is required");
  const base = accountReturnBase(args.returnUrl);
  if (!base) throw new Error("Membership return URL is invalid");
  const prisma = context.sudo().prisma;
  const store = await primaryStore(prisma);
  if (!store.subscriptionsEnabled) throw cafeCustomerError("Memberships aren't offered right now.");
  if (!(await onlinePaymentReady(prisma))) throw cafeCustomerError("Memberships can't be started right now. Ask at the counter.");
  const plan = await planWithItems(prisma, String(args.planId || ""));
  if (!plan || plan.storeId !== store.id || plan.status !== "active") throw cafeCustomerError("That plan is no longer offered.");
  if (plan.priceCents !== args.expectedPriceCents) throw cafeCustomerError("This plan's price changed. Review it and try again.");
  const terms = planTerms(plan, store.currencyCode);
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true } });
  if (!user?.email) throw cafeCustomerError("Sign in or create an account to join.");
  const stripe = await stripeBilling();
  const scopedKey = buildScopedIdempotencyKey(`subscription:${userId}`, key);
  // Shown on the customer's rewards account in the dashboard when they have one.
  const rewards = await prisma.loyaltyAccount.findFirst({ where: { storeId: store.id, customer: { id: userId } }, select: { id: true } });

  // An earlier unpaid checkout page is closed first, so one customer can never pay for two memberships.
  const stale: Row[] = await prisma.subscription.findMany({ where: { storeId: store.id, customerId: userId, status: "incomplete", OR: [{ checkoutKey: null }, { checkoutKey: { not: scopedKey } }] }, select: { id: true, checkoutSessionId: true } });
  for (const old of stale) {
    if (old.checkoutSessionId && (await stripe.expireSubscriptionCheckout(old.checkoutSessionId)) === "complete") await reconcileCafeSubscription(prisma, { subscriptionId: old.id });
    else await prisma.subscription.updateMany({ where: { id: old.id, status: "incomplete" }, data: { status: "expired" } });
  }

  const row: Row = await prisma.$transaction(async (tx: Prisma) => {
    await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", `coffee-subscriber:${userId}`);
    const replay = await tx.subscription.findUnique({ where: { checkoutKey: scopedKey } });
    if (replay) {
      if (replay.customerId !== userId || replay.planId !== plan.id) throw new Error("Idempotency key was already used with different membership data");
      return replay;
    }
    const open = await tx.subscription.findFirst({ where: { storeId: store.id, customerId: userId, status: { in: [...LIVE_SUBSCRIPTION_STATUSES, "incomplete"] } }, select: { status: true } });
    if (open) throw cafeCustomerError(open.status === "incomplete" ? "Another checkout for your membership is still open. Try again in a moment." : "You already have a membership. Manage it from your account.");
    return tx.subscription.create({ data: {
      subscriptionNumber: subscriptionNumber(store.timezone), storeId: store.id, planId: plan.id, customerId: userId, customerName: String(user.name || "").slice(0, 200), customerEmail: String(user.email).toLowerCase().slice(0, 320), status: "incomplete", memberCode: newMemberCode(),
      planName: terms.planName, billingInterval: terms.billingInterval, priceCents: terms.priceCents, acceptedTerms: terms, termsSnapshot: terms, checkoutKey: scopedKey, loyaltyAccountId: rewards?.id || null,
    } });
  }, SHORT_TX);

  if (row.status !== "incomplete") throw cafeCustomerError(TERMINAL.has(row.status) ? "That checkout page expired. Start again." : "You already have a membership. Manage it from your account.");
  if (row.checkoutSessionId) {
    const session = await stripe.readSubscriptionCheckout(row.checkoutSessionId);
    if (session.status === "open" && session.url) return { checkoutUrl: session.url };
    await reconcileCafeSubscription(prisma, { subscriptionId: row.id });
    throw cafeCustomerError(session.status === "complete" ? "Your payment went through. Open your account to see your membership." : "That checkout page expired. Start again.");
  }

  const done = new URL(base);
  done.searchParams.set("membership", "done");
  const cancelled = new URL(base);
  cancelled.pathname = "/membership";
  cancelled.searchParams.set("checkout", "cancelled");
  try {
    const earlier = await prisma.subscription.findFirst({ where: { customerId: userId, storeId: store.id, NOT: { stripeCustomerId: "" } }, orderBy: { createdAt: "desc" }, select: { stripeCustomerId: true } });
    const stripeCustomerId = await stripe.ensureStripeCustomer({ existingId: earlier?.stripeCustomerId || null, userId, email: user.email, name: user.name || user.email });
    const session = await stripe.createSubscriptionCheckout({
      customerId: stripeCustomerId, amount: terms.priceCents, currencyCode: terms.currencyCode, interval: terms.billingInterval,
      productName: `${store.name || "Cafe"} · ${terms.planName}`, successUrl: done.toString(), cancelUrl: cancelled.toString(),
      subscriptionId: row.id, planId: plan.id, idempotencyKey: `coffee-sub-checkout:${row.id}`,
    });
    if (!session.id || !session.url) throw new Error("Stripe did not open a checkout");
    await prisma.subscription.update({ where: { id: row.id }, data: { checkoutSessionId: session.id, stripeCustomerId } });
    return { checkoutUrl: session.url };
  } catch (error) {
    console.error("Membership checkout could not be opened:", error instanceof Error ? error.message : "unknown");
    await prisma.subscription.updateMany({ where: { id: row.id, status: "incomplete", checkoutSessionId: "" }, data: { status: "expired" } });
    throw cafeCustomerError("Memberships can't be started right now. Ask at the counter.");
  }
}

/** The member cancels (ends at the end of the paid period) or takes the cancellation back before then. */
export async function cancelCafeSubscription(_root: unknown, args: { resume?: boolean | null; idempotencyKey: string }, context: Context) {
  const userId = customerId(context.session);
  if (!userId) throw cafeCustomerError("Sign in to manage your membership.");
  const key = normalizeIdempotencyKey(args.idempotencyKey);
  if (!key) throw new Error("Membership idempotency key is required");
  const prisma = context.sudo().prisma;
  const store = await primaryStore(prisma);
  const row = await prisma.subscription.findFirst({ where: { storeId: store.id, customerId: userId, status: { in: [...LIVE_SUBSCRIPTION_STATUSES] } }, orderBy: { createdAt: "desc" } });
  if (!row?.stripeSubscriptionId) throw cafeCustomerError("You don't have a membership to change.");
  await changeRenewal(prisma, row, args.resume ? "resume" : "cancel", key);
  const fresh = await prisma.subscription.findUnique({ where: { id: row.id } });
  return membershipView(prisma, store, fresh);
}

/** One Stripe change, then the read-back. An unpaid (past due) membership that is cancelled ends now: there is no paid period to run out. */
async function changeRenewal(prisma: Prisma, row: Row, action: "cancel" | "resume" | "end_now", key: string) {
  const stripe = await stripeBilling();
  try {
    if (action === "end_now" || (action === "cancel" && row.status === "past_due")) await stripe.cancelStripeSubscriptionNow(row.stripeSubscriptionId, `coffee-sub-end:${row.id}:${key}`);
    else if (action === "resume" && row.status !== "active") throw cafeCustomerError("This membership can't be resumed. Pay the open invoice to continue it.");
    else await stripe.setSubscriptionCancelAtPeriodEnd(row.stripeSubscriptionId, action === "cancel", `coffee-sub-renewal:${row.id}:${action}:${key}`);
  } catch (error) {
    if (error instanceof GraphQLError) throw error;
    console.error("Membership change did not go through at Stripe:", error instanceof Error ? error.message : "unknown");
    // Stripe's answer may have been lost: store whatever Stripe says now, then tell the caller it did not go through.
    await reconcileCafeSubscription(prisma, { subscriptionId: row.id }).catch(() => undefined);
    throw cafeCustomerError("That change didn't go through. Nothing was changed; try again.");
  }
  await reconcileCafeSubscription(prisma, { subscriptionId: row.id });
}

/* ------------------------------------------------------------------ staff */

async function programView(prisma: Prisma, checkWebhook: boolean, siteOrigin?: string | null) {
  const store = await primaryStore(prisma);
  const [billingReady, plansOnSale, planCount, liveMembers, pastDueMembers] = await Promise.all([
    onlinePaymentReady(prisma),
    prisma.subscriptionPlan.count({ where: { storeId: store.id, status: "active" } }),
    prisma.subscriptionPlan.count({ where: { storeId: store.id } }),
    prisma.subscription.count({ where: { storeId: store.id, status: "active" } }),
    prisma.subscription.count({ where: { storeId: store.id, status: "past_due" } }),
  ]);
  const blockers: string[] = [];
  if (!billingReady) blockers.push("Card payments by Stripe are not set up. Turn on online card payment in Store settings first; memberships are billed through it.");
  if (!plansOnSale) blockers.push(planCount ? "No plan is on sale. Put a plan on sale first." : "There is no plan yet. Create a plan and put it on sale first.");

  let webhook = "not_checked";
  let missingEvents: string[] = [];
  if (checkWebhook && billingReady && siteOrigin) {
    try {
      const stripe = await stripeBilling();
      const endpoints = (await stripe.listStripeWebhookEndpoints()).filter((endpoint) => endpoint.status === "enabled" && isOwnWebhookUrl(endpoint.url, siteOrigin));
      if (!endpoints.length) webhook = "not_found";
      else {
        const heard = new Set(endpoints.flatMap((endpoint) => endpoint.events));
        missingEvents = heard.has("*") ? [] : stripe.SUBSCRIPTION_WEBHOOK_EVENTS.filter((event) => !heard.has(event));
        webhook = missingEvents.length ? "missing_events" : "ok";
      }
    } catch {
      webhook = "unknown";
    }
  }
  return { enabled: Boolean(store.subscriptionsEnabled), billingReady, plansOnSale, planCount, liveMembers, pastDueMembers, canEnable: blockers.length === 0, blockers, webhook, missingEvents, currencyCode: store.currencyCode, timezone: store.timezone || "America/New_York" };
}

export async function getCafeSubscriptionProgram(_root: unknown, args: { checkWebhook?: boolean | null; siteOrigin?: string | null }, context: Context) {
  if (!permissions.canReadLoyalty({ session: context.session })) throw new Error("Not authorized to read subscriptions");
  return programView(context.sudo().prisma, Boolean(args.checkWebhook), args.siteOrigin);
}

/** Turns memberships on or off for customers. On is refused until card billing works and a plan is on sale. */
export async function setCafeSubscriptionsEnabled(_root: unknown, args: { enabled: boolean }, context: Context) {
  if (!permissions.canManageSettings({ session: context.session })) throw new Error("Only someone who manages store settings can turn subscriptions on or off");
  const prisma = context.sudo().prisma;
  if (args.enabled) {
    const program = await programView(prisma, false);
    if (!program.canEnable) throw new Error(program.blockers[0]);
  }
  await prisma.$transaction(async (tx: Prisma) => {
    const actorId = await requireCurrentCoffeeCapability(tx as never, context.session, ["canManageSettings"], "Only someone who manages store settings can turn subscriptions on or off");
    const store = await tx.storeSetting.findUnique({ where: { singletonKey: "primary" }, select: { id: true, subscriptionsEnabled: true } });
    if (!store) throw new Error("Primary coffee store is not configured");
    if (Boolean(store.subscriptionsEnabled) === Boolean(args.enabled)) return;
    await tx.storeSetting.update({ where: { id: store.id }, data: { subscriptionsEnabled: Boolean(args.enabled) } });
    const at = new Date();
    await recordCoffeeCommandReceipt(tx as never, {
      storeId: store.id, eventKey: `subscriptions:${args.enabled ? "enabled" : "disabled"}:${at.toISOString()}:v1`, eventType: args.enabled ? "subscriptions.enabled" : "subscriptions.disabled",
      aggregateType: "store", aggregateId: store.id, occurredAt: at, payload: { enabled: Boolean(args.enabled), actorId },
    });
  }, SHORT_TX);
  return programView(prisma, false);
}

type PlanInput = {
  planId?: string | null; name: string; description?: string | null; status: string; priceCents: number; billingInterval: string; percentOff: number;
  itemScope: string; eligibleItemIds?: string[] | null; extrasPolicy: string; dailyLimit?: number | null; cycleLimit?: number | null; minMinutesBetween?: number | null; sortOrder?: number | null;
};

/** Creates or edits a plan. The whole plan is validated; edits reach each member at their next renewal. */
export async function saveCafeSubscriptionPlan(_root: unknown, args: PlanInput, context: Context) {
  if (!permissions.canManageLoyalty({ session: context.session })) throw new Error("Not authorized to manage subscription plans");
  if (!(PLAN_STATUSES as readonly string[]).includes(args.status)) throw new Error("Choose draft, on sale or closed to new members");
  const description = String(args.description || "").trim();
  if (description.length > 240) throw new Error("Keep the description under 240 characters");
  const itemIds = args.itemScope === "selected_items" ? [...new Set((args.eligibleItemIds || []).map(String))] : [];
  const record = {
    name: String(args.name || "").trim(), priceCents: args.priceCents, billingInterval: args.billingInterval, percentOff: args.percentOff, itemScope: args.itemScope,
    extrasPolicy: args.extrasPolicy, dailyLimit: args.dailyLimit ?? null, cycleLimit: args.cycleLimit ?? null, minMinutesBetween: args.minMinutesBetween ?? 0,
  };
  const errors = subscriptionPlanErrors(record, itemIds.length);
  if (errors.length) throw new Error(errors[0]);
  const sortOrder = Number.isSafeInteger(args.sortOrder) ? Number(args.sortOrder) : 0;

  const prisma = context.sudo().prisma;
  const id = await prisma.$transaction(async (tx: Prisma) => {
    const actorId = await requireCurrentCoffeeCapability(tx as never, context.session, ["canManageLoyalty"], "Not authorized to manage subscription plans");
    const storeId = await getPrimaryCoffeeStoreId(tx);
    await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", `coffee-subscription-plans:${storeId}`);
    if (itemIds.length) {
      const owned = await tx.menuItem.count({ where: { id: { in: itemIds }, storeId } });
      if (owned !== itemIds.length) throw new Error("One of the chosen items is no longer on the menu. Reload and choose again.");
    }
    const sameName = await tx.subscriptionPlan.findFirst({ where: { storeId, name: { equals: record.name, mode: "insensitive" }, status: { not: "archived" }, ...(args.planId ? { NOT: { id: args.planId } } : {}) }, select: { id: true } });
    if (sameName && args.status !== "archived") throw new Error("Another plan already has this name");
    const data = { ...record, description, status: args.status, sortOrder };
    let planId = args.planId ? String(args.planId) : "";
    if (planId) {
      const existing = await tx.subscriptionPlan.findUnique({ where: { id: planId }, select: { id: true, storeId: true } });
      if (!existing || existing.storeId !== storeId) throw new Error("Plan not found");
      await tx.subscriptionPlan.update({ where: { id: planId }, data: { ...data, eligibleItems: { set: itemIds.map((itemId) => ({ id: itemId })) } } });
    } else {
      planId = (await tx.subscriptionPlan.create({ data: { ...data, storeId, eligibleItems: { connect: itemIds.map((itemId) => ({ id: itemId })) } }, select: { id: true } })).id;
    }
    const at = new Date();
    await recordCoffeeCommandReceipt(tx as never, {
      storeId, eventKey: `subscription-plan:${planId}:saved:${at.toISOString()}:v1`, eventType: "subscription_plan.saved", aggregateType: "subscription_plan", aggregateId: planId, occurredAt: at,
      payload: { planId, actorId, ...record, description, status: args.status, eligibleItemIds: itemIds },
    });
    return planId;
  }, SHORT_TX);
  return prisma.subscriptionPlan.findUnique({ where: { id } });
}

/** Staff actions on one membership. Each one changes Stripe first, then stores what Stripe says. */
export async function manageCafeSubscription(_root: unknown, args: { subscriptionId: string; action: string; idempotencyKey: string }, context: Context) {
  const action = String(args.action || "");
  if (!["sync", "cancel_renewal", "resume_renewal", "end_now", "end_now_refund"].includes(action)) throw new Error("Unknown membership action");
  const refund = action === "end_now_refund";
  if (!permissions.canManageLoyalty({ session: context.session }) || (refund && !permissions.canManagePayments({ session: context.session }))) throw new Error(refund ? "Not authorized to refund memberships" : "Not authorized to manage memberships");
  const key = normalizeIdempotencyKey(args.idempotencyKey);
  if (!key) throw new Error("Membership idempotency key is required");
  const prisma = context.sudo().prisma;

  const { row, actorId } = await prisma.$transaction(async (tx: Prisma) => {
    const actor = await requireCurrentCoffeeCapability(tx as never, context.session, refund ? ["canManagePayments"] : ["canManageLoyalty"], "Not authorized to manage memberships");
    const storeId = await getPrimaryCoffeeStoreId(tx);
    const found = await tx.subscription.findUnique({ where: { id: String(args.subscriptionId || "") } });
    if (!found || found.storeId !== storeId) throw new Error("Membership not found");
    return { row: found as Row, actorId: actor };
  }, SHORT_TX);
  if (!row.stripeSubscriptionId) throw new Error("This record has no billing behind it. It can only be cancelled.");

  if (action === "sync") await reconcileCafeSubscription(prisma, { subscriptionId: row.id });
  else if (action === "cancel_renewal" || action === "resume_renewal") {
    if (row.status !== "active") throw new Error("Only an active membership's renewal can be changed");
    await changeRenewal(prisma, row, action === "cancel_renewal" ? "cancel" : "resume", key);
  } else {
    // Ending is idempotent: an already-ended membership skips Stripe and goes on to the refund.
    if (!TERMINAL.has(row.status)) await changeRenewal(prisma, row, "end_now", key);
    if (refund) await refundLastCharge(prisma, row, actorId);
  }
  return prisma.subscription.findUnique({ where: { id: row.id } });
}

/** Refunds the membership's latest paid charge in full to the member's card. One refund per charge. */
async function refundLastCharge(prisma: Prisma, row: Row, actorId: string) {
  await prisma.$transaction(async (tx: Prisma) => {
    await tx.$executeRawUnsafe("SELECT pg_advisory_xact_lock(hashtext($1))", subscriptionLockKey(row.id));
    const charge = await tx.subscriptionCharge.findFirst({ where: { subscriptionId: row.id, status: { in: ["paid", "refunded"] } }, orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }] });
    if (!charge) throw new Error("The membership was ended. There is no paid charge to refund.");
    if (charge.status === "refunded") return;
    if (!charge.stripePaymentIntentId) throw new Error("The membership was ended. Stripe has no card payment on its last invoice, so nothing was refunded.");
    const amount = charge.amountCents - Number(charge.refundedAmountCents || 0);
    if (amount <= 0) return;
    const stripe = await import("../../integrations/payment/stripe");
    const result = await stripe.refundPaymentFunction({ providerPaymentId: charge.stripePaymentIntentId, amount, reason: "Membership ended by the cafe", idempotencyKey: `coffee-sub-refund:${charge.id}`, currencyCode: charge.currencyCode });
    if (!result?.success || !["refunded", "pending"].includes(String(result.status))) throw new Error("The membership was ended, but the refund didn't go through. Try the refund again.");
    const now = new Date();
    await tx.subscriptionCharge.update({ where: { id: charge.id }, data: { status: "refunded", refundedAmountCents: charge.amountCents, refundedAt: now, refundReference: String(result.providerPaymentId || "") } });
    await recordCoffeeCommandReceipt(tx as never, {
      storeId: row.storeId, eventKey: `subscription-charge:${charge.id}:refunded:v1`, eventType: "subscription.charge_refunded", aggregateType: "subscription", aggregateId: row.id, occurredAt: now,
      payload: { subscriptionId: row.id, chargeId: charge.id, amount, currencyCode: charge.currencyCode, refundedBy: actorId, providerRefundId: String(result.providerPaymentId || "") || null },
    });
  }, { maxWait: 5000, timeout: 20_000, isolationLevel: "ReadCommitted" });
}

/** Counter look-up: who is this member, and what does their plan cover right now. */
export async function lookupCafeSubscribers(_root: unknown, args: { search: string }, context: Context) {
  if (!permissions.canManageOrders({ session: context.session })) throw new Error("Not authorized to look up members");
  const search = String(args.search || "").trim().slice(0, 120);
  if (search.length < 2) return [];
  const prisma = context.sudo().prisma;
  const store = await primaryStore(prisma);
  const code = normalizeMemberCode(search);
  const contains = { contains: search, mode: "insensitive" };
  const rows: Row[] = await prisma.subscription.findMany({
    where: { storeId: store.id, status: { in: [...LIVE_SUBSCRIPTION_STATUSES] }, ...(code ? { memberCode: code } : { OR: [{ customerName: contains }, { customerEmail: contains }] }) },
    orderBy: { createdAt: "desc" }, take: 8,
  });
  const now = new Date();
  return Promise.all(rows.map(async (row) => {
    const quote = await previewMembershipBenefit(prisma, { storeId: store.id, selector: { subscriptionId: row.id }, lines: [], timezone: store.timezone, now });
    const terms = readSubscriptionTerms(row.termsSnapshot);
    return {
      subscriptionId: row.id, memberName: row.customerName || "Member", memberEmail: row.customerEmail || "", planName: row.planName, status: row.status,
      entitled: Boolean(quote?.entitled),
      summary: terms ? describeSubscriptionTerms(terms)[0] : "",
      note: quote && !quote.entitled ? membershipNote(quote) : "",
      remainingToday: quote?.benefit?.remainingToday ?? null, remainingThisPeriod: quote?.benefit?.remainingPeriod ?? null, waitMinutes: quote?.benefit?.waitMinutes ?? 0,
    };
  }));
}
