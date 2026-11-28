import { test } from "node:test";
import assert from "node:assert/strict";

import {
  SUBSCRIPTION_RENEWAL_GRACE_MS,
  describeSubscriptionTerms,
  isOwnWebhookUrl,
  normalizeMemberCode,
  readSubscriptionTerms,
  storeDayKey,
  subscriptionBenefit,
  subscriptionEntitlement,
  subscriptionPlanErrors,
  subscriptionStatusFromStripe,
  termsFromPlan,
  type BenefitLine,
  type SubscriptionTerms,
} from "./subscriptionPolicy";

const plan = { id: "plan1", name: "Regulars", priceCents: 1500, billingInterval: "monthly", percentOff: 100, itemScope: "all_drinks", extrasPolicy: "charged", dailyLimit: 2, cycleLimit: 30, minMinutesBetween: 0 };
const terms = (over: Partial<SubscriptionTerms> = {}): SubscriptionTerms => ({ ...termsFromPlan(plan, [], "usd"), ...over });
const latte: BenefitLine = { index: 0, menuItemId: "latte", basePrice: 450, unitPrice: 525, quantity: 1, barStation: "espresso_bar" };
const drip: BenefitLine = { index: 1, menuItemId: "drip", basePrice: 300, unitPrice: 300, quantity: 2, barStation: "brew_bar" };
const croissant: BenefitLine = { index: 2, menuItemId: "croissant", basePrice: 400, unitPrice: 400, quantity: 1, barStation: "pastry_case" };
const noUse = { today: 0, period: 0, lastRedeemedAt: null };
const now = new Date("2026-11-24T15:00:00Z");

test("plan validation names each problem and requires a limit on an included-drink plan", () => {
  assert.deepEqual(subscriptionPlanErrors(plan, 0), []);
  assert.match(subscriptionPlanErrors({ ...plan, priceCents: 50 }, 0)[0], /Price/);
  assert.match(subscriptionPlanErrors({ ...plan, percentOff: 0 }, 0)[0], /percent/);
  assert.match(subscriptionPlanErrors({ ...plan, itemScope: "selected_items" }, 0)[0], /at least one item/);
  assert.match(subscriptionPlanErrors({ ...plan, dailyLimit: null, cycleLimit: null }, 0)[0], /at least one limit/);
  assert.deepEqual(subscriptionPlanErrors({ ...plan, percentOff: 50, dailyLimit: null, cycleLimit: null }, 0), []);
});

test("a stored snapshot round-trips; a broken one grants nothing", () => {
  const stored = JSON.parse(JSON.stringify(terms()));
  assert.deepEqual(readSubscriptionTerms(stored), terms());
  assert.equal(readSubscriptionTerms({ ...stored, percentOff: 150 }), null);
  assert.equal(readSubscriptionTerms(null), null);
  assert.equal(termsFromPlan(plan, [], "usd").currencyCode, "USD");
});

test("the store day follows the store's timezone, not UTC", () => {
  assert.equal(storeDayKey(new Date("2026-11-25T03:30:00Z"), "America/New_York"), "2026-11-24");
  assert.equal(storeDayKey(new Date("2026-11-25T05:30:00Z"), "America/New_York"), "2026-11-25");
  assert.equal(storeDayKey(new Date("2026-11-25T03:30:00Z"), "Not/AZone"), "2026-11-25");
});

test("entitlement needs an active status, a Stripe subscription and a paid period", () => {
  const paid = { status: "active", stripeSubscriptionId: "sub_1", currentPeriodStart: "2026-11-01T00:00:00Z", currentPeriodEnd: "2026-12-01T00:00:00Z", cancelAtPeriodEnd: false, termsSnapshot: terms() };
  assert.equal(subscriptionEntitlement(paid, now).entitled, true);
  assert.equal(subscriptionEntitlement({ ...paid, stripeSubscriptionId: null }, now).reason, "not_started");
  assert.equal(subscriptionEntitlement({ ...paid, status: "trialing" }, now).reason, "not_started");
  assert.equal(subscriptionEntitlement({ ...paid, status: "past_due" }, now).reason, "past_due");
  assert.equal(subscriptionEntitlement({ ...paid, status: "cancelled" }, now).reason, "ended");
  assert.equal(subscriptionEntitlement({ ...paid, currentPeriodEnd: null }, now).reason, "no_paid_period");
  assert.equal(subscriptionEntitlement({ ...paid, termsSnapshot: {} }, now).reason, "no_terms");
  assert.equal(subscriptionEntitlement(null, now).entitled, false);
});

test("a renewing membership rides out the renewal window; one set to end does not", () => {
  const paid = { status: "active", stripeSubscriptionId: "sub_1", currentPeriodStart: "2026-10-24T14:00:00Z", currentPeriodEnd: "2026-11-24T14:00:00Z", cancelAtPeriodEnd: false, termsSnapshot: terms() };
  const inWindow = subscriptionEntitlement(paid, now);
  assert.equal(inWindow.entitled, true);
  assert.equal(inWindow.inGrace, true);
  assert.equal(subscriptionEntitlement({ ...paid, cancelAtPeriodEnd: true }, now).reason, "period_ended");
  const late = new Date(new Date(paid.currentPeriodEnd).getTime() + SUBSCRIPTION_RENEWAL_GRACE_MS + 1);
  assert.equal(subscriptionEntitlement(paid, late).reason, "period_ended");
});

