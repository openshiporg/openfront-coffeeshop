/**
 * Stripe Billing for memberships, on the same REST adapter as order payments (no SDK, no publishable key).
 * The customer pays on Stripe's hosted Checkout page in subscription mode; the recurring price is sent
 * inline, so a plan needs nothing created in the Stripe dashboard. Every read pins one API version so the
 * subscription and invoice fields below have a known shape whatever the account's default version is.
 * Pattern from openfront-gym/features/integrations/payment/stripe-adapter.ts.
 */
import { ProviderError } from "./providerError";
import { SUBSCRIPTION_PURPOSE, stripeRequest } from "./stripe";

/** Subscriptions carry current_period_*; invoices carry subscription, payment_intent and typed lines. */
export const STRIPE_BILLING_API_VERSION = "2024-06-20";
export { SUBSCRIPTION_PURPOSE };
/** The events the membership reconcile needs. `*` on the endpoint covers them all. */
export const SUBSCRIPTION_WEBHOOK_EVENTS = ["checkout.session.completed", "customer.subscription.updated", "customer.subscription.deleted", "invoice.paid", "invoice.payment_failed"] as const;

type Raw = Record<string, any>;
const idOf = (value: unknown) => (typeof value === "string" ? value : value && typeof value === "object" && typeof (value as Raw).id === "string" ? String((value as Raw).id) : null);
const dateOf = (seconds: unknown) => (typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null);
const get = (path: string) => stripeRequest(path, undefined, null, STRIPE_BILLING_API_VERSION) as Promise<Raw>;
const post = (path: string, body: URLSearchParams, idempotencyKey?: string | null) => stripeRequest(path, body, idempotencyKey, STRIPE_BILLING_API_VERSION) as Promise<Raw>;

export type StripeInvoiceView = {
  id: string;
  /** draft, open, paid, uncollectible or void. */
  status: string;
  subscriptionId: string | null;
  amountPaid: number;
  amountDue: number;
  currency: string;
  billingReason: string;
  paymentIntentId: string | null;
  hostedInvoiceUrl: string | null;
  attempted: boolean;
  paidAt: Date | null;
  /** The service period this invoice's plan line pays for; null when it has no plain plan line. */
  periodStart: Date | null;
  periodEnd: Date | null;
};

export type StripeSubscriptionView = {
  id: string;
  status: string;
  customerId: string | null;
  cancelAtPeriodEnd: boolean;
  currentPeriodStart: Date | null;
  currentPeriodEnd: Date | null;
  canceledAt: Date | null;
  endedAt: Date | null;
  metadata: Record<string, string>;
  savesPaidCard: boolean;
  latestInvoice: StripeInvoiceView | null;
};

/** Pure: a Stripe invoice (at STRIPE_BILLING_API_VERSION) as the facts the reconcile uses. */
export function invoiceView(raw: Raw): StripeInvoiceView {
  const lines: Raw[] = Array.isArray(raw.lines?.data) ? raw.lines.data : [];
  const planLine = lines.find((line) => line?.type === "subscription" && !line.proration);
  const periodStart = dateOf(planLine?.period?.start);
  const periodEnd = dateOf(planLine?.period?.end);
  return {
    id: String(raw.id || ""),
    status: String(raw.status || ""),
    subscriptionId: idOf(raw.subscription),
    amountPaid: Number(raw.amount_paid || 0),
    amountDue: Number(raw.amount_due || 0),
    currency: String(raw.currency || "").toUpperCase(),
    billingReason: String(raw.billing_reason || ""),
    paymentIntentId: idOf(raw.payment_intent),
    hostedInvoiceUrl: typeof raw.hosted_invoice_url === "string" ? raw.hosted_invoice_url : null,
    attempted: Boolean(raw.attempted),
    paidAt: dateOf(raw.status_transitions?.paid_at),
    periodStart: periodStart && periodEnd && periodEnd > periodStart ? periodStart : null,
    periodEnd: periodStart && periodEnd && periodEnd > periodStart ? periodEnd : null,
  };
}

/** A paid invoice establishes a service period only when it is the plan's own first or renewal invoice. */
export function invoiceGrantsPeriod(invoice: StripeInvoiceView) {
  return invoice.status === "paid" && ["subscription_create", "subscription_cycle"].includes(invoice.billingReason) && Boolean(invoice.periodStart && invoice.periodEnd);
}

/** Pure: a Stripe subscription (at STRIPE_BILLING_API_VERSION, latest_invoice expanded) as the facts the reconcile uses. */
export function subscriptionView(raw: Raw): StripeSubscriptionView {
  return {
    id: String(raw.id || ""),
    status: String(raw.status || ""),
    customerId: idOf(raw.customer),
    cancelAtPeriodEnd: Boolean(raw.cancel_at_period_end),
    currentPeriodStart: dateOf(raw.current_period_start),
    currentPeriodEnd: dateOf(raw.current_period_end),
    canceledAt: dateOf(raw.canceled_at),
    endedAt: dateOf(raw.ended_at),
    metadata: raw.metadata && typeof raw.metadata === "object" ? raw.metadata : {},
    savesPaidCard: raw.payment_settings?.save_default_payment_method === "on_subscription",
    latestInvoice: raw.latest_invoice && typeof raw.latest_invoice === "object" ? invoiceView(raw.latest_invoice) : null,
  };
}

