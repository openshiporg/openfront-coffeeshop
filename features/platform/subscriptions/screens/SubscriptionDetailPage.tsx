import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowUpRight } from "lucide-react";

import { Alert, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/features/dashboard/components/PageContainer";
import { keystoneClient } from "@/features/dashboard/lib/keystoneClient";
import { describeSubscriptionTerms, readSubscriptionTerms, subscriptionEntitlement } from "@/features/keystone/mutations/subscriptionPolicy";
import { loadStoreRecord } from "@/features/platform/catering/lib/store-context";
import { formatMoney, formatStoreDate } from "@/features/platform/catering/lib/store-time";
import { PlatformEmpty, PlatformHeader, PlatformSection, PlatformTable, platformTd } from "@/features/platform/components/PlatformPage";
import { StatusDot } from "@/features/platform/components/StatusTitle";
import { formatStoreDateTime } from "@/lib/date-time";
import { cn } from "@/lib/utils";
import { MemberActions } from "../components/MemberActions";
import { CHARGE_STATUS_LABELS, INTERVAL_LABELS, PER_INTERVAL, SUBSCRIPTION_STATUS_LABELS, SUBSCRIPTION_STATUS_TONES, isBilled, subscriberName, type SubscriptionRecord } from "../lib/subscriptions";

const DETAIL_QUERY = `
  query PlatformSubscriptionDetail($id: ID!) {
    subscription(where: { id: $id }) {
      id subscriptionNumber status planName billingInterval priceCents customerName customerEmail memberCode startsAt currentPeriodStart currentPeriodEnd cancelAtPeriodEnd renewsAt cancelledAt lastReconciledAt createdAt updatedAt
      termsSnapshot acceptedTerms
      plan { id name }
      loyaltyAccount { id displayName customerEmail }
      charges(orderBy: [{ createdAt: desc }], take: 24) { id status amountCents refundedAmountCents currencyCode billingReason periodStart periodEnd paidAt refundedAt }
      redemptions(orderBy: [{ redeemedAt: desc }], take: 30) { id itemName discountCents status channel redeemedAt reverseReason order { id orderNumber } }
      redeemed: redemptionsCount(where: { status: { equals: "redeemed" } })
    }
    authenticatedItem { ... on User { role { canManageLoyalty canManagePayments } } }
  }
`;

type Charge = { id: string; status: string; amountCents: number; refundedAmountCents: number | null; currencyCode: string | null; billingReason: string | null; periodStart: string | null; periodEnd: string | null; paidAt: string | null; refundedAt: string | null };
type Redemption = { id: string; itemName: string | null; discountCents: number; status: string; channel: string | null; redeemedAt: string | null; reverseReason: string | null; order: { id: string; orderNumber: string | null } | null };
type Detail = SubscriptionRecord & { termsSnapshot: unknown; acceptedTerms: unknown; charges: Charge[]; redemptions: Redemption[]; redeemed: number };

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm tabular-nums [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

export async function SubscriptionDetailPage({ id }: { id: string }) {
  const [response, store] = await Promise.all([
    keystoneClient<{ subscription: Detail | null; authenticatedItem: { role?: { canManageLoyalty?: boolean | null; canManagePayments?: boolean | null } | null } | null }>(DETAIL_QUERY, { id }, { cache: "no-store" }),
    loadStoreRecord(),
  ]);
  // A checkout that was never paid is not a membership and has no page.
  if (response.success && (!response.data.subscription || ["incomplete", "expired"].includes(response.data.subscription.status))) notFound();
  const subscription = response.success ? response.data.subscription : null;
  const role = response.success ? response.data.authenticatedItem?.role ?? {} : {};
  const breadcrumbs = [
    { type: "link" as const, label: "Dashboard", href: "/dashboard" },
    { type: "page" as const, label: "Platform" },
    { type: "link" as const, label: "Subscriptions", href: "/dashboard/platform/subscriptions" },
    { type: "page" as const, label: subscription?.subscriptionNumber || "Subscription" },
  ];

  if (!subscription) {
    return (
      <PageContainer title="Subscriptions" breadcrumbs={breadcrumbs}>
        <div className="space-y-3 px-4 md:px-6">
          <Alert variant="destructive" role="alert"><AlertTitle>Unable to load this membership</AlertTitle></Alert>
          <Button asChild variant="outline" size="sm" className="rounded-[6px]"><Link href={`/dashboard/platform/subscriptions/${id}`}>Try again</Link></Button>
        </div>
      </PageContainer>
    );
  }

  const billed = isBilled(subscription);
  const tone = SUBSCRIPTION_STATUS_TONES[subscription.status] || "zinc";
  const terms = readSubscriptionTerms(subscription.termsSnapshot) || readSubscriptionTerms(subscription.acceptedTerms);
  // The same rule the order command applies; stripeSubscriptionId is not readable here, so a billed row stands in for it.
  const entitlement = subscriptionEntitlement({ ...subscription, stripeSubscriptionId: billed ? "billed" : null }, new Date());
  const lastPaid = subscription.charges.find((charge) => charge.status === "paid");
  const per = PER_INTERVAL[subscription.billingInterval || ""] || "month";
  const account = subscription.loyaltyAccount;

  const header = (
    <PlatformHeader
      title={(
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="inline-flex min-w-0 items-start gap-2">
            <span className="inline-flex h-[1lh] shrink-0 items-center"><StatusDot tone={tone} className="translate-y-0" /></span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{subscriberName(subscription)} · {subscription.planName || "Plan"}</span>
          </span>
          <span className="text-sm font-medium text-muted-foreground">{SUBSCRIPTION_STATUS_LABELS[subscription.status] || subscription.status}</span>
        </span>
      )}
      meta={<span className="tabular-nums">{subscription.subscriptionNumber}{subscription.lastReconciledAt ? ` · checked with Stripe ${formatStoreDateTime(subscription.lastReconciledAt, store.timezone)}` : ""}</span>}
      actions={role.canManageLoyalty ? (
        <MemberActions subscriptionId={subscription.id} status={subscription.status} billed={billed} cancelAtPeriodEnd={Boolean(subscription.cancelAtPeriodEnd)} refundable={Boolean(lastPaid)} canRefund={Boolean(role.canManagePayments)} />
      ) : null}
    />
  );

  return (
    <PageContainer title={subscription.subscriptionNumber} header={header} breadcrumbs={breadcrumbs}>
      <div className="space-y-8 px-4 pb-24 md:px-6">
        {!billed ? (
          <p className="rounded-[6px] border border-dashed px-4 py-3 text-sm text-muted-foreground">This record was kept by hand before card billing. Nothing charges it and it gives no benefit at checkout or the register.</p>
        ) : subscription.status === "past_due" ? (
          <p role="status" className="rounded-[6px] border border-amber-500/40 bg-amber-500/5 px-4 py-3 text-sm">The last payment failed, so the benefit is on hold. Stripe retries the card; the member can also pay from their account page. Nothing else needs doing unless you want to end it.</p>
        ) : null}

        <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <PlatformSection id="subscription-billing" title="Billing">
            <dl className="grid gap-4 rounded-[6px] border border-border bg-card p-4 sm:grid-cols-2">
              <Fact label="Member">{subscriberName(subscription)}{subscription.customerEmail && subscription.customerEmail !== subscriberName(subscription) ? <span className="block text-xs text-muted-foreground">{subscription.customerEmail}</span> : null}</Fact>
              <Fact label="Price">{formatMoney(subscription.priceCents, store.currencyCode)} / {per}{subscription.billingInterval ? <span className="text-muted-foreground"> · {INTERVAL_LABELS[subscription.billingInterval]}</span> : null}</Fact>
              {billed ? <Fact label="Benefit right now">{entitlement.entitled ? (entitlement.inGrace ? "On, renewal being confirmed" : "On") : subscription.status === "cancelled" ? "Ended" : "On hold"}</Fact> : null}
              {billed ? <Fact label="Paid through">{formatStoreDate(subscription.currentPeriodEnd, store.timezone)}</Fact> : null}
              <Fact label="Started">{formatStoreDate(subscription.startsAt, store.timezone)}</Fact>
              {subscription.status === "cancelled"
                ? <Fact label="Ended">{formatStoreDateTime(subscription.cancelledAt, store.timezone)}</Fact>
                : subscription.cancelAtPeriodEnd
                  ? <Fact label="Ends">{formatStoreDate(subscription.currentPeriodEnd, store.timezone)} (renewal cancelled)</Fact>
                  : <Fact label="Next charge">{formatStoreDate(subscription.renewsAt, store.timezone)}</Fact>}
              {subscription.memberCode && billed ? <Fact label="Member code">{subscription.memberCode}</Fact> : null}
              <Fact label="Drinks on the plan, all time">{subscription.redeemed}</Fact>
            </dl>
          </PlatformSection>

          <div className="space-y-8">
            {terms ? (
              <PlatformSection id="subscription-terms" title="Terms for the paid period">
                <ul className="list-disc space-y-1 rounded-[6px] border bg-card p-4 pl-9 text-sm">
                  {describeSubscriptionTerms(terms).slice(0, -1).map((line) => <li key={line}>{line}</li>)}
                </ul>
                {subscription.plan ? <Link href="/dashboard/platform/subscriptions?view=plans" className="tap-target text-sm font-medium underline underline-offset-4">Plans</Link> : null}
              </PlatformSection>
            ) : null}
            {account ? (
              <PlatformSection id="subscription-account" title="Loyalty account">
                <Link href={`/dashboard/platform/loyalty/${account.id}`} className="flex items-start justify-between gap-3 rounded-[6px] border border-border bg-card p-4 transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{account.displayName || "Guest account"}</span>
                    {account.customerEmail && account.customerEmail !== account.displayName ? <span className="block truncate text-xs text-muted-foreground">{account.customerEmail}</span> : null}
                  </span>
                  <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-label="Open loyalty account" />
                </Link>
              </PlatformSection>
            ) : null}
          </div>
        </div>

        {billed ? (
          <PlatformSection id="subscription-charges" title="Payments" meta={subscription.charges.length}>
            {subscription.charges.length ? (
              <PlatformTable label="Membership payments" head={[{ label: "Date" }, { label: "Status" }, { label: "Period", className: "hidden md:table-cell" }, { label: "Amount", className: "text-right" }]}>
                {subscription.charges.map((charge) => (
                  <tr key={charge.id}>
                    <td className={cn(platformTd, "whitespace-nowrap tabular-nums")}>{formatStoreDate(charge.paidAt || charge.periodStart, store.timezone)}</td>
                    <td className={cn(platformTd, "whitespace-nowrap")}>
                      <span className="inline-flex items-center gap-2"><StatusDot tone={charge.status === "paid" ? "emerald" : charge.status === "failed" ? "amber" : charge.status === "refunded" ? "red" : "zinc"} />{CHARGE_STATUS_LABELS[charge.status] || charge.status}</span>
                      {charge.refundedAt ? <p className="text-xs text-muted-foreground">Refunded {formatStoreDate(charge.refundedAt, store.timezone)}</p> : null}
                    </td>
                    <td className={cn(platformTd, "hidden whitespace-nowrap tabular-nums text-muted-foreground md:table-cell")}>{charge.periodStart ? `${formatStoreDate(charge.periodStart, store.timezone)} to ${formatStoreDate(charge.periodEnd, store.timezone)}` : "—"}</td>
                    <td className={cn(platformTd, "whitespace-nowrap text-right tabular-nums")}>{formatMoney(charge.amountCents, charge.currencyCode || store.currencyCode)}</td>
                  </tr>
                ))}
              </PlatformTable>
            ) : <PlatformEmpty>No payments recorded yet.</PlatformEmpty>}
          </PlatformSection>
        ) : null}

        {billed ? (
          <PlatformSection id="subscription-redemptions" title="Drinks on the plan" meta={subscription.redeemed}>
            {subscription.redemptions.length ? (
              <PlatformTable label="Drinks redeemed on this membership" head={[{ label: "When" }, { label: "Drink" }, { label: "Where", className: "hidden md:table-cell" }, { label: "Order", className: "hidden md:table-cell" }, { label: "Taken off", className: "text-right" }]}>
                {subscription.redemptions.map((redemption) => (
                  <tr key={redemption.id} className={redemption.status === "reversed" ? "text-muted-foreground" : undefined}>
                    <td className={cn(platformTd, "tabular-nums md:whitespace-nowrap")}>{formatStoreDateTime(redemption.redeemedAt, store.timezone)}</td>
                    <td className={cn(platformTd, "min-w-0")}>{redemption.itemName || "Drink"}{redemption.order?.orderNumber ? <p className="text-xs tabular-nums text-muted-foreground [overflow-wrap:anywhere] md:hidden">{redemption.order.orderNumber}</p> : null}{redemption.status === "reversed" ? <p className="text-xs">Given back{redemption.reverseReason ? `: ${redemption.reverseReason.toLowerCase()}` : ""}</p> : null}</td>
                    <td className={cn(platformTd, "hidden whitespace-nowrap md:table-cell")}>{redemption.channel === "pos" ? "Counter" : "Online"}</td>
                    <td className={cn(platformTd, "hidden whitespace-nowrap tabular-nums md:table-cell")}>{redemption.order?.orderNumber || "—"}</td>
                    <td className={cn(platformTd, "whitespace-nowrap text-right tabular-nums")}>{formatMoney(redemption.discountCents, store.currencyCode)}</td>
                  </tr>
                ))}
              </PlatformTable>
            ) : <PlatformEmpty>No drinks on the plan yet.</PlatformEmpty>}
          </PlatformSection>
        ) : null}
      </div>
    </PageContainer>
  );
}
