"use server";

import { revalidatePath } from "next/cache";

import { getBaseUrl } from "@/features/dashboard/lib/getBaseUrl";
import { cafeRequest } from "./cafeRequest";

export type MembershipPlan = { id: string; name: string; description: string; priceCents: number; billingInterval: string; benefits: string[]; billing: string[] };
export type MembershipOffer = { enabled: boolean; currencyCode: string; plans: MembershipPlan[] };
export type MembershipCharge = { id: string; status: string; amountCents: number; refundedAmountCents: number; paidAt?: string | null; periodStart?: string | null; periodEnd?: string | null };
export type Membership = {
  id: string; subscriptionNumber: string; status: string; planName: string; priceCents: number; billingInterval: string; currencyCode: string; timezone: string;
  memberCode?: string | null; entitled: boolean; startedAt?: string | null; currentPeriodEnd?: string | null; renewsAt?: string | null; cancelAtPeriodEnd: boolean; cancelledAt?: string | null;
  benefits: string[]; billing: string[]; usedToday: number; remainingToday?: number | null; usedThisPeriod: number; remainingThisPeriod?: number | null; waitMinutes: number;
  payNowUrl?: string | null; charges: MembershipCharge[];
};

const MEMBERSHIP_FIELDS = `
  id subscriptionNumber status planName priceCents billingInterval currencyCode timezone memberCode entitled startedAt currentPeriodEnd renewsAt cancelAtPeriodEnd cancelledAt
  benefits billing usedToday remainingToday usedThisPeriod remainingThisPeriod waitMinutes payNowUrl
  charges { id status amountCents refundedAmountCents paidAt periodStart periodEnd }
`;
const OFF: MembershipOffer = { enabled: false, currencyCode: "USD", plans: [] };

/** What the cafe sells. `enabled: false` (and no plans) when memberships are off: callers then show nothing. */
export async function getMembershipOffer(): Promise<MembershipOffer> {
  const response = await cafeRequest<{ getCafeMembershipPlans: MembershipOffer }>(`query { getCafeMembershipPlans { enabled currencyCode plans { id name description priceCents billingInterval benefits billing } } }`, {});
  return response.success ? response.data.getCafeMembershipPlans : OFF;
}

/** The signed-in customer's own membership; null when they have none or nobody is signed in. */
export async function getMembership(): Promise<{ ok: boolean; membership: Membership | null }> {
  const response = await cafeRequest<{ getCafeMembership: Membership | null }>(`query { getCafeMembership { ${MEMBERSHIP_FIELDS} } }`, {});
  return response.success ? { ok: true, membership: response.data.getCafeMembership } : { ok: false, membership: null };
}

/** After returning from Stripe: reads the checkout back now rather than waiting for the webhook. */
export async function confirmMembership(): Promise<{ ok: boolean; membership: Membership | null }> {
  const response = await cafeRequest<{ confirmCafeSubscription: Membership | null }>(`mutation { confirmCafeSubscription { ${MEMBERSHIP_FIELDS} } }`, {});
  return response.success ? { ok: true, membership: response.data.confirmCafeSubscription } : { ok: false, membership: null };
}

/** Opens Stripe's hosted page for a plan and returns where to send the customer. */
export async function startMembershipCheckout(input: { planId: string; expectedPriceCents: number; idempotencyKey: string }) {
  const failed = "Membership checkout couldn't start. Try again.";
  const base = await getBaseUrl();
  if (!base) return { checkoutUrl: null, error: failed };
  const response = await cafeRequest<{ startCafeSubscriptionCheckout: { checkoutUrl?: string | null } }>(`
    mutation StartMembership($planId: ID!, $expectedPriceCents: Int!, $returnUrl: String!, $idempotencyKey: String!) {
      startCafeSubscriptionCheckout(planId: $planId, expectedPriceCents: $expectedPriceCents, returnUrl: $returnUrl, idempotencyKey: $idempotencyKey) { checkoutUrl }
    }
  `, { planId: input.planId, expectedPriceCents: input.expectedPriceCents, returnUrl: new URL("/account", base).toString(), idempotencyKey: input.idempotencyKey });
  if (!response.success) return { checkoutUrl: null, error: response.customerMessage || failed };
  const url = response.data.startCafeSubscriptionCheckout.checkoutUrl;
  const checkoutUrl = url && /^https:\/\/checkout\.stripe\.com\//.test(url) ? url : null;
  return { checkoutUrl, error: checkoutUrl ? null : failed };
}

/** Cancel (ends when the paid period ends) or take the cancellation back. */
export async function changeMembershipRenewal(input: { resume: boolean; idempotencyKey: string }) {
  const response = await cafeRequest<{ cancelCafeSubscription: { id: string } | null }>(`
    mutation ChangeMembership($resume: Boolean, $idempotencyKey: String!) { cancelCafeSubscription(resume: $resume, idempotencyKey: $idempotencyKey) { id } }
  `, { resume: input.resume, idempotencyKey: input.idempotencyKey });
  revalidatePath("/account");
  return response.success ? { ok: true as const, error: null } : { ok: false as const, error: response.customerMessage || "That change didn't go through. Try again." };
}
