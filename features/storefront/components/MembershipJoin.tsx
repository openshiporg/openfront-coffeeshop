"use client";

import * as React from "react";
import { startMembershipCheckout } from "@/features/storefront/lib/data/membership";
import { prepareCardPage } from "@/features/storefront/lib/checkout/cardPage";

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}-member`;
}

/** Join button for one plan: opens Stripe's hosted page. The membership starts once Stripe confirms the first payment. */
export function MembershipJoin({ planId, priceCents, label }: { planId: string; priceCents: number; label: string }) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const errorRef = React.useRef<HTMLParagraphElement>(null);
  React.useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  async function join() {
    if (pending) return;
    const card = prepareCardPage();
    setPending(true);
    setError(null);
    // A new key per tap: a second tap after a failure is a new attempt, not a replay of the failed one.
    const result = await startMembershipCheckout({ planId, expectedPriceCents: priceCents, idempotencyKey: newKey() }).catch(() => ({ checkoutUrl: null, error: "Membership checkout couldn't start. Try again." }));
    if (result.checkoutUrl) {
      card.go(result.checkoutUrl);
      if (window.top === window.self) return;
    } else {
      card.cancel();
    }
    setPending(false);
    setError(result.error);
  }

  return (
    <div className="grid gap-2">
      <button type="button" onClick={join} disabled={pending} className="sf-btn sf-btn-primary sf-btn-lg sf-btn-block">
        <span>{pending ? "Opening secure payment…" : "Join"}</span>
        <span className="sf-btn-price">{label}</span>
      </button>
      {error ? <p ref={errorRef} tabIndex={-1} className="sf-alert-error" role="alert">{error}</p> : null}
    </div>
  );
}
