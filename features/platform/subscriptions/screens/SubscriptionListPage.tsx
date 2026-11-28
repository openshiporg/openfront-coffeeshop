import Link from "next/link";
import { Search } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageContainer } from "@/features/dashboard/components/PageContainer";
import { getBaseUrl } from "@/features/dashboard/lib/getBaseUrl";
import { keystoneClient } from "@/features/dashboard/lib/keystoneClient";
import { describeSubscriptionTerms, readSubscriptionTerms } from "@/features/keystone/mutations/subscriptionPolicy";
import { loadRoleFlags } from "@/features/platform/catering/lib/store-context";
import { formatMoney, formatStoreDate } from "@/features/platform/catering/lib/store-time";
import { PillLink, PillTrack } from "@/features/platform/components/PillTabs";
import { PlatformEmpty, PlatformHeader, PlatformSection, PlatformTable, platformTd } from "@/features/platform/components/PlatformPage";
import { StatusDot } from "@/features/platform/components/StatusTitle";
import { cn } from "@/lib/utils";
import { PlanSheet } from "../components/PlanSheet";
import { ProgramPanel } from "../components/ProgramPanel";
import {
  INTERVAL_LABELS,
  MEMBER_ROW_STATUSES,
  PER_INTERVAL,
  PLAN_STATUS_LABELS,
  PLAN_STATUS_TONES,
  SUBSCRIPTION_PAGE_SIZE,
  SUBSCRIPTION_STATUS_LABELS,
  SUBSCRIPTION_STATUS_TONES,
  isBilled,
  subscriberName,
  subscriptionListHref,
  type MenuItemOption,
  type PlanRecord,
  type ProgramState,
  type SubscriptionFilter,
  type SubscriptionRecord,
  type SubscriptionView,
} from "../lib/subscriptions";

const PROGRAM_QUERY = `
  query PlatformSubscriptionProgram($checkWebhook: Boolean, $siteOrigin: String) {
    getCafeSubscriptionProgram(checkWebhook: $checkWebhook, siteOrigin: $siteOrigin) { enabled billingReady plansOnSale planCount liveMembers pastDueMembers canEnable blockers webhook missingEvents currencyCode timezone }
    authenticatedItem { ... on User { role { canManageSettings } } }
  }
`;

const FIELDS = `
  id subscriptionNumber status planName billingInterval priceCents customerName customerEmail memberCode startsAt currentPeriodStart currentPeriodEnd cancelAtPeriodEnd renewsAt cancelledAt lastReconciledAt createdAt updatedAt
  plan { id name }
  loyaltyAccount { id displayName customerEmail }
`;

const MEMBERS_QUERY = `
  query PlatformSubscriptionList($where: SubscriptionWhereInput!, $orderBy: [SubscriptionOrderByInput!]!, $take: Int!, $skip: Int!, $search: SubscriptionWhereInput!, $failedWhere: SubscriptionWhereInput!, $failedTake: Int!) {
    subscriptions(where: $where, orderBy: $orderBy, take: $take, skip: $skip) { ${FIELDS} }
    failed: subscriptions(where: $failedWhere, orderBy: [{ updatedAt: desc }], take: $failedTake) { ${FIELDS} }
    filtered: subscriptionsCount(where: $where)
    all: subscriptionsCount(where: $search)
    active: subscriptionsCount(where: { AND: [$search, { status: { equals: "active" } }] })
    past_due: subscriptionsCount(where: { AND: [$search, { status: { equals: "past_due" } }] })
    cancelled: subscriptionsCount(where: { AND: [$search, { status: { equals: "cancelled" } }] })
  }
`;

