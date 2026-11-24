import Link from "next/link";
import { notFound } from "next/navigation";
import { CustomerAccountForm } from "../components/CustomerAccountForm";
import { MembershipJoin } from "../components/MembershipJoin";
import { StorefrontShell } from "../components/StorefrontShell";
import { getCheckoutCustomer } from "../lib/data/account";
import { getMembership, getMembershipOffer } from "../lib/data/membership";
import { getCoffeeStoreResult } from "../lib/data/store";
import { formatMoney } from "../lib/format";

const PER: Record<string, string> = { weekly: "week", monthly: "month" };

export function membershipPrice(priceCents: number, interval: string, currencyCode: string) {
  return `${formatMoney(priceCents, currencyCode).replace(/\.00$/, "")} a ${PER[interval] || "month"}`;
}

/** Plans the cafe sells. A cafe that has not turned memberships on has no such page (404). */
export default async function MembershipPage({ cancelled }: { cancelled: boolean }) {
  const [offer, storeResult, customer, own] = await Promise.all([
    getMembershipOffer(),
    getCoffeeStoreResult(),
    getCheckoutCustomer().catch(() => null),
    getMembership().catch(() => ({ ok: false, membership: null })),
  ]);
  if (!offer.enabled || !offer.plans.length) notFound();
  const store = storeResult.kind === "ok" ? storeResult.store : null;
  const member = own.membership && ["active", "past_due", "incomplete"].includes(own.membership.status) ? own.membership : null;
  return (
    <StorefrontShell cartBar={false} active="membership">
      <main className="sf-container sf-page">
        <h1 className="sf-display sf-page-title">Membership</h1>
        <p className="sf-page-lead">For regulars at {store?.name || "the café"}: pay once a week or month and your drinks cost less, online and at the counter.</p>
        {cancelled ? <p className="sf-alert-error mt-4" role="status">Payment was cancelled, so no membership was started. Nothing was charged.</p> : null}
        {member ? (
          <p className="sf-alert-success mt-4" role="status">
            {member.status === "incomplete" ? "Your membership payment is being confirmed. " : `You're on ${member.planName}. `}
            <Link href="/account#membership" className="sf-link">See it in your account</Link>
          </p>
        ) : null}
        <div className="sf-split">
          <div className="sf-stack min-w-0">
            {offer.plans.map((plan) => (
              <section key={plan.id} className="sf-panel sf-stack" aria-labelledby={`plan-${plan.id}`}>
                <div>
                  <h2 id={`plan-${plan.id}`} className="sf-display sf-panel-title">{plan.name}</h2>
                  <p className="sf-rewards-line"><span className="sf-marker">{membershipPrice(plan.priceCents, plan.billingInterval, offer.currencyCode)}</span></p>
                  {plan.description ? <p className="sf-muted mt-2">{plan.description}</p> : null}
                </div>
                <ul className="sf-points">
                  {plan.benefits.map((line) => <li key={line}>{line}</li>)}
                </ul>
                {member ? null : customer ? (
                  <MembershipJoin planId={plan.id} priceCents={plan.priceCents} label={membershipPrice(plan.priceCents, plan.billingInterval, offer.currencyCode)} />
                ) : (
                  <a href="#join" className="sf-btn sf-btn-primary sf-btn-lg sf-btn-block">Sign in to join</a>
                )}
              </section>
            ))}
            {!member && !customer ? (
              <div id="join">
                <CustomerAccountForm next="/membership" />
              </div>
            ) : null}
          </div>
          <aside className="sf-panel sf-sticky-panel" aria-labelledby="membership-rules-title">
            <h2 id="membership-rules-title" className="sf-display sf-panel-title">How it works</h2>
            <dl className="sf-rules">
              <div>
                <dt>Paying</dt>
                <dd>By card on Stripe’s secure page. {offer.plans[0].billing[0]}.</dd>
              </div>
              <div>
                <dt>Using it</dt>
                <dd>Sign in and order ahead: the benefit comes off at checkout. At the counter, give your name or member code.</dd>
              </div>
              <div>
                <dt>Cancelling</dt>
                <dd>{offer.plans[0].billing[1]}. {offer.plans[0].billing[2]}.</dd>
              </div>
              <div>
                <dt>If a payment fails</dt>
                <dd>The benefit stops until the payment goes through. You can pay from your account.</dd>
              </div>
            </dl>
          </aside>
        </div>
      </main>
    </StorefrontShell>
  );
}
