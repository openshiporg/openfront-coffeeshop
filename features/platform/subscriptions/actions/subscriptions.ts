'use server';

import { revalidatePath } from "next/cache";

import { staffCafeRequest as cafeRequest } from "@/features/storefront/lib/data/cafeRequest";
import type { PlanInput, SubscriptionActionResult } from "../lib/subscriptions";

const BASE = "/dashboard/platform/subscriptions";
const key = (value: string) => (/^[A-Za-z0-9._:-]{16,128}$/.test(value) ? value : "");

function refresh(id?: string) {
  revalidatePath(BASE);
  if (id) revalidatePath(`${BASE}/${id}`);
  // The storefront's Membership link and page follow the program state.
  revalidatePath("/", "layout");
}

/** Turns memberships on or off for customers. The server refuses "on" until card billing works and a plan is on sale. */
export async function setSubscriptionsEnabledAction(enabled: boolean): Promise<SubscriptionActionResult> {
  const response = await cafeRequest<{ setCafeSubscriptionsEnabled: { enabled: boolean } }>(`
    mutation PlatformSetSubscriptions($enabled: Boolean!) { setCafeSubscriptionsEnabled(enabled: $enabled) { enabled } }
  `, { enabled });
  if (!response.success) return { success: false, error: response.error };
  refresh();
  return { success: true };
}

export async function saveSubscriptionPlanAction(input: PlanInput): Promise<SubscriptionActionResult> {
  const response = await cafeRequest<{ saveCafeSubscriptionPlan: { id: string } }>(`
    mutation PlatformSavePlan(
      $planId: ID, $name: String!, $description: String, $status: String!, $priceCents: Int!, $billingInterval: String!, $percentOff: Int!,
      $itemScope: String!, $eligibleItemIds: [ID!], $extrasPolicy: String!, $dailyLimit: Int, $cycleLimit: Int, $minMinutesBetween: Int
    ) {
      saveCafeSubscriptionPlan(
        planId: $planId, name: $name, description: $description, status: $status, priceCents: $priceCents, billingInterval: $billingInterval, percentOff: $percentOff,
        itemScope: $itemScope, eligibleItemIds: $eligibleItemIds, extrasPolicy: $extrasPolicy, dailyLimit: $dailyLimit, cycleLimit: $cycleLimit, minMinutesBetween: $minMinutesBetween
      ) { id }
    }
  `, { ...input, planId: input.planId || null });
  if (!response.success) return { success: false, error: response.error };
  refresh();
  return { success: true, id: response.data.saveCafeSubscriptionPlan.id };
}

/** sync, cancel_renewal, resume_renewal, end_now or end_now_refund. The command changes Stripe first, then stores what Stripe says. */
export async function manageSubscriptionAction(subscriptionId: string, action: string, idempotencyKey: string): Promise<SubscriptionActionResult> {
  if (!key(idempotencyKey)) return { success: false, error: "That action couldn't be sent. Reload and try again." };
  const response = await cafeRequest<{ manageCafeSubscription: { id: string } | null }>(`
    mutation PlatformManageSubscription($subscriptionId: ID!, $action: String!, $idempotencyKey: String!) {
      manageCafeSubscription(subscriptionId: $subscriptionId, action: $action, idempotencyKey: $idempotencyKey) { id status }
    }
  `, { subscriptionId, action, idempotencyKey });
  // Even a refusal may have changed something (ended, refund failed), so the page is always re-read.
  refresh(subscriptionId);
  return response.success ? { success: true } : { success: false, error: response.error };
}

/** Earlier hand-kept records (no billing) can only be cancelled. */
export async function cancelSubscriptionRecordAction(subscriptionId: string): Promise<SubscriptionActionResult> {
  const response = await cafeRequest(`
    mutation PlatformCancelSubscriptionRecord($subscriptionId: ID!) { updateSubscriptionStatus(subscriptionId: $subscriptionId, status: "cancelled") { id status } }
  `, { subscriptionId });
  if (!response.success) return { success: false, error: response.error };
  refresh(subscriptionId);
  return { success: true };
}