test("an included drink covers the menu price; options are paid when extras are charged", () => {
  const benefit = subscriptionBenefit(terms(), [latte, croissant], noUse, now);
  assert.equal(benefit.discount, 450);
  assert.deepEqual(benefit.units.map((unit) => unit.menuItemId), ["latte"]);
  assert.equal(subscriptionBenefit(terms({ extrasPolicy: "included" }), [latte], noUse, now).discount, 525);
});

test("food is never covered by an all-drinks plan; a chosen-items plan covers only those items", () => {
  assert.equal(subscriptionBenefit(terms(), [croissant], noUse, now).limitedBy, "none_eligible");
  const chosen = terms({ itemScope: "selected_items", eligibleItemIds: ["croissant"] });
  assert.equal(subscriptionBenefit(chosen, [latte, croissant], noUse, now).discount, 400);
});

test("the dearest drinks go first and the daily limit caps the count", () => {
  const benefit = subscriptionBenefit(terms(), [drip, latte], noUse, now);
  assert.deepEqual(benefit.units.map((unit) => unit.discountCents), [450, 300]);
  assert.equal(benefit.eligibleUnits, 3);
  assert.equal(benefit.limitedBy, "daily");
  assert.equal(subscriptionBenefit(terms(), [latte], { today: 2, period: 5, lastRedeemedAt: null }, now).discount, 0);
});

test("the billing-period limit applies across days", () => {
  const benefit = subscriptionBenefit(terms(), [drip], { today: 0, period: 29, lastRedeemedAt: null }, now);
  assert.equal(benefit.units.length, 1);
  assert.equal(benefit.limitedBy, "period");
  assert.equal(benefit.remainingPeriod, 1);
});

test("a time gap allows one drink per order and reports the wait", () => {
  const gapped = terms({ minMinutesBetween: 120, dailyLimit: null });
  assert.equal(subscriptionBenefit(gapped, [drip, latte], noUse, now).units.length, 1);
  const waiting = subscriptionBenefit(gapped, [latte], { today: 1, period: 1, lastRedeemedAt: new Date(now.getTime() - 30 * 60_000) }, now);
  assert.equal(waiting.discount, 0);
  assert.equal(waiting.limitedBy, "gap");
  assert.equal(waiting.waitMinutes, 90);
  assert.equal(subscriptionBenefit(gapped, [latte], { today: 1, period: 1, lastRedeemedAt: new Date(now.getTime() - 120 * 60_000) }, now).discount, 450);
});

test("a percentage plan rounds to the cent and never exceeds the price", () => {
  const half = terms({ percentOff: 50, extrasPolicy: "included" });
  assert.equal(subscriptionBenefit(half, [{ ...latte, unitPrice: 425 }], noUse, now).discount, 213);
  assert.equal(subscriptionBenefit(terms(), [{ ...latte, basePrice: 450, unitPrice: 400 }], noUse, now).discount, 400);
});

test("the plan is described in the limits it enforces", () => {
  const lines = describeSubscriptionTerms(terms({ minMinutesBetween: 120 }));
  assert.equal(lines[0], "Included: every drink on the menu");
  assert.ok(lines.includes("Up to 2 drinks a day"));
  assert.ok(lines.includes("Up to 30 drinks each month"));
  assert.ok(lines.includes("One drink per order, at least 2 hours apart"));
  assert.ok(lines.includes("Size, milk and extras are charged at menu price"));
});

test("Stripe statuses map to ours; member codes normalise", () => {
  assert.equal(subscriptionStatusFromStripe("active"), "active");
  assert.equal(subscriptionStatusFromStripe("unpaid"), "past_due");
  assert.equal(subscriptionStatusFromStripe("canceled"), "cancelled");
  assert.equal(subscriptionStatusFromStripe("incomplete_expired"), "expired");
  assert.equal(subscriptionStatusFromStripe("incomplete"), "incomplete");
  assert.equal(normalizeMemberCode("k7m2 9qxd"), "K7M2-9QXD");
  assert.equal(normalizeMemberCode("K7M2-9QX1"), "");
});

test("the webhook check accepts only this site's own Stripe endpoint", () => {
  const site = "https://coffee.example.com";
  assert.equal(isOwnWebhookUrl("https://coffee.example.com/api/payment-webhooks/pp_stripe_stripe", site), true);
  assert.equal(isOwnWebhookUrl("https://coffee.example.com/api/payment-providers/pp_stripe_stripe/webhook", site), true);
  // Another site on the same Stripe account, with the same path.
  assert.equal(isOwnWebhookUrl("https://other.example.com/api/payment-webhooks/pp_stripe_stripe", site), false);
  assert.equal(isOwnWebhookUrl("https://coffee.example.com/api/other", site), false);
  assert.equal(isOwnWebhookUrl("not a url", site), false);
});
