import Link from "next/link";
import { MembershipActions } from "./MembershipActions";
import { confirmMembership, getMembership, type Membership } from "../lib/data/membership";
import { formatMoney } from "../lib/format";

const PER: Record<string, string> = { weekly: "week", monthly: "month" };
const CHARGE_LABELS: Record<string, string> = { paid: "Paid", failed: "Payment failed", refunded: "Refunded" };

function day(value: string | null | undefined, timeZone: string) {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(date);
  }
}

function usage(used: number, remaining: number | null | undefined, period: string) {
  if (remaining == null) return used ? `${used} ${used === 1 ? "drink" : "drinks"} on the plan ${period}` : null;
  return `${used} of ${used + remaining} drinks used ${period}`;
}

function Details({ membership }: { membership: Membership }) {
  const zone = membership.timezone;
  const price = `${formatMoney(membership.priceCents, membership.currencyCode).replace(/\.00$/, "")} a ${PER[membership.billingInterval] || "month"}`;
  const endsOn = day(membership.currentPeriodEnd, zone);
  const live = membership.status === "active" || membership.status === "past_due";
  return (
    <>
      <p className="sf-rewards-line"><span className="sf-marker">{membership.planName}</span> · {price}</p>
      {membership.status === "incomplete" ? (
        <p className="sf-alert-success" role="status">Waiting for Stripe to confirm your payment. <Link href="/account?membership=done#membership" className="sf-link">Check again</Link></p>
      ) : membership.status === "past_due" ? (
        <div className="sf-alert-error" role="alert">
          <p>Your last payment didn’t go through, so the benefit is on hold. Nothing else changed.</p>
          {membership.payNowUrl ? <p className="mt-2"><a href={membership.payNowUrl} className="sf-btn sf-btn-ink" rel="noreferrer">Pay now on Stripe</a></p> : <p className="mt-2">We’ll try your card again. Ask at the counter if this stays.</p>}
        </div>
      ) : membership.status === "cancelled" ? (
        <p className="sf-muted">Ended{day(membership.cancelledAt, zone) ? ` ${day(membership.cancelledAt, zone)}` : ""}. No further charges.</p>
      ) : membership.cancelAtPeriodEnd ? (
        <p className="sf-rewards-line">Cancelled. The benefit stays until {endsOn || "the end of the paid period"}; no further charges.</p>
      ) : (
        <p className="sf-rewards-line">{membership.entitled ? "Active" : "Renewal in progress"}. Renews {day(membership.renewsAt, zone) || endsOn || "at the end of this period"} for {formatMoney(membership.priceCents, membership.currencyCode)}.</p>
      )}
      {membership.entitled ? (
        <dl className="sf-rules">
          <div>
            <dt>Today</dt>
            <dd>
              {usage(membership.usedToday, membership.remainingToday, "today") || "Nothing used yet today"}
              {membership.waitMinutes > 0 ? `. Next drink on the plan in ${membership.waitMinutes} min` : ""}
            </dd>
          </div>
          {usage(membership.usedThisPeriod, membership.remainingThisPeriod, `this ${PER[membership.billingInterval] || "month"}`) ? (
            <div>
              <dt>This billing period{endsOn ? `, to ${endsOn}` : ""}</dt>
              <dd>{usage(membership.usedThisPeriod, membership.remainingThisPeriod, `this ${PER[membership.billingInterval] || "month"}`)}</dd>
            </div>
          ) : null}
          {membership.memberCode ? (
            <div>
              <dt>Member code, for the counter</dt>
              <dd className="sf-marker" aria-label={`Member code ${membership.memberCode.split("").join(" ")}`}>{membership.memberCode}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {live && membership.benefits.length ? (
        <div>
          <h3 className="sf-box-label">What your plan covers</h3>
          <ul className="sf-points">{membership.benefits.map((line) => <li key={line}>{line}</li>)}</ul>
        </div>
      ) : null}
      {membership.charges.length ? (
        <div>
          <h3 className="sf-box-label">Payments</h3>
          <ul className="sf-rows">
            {membership.charges.map((charge) => (
              <li key={charge.id} className="sf-row">
                <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span>{day(charge.paidAt || charge.periodStart, zone) || "Payment"}</span>
                  <span className="sf-price">{formatMoney(charge.amountCents, membership.currencyCode)}</span>
                </span>
                <span className="sf-row-sub">{CHARGE_LABELS[charge.status] || charge.status}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {live ? <MembershipActions ending={membership.cancelAtPeriodEnd} endsOn={endsOn} unpaid={membership.status === "past_due"} /> : null}
    </>
  );
}

/**
 * The customer's membership on their account page. Renders nothing at all for a customer with no
 * membership at a cafe that doesn't sell one.
 */
export async function MembershipPanel({ offered, justPaid }: { offered: boolean; justPaid: boolean }) {
  const result = await (justPaid ? confirmMembership() : getMembership()).catch(() => ({ ok: false, membership: null }));
  const membership = result.membership;
  if (!membership && !offered) return null;
  return (
    <section id="membership" className="sf-panel sf-stack" aria-labelledby="membership-title">
      <h2 id="membership-title" className="sf-display sf-panel-title">Membership</h2>
      {!result.ok ? (
        <p className="sf-muted">Your membership can’t be loaded right now. Nothing has changed.</p>
      ) : membership ? (
        <Details membership={membership} />
      ) : (
        <p className="sf-muted">You’re not a member.</p>
      )}
      {offered && (!membership || membership.status === "cancelled") ? <Link href="/membership" className="sf-link">See the plans</Link> : null}
    </section>
  );
}
