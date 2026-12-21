"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Minus, Plus, RotateCcw, Trash2 } from "lucide-react";
import { createCafePickupOrder, quoteCafePickupOrder, type CafeOrderQuote, type PickupOrderRequest } from "@/features/storefront/lib/data/orders";
import { startOnlinePayment } from "@/features/storefront/lib/data/payment";
import { prepareCardPage, type CardPageTarget } from "@/features/storefront/lib/checkout/cardPage";
import { formatMoney } from "@/features/storefront/lib/format";
import { formatPickupTime, openState, pickupSlots } from "@/features/storefront/lib/hours";
import type { CheckoutCustomer } from "@/features/storefront/lib/data/account";
import { CART_EVENT, CART_LIMITS, CART_STORAGE_KEY, cartQuantity, loadCartLines, removeCartLines, saveCartLines } from "@/features/storefront/lib/cart/storage";
import type { CartLine } from "@/features/storefront/lib/cart/types";
import {
  clearCheckoutAttempt,
  createCheckoutAttempt,
  loadCheckoutAttempt,
  receiptHref,
  saveCheckoutAttempt,
  type CheckoutAttempt,
} from "@/features/storefront/lib/checkout/requestIdentity";
import { StorefrontMedia } from "./StorefrontMedia";
import { PickupTimePicker } from "./PickupTimePicker";
import { PICKUP_STEP_MINUTES, loadPickupChoice, savePickupChoice } from "@/features/storefront/lib/cart/pickup";

const UNCONFIRMED_MESSAGE = "We couldn’t confirm this pickup request. Retrying sends the same request, so it can’t create a second order.";
const QUOTE_FAILED_MESSAGE = "We couldn’t price this cart right now. Some items may be unavailable or sold out. Try again, or remove an item.";

