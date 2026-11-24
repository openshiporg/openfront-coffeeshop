import { list } from "@keystone-6/core";
import { denyAll } from "@keystone-6/core/access";
import { integer, relationship, select, text } from "@keystone-6/core/fields";

import { permissions } from "../access";
import { requiredStoreRelationship } from "./requiredRelationship";
import { trackingFields } from "./trackingFields";

/**
 * A membership plan the cafe sells: a recurring price and what it takes off eligible drinks, with limits.
 * Written only by saveCafeSubscriptionPlan, which validates the whole plan (subscriptionPolicy.subscriptionPlanErrors).
 * A member's terms are copied onto their Subscription when a period is paid, so editing a plan never
 * changes a period someone already paid for. Design: docs/subscriptions-design.md.
 */
export const SubscriptionPlan = list({
  access: { operation: { query: permissions.canReadLoyalty, create: denyAll, update: denyAll, delete: denyAll } },
  ui: { hideCreate: true, hideDelete: true, itemView: { defaultFieldMode: "read" }, listView: { initialColumns: ["name", "status", "priceCents", "billingInterval", "percentOff"] } },
  fields: {
    store: requiredStoreRelationship("StoreSetting.subscriptionPlans"),
    name: text({ validation: { isRequired: true } }),
    description: text({ ui: { displayMode: "textarea", description: "One or two lines shown to customers under the plan name" } }),
    status: select({
      type: "string",
      options: [{ label: "Draft", value: "draft" }, { label: "On sale", value: "active" }, { label: "Closed to new members", value: "archived" }],
      defaultValue: "draft",
    }),
    sortOrder: integer({ defaultValue: 0 }),
    priceCents: integer({ validation: { isRequired: true, min: 0 }, ui: { description: "Charged every billing period, in cents" } }),
    billingInterval: select({ type: "string", options: [{ label: "Weekly", value: "weekly" }, { label: "Monthly", value: "monthly" }], defaultValue: "monthly" }),
    percentOff: integer({ defaultValue: 100, validation: { min: 1, max: 100 }, ui: { description: "100 means the drink is included" } }),
    itemScope: select({ type: "string", options: [{ label: "All drinks", value: "all_drinks" }, { label: "Chosen items", value: "selected_items" }], defaultValue: "all_drinks" }),
    eligibleItems: relationship({ ref: "MenuItem", many: true }),
    extrasPolicy: select({ type: "string", options: [{ label: "Covered like the drink", value: "included" }, { label: "Charged at menu price", value: "charged" }], defaultValue: "charged" }),
    dailyLimit: integer({ validation: { min: 1 } }),
    cycleLimit: integer({ validation: { min: 1 } }),
    minMinutesBetween: integer({ defaultValue: 0, validation: { min: 0 } }),
    subscriptions: relationship({ ref: "Subscription.plan", many: true }),
    ...trackingFields,
  },
});
