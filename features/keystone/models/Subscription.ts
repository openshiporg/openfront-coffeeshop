import { list } from '@keystone-6/core';
import { denyAll } from '@keystone-6/core/access';
import { checkbox, integer, json, relationship, select, text, timestamp } from '@keystone-6/core/fields';

import { permissions } from '../access';
import { requiredStoreRelationship } from './requiredRelationship';
import { trackingFields } from './trackingFields';

/**
 * A customer's membership. It is created by the customer's own checkout (startCafeSubscriptionCheckout) and
 * every billing fact on it is read back from Stripe by reconcileCafeSubscription; nothing here is typed in.
 * Benefits apply only inside currentPeriodStart..currentPeriodEnd, which a paid invoice sets
 * (subscriptionPolicy.subscriptionEntitlement). Rows without a Stripe subscription are earlier hand-kept
 * records: they grant nothing and can only be cancelled (updateSubscriptionStatus).
 */
const readOnly = { create: () => false, update: () => false };
const readOnlyUi = { createView: { fieldMode: 'hidden' as const }, itemView: { fieldMode: 'read' as const } };
const field = { access: readOnly, ui: readOnlyUi };

export const Subscription = list({
  access: { operation: { query: permissions.canReadLoyalty, create: denyAll, update: denyAll, delete: denyAll } },
  ui: { hideCreate: true, hideDelete: true, itemView: { defaultFieldMode: 'read' }, listView: { initialColumns: ['subscriptionNumber', 'customerName', 'status', 'planName', 'currentPeriodEnd'] } },
  fields: {
    subscriptionNumber: text({ isIndexed: 'unique', validation: { isRequired: true }, ...field }),
    store: requiredStoreRelationship('StoreSetting.subscriptions', readOnly),
    plan: relationship({ ref: 'SubscriptionPlan.subscriptions', ...field }),
    customer: relationship({ ref: 'User.subscriptions', ...field }),
    // Name and email as they were when the member joined, so staff who cannot read user records still see who this is.
    customerName: text({ ...field }),
    customerEmail: text({ isIndexed: true, ...field }),
    loyaltyAccount: relationship({ ref: 'LoyaltyAccount', ...field }),
    status: select({
      type: 'string',
      ...field,
      options: [
        { label: 'Checkout started', value: 'incomplete' },
        { label: 'Active', value: 'active' },
        { label: 'Payment failed', value: 'past_due' },
        { label: 'Cancelled', value: 'cancelled' },
        { label: 'Checkout not finished', value: 'expired' },
        // Earlier hand-kept records only.
        { label: 'Trialing', value: 'trialing' },
        { label: 'Paused', value: 'paused' },
      ],
      defaultValue: 'incomplete',
    }),
    memberCode: text({ isIndexed: 'unique', db: { isNullable: true }, ...field }),
    // The price and interval the member accepted; Stripe charges exactly this until they cancel.
    planName: text({ validation: { isRequired: true }, ...field }),
    billingInterval: select({ type: 'string', ...field, options: [{ label: 'Weekly', value: 'weekly' }, { label: 'Monthly', value: 'monthly' }], defaultValue: 'monthly' }),
    priceCents: integer({ defaultValue: 0, validation: { min: 0 }, ...field }),
    acceptedTerms: json({ ...field }),
    // Terms in force for the paid period below; refreshed from the plan each time a new period is paid.
    termsSnapshot: json({ ...field }),
    startsAt: timestamp({ ...field }),
    currentPeriodStart: timestamp({ ...field }),
    currentPeriodEnd: timestamp({ ...field }),
    cancelAtPeriodEnd: checkbox({ defaultValue: false, ...field }),
    renewsAt: timestamp({ ...field }),
    cancelledAt: timestamp({ ...field }),
    stripeCustomerId: text({ isIndexed: true, access: { ...readOnly, read: permissions.canManagePayments }, ui: readOnlyUi }),
    stripeSubscriptionId: text({ isIndexed: 'unique', db: { isNullable: true }, access: { ...readOnly, read: permissions.canManagePayments }, ui: readOnlyUi }),
    checkoutSessionId: text({ isIndexed: true, access: { ...readOnly, read: permissions.canManagePayments }, ui: readOnlyUi }),
    checkoutKey: text({ isIndexed: 'unique', db: { isNullable: true }, access: { ...readOnly, read: () => false }, ui: { createView: { fieldMode: 'hidden' }, itemView: { fieldMode: 'hidden' }, listView: { fieldMode: 'hidden' } } }),
    // Stripe's hosted invoice page while a renewal is unpaid; empty otherwise.
    paymentProblemUrl: text({ access: { ...readOnly, read: permissions.canManagePayments }, ui: readOnlyUi }),
    lastReconciledAt: timestamp({ ...field }),
    charges: relationship({ ref: 'SubscriptionCharge.subscription', many: true, ...field }),
    redemptions: relationship({ ref: 'SubscriptionRedemption.subscription', many: true, ...field }),
    metadata: json({ ...field }),
    ...trackingFields,
  },
});