const PLANS_QUERY = `
  query PlatformSubscriptionPlans {
    subscriptionPlans(orderBy: [{ sortOrder: asc }, { priceCents: asc }], take: 50) {
      id name description status sortOrder priceCents billingInterval percentOff itemScope extrasPolicy dailyLimit cycleLimit minMinutesBetween
      eligibleItems(orderBy: [{ name: asc }], take: 500) { id name }
      members: subscriptionsCount(where: { status: { in: ["active", "past_due"] } })
    }
  }
`;
// Read with the viewer's own menu access; without it the plan editor offers "All drinks" only.
const MENU_ITEMS_QUERY = `query PlatformSubscriptionMenuItems { menuItems(orderBy: [{ name: asc }], take: 500) { id name category { name } } }`;

type Counts = Record<"filtered" | "all" | "active" | "past_due" | "cancelled", number>;
type MembersResult = Counts & { subscriptions: SubscriptionRecord[]; failed?: SubscriptionRecord[] | null };

const TABS: Array<{ value: SubscriptionFilter; label: string }> = [
  { value: "current", label: "Current" },
  { value: "active", label: "Active" },
  { value: "past_due", label: "Payment failed" },
  { value: "cancelled", label: "Cancelled" },
  { value: "all", label: "All" },
];

function searchWhere(search: string) {
  const members = { status: { in: MEMBER_ROW_STATUSES } };
  if (!search) return members;
  const contains = { contains: search, mode: "insensitive" };
  return { AND: [members, { OR: [{ subscriptionNumber: contains }, { planName: contains }, { customerName: contains }, { customerEmail: contains }, { memberCode: contains }, { loyaltyAccount: { customerEmail: contains } }, { loyaltyAccount: { customerName: contains } }] }] };
}

function MemberTable({ label, subscriptions, timezone, currencyCode }: { label: string; subscriptions: SubscriptionRecord[]; timezone: string; currencyCode: string }) {
  return (
    <PlatformTable
      label={label}
      head={[{ label: "Member" }, { label: "Status" }, { label: "Plan", className: "hidden md:table-cell" }, { label: "Price", className: "text-right" }, { label: "Next" }]}
    >
      {subscriptions.map((subscription) => {
        const per = subscription.billingInterval ? PER_INTERVAL[subscription.billingInterval] : null;
        const billed = isBilled(subscription);
        return (
          <tr key={subscription.id} className="transition-colors hover:bg-muted/30">
            <td className={cn(platformTd, "min-w-40 max-w-72")}>
              <Link href={`/dashboard/platform/subscriptions/${subscription.id}`} className="font-medium underline-offset-4 hover:underline focus-visible:underline [overflow-wrap:anywhere]">{subscriberName(subscription)}</Link>
              <p className="truncate text-xs text-muted-foreground"><span className="tabular-nums">{subscription.subscriptionNumber}</span><span className="md:hidden"> · {subscription.planName || "Plan"}</span></p>
            </td>
            <td className={cn(platformTd, "whitespace-nowrap")}>
              <span className="inline-flex items-center gap-2"><StatusDot tone={SUBSCRIPTION_STATUS_TONES[subscription.status] || "zinc"} />{SUBSCRIPTION_STATUS_LABELS[subscription.status] || subscription.status}</span>
              {!billed ? <p className="text-xs text-muted-foreground">Record only, no billing</p> : null}
            </td>
            <td className={cn(platformTd, "hidden md:table-cell")}>
              {subscription.planName || "Plan"}
              {subscription.billingInterval ? <span className="text-muted-foreground"> · {INTERVAL_LABELS[subscription.billingInterval] || subscription.billingInterval}</span> : null}
            </td>
            <td className={cn(platformTd, "whitespace-nowrap text-right tabular-nums")}>
              {formatMoney(subscription.priceCents, currencyCode)}{per ? <span className="text-muted-foreground"> / {per}</span> : null}
            </td>
            <td className={cn(platformTd, "whitespace-nowrap tabular-nums")}>
              {subscription.status === "cancelled"
                ? <span className="text-muted-foreground">Ended {formatStoreDate(subscription.cancelledAt, timezone)}</span>
                : subscription.status === "past_due"
                  ? <span className="font-medium text-amber-700 dark:text-amber-400">Benefit on hold</span>
                  : !billed
                    ? <span className="text-muted-foreground">—</span>
                    : subscription.cancelAtPeriodEnd
                      ? <span className="text-muted-foreground">Ends {formatStoreDate(subscription.currentPeriodEnd, timezone)}</span>
                      : <span>Renews {formatStoreDate(subscription.renewsAt || subscription.currentPeriodEnd, timezone)}</span>}
            </td>
          </tr>
        );
      })}
    </PlatformTable>
  );
}

