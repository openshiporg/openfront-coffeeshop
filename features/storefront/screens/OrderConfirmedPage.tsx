import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ArrowLeft } from "lucide-react";
import { formatModifierAdjustment, formatMoney, formatPickupTime } from "@/features/storefront/lib/format";
import { keystoneClient } from "@/features/dashboard/lib/keystoneClient";
import { StorefrontShell } from "@/features/storefront/components/StorefrontShell";
import { StorefrontMedia } from "@/features/storefront/components/StorefrontMedia";
import { getCoffeeStoreResult } from "@/features/storefront/lib/data/store";
import { ReceiptRefreshButton } from "@/features/storefront/components/ReceiptRefreshButton";
import { ReceiptAutoRefresh } from "@/features/storefront/components/ReceiptAutoRefresh";
import { ReceiptRewardsPanel } from "@/features/storefront/components/ReceiptRewardsPanel";
import { ReceiptPayOnline } from "@/features/storefront/components/ReceiptPayOnline";
import { MarkerTick } from "@/features/storefront/components/MarkerTick";
import type { CafeOrderItemSnapshot, CafePickupOrder } from "@/features/storefront/lib/data/orders";
import { getCustomerOrderStatusCopy, getOrderConfirmationFailureCopy, isFinalCustomerOrderStatus, resolveOrderConfirmation } from "@/features/storefront/lib/orderConfirmation";

const ORDER_QUERY = `
  query ConfirmedCafeOrder($id: ID!, $secretKey: String) {
    getCafeOrder(orderId: $id, secretKey: $secretKey) {
      id orderNumber status handoffCode pickupName promisedAt subtotal tax tip discount discountLabel total currencyCode specialInstructions paidAt customerEmail rewardsLinked rewardsEligible
      orderItems {
        id quantity itemNameSnapshot imagePathSnapshot customizationsSummary specialInstructions price
        modifierSnapshot { id name group groupLabel priceAdjustment }
      }
    }
  }
`;

// Customer-facing progress. "paid" sits with "accepted": payment doesn't move the drink along.
// A guest who paid online reaches step two at once: it reads "Paid" (see progressIndex).
const PROGRESS = [
  { label: "Received", statuses: ["open"] },
  { label: "Accepted", statuses: ["accepted", "paid"] },
  { label: "In queue", statuses: ["in_bar_queue"] },
  { label: "Preparing", statuses: ["preparing"] },
  { label: "Ready", statuses: ["ready"] },
  { label: "Picked up", statuses: ["completed"] },
];

function paymentLine(order: CafePickupOrder) {
  const total = formatMoney(order.total, order.currencyCode);
  if (order.status === "refunded") return `Refunded · ${total}`;
  if (order.status === "cancelled") return null;
  if (order.paidAt || order.status === "paid") return `Paid · ${total}`;
  if (order.total <= 0) return "Nothing to pay";
  return order.status === "completed" ? null : `Pay at pickup · ${total}`;
}

function statusDot(status: string) {
  if (status === "ready") return "sf-dot-ready";
  if (status === "completed") return "sf-dot-done";
  if (status === "cancelled" || status === "refunded") return "sf-dot-cancelled";
  return PROGRESS.some((step) => step.statuses.includes(status)) ? "sf-dot-active" : "";
}

/** One receipt read per request, shared by the page and its title. */
export const loadOrderReceipt = cache(async (id: string | undefined, secretKey: string | undefined) =>
  id ? keystoneClient<{ getCafeOrder: CafePickupOrder | null }>(ORDER_QUERY, { id, secretKey }, { cache: "no-store" }) : null,
);