export async function ensureStripeCustomer(input: { existingId?: string | null; userId: string; email: string; name: string }) {
  if (input.existingId) return input.existingId;
  const customer = await post("/customers", new URLSearchParams({ email: input.email, name: input.name, "metadata[source]": "openfront-coffee-shop", "metadata[userId]": input.userId }), `coffee-subscriber:${input.userId}:${input.email}`);
  if (!customer.id) throw new Error("Stripe did not create a customer");
  return String(customer.id);
}

export async function createSubscriptionCheckout(input: {
  customerId: string; amount: number; currencyCode: string; interval: "weekly" | "monthly"; productName: string;
  successUrl: string; cancelUrl: string; subscriptionId: string; planId: string; idempotencyKey: string;
}) {
  const body = new URLSearchParams({
    mode: "subscription",
    customer: input.customerId,
    client_reference_id: input.subscriptionId,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": input.currencyCode.toLowerCase(),
    "line_items[0][price_data][unit_amount]": String(input.amount),
    "line_items[0][price_data][recurring][interval]": input.interval === "weekly" ? "week" : "month",
    "line_items[0][price_data][recurring][interval_count]": "1",
    "line_items[0][price_data][product_data][name]": input.productName,
    // The accepted plan price is the charge: a promotion code could make the first invoice zero.
    allow_promotion_codes: "false",
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    expires_at: String(Math.floor(Date.now() / 1000) + 30 * 60),
  });
  for (const [key, value] of Object.entries({ purpose: SUBSCRIPTION_PURPOSE, subscriptionId: input.subscriptionId, planId: input.planId })) {
    body.set(`metadata[${key}]`, value);
    body.set(`subscription_data[metadata][${key}]`, value);
  }
  const session = await post("/checkout/sessions", body, input.idempotencyKey);
  return { id: String(session.id || ""), url: typeof session.url === "string" ? session.url : null };
}

export async function readSubscriptionCheckout(sessionId: string) {
  const session = await get(`/checkout/sessions/${encodeURIComponent(sessionId)}`);
  return {
    /** open, complete or expired. */
    status: String(session.status || ""),
    url: typeof session.url === "string" ? session.url : null,
    subscriptionId: idOf(session.subscription),
    customerId: idOf(session.customer),
    clientReferenceId: typeof session.client_reference_id === "string" ? session.client_reference_id : null,
    purpose: String(session.metadata?.purpose || ""),
  };
}

/** Closes an unpaid checkout page. Returns the page's status afterwards (a page paid a moment ago stays complete). */
export async function expireSubscriptionCheckout(sessionId: string) {
  try {
    const session = await post(`/checkout/sessions/${encodeURIComponent(sessionId)}/expire`, new URLSearchParams());
    return String(session.status || "expired");
  } catch {
    return (await readSubscriptionCheckout(sessionId)).status;
  }
}

export async function readStripeSubscription(subscriptionId: string) {
  return subscriptionView(await get(`/subscriptions/${encodeURIComponent(subscriptionId)}?expand[]=latest_invoice`));
}

export async function readStripeInvoice(invoiceId: string) {
  return invoiceView(await get(`/invoices/${encodeURIComponent(invoiceId)}`));
}

export async function setSubscriptionCancelAtPeriodEnd(subscriptionId: string, cancel: boolean, idempotencyKey: string) {
  return subscriptionView(await post(`/subscriptions/${encodeURIComponent(subscriptionId)}?expand[]=latest_invoice`, new URLSearchParams({ cancel_at_period_end: cancel ? "true" : "false" }), idempotencyKey));
}

/** Ends the subscription now: no further charges. No refund is made here. */
export async function cancelStripeSubscriptionNow(subscriptionId: string, idempotencyKey: string) {
  const response = await stripeRequestDelete(`/subscriptions/${encodeURIComponent(subscriptionId)}`, idempotencyKey);
  return String(response.status || "");
}

/** The card that pays an open invoice on Stripe's page becomes the card renewals use. */
export async function saveCardThatPaysInvoices(subscriptionId: string) {
  await post(`/subscriptions/${encodeURIComponent(subscriptionId)}`, new URLSearchParams({ "payment_settings[save_default_payment_method]": "on_subscription" }), `coffee-sub-save-card:${subscriptionId}`);
}

/** Webhook endpoints on this Stripe account, to tell the merchant whether renewals will be heard. */
export async function listStripeWebhookEndpoints() {
  const page = await get("/webhook_endpoints?limit=100");
  const data: Raw[] = Array.isArray(page.data) ? page.data : [];
  return data.map((endpoint) => ({ url: String(endpoint.url || ""), status: String(endpoint.status || ""), events: Array.isArray(endpoint.enabled_events) ? endpoint.enabled_events.map(String) : [] }));
}

async function stripeRequestDelete(path: string, idempotencyKey: string) {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) throw new Error("Stripe is not configured");
  const response = await fetch(`https://api.stripe.com/v1${path}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${secret}`, "Idempotency-Key": idempotencyKey, "Stripe-Version": STRIPE_BILLING_API_VERSION },
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json() as Raw;
  if (!response.ok) throw new ProviderError(payload.error?.message || "Stripe request failed");
  return payload;
}