async function MembersView({ search, status, page, program }: { search: string; status: SubscriptionFilter; page: number; program: ProgramState }) {
  const searchFilter = searchWhere(search);
  const statusFilter = status === "all" ? {} : status === "current" ? { status: { equals: "active" } } : { status: { equals: status } };
  const current = status === "current";
  const response = await keystoneClient<MembersResult>(MEMBERS_QUERY, {
    where: { AND: [searchFilter, statusFilter] },
    orderBy: current ? [{ renewsAt: "asc" }, { createdAt: "desc" }] : [{ createdAt: "desc" }],
    search: searchFilter,
    failedWhere: { AND: [searchFilter, { status: { equals: "past_due" } }] },
    // take: 0 rather than @include(if:) — this server rejects variable-driven directives.
    failedTake: current && page === 1 ? 50 : 0,
    take: SUBSCRIPTION_PAGE_SIZE,
    skip: (page - 1) * SUBSCRIPTION_PAGE_SIZE,
  }, { cache: "no-store" });
  const data = response.success ? response.data : null;
  const pages = data ? Math.max(1, Math.ceil(data.filtered / SUBSCRIPTION_PAGE_SIZE)) : 1;
  const { timezone, currencyCode } = program;

  return (
    <>
      <div className="space-y-4">
        <nav aria-label="Status" className="min-w-0 max-w-full">
          <PillTrack label="Status">
            {TABS.map((tab) => (
              <PillLink key={tab.value} href={subscriptionListHref({ search, status: tab.value })} active={tab.value === status} count={data ? (tab.value === "current" ? data.active + data.past_due : data[tab.value]) : undefined}>{tab.label}</PillLink>
            ))}
          </PillTrack>
        </nav>
        <form method="get" role="search" className="flex max-w-xl items-center gap-2">
          {status !== "current" ? <input type="hidden" name="status" value={status} /> : null}
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <label htmlFor="subscription-search" className="sr-only">Search members</label>
            <Input id="subscription-search" type="search" name="search" defaultValue={search} placeholder="Name, email, member code or plan" className="h-9 rounded-[6px] pl-9" />
          </div>
          <Button type="submit" variant="outline" className="h-9 rounded-[6px]">Search</Button>
          {search ? <Button asChild variant="ghost" className="h-9 rounded-[6px]"><Link href={subscriptionListHref({ status })}>Clear</Link></Button> : null}
        </form>
      </div>

      {!data ? (
        <Alert variant="destructive" role="alert" className="rounded-[6px]">
          <AlertTitle>Members didn&apos;t load</AlertTitle>
          <AlertDescription>
            <p>Nothing was changed. Billing is not affected.</p>
            <div className="mt-2"><Button asChild size="sm" variant="outline" className="rounded-[6px]"><Link href={subscriptionListHref({ search, status, page })}>Try again</Link></Button></div>
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {current && data.failed?.length ? (
            <PlatformSection id="subscriptions-failed" title="Payment failed, benefit on hold" meta={data.past_due}>
              <MemberTable label="Members whose payment failed" subscriptions={data.failed} timezone={timezone} currencyCode={currencyCode} />
              {data.past_due > data.failed.length ? <Link href={subscriptionListHref({ search, status: "past_due" })} className="text-sm font-medium underline underline-offset-4">All {data.past_due}</Link> : null}
            </PlatformSection>
          ) : null}
          <PlatformSection id="subscriptions-list" title={current ? "Active members, by next renewal" : TABS.find((tab) => tab.value === status)?.label ?? "Members"}>
            {data.subscriptions.length ? (
              <MemberTable label={current ? "Active members" : "Members"} subscriptions={data.subscriptions} timezone={timezone} currencyCode={currencyCode} />
            ) : (
              <PlatformEmpty>
                {search ? `No member matches "${search}".` : !current ? "Nobody in this view." : program.enabled ? "No members yet. Customers join from the Membership page on your storefront." : "No members."}
              </PlatformEmpty>
            )}
          </PlatformSection>
        </>
      )}

      {data && pages > 1 ? (
        <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          <span className="tabular-nums">Page {page} of {pages}</span>
          <div className="flex gap-2">
            {page > 1 ? <Button asChild size="sm" variant="outline" className="rounded-[6px]"><Link href={subscriptionListHref({ search, status, page: page - 1 })}>Previous</Link></Button> : null}
            {page < pages ? <Button asChild size="sm" variant="outline" className="rounded-[6px]"><Link href={subscriptionListHref({ search, status, page: page + 1 })}>Next</Link></Button> : null}
          </div>
        </nav>
      ) : null}
    </>
  );
}

