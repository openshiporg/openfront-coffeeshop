import { list } from "@keystone-6/core";
import { denyAll } from "@keystone-6/core/access";
import { integer, relationship, select, text, timestamp } from "@keystone-6/core/fields";

import { permissions } from "../access";
import { requiredStoreRelationship } from "./requiredRelationship";
import { trackingFields } from "./trackingFields";

/**
 * One drink a member got on their plan, on one order. The order command writes these under the
 * subscription lock; daily and billing-period limits are counts of these rows. Cancelling or fully
 * refunding the order marks them reversed, which gives the drink back.
 */
export const SubscriptionRedemption = list({
  access: { operation: { query: permissions.canReadLoyalty, create: denyAll, update: denyAll, delete: denyAll } },
  ui: { hideCreate: true, hideDelete: true, itemView: { defaultFieldMode: "read" }, listView: { initialColumns: ["subscription", "itemName", "discountCents", "status", "redeemedAt"] } },
  fields: {
    store: requiredStoreRelationship("StoreSetting.subscriptionRedemptions"),
    subscription: relationship({ ref: "Subscription.redemptions" }),
    order: relationship({ ref: "CafeOrder.subscriptionRedemptions" }),
    menuItem: relationship({ ref: "MenuItem" }),
    itemName: text(),
    unitPriceCents: integer({ validation: { isRequired: true, min: 0 } }),
    discountCents: integer({ validation: { isRequired: true, min: 0 } }),
    status: select({ type: "string", options: [{ label: "Redeemed", value: "redeemed" }, { label: "Given back", value: "reversed" }], defaultValue: "redeemed" }),
    channel: select({ type: "string", options: [{ label: "Online", value: "online" }, { label: "Counter", value: "pos" }], defaultValue: "online" }),
    storeDay: text({ isIndexed: true, ui: { description: "Store calendar day (YYYY-MM-DD) the daily limit counts against" } }),
    periodStart: timestamp({ ui: { description: "Start of the paid billing period the period limit counts against" } }),
    redeemedAt: timestamp({ validation: { isRequired: true }, defaultValue: { kind: "now" } }),
    reversedAt: timestamp(),
    reverseReason: text(),
    recordedBy: relationship({ ref: "User" }),
    ...trackingFields,
  },
});
