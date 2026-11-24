import { test } from "node:test";
import assert from "node:assert/strict";

import { classifyStripeEvent, subscriptionEventOf } from "./stripe";
import { invoiceGrantsPeriod, invoiceView, subscriptionView } from "./stripeSubscriptions";

const ours = { purpose: "coffee_subscription", subscriptionId: "local_1", planId: "plan_1" };
const invoice = (over: Record<string, unknown> = {}) => ({
  id: "in_1", status: "paid", subscription: "sub_1", amount_paid: 1500, amount_due: 1500, currency: "usd", billing_reason: "subscription_create",
  payment_intent: "pi_1", hosted_invoice_url: "https://invoice.stripe.com/i/x", attempted: true, status_transitions: { paid_at: 1_795_000_100 },
  lines: { data: [{ type: "subscription", proration: false, period: { start: 1_795_000_000, end: 1_797_592_000 } }] },
  ...over,
});

test("a paid first or renewal invoice grants its plan line's period", () => {
  const view = invoiceView(invoice());
  assert.equal(view.subscriptionId, "sub_1");
  assert.equal(view.amountPaid, 1500);
  assert.equal(view.currency, "USD");
  assert.equal(view.periodStart?.toISOString(), new Date(1_795_000_000_000).toISOString());
  assert.equal(invoiceGrantsPeriod(view), true);
  assert.equal(invoiceGrantsPeriod(invoiceView(invoice({ billing_reason: "subscription_cycle" }))), true);
});

test("an unpaid, prorated or one-off invoice grants nothing", () => {
  assert.equal(invoiceGrantsPeriod(invoiceView(invoice({ status: "open" }))), false);
  assert.equal(invoiceGrantsPeriod(invoiceView(invoice({ billing_reason: "subscription_update" }))), false);
  assert.equal(invoiceGrantsPeriod(invoiceView(invoice({ billing_reason: "manual" }))), false);
  assert.equal(invoiceGrantsPeriod(invoiceView(invoice({ lines: { data: [{ type: "subscription", proration: true, period: { start: 1, end: 2 } }] } }))), false);
  assert.equal(invoiceGrantsPeriod(invoiceView(invoice({ lines: { data: [{ type: "subscription", proration: false, period: { start: 5, end: 5 } }] } }))), false);
});

test("a subscription reads back with its expanded latest invoice", () => {
  const view = subscriptionView({ id: "sub_1", status: "past_due", customer: { id: "cus_1" }, cancel_at_period_end: true, current_period_start: 1_795_000_000, current_period_end: 1_797_592_000, metadata: ours, latest_invoice: invoice({ status: "open" }), payment_settings: { save_default_payment_method: "on_subscription" } });
  assert.equal(view.customerId, "cus_1");
  assert.equal(view.cancelAtPeriodEnd, true);
  assert.equal(view.savesPaidCard, true);
  assert.equal(view.latestInvoice?.status, "open");
  assert.equal(subscriptionView({ id: "sub_1", latest_invoice: "in_1" }).latestInvoice, null);
});

test("membership events are named by their identifiers, in old and new invoice shapes", () => {
  assert.deepEqual(subscriptionEventOf("checkout.session.completed", { id: "cs_1", mode: "subscription", subscription: "sub_1", invoice: "in_1", metadata: ours }), { localSubscriptionId: "local_1", stripeSubscriptionId: "sub_1", invoiceId: "in_1", refund: null });
  assert.deepEqual(subscriptionEventOf("customer.subscription.deleted", { id: "sub_1", latest_invoice: "in_2", metadata: ours }), { localSubscriptionId: "local_1", stripeSubscriptionId: "sub_1", invoiceId: "in_2", refund: null });
  assert.deepEqual(subscriptionEventOf("invoice.paid", { id: "in_1", subscription: "sub_1", subscription_details: { metadata: ours } } as never), { localSubscriptionId: "local_1", stripeSubscriptionId: "sub_1", invoiceId: "in_1", refund: null });
  assert.deepEqual(subscriptionEventOf("invoice.payment_failed", { id: "in_3", parent: { subscription_details: { subscription: "sub_1", metadata: ours } } } as never), { localSubscriptionId: "local_1", stripeSubscriptionId: "sub_1", invoiceId: "in_3", refund: null });
});

test("events for orders, gift cards and other products are not membership events", () => {
  assert.equal(subscriptionEventOf("checkout.session.completed", { id: "cs_2", mode: "payment", metadata: { orderId: "o1" } }), null);
  assert.equal(subscriptionEventOf("checkout.session.completed", { id: "cs_3", mode: "subscription", subscription: "sub_9", metadata: { purpose: "something_else" } }), null);
  assert.equal(subscriptionEventOf("customer.subscription.updated", { id: "sub_9", metadata: {} }), null);
  assert.equal(subscriptionEventOf("invoice.paid", { id: "in_9" }), null);
  assert.equal(subscriptionEventOf("invoice.paid", { id: "in_9", subscription: "sub_9", subscription_details: { metadata: { purpose: "something_else" } } } as never), null);
  assert.equal(subscriptionEventOf("payment_intent.succeeded", { id: "pi_1" }), null);
});

test("a charge refund carries its payment intent and cumulative amount", () => {
  assert.deepEqual(subscriptionEventOf("charge.refunded", { id: "ch_1", payment_intent: "pi_1", amount_refunded: 1500 } as never)?.refund, { paymentIntentId: "pi_1", amountRefunded: 1500 });
  assert.equal(subscriptionEventOf("charge.refunded", { id: "ch_1", amount_refunded: 1500 } as never), null);
});

test("order payment classification is unchanged", () => {
  assert.equal(classifyStripeEvent("checkout.session.completed", { payment_status: "paid" }), "succeeded");
  assert.equal(classifyStripeEvent("invoice.paid", {}), "ignored");
  assert.equal(classifyStripeEvent("customer.subscription.deleted", {}), "ignored");
});