function planLines(plan: PlanRecord, currencyCode: string) {
  const terms = readSubscriptionTerms({ ...plan, planId: plan.id, planName: plan.name, currencyCode, eligibleItemIds: plan.eligibleItems.map((item) => item.id) });
  return terms ? describeSubscriptionTerms(terms, plan.eligibleItems.map((item) => item.name)).slice(0, -1) : null;
}

async function PlansView({ program, canManage }: { program: ProgramState; canManage: boolean }) {
  const [response, menu] = await Promise.all([
    keystoneClient<{ subscriptionPlans: PlanRecord[] }>(PLANS_QUERY, {}, { cache: "no-store" }),
    keystoneClient<{ menuItems: Array<{ id: string; name: string; category: { name: string | null } | null }> }>(MENU_ITEMS_QUERY, {}, { cache: "no-store" }),
  ]);
  const plans = response.success ? response.data.subscriptionPlans : null;
  const menuItems: MenuItemOption[] = menu.success ? menu.data.menuItems.map((item) => ({ id: item.id, name: item.name, category: item.category?.name || null })) : [];
  if (!plans) {
    return (
      <Alert variant="destructive" role="alert" className="rounded-[6px]">
        <AlertTitle>Plans didn&apos;t load</AlertTitle>
        <AlertDescription><Button asChild size="sm" variant="outline" className="mt-2 rounded-[6px]"><Link href={subscriptionListHref({ view: "plans" })}>Try again</Link></Button></AlertDescription>
      </Alert>
    );
  }
  return (
    <PlatformSection id="subscription-plans" title="Plans" meta={plans.length} actions={canManage ? <PlanSheet plan={null} menuItems={menuItems} currencyCode={program.currencyCode} /> : null}>
      {plans.length ? (
        <ul className="grid gap-3 lg:grid-cols-2">
          {plans.map((plan) => {
            const lines = planLines(plan, program.currencyCode);
            return (
              <li key={plan.id} className="flex flex-col gap-3 rounded-[6px] border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-semibold tracking-tight [overflow-wrap:anywhere]">{plan.name}</h3>
                    <p className="text-sm tabular-nums text-muted-foreground">{formatMoney(plan.priceCents, program.currencyCode)} / {PER_INTERVAL[plan.billingInterval] || plan.billingInterval}</p>
                  </div>
                  <span className="inline-flex items-center gap-2 text-sm"><StatusDot tone={PLAN_STATUS_TONES[plan.status] || "zinc"} />{PLAN_STATUS_LABELS[plan.status] || plan.status}</span>
                </div>
                {plan.description ? <p className="text-sm text-muted-foreground">{plan.description}</p> : null}
                {lines ? <ul className="list-disc space-y-1 pl-5 text-sm">{lines.map((line) => <li key={line}>{line}</li>)}</ul> : <p className="text-sm text-destructive">This plan is incomplete and can&apos;t be sold. Edit it to finish.</p>}
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-sm">
                  <span className="tabular-nums text-muted-foreground">{plan.members} {plan.members === 1 ? "member" : "members"}</span>
                  {canManage ? <PlanSheet plan={plan} menuItems={menuItems} currencyCode={program.currencyCode} members={plan.members} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <PlatformEmpty>No plans yet. A plan is a weekly or monthly price and what it takes off drinks, for example $15 a month for one included drink a day.</PlatformEmpty>
      )}
    </PlatformSection>
  );
}

export async function SubscriptionListPage({ view, search, status, page }: { view: SubscriptionView; search: string; status: SubscriptionFilter; page: number }) {
  // The webhook check looks for this site's own endpoint in Stripe, so it needs to know where the site is.
  const siteOrigin = view === "plans" ? await getBaseUrl() : "";
  const [programResponse, role] = await Promise.all([
    keystoneClient<{ getCafeSubscriptionProgram: ProgramState; authenticatedItem: { role?: { canManageSettings?: boolean | null } | null } | null }>(PROGRAM_QUERY, { checkWebhook: view === "plans", siteOrigin: siteOrigin || null }, { cache: "no-store" }),
    loadRoleFlags(),
  ]);
  const program = programResponse.success ? programResponse.data.getCafeSubscriptionProgram : null;
  const canChangeProgram = Boolean(programResponse.success && programResponse.data.authenticatedItem?.role?.canManageSettings);
  const members = program ? program.liveMembers + program.pastDueMembers : 0;

  return (
    <PageContainer
      title="Subscriptions"
      header={<PlatformHeader title="Subscriptions" meta={program ? (
        <span className="tabular-nums">
          {program.enabled ? "On" : "Off"} · {members} {members === 1 ? "member" : "members"}
          {program.pastDueMembers ? <> · <span className="font-medium text-amber-700 dark:text-amber-400">{program.pastDueMembers} payment failed</span></> : null}
        </span>
      ) : null} />}
      breadcrumbs={[{ type: "link", label: "Dashboard", href: "/dashboard" }, { type: "page", label: "Platform" }, { type: "page", label: "Subscriptions" }]}
    >
      <div className="space-y-6 px-4 pb-24 md:px-6">
        {!program ? (
          <Alert variant="destructive" role="alert" className="rounded-[6px]">
            <AlertTitle>Subscriptions didn&apos;t load</AlertTitle>
            <AlertDescription>
              <p>Nothing was changed. Billing is not affected.</p>
              <div className="mt-2"><Button asChild size="sm" variant="outline" className="rounded-[6px]"><Link href={subscriptionListHref({ view, search, status, page })}>Try again</Link></Button></div>
            </AlertDescription>
          </Alert>
        ) : (
          <>
            <ProgramPanel program={program} canChange={canChangeProgram} />
            <nav aria-label="Subscriptions views" className="min-w-0 max-w-full">
              <PillTrack label="View">
                <PillLink size="md" href={subscriptionListHref({ view: "members" })} active={view === "members"} count={members}>Members</PillLink>
                <PillLink size="md" href={subscriptionListHref({ view: "plans" })} active={view === "plans"} count={program.planCount}>Plans</PillLink>
              </PillTrack>
            </nav>
            {view === "plans"
              ? <PlansView program={program} canManage={Boolean(role.canManageLoyalty)} />
              : <MembersView search={search} status={status} page={page} program={program} />}
          </>
        )}
      </div>
    </PageContainer>
  );
}