export async function OrderConfirmedPage({ id, secretKey, payment: returnedFromPayment }: { id?: string; secretKey?: string; payment?: string }) {
  // The receipt is authorized on its own; current public store settings are optional context, never a gate.
  const [response, storeResult] = await Promise.all([
    loadOrderReceipt(id, secretKey),
    getCoffeeStoreResult(),
  ]);
  const store = storeResult.kind === "ok" ? storeResult.store : null;
  const loadedAt = formatPickupTime(new Date().toISOString(), store?.timezone);
  const confirmation = resolveOrderConfirmation(id, response);
  if (confirmation.kind === "not-found") notFound();
  const order = confirmation.kind === "found" ? confirmation.order : null;
  const statusCopy = order ? getCustomerOrderStatusCopy(order.status, Boolean(order.paidAt)) : null;
  const failureCopy = confirmation.kind === "found" ? null : getOrderConfirmationFailureCopy(confirmation.kind);
  const payment = order ? paymentLine(order) : null;
  const paidOnline = Boolean(order && (order.paidAt || order.status === "paid"));
  const rawStep = order ? PROGRESS.findIndex((step) => step.statuses.includes(order.status)) : -1;
  // Paid but not yet accepted: the money is in, so the tracker shows step two done rather than stalling on "Received".
  const stepIndex = rawStep === 0 && paidOnline ? 1 : rawStep;

  return (
    <StorefrontShell active="orders">
      <main className="sf-container sf-page">
        <Link href="/" className="sf-back-link">
          <ArrowLeft className="size-4" aria-hidden="true" />
          Menu
        </Link>

        {order ? (
          <div className="sf-split">
            <section className="sf-ticket min-w-0" aria-labelledby="receipt-title">
              <div className="sf-ticket-section">
                <h1 id="receipt-title" className="sf-display sf-page-title sf-status [overflow-wrap:anywhere]">
                  <span className={`sf-dot !size-3 ${statusDot(order.status)}`} aria-hidden="true" />
                  <span>{statusCopy?.label}</span>
                </h1>
                <p className="sf-page-lead">{statusCopy?.message}</p>
                <dl className="sf-receipt-facts">
                  <div>
                    <dt>Order</dt>
                    <dd className="sf-marker sf-order-no">#{order.orderNumber}</dd>
                  </div>
                  <div>
                    <dt>Name on the cup</dt>
                    <dd className="sf-marker [overflow-wrap:anywhere]">{order.pickupName || "Guest"}</dd>
                  </div>
                  {statusCopy?.showPickupEstimate ? (
                    <div>
                      <dt>{order.status === "open" ? "Requested pickup" : "Pickup"}</dt>
                      <dd className="sf-receipt-time">{formatPickupTime(order.promisedAt, store?.timezone)}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>

              {stepIndex >= 0 ? (
                <div className="sf-ticket-section !pt-0">
                  <ol className="sf-steps" aria-label="Order progress">
                    {PROGRESS.map((step, index) => (
                      <li
                        key={step.label}
                        className={`sf-step ${index < stepIndex ? "is-done" : ""} ${index === stepIndex ? "is-current is-done" : ""}`}
                        aria-current={index === stepIndex ? "step" : undefined}
                      >
                        <span className="sf-step-box" aria-hidden="true">{index <= stepIndex ? <MarkerTick /> : null}</span>
                        {index === 1 && paidOnline && order?.status !== "accepted" ? "Paid" : step.label}
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}

              <div className="sf-ticket-section">
                <h2 className="sf-box-label">{order.status === "open" ? "Requested items" : "Items"}</h2>
                {order.orderItems?.map((item: CafeOrderItemSnapshot) => (
                  <div key={item.id} className="sf-line">
                    <StorefrontMedia
                      item={{
                        name: item.itemNameSnapshot || "Menu item",
                        imageUrl: item.imagePathSnapshot,
                        primaryImageUrl: item.imagePathSnapshot,
                      }}
                      className="sf-line-media"
                      sizes="64px"
                    />
                    <div className="min-w-0">
                      <div className="sf-line-top">
                        <p className="sf-line-name">
                          <span className="sf-marker">{item.quantity}×</span> {item.itemNameSnapshot}
                        </p>
                        <p className="sf-price">{formatMoney(item.price * item.quantity, order.currencyCode)}</p>
                      </div>
                      {item.modifierSnapshot?.length ? (
                        <ul className="sf-line-mods sf-marker">
                          {item.modifierSnapshot.map((modifier) => (
                            <li key={`${modifier.id}:${modifier.name}`}>
                              {modifier.name}
                              {modifier.priceAdjustment ? ` · ${formatModifierAdjustment(modifier.priceAdjustment, order.currencyCode)}` : ""}
                            </li>
                          ))}
                        </ul>
                      ) : item.customizationsSummary ? (
                        <p className="sf-line-mods">{item.customizationsSummary}</p>
                      ) : null}
                      {item.specialInstructions ? <p className="sf-line-note">“{item.specialInstructions}”</p> : null}
                    </div>
                  </div>
                ))}
                {order.specialInstructions ? (
                  <div className="sf-order-notes">
                    <h3 className="sf-box-label">Order notes</h3>
                    <p className="sf-line-note">“{order.specialInstructions}”</p>
                  </div>
                ) : null}
              </div>

              <div className="sf-ticket-section">
                <dl className="sf-totals">
                  <div>
                    <dt>Subtotal</dt>
                    <dd className="sf-mono">{formatMoney(order.subtotal, order.currencyCode)}</dd>
                  </div>
                  {order.discount ? (
                    <div>
                      <dt>{order.discountLabel || "Discount"}</dt>
                      <dd className="sf-mono">−{formatMoney(order.discount, order.currencyCode)}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>Tax</dt>
                    <dd className="sf-mono">{formatMoney(order.tax, order.currencyCode)}</dd>
                  </div>
                  {order.tip ? (
                    <div>
                      <dt>Tip</dt>
                      <dd className="sf-mono">{formatMoney(order.tip, order.currencyCode)}</dd>
                    </div>
                  ) : null}
                  <div className="is-total">
                    <dt>Total</dt>
                    <dd className="sf-mono">{formatMoney(order.total, order.currencyCode)}</dd>
                  </div>
                </dl>
                {payment ? <p className="sf-pay-note">{payment}</p> : null}
                {store?.onlinePayment && !order.paidAt && order.total > 0 && ["open", "accepted", "in_bar_queue", "preparing", "ready"].includes(order.status) ? (
                  <ReceiptPayOnline
                    orderId={order.id}
                    secretKey={secretKey}
                    returned={returnedFromPayment === "done" || returnedFromPayment === "cancelled" ? returnedFromPayment : null}
                  />
                ) : null}
              </div>
            </section>

            <aside className="sf-panel sf-sticky-panel sf-handoff-panel" aria-labelledby="handoff-title">
              {order.status === "refunded" || order.status === "cancelled" ? (
                <h2 id="handoff-title" className="sf-box-label">{order.status === "refunded" ? "Order refunded" : "Order cancelled"}</h2>
              ) : (
                <>
                  <h2 id="handoff-title" className="sf-box-label">Handoff code</h2>
                  <p className="sf-handoff sf-marker [overflow-wrap:anywhere]">{order.handoffCode || "—"}</p>
                  <p className="sf-muted">Show this at the counter</p>
                </>
              )}
              <div className="sf-handoff-refresh">
                {isFinalCustomerOrderStatus(order.status) ? null : <ReceiptAutoRefresh />}
                <ReceiptRefreshButton />
                <p className="sf-fine">Status as of {loadedAt}</p>
              </div>
              {order.rewardsLinked || order.rewardsEligible ? (
                <ReceiptRewardsPanel
                  orderId={order.id}
                  secretKey={secretKey}
                  customerEmail={order.customerEmail || ""}
                  linked={Boolean(order.rewardsLinked)}
                />
              ) : null}
            </aside>
          </div>
        ) : failureCopy ? (
          <div className="sf-empty">
            <h1 className="sf-display sf-panel-title">{failureCopy.title}</h1>
            <p className="max-w-md">{failureCopy.message}</p>
            <div className="sf-empty-actions">
              {confirmation.kind === "unavailable" ? <ReceiptRefreshButton label="Try again" /> : null}
              <Link href="/#menu" className="sf-btn sf-btn-ghost">Back to menu</Link>
              <Link href="/account" className="sf-btn sf-btn-quiet">Your orders</Link>
            </div>
          </div>
        ) : null}
      </main>
    </StorefrontShell>
  );
}
