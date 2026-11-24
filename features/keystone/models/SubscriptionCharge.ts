import { list } from "@keystone-6/core";
import { denyAll } from "@keystone-6/core/access";
import { integer, relationship, select, text, timestamp } from "@keystone-6/core/fields";

import { permissions } from "../access";
import { requiredStoreRelationship } from "./requiredRelationship";
import { trackingFields } from "./trackingFields";

/** One Stripe invoice for a membership, as read back from Stripe. Written only by the billing reconcile and the refund command. */
export const SubscriptionCharge = list({
  access: { operation: { query: permissions.canReadLoyalty, create: denyAll, update: denyAll, delete: denyAll } },
  ui: { hideCreate: true, hideDelete: true, itemView: { defaultFieldMode: "read" }, listView: { initialColumns: ["subscription", "status", "amountCents", "periodStart", "periodEnd"] } },
  fields: {
    store: requiredStoreRelationship("StoreSetting.subscriptionCharges"),
    subscription: relationship({ ref: "Subscription.charges" }),
    stripeInvoiceId: text({ isIndexed: "unique", validation: { isRequired: true } }),
    stripePaymentIntentId: text({ isIndexed: true, access: { read: permissions.canManagePayments } }),
    status: select({
      type: "string",
      options: [{ label: "Paid", value: "paid" }, { label: "Payment failed", value: "failed" }, { label: "Awaiting payment", value: "open" }, { label: "Voided", value: "void" }, { label: "Refunded", value: "refunded" }],
      defaultValue: "open",
    }),
    amountCents: integer({ validation: { isRequired: true, min: 0 } }),
    currencyCode: text({ defaultValue: "USD" }),
    billingReason: text(),
    periodStart: timestamp(),
    periodEnd: timestamp(),
    paidAt: timestamp(),
    refundedAmountCents: integer({ defaultValue: 0, validation: { min: 0 } }),
    refundedAt: timestamp(),
    refundReference: text(),
    hostedInvoiceUrl: text({ access: { read: permissions.canManagePayments } }),
    ...trackingFields,
  },
});