function sessionStore(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

// Only a reload of the checkout entry that started this handoff can recover it.
// Keep the receipt proof and contact details out of browser history.
function canRecoverReceipt(saved: CheckoutAttempt, customer: CheckoutCustomer | null) {
  const mark = window.history.state?.coffeeReceipt;
  const navigation = window.performance?.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined;
  const age = Date.now() - mark?.at;
  return navigation?.type === "reload" && age >= 0 && age < 10 * 60_000
    && mark.key === saved.idempotencyKey && mark.order === saved.orderId
    && mark.quote === saved.request.quoteFingerprint
    && mark.member === Boolean(customer) && (!customer || (customer.email && customer.email === saved.request.customerEmail))
    && !loadCartLines().length;
}

function quoteItems(lines: CartLine[]) {
  return lines.map((line) => ({ menuItemId: line.menuItemId, quantity: line.quantity, modifierIds: line.modifierIds, specialInstructions: line.notes || undefined }));
}

// A retry reuses the stored body, not the current cart choice or a fresh quote.
function savedPickupTiming(request: PickupOrderRequest, timeZone?: string | null) {
  if (request.requestedPickupAt != null) {
    const at = new Date(request.requestedPickupAt);
    if (!Number.isFinite(at.getTime())) return "Requested pickup time unavailable";
    try {
      if (!timeZone) return "Requested pickup: " + at.toISOString();
      const stamp = new Intl.DateTimeFormat("en-US", {
        timeZone, month: "short", day: "numeric", year: "numeric",
        hour: "numeric", minute: "2-digit", timeZoneName: "shortOffset",
      }).format(at);
      return "Requested pickup: " + stamp;
    } catch {
      return "Requested pickup: " + at.toISOString();
    }
  }
  if (request.requestedPickupMinutes != null) return "Requested pickup delay: " + request.requestedPickupMinutes + " min";
  return "Requested pickup: ASAP";
}

type StoreHours = { weeklyHours: unknown; timezone: string };
const TIP_PERCENTS = [0, 15, 18, 20];

export function CheckoutClient({ customer = null, hours = null, onlinePayment = false, pickupLeadMinutes = null }: { customer?: CheckoutCustomer | null; hours?: StoreHours | null; onlinePayment?: boolean; pickupLeadMinutes?: number | null }) {
  const router = useRouter();
  const [payOnline, setPayOnline] = React.useState(false);
  // Tip is a percent of the subtotal (Toast/Square order-ahead), offered with online card payment.
  const [tipPercent, setTipPercent] = React.useState(0);
  const [subtotalHint, setSubtotalHint] = React.useState(0);
  // Rewards: a signed-in customer with a free drink chooses to use it on this order.
  const [useFreeDrink, setUseFreeDrink] = React.useState(false);
  // Membership: a member's benefit comes off unless they turn it off for this order, or use a free drink instead.
  const [useMembership, setUseMembership] = React.useState(true);
  const [lines, setLines] = React.useState<CartLine[]>([]);
  const [cartLoaded, setCartLoaded] = React.useState(false);
  const [customerName, setCustomerName] = React.useState(customer?.name || "");
  const [customerEmail, setCustomerEmail] = React.useState(customer?.email || "");
  const [customerPhone, setCustomerPhone] = React.useState(customer?.phone || "");
  const [notes, setNotes] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [quotePending, setQuotePending] = React.useState(false);
  const [quote, setQuote] = React.useState<CafeOrderQuote | null>(null);
  const [quotedAt, setQuotedAt] = React.useState(0);
  // Starts from the time chosen on the menu's pickup bar, if any; a change here is kept for the tab too.
  const [pickupChoice, setPickupChoiceState] = React.useState<number | null>(null);
  const [quoteError, setQuoteError] = React.useState<string | null>(null);
  const [quoteRetry, setQuoteRetry] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [attempt, setAttempt] = React.useState<CheckoutAttempt | null>(null);
  const errorRef = React.useRef<HTMLDivElement>(null);
  const quoteRequest = React.useRef(0);

  React.useEffect(() => {
    setLines(loadCartLines());
    setPickupChoiceState(loadPickupChoice(true));
    const storage = sessionStore();
    const saved = storage ? loadCheckoutAttempt(storage) : null;
    if (storage && saved?.orderId && !canRecoverReceipt(saved, customer)) {
      clearCheckoutAttempt(storage);
    } else if (saved) {
      setAttempt(saved);
      setCustomerName(saved.request.customerName);
      setCustomerEmail(saved.request.customerEmail || "");
      setCustomerPhone(saved.request.customerPhone || "");
      setNotes(saved.request.specialInstructions || "");
    }
    setCartLoaded(true);
    // Keep this tab in step with cart changes made elsewhere.
    const sync = (event: Event) => {
      if (event instanceof StorageEvent && event.key !== null && event.key !== CART_STORAGE_KEY) return;
      setLines(loadCartLines());
    };
    window.addEventListener("storage", sync);
    window.addEventListener(CART_EVENT, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(CART_EVENT, sync);
    };
  }, []);

  React.useEffect(() => {
    if (!lines.length) {
      setQuote(null);
      setQuoteError(null);
      setQuotePending(false);
      return;
    }
    const requestId = ++quoteRequest.current;
    setQuotePending(true);
    const timer = window.setTimeout(async () => {
      try {
        let result = await quoteCafePickupOrder(quoteItems(lines), { redeemDrinkCredit: useFreeDrink, useSubscription: useMembership && !useFreeDrink });
        if (requestId !== quoteRequest.current) return;
        if (result.success && result.quote) setSubtotalHint(result.quote.subtotal);
        if (result.success && result.quote && tipCentsFor(result.quote.subtotal) > 0) {
          result = await quoteCafePickupOrder(quoteItems(lines), { tipCents: tipCentsFor(result.quote.subtotal), redeemDrinkCredit: useFreeDrink, useSubscription: useMembership && !useFreeDrink });
          if (requestId !== quoteRequest.current) return;
        }
        if (result.success && result.quote) {
          setQuote(result.quote);
          setQuotedAt(Date.now());
          setQuoteError(null);
        } else {
          setQuote(null);
          setQuoteError((!result.success && result.customerMessage) || QUOTE_FAILED_MESSAGE);
        }
      } catch {
        if (requestId !== quoteRequest.current) return;
        setQuote(null);
        setQuoteError(QUOTE_FAILED_MESSAGE);
      } finally {
        if (requestId === quoteRequest.current) setQuotePending(false);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [lines, quoteRetry, tipPercent, payOnline, useFreeDrink, useMembership]);

  React.useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  function tipCentsFor(subtotal: number) {
    return onlinePayment && payOnline ? Math.round((subtotal * tipPercent) / 100) : 0;
  }

  const frozen = Boolean(attempt) || pending;
  const totalQuantity = cartQuantity(lines);
  const currency = quote?.currencyCode || "USD";
  const pickupMinutes = quote?.estimatedPickupMinutes ?? null;
  // The quote gives the earliest pickup (the next opening when the cafe is closed); later windows are optional.
  const [clock, setClock] = React.useState(0);
  React.useEffect(() => {
    const refresh = () => setClock(Date.now());
    refresh();
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, []);
  const minute = Math.floor(Math.max(clock, quotedAt) / 60_000);
  const elapsedEstimate = Boolean(quote && quotedAt && quotedAt + quote.estimatedPickupMinutes * 60_000 <= clock);
  React.useEffect(() => {
    if (elapsedEstimate && !frozen && !quotePending) setQuoteRetry(value => value + 1);
  }, [elapsedEstimate, frozen, quotePending]);
  const slots = React.useMemo(() => {
    if (!quote || !quotedAt) return [];
    const earliest = new Date(Math.floor((quotedAt + quote.estimatedPickupMinutes * 60_000) / 60_000) * 60_000);
    if (!hours) return [earliest];
    return pickupSlots(hours.weeklyHours, hours.timezone, earliest, PICKUP_STEP_MINUTES, new Date(minute * 60_000))
      .filter((slot, i) => i === 0 || slot.getTime() > minute * 60_000);
  }, [quote, quotedAt, hours, minute]);
  const setPickupChoice = (choice: number | null) => {
    setError(null);
    setPickupChoiceState(choice);
    savePickupChoice(choice);
  };
  const chosenSlot = pickupChoice == null ? null : slots.find(slot => slot.getTime() === pickupChoice) ?? null;
  const needsChoice = pickupChoice != null && (!chosenSlot || pickupChoice <= minute * 60_000);
  const scheduled = chosenSlot != null;

  function updateQuantity(cartId: string, quantity: number) {
    if (frozen) return;
    const next = lines.map((line) => (line.cartId === cartId ? { ...line, quantity: Math.min(CART_LIMITS.maxLineQuantity, Math.max(1, quantity)) } : line));
    if (cartQuantity(next) > CART_LIMITS.maxTotalQuantity) return;
    setLines(next);
    if (!saveCartLines(next)) setError("Your browser blocked saving the cart. Allow site storage and try again.");
  }

  function removeLine(cartId: string) {
    if (frozen) return;
    const next = lines.filter((line) => line.cartId !== cartId);
    setLines(next);
    if (!saveCartLines(next)) setError("Your browser blocked saving the cart. Allow site storage and try again.");
  }

  function finishSuccess(current: CheckoutAttempt, orderId: string, card: CardPageTarget | null) {
    const storage = sessionStore();
    const confirmed = { ...current, orderId };
    const stored = storage && loadCheckoutAttempt(storage);
    if (stored && JSON.stringify(stored) !== JSON.stringify(current)) {
      card?.cancel();
      setPending(false);
      setError("Checkout changed. Reload this tab to review the current request before ordering again.");
      return;
    }
    const hosted = onlinePayment && payOnline && current.total > 0;
    setAttempt(confirmed);
    try {
      if (!storage || !stored) throw new Error();
      saveCheckoutAttempt(storage, confirmed);
      if (hosted) {
        const coffeeReceipt = { at: Date.now(), key: current.idempotencyKey, order: orderId,
          quote: current.request.quoteFingerprint, member: Boolean(customer) };
        window.history.replaceState({ ...window.history.state, coffeeReceipt }, "");
      }
    } catch {
      // The order exists. If recovery can't be armed, go straight to its receipt.
      if (storage && JSON.stringify(loadCheckoutAttempt(storage)) === JSON.stringify(current)) {
        clearCheckoutAttempt(storage);
      }
      removeCartLines(current.cartIds);
      card?.cancel();
      router.push(receiptHref(orderId, current.receiptKey));
      return;
    }
    const ownsReceipt = () => JSON.stringify(loadCheckoutAttempt(storage)) === JSON.stringify(confirmed);
    removeCartLines(current.cartIds);
    if (hosted) {
      // Keep recovery through the navigation gap, even if the response was lost.
      void startOnlinePayment(orderId, current.receiptKey, crypto.randomUUID())
        .then((result) => {
          if (!ownsReceipt()) {
            setPending(false);
            card?.cancel();
            return;
          }
          if (result.checkoutUrl && card) {
            card.go(result.checkoutUrl);
            // In a framed shop the card page opened in its own window; this page shows the receipt.
            if (window.top !== window.self) router.push(receiptHref(orderId, current.receiptKey));
          } else {
            card?.cancel();
            router.push(receiptHref(orderId, current.receiptKey));
          }
        })
        .catch(() => {
          card?.cancel();
          if (ownsReceipt()) router.push(receiptHref(orderId, current.receiptKey));
          else setPending(false);
        });
      return;
    }
    if (ownsReceipt()) clearCheckoutAttempt(storage);
    card?.cancel();
    router.push(receiptHref(orderId, current.receiptKey));
  }

  async function send(current: CheckoutAttempt) {
    if (current.orderId) return;
    const storage = sessionStore();
    if (!storage || JSON.stringify(loadCheckoutAttempt(storage)) !== JSON.stringify(current)) {
      setError("Checkout changed. Reload this tab before trying again.");
      return;
    }
    // Runs inside the tap, before any await, so a framed shop may open the card page window.
    const card = onlinePayment && payOnline ? prepareCardPage() : null;
    setPending(true);
    setError(null);
    try {
      const result = await createCafePickupOrder({ ...current.request, idempotencyKey: current.idempotencyKey, receiptKey: current.receiptKey });
      if (result.success && result.order?.id) {
        finishSuccess(current, result.order.id, card);
        return;
      }
      if (!result.success && result.customerMessage) {
        // The cafe declined this request (sold out, closed, at capacity), so no order exists.
        card?.cancel();
        setPending(false);
        setError(result.customerMessage);
        return;
      }
    } catch {
      // Transport failure: the request may or may not have reached the cafe.
    }
    card?.cancel();
    setPending(false);
    // If the current price/tax/pickup terms moved, retrying the old request cannot succeed.
    try {
      const fresh = await quoteCafePickupOrder(current.request.items, { tipCents: current.request.tipCents, redeemDrinkCredit: current.request.redeemDrinkCredit, useSubscription: current.request.useSubscription });
      if (fresh.success && fresh.quote && fresh.quote.quoteFingerprint !== current.request.quoteFingerprint) {
        setError("Prices, tax or availability changed since you reviewed this ticket. If the cafe hasn’t contacted you, discard this request and review the updated total.");
        return;
      }
    } catch {
      // Keep the general message below.
    }
    setError(UNCONFIRMED_MESSAGE);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (frozen || !lines.length || !quote || quotePending) return;
    if (pickupChoice != null && (!chosenSlot || pickupChoice <= Date.now())) {
      setError("Choose a new pickup time.");
      setQuoteRetry(value => value + 1);
      return;
    }
    const storage = sessionStore();
    const request: PickupOrderRequest = {
      customerName: customerName.trim(),
      customerEmail: customerEmail.trim(),
      customerPhone: customerPhone.trim() || undefined,
      pickupName: customerName.trim(),
      // Only an explicit selection carries an instant. ASAP stays server-calculated.
      requestedPickupAt: pickupChoice == null ? undefined : new Date(pickupChoice).toISOString(),
      specialInstructions: notes.trim() || undefined,
      paymentMethod: "manual",
      ...(quote.tip > 0 ? { tipCents: quote.tip } : {}),
      ...(quote.discount > 0 && !quote.membership?.applied ? { redeemDrinkCredit: true } : {}),
      ...(quote.membership?.applied ? { useSubscription: true } : {}),
      quoteFingerprint: quote.quoteFingerprint,
      items: quoteItems(lines),
    };
    let next: CheckoutAttempt;
    try {
      if (!storage) throw new Error();
      next = createCheckoutAttempt(request, lines.map((line) => line.cartId), quote.total, quote.currencyCode);
      saveCheckoutAttempt(storage, next);
    } catch {
      setError("This tab can’t keep your pickup request safe while it sends. Allow site storage for this page, then try again.");
      return;
    }
    setAttempt(next);
    await send(next);
  }

  function discardAttempt() {
    const storage = sessionStore();
    if (storage && !clearCheckoutAttempt(storage)) {
      setError("This tab couldn’t clear the previous request. Close the tab and open checkout again.");
      return;
    }
    setAttempt(null);
    setError(null);
    setQuoteRetry((value) => value + 1);
  }

  // The pickup time leads the pickup box: the quoted time once there is something to price,
  // the store's usual lead time (from settings) before that. While closed, the lead time
  // counts from opening, not from ordering. Computed only after the cart loads (client clock).
  const storeState = cartLoaded && hours ? openState(hours.weeklyHours, hours.timezone) : null;
  const opensText = storeState?.kind === "closed" ? storeState.label.replace(/^Closed · opens/, "Opens") : null;
  const emptyPickupText = opensText === "Closed"
    ? "Closed · no opening hours posted"
    : opensText
      ? pickupLeadMinutes ? `${opensText} · ready about ${pickupLeadMinutes} min after` : `${opensText} · pickup after we open`
      : pickupLeadMinutes ? `Usually ready about ${pickupLeadMinutes} min after you order` : "Add something to see a pickup time";
  const pickupText = !cartLoaded
    ? "Loading…"
    : !lines.length
      ? emptyPickupText
      : quotePending
        ? "Checking…"
        : chosenSlot && scheduled
          ? formatPickupTime(chosenSlot, hours?.timezone)
          : pickupMinutes && pickupMinutes > 60 && slots[0]
            ? "ASAP · estimated " + formatPickupTime(slots[0], hours?.timezone)
          : pickupMinutes
            ? `Ready in about ${pickupMinutes} min`
            : "Not available yet";

  return (
    <main className="sf-container sf-page">
      <Link href="/#menu" className="sf-back-link">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Menu
      </Link>
      <h1 className="sf-display sf-page-title">Your order</h1>

      <div className="sf-split">
        <section className="sf-tray min-w-0" aria-labelledby="order-lines-title">
          <div className="sf-tray-section">
            {lines.length ? (
              <h2 id="order-lines-title" className="sf-box-label">
                Items{totalQuantity ? <span className="sf-marker sf-tray-count"> {totalQuantity}</span> : null}
              </h2>
            ) : null}
            {lines.map((line, index) => (
              <article key={line.cartId} className="sf-line">
                <StorefrontMedia
                  item={{ name: line.name, imageUrl: line.imageUrl, primaryImageUrl: line.imageUrl }}
                  className="sf-line-media"
                  sizes="64px"
                />
                <div className="min-w-0">
                  <div className="sf-line-top">
                    <h3 className="sf-line-name">{line.name}</h3>
                    <p className="sf-price">{quote?.lines[index] ? formatMoney(quote.lines[index].lineTotal, currency) : "—"}</p>
                  </div>
                  {line.modifierNames.length > 0 ? <p className="sf-line-mods sf-marker">{line.modifierNames.join(", ")}</p> : null}
                  {line.notes ? <p className="sf-line-note">“{line.notes}”</p> : null}
                  <div className="sf-line-actions">
                    <div className="sf-stepper sf-stepper-sm">
                      <button
                        type="button"
                        aria-label={`Decrease ${line.name}`}
                        disabled={frozen || line.quantity <= 1}
                        onClick={() => updateQuantity(line.cartId, line.quantity - 1)}
                      >
                        <Minus className="size-4" aria-hidden="true" />
                      </button>
                      <span className="sf-marker" aria-label={`Quantity ${line.quantity}`}>{line.quantity}</span>
                      <button
                        type="button"
                        aria-label={`Increase ${line.name}`}
                        disabled={frozen || line.quantity >= CART_LIMITS.maxLineQuantity || totalQuantity >= CART_LIMITS.maxTotalQuantity}
                        onClick={() => updateQuantity(line.cartId, line.quantity + 1)}
                      >
                        <Plus className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={`Remove ${line.name}`}
                      disabled={frozen}
                      onClick={() => removeLine(line.cartId)}
                      className="sf-btn sf-btn-quiet sf-btn-danger"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      Remove
                    </button>
                  </div>
                </div>
              </article>
            ))}
            {totalQuantity >= CART_LIMITS.maxTotalQuantity ? (
              <p className="sf-fine">Limit {CART_LIMITS.maxTotalQuantity} items per order.</p>
            ) : null}
            {cartLoaded && !lines.length ? (
              <div className="sf-tray-empty">
                <h2 id="order-lines-title" className="sf-tray-empty-title">Nothing in your order yet</h2>
                <span>Pick a drink or pastry from the menu and it lands here.</span>
                <Link href="/#menu" className="sf-btn sf-btn-ink">Browse the menu</Link>
              </div>
            ) : null}
            {!cartLoaded ? <p className="sf-muted">Loading your order…</p> : null}
          </div>

          {lines.length ? (
            <>
              <div className="sf-tray-section sf-tray-totals">
                <dl className="sf-totals">
                  <div>
                    <dt>Subtotal</dt>
                    <dd>{quote ? formatMoney(quote.subtotal, currency) : "—"}</dd>
                  </div>
                  {quote && quote.discount > 0 ? (
                    <div>
                      <dt>{quote.membership?.applied ? `Membership · ${quote.membership.planName}` : "Free drink (rewards)"}</dt>
                      <dd>−{formatMoney(quote.discount, currency)}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>Tax</dt>
                    <dd>{quote ? formatMoney(quote.tax, currency) : "—"}</dd>
                  </div>
                  {quote && quote.tip > 0 ? (
                    <div>
                      <dt>Tip</dt>
                      <dd>{formatMoney(quote.tip, currency)}</dd>
                    </div>
                  ) : null}
                  <div className="is-total">
                    <dt>Total</dt>
                    <dd>{quote ? formatMoney(quote.total, currency) : "—"}</dd>
                  </div>
                </dl>
                <p className="sf-pay-note">{quote && quote.total === 0 ? "Nothing to pay" : onlinePayment && payOnline ? "Pay online by card" : "Pay at pickup"}</p>
              </div>
            </>
          ) : null}
        </section>

        {/* Pickup details appear once there is something to pick up. */}
        <aside className="sf-panel sf-sticky-panel" aria-labelledby="pickup-details-title" hidden={cartLoaded && !lines.length && !attempt}>
          <h2 id="pickup-details-title" className="sf-display sf-panel-title">Pickup</h2>
          <p className="sf-pickup-time" role="status" aria-live="polite">
            <span className={`sf-dot ${!lines.length || !cartLoaded ? "" : quotePending ? "sf-dot-active" : quote ? "sf-dot-open" : "sf-dot-closed"}`} aria-hidden="true" />
            {attempt ? savedPickupTiming(attempt.request, hours?.timezone) : needsChoice && quote && !quotePending ? "Choose a new pickup time." : pickupText}
          </p>

          {attempt ? (
            <div className="sf-alert-error sf-attempt" role="region" aria-label={attempt.orderId ? "Pickup receipt" : "Unconfirmed pickup request"}>
              <p>
                {attempt.orderId
                  ? "Your last pickup request was sent."
                  : `A pickup request from this tab (${formatMoney(attempt.total, attempt.currencyCode)}) hasn’t been confirmed yet. Its details are locked so a retry can’t create a second order.`}
              </p>
              <div className="flex flex-wrap gap-2">
                {attempt.orderId ? (
                  <Link href={receiptHref(attempt.orderId, attempt.receiptKey)} className="sf-btn sf-btn-ink">Open receipt</Link>
                ) : (
                  <button type="button" className="sf-btn sf-btn-ink" disabled={pending} onClick={() => void send(attempt)}>
                    <RotateCcw className="size-4" aria-hidden="true" />
                    {pending ? "Checking…" : "Retry original request"}
                  </button>
                )}
                <button type="button" className="sf-btn" disabled={pending} onClick={discardAttempt}>
                  {attempt.orderId ? "Start a new order" : "Discard and edit"}
                </button>
              </div>
              {!attempt.orderId ? (
                <p className="sf-fine">If the café may already have this request, contact them before discarding it.</p>
              ) : null}
            </div>
          ) : null}

          <form className="sf-form-stack" onSubmit={submit}>
            <fieldset disabled={frozen} className="grid grid-cols-[minmax(0,1fr)] gap-4">
              <label htmlFor="checkout-name" className="sf-form-label">
                Name on the cup
                <input id="checkout-name" name="name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} autoComplete="name" required maxLength={200} className="sf-field sf-field-written sf-namebox" />
              </label>
              <label htmlFor="checkout-email" className="sf-form-label">
                Email
                <input id="checkout-email" name="email" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} type="email" autoComplete="email" required maxLength={320} className="sf-field" />
              </label>
              <label htmlFor="checkout-phone" className="sf-form-label">
                <span>Phone <span className="sf-optional">optional</span></span>
                <input id="checkout-phone" name="phone" value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" maxLength={50} className="sf-field" />
              </label>
              {!attempt && slots.length > 0 ? (
                <PickupTimePicker requireChoice={needsChoice} slots={slots} value={chosenSlot} onChange={setPickupChoice} timeZone={hours?.timezone} disabled={frozen} />
              ) : null}
              {quote?.membership ? (
                <div className="sf-form-label">
                  <span id="checkout-membership-label">Membership <span className="sf-optional">{quote.membership.planName}</span></span>
                  {quote.membership.entitled && quote.membership.discount > 0 && !useFreeDrink ? (
                    <div className="sf-track sf-track-fill" role="group" aria-labelledby="checkout-membership-label">
                      <button type="button" className="sf-track-item" aria-pressed={useMembership} disabled={frozen} onClick={() => setUseMembership(true)}>Use it</button>
                      <button type="button" className="sf-track-item" aria-pressed={!useMembership} disabled={frozen} onClick={() => setUseMembership(false)}>Not this order</button>
                    </div>
                  ) : null}
                  <span className="sf-fine">
                    {useFreeDrink && quote.membership.entitled
                      ? "A free drink and your membership aren’t combined on one order."
                      : quote.membership.applied
                        ? `Takes ${formatMoney(quote.membership.discount, currency)} off ${quote.membership.drinks === 1 ? "1 drink" : `${quote.membership.drinks} drinks`}. ${quote.membership.note}`.trim()
                        : quote.membership.note || (quote.membership.discount > 0 ? `Would take ${formatMoney(quote.membership.discount, currency)} off this order.` : "")}
                  </span>
                </div>
              ) : null}
              {quote && quote.drinkCredits > 0 && quote.drinkCreditValue > 0 ? (
                <div className="sf-form-label">
                  <span id="checkout-rewards-label">Rewards <span className="sf-optional">{quote.drinkCredits === 1 ? "1 free drink" : `${quote.drinkCredits} free drinks`}</span></span>
                  <div className="sf-track sf-track-fill" role="group" aria-labelledby="checkout-rewards-label">
                    <button type="button" className="sf-track-item" aria-pressed={!useFreeDrink} disabled={frozen} onClick={() => setUseFreeDrink(false)}>Save it</button>
                    <button type="button" className="sf-track-item" aria-pressed={useFreeDrink} disabled={frozen} onClick={() => setUseFreeDrink(true)}>Use free drink</button>
                  </div>
                  {useFreeDrink && quote.discount > 0 ? <span className="sf-fine">Takes {formatMoney(quote.discount, currency)} off your priciest drink. Cancel the order and the drink goes back to your rewards.</span> : null}
                </div>
              ) : null}
              {onlinePayment ? (
                <div className="sf-form-label">
                  <span id="checkout-payment-label">Payment</span>
                  <div className="sf-track sf-track-fill" role="group" aria-labelledby="checkout-payment-label">
                    <button type="button" className="sf-track-item" aria-pressed={!payOnline} disabled={frozen} onClick={() => setPayOnline(false)}>Pay at pickup</button>
                    <button type="button" className="sf-track-item" aria-pressed={payOnline} disabled={frozen} onClick={() => setPayOnline(true)}>Pay online</button>
                  </div>
                </div>
              ) : null}
              {onlinePayment && payOnline ? (
                <div className="sf-form-label">
                  <span id="checkout-tip-label">Tip the baristas</span>
                  <div className="sf-track sf-track-fill" role="group" aria-labelledby="checkout-tip-label">
                    {TIP_PERCENTS.map((percent) => (
                      <button key={percent} type="button" className="sf-track-item" aria-pressed={tipPercent === percent} disabled={frozen} onClick={() => setTipPercent(percent)}>
                        {percent ? `${percent}%` : "No tip"}
                      </button>
                    ))}
                  </div>
                  {tipPercent && subtotalHint ? <span className="sf-fine">{formatMoney(Math.round((subtotalHint * tipPercent) / 100), currency)} goes to the bar team</span> : null}
                </div>
              ) : null}
              <label htmlFor="checkout-notes" className="sf-form-label">
                <span>Order notes <span className="sf-optional">optional</span></span>
                <textarea id="checkout-notes" name="notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} className="sf-field" />
              </label>
            </fieldset>

            {!attempt ? (
              <button
                type="submit"
                disabled={!lines.length || !quote || quotePending || pending || needsChoice}
                className="sf-btn sf-btn-primary sf-btn-lg sf-btn-block"
              >
                {!cartLoaded ? "Loading…" : !lines.length ? "Add an item first" : pending ? "Sending…" : quotePending ? "Pricing…" : quote ? (
                  <>
                    <span>{onlinePayment && payOnline ? "Place order and pay" : "Place pickup order"}</span>
                    <span className="sf-btn-price">{formatMoney(quote.total, currency)}</span>
                  </>
                ) : "Price unavailable"}
              </button>
            ) : null}
          </form>

          {quoteError && !attempt ? (
            <div className="sf-alert-error" role="alert">
              <p>{quoteError}</p>
              <button type="button" className="mt-1 inline-flex min-h-11 items-center font-semibold underline underline-offset-4" onClick={() => setQuoteRetry((value) => value + 1)}>Try pricing again</button>
            </div>
          ) : null}
          {error ? <div ref={errorRef} tabIndex={-1} className="sf-alert-error" role="alert">{error}</div> : null}
        </aside>
      </div>
    </main>
  );
}
