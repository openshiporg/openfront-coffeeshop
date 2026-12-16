import { mergeSchemas } from "@graphql-tools/schema";
import { registerCoffeeCustomer, getCoffeeCustomerOrders, updateCoffeeCustomerProfile } from "./coffeeCustomerAccount";
import { coffeeBoundaryTypeDefs } from "./coffeeBoundarySchema";
import {
  getCoffeeKdsBoard,
  getCoffeeMenuInventoryOptions,
  getCoffeeMenuManager,
  getCoffeeOperations,
  getCoffeeOrderQueue,
  getCoffeePosRegister,
  getCoffeeReports,
  quoteCafeOrder,
} from "./coffeeBoundaryQueries";
import type { GraphQLSchema } from 'graphql';
import redirectToInit from "./redirectToInit";
import createCafePickupOrder from "./createCafePickupOrder";
import updateCafeOrderStatus from "./updateCafeOrderStatus";
import updateCafeOrderItemStatus from "./updateCafeOrderItemStatus";
import { getCoffeeKdsRecoveryScope } from "./coffeeKdsAuthority";
import getCafeOrder from "./getCafeOrder";
import getCafeLoyaltyAccount from "./getCafeLoyaltyAccount";
import applyCafeLoyalty from "./applyCafeLoyalty";
import linkCoffeeCustomerLoyalty from "./linkCoffeeCustomerLoyalty";
import initiateCafePaymentSession from "./initiateCafePaymentSession";
import getCoffeeStore from "./getCoffeeStore";
import getCoffeeMenu from "./getCoffeeMenu";
import updateCateringOrderStatus from "./updateCateringOrderStatus";
import { adjustCoffeeLoyaltyAccount, cancelCoffeePurchaseOrder, getCoffeeCustomerCatering, requestCafeCatering } from "./coffeeCoverageCommands";
import updateSubscriptionStatus from "./updateSubscriptionStatus";
import {
  cancelCafeSubscription,
  confirmCafeSubscription,
  getCafeMembership,
  getCafeMembershipPlans,
  getCafeSubscriptionProgram,
  lookupCafeSubscribers,
  manageCafeSubscription,
  saveCafeSubscriptionPlan,
  setCafeSubscriptionsEnabled,
  startCafeSubscriptionCheckout,
} from "./cafeSubscriptions";
import updatePosOrderStatus from "./updatePosOrderStatus";
import refundCafePayment from "./refundCafePayment";
import recordCafePayment from "./recordCafePayment";
import acceptCafePickupOrder from "./acceptCafePickupOrder";
import handleCafePaymentWebhook from "./handleCafePaymentWebhook";
import runCoffeeOnboarding from "./runCoffeeOnboarding";
import { confirmCafeGiftCardOrder, getCafeGiftCardOptions, getCafeGiftCards, lookupCafeGiftCard, refundCafeGiftCard, startCafeGiftCardCheckout } from "./giftCards";
import {
  closeRegisterShift,
  openRegisterShift,
  recordRegisterCashMovement,
} from "./registerShiftOperations";
import { scheduleCoffeeStaffShift, updateCoffeeStaffShiftStatus } from "./staffShiftOperations";
import { createCoffeeMenuCategory, createCoffeeMenuItem, createCoffeeMenuModifier, updateCoffeeMenuItem, updateCoffeeMenuModifier, updateCoffeeModifierStock } from "./manageCoffeeMenu";
import {
  completeCoffeePrepBatch,
  createCoffeePurchaseOrder,
  receiveCoffeePurchaseOrder,
  recordCoffeeStockCount,
  recordCoffeeWaste,
} from "./coffeeInventoryOperations";

const graphql = String.raw;

export function extendGraphqlSchema(baseSchema: GraphQLSchema) {
  return mergeSchemas({
    schemas: [baseSchema],
    typeDefs: [graphql`
      type Query {
        redirectToInit: Boolean
        getCafeGiftCardOptions: CafeGiftCardOptions!
        confirmCafeGiftCardOrder(giftCardId: ID!, token: String!): CafeGiftCardOrder!
        getCafeGiftCards(search: String): CafeGiftCardList!
        lookupCafeGiftCard(code: String!): CafeGiftCardView!
        getCafeMembershipPlans: CafeMembershipOffer!
        getCafeMembership: CafeMembership
        getCafeSubscriptionProgram(checkWebhook: Boolean, siteOrigin: String): CafeSubscriptionProgram!
        lookupCafeSubscribers(search: String!): [CafeSubscriberMatch!]!
        getCafeOrder(orderId: ID!, secretKey: String): CafeOrderProjection
        getCafeLoyaltyAccount(email: String!, orderId: ID, secretKey: String): CafeLoyaltyProjection
        getCoffeeKdsRecoveryScope: CoffeeKdsRecoveryScope
        getCoffeeCustomerOrders(after: ID): CoffeeCustomerOrderPage!
        getCoffeeCustomerCatering: [CafeCateringReceipt!]!
        getCoffeeStore: CoffeeStorefrontSettings
        getCoffeeMenu(menuItemId: ID, search: String, categoryId: ID, after: String): CoffeeMenuProjection!
      }

      type Mutation {
        registerCoffeeCustomer(name: String!, email: String!, password: String!): Boolean!
        updateCoffeeCustomerProfile(name: String!, phone: String): Boolean!
        linkCoffeeCustomerLoyalty: Boolean!
        createCafePickupOrder(
          customerName: String!
          customerEmail: String
          customerPhone: String
          pickupName: String
          requestedPickupMinutes: Int
          requestedPickupAt: String
          specialInstructions: String
          paymentMethod: String
          orderSource: String
          fulfillmentType: String
          idempotencyKey: String
          receiptKey: String
          registerShiftId: ID
          tipCents: Int
          quoteFingerprint: String
          externalCardReference: String
          externalCardApproved: Boolean
          cashTenderedCents: Int
          redeemDrinkCredit: Boolean
          useSubscription: Boolean
          subscriptionId: ID
          items: [CafePickupOrderItemInput!]!
        ): CafeOrderReceipt!

        updateCafeOrderStatus(
          orderId: ID!
          status: String!
        ): CoffeeOrderStatusReceipt

        updateCafeOrderItemStatus(
          orderItemId: ID!
          status: String!
          expectedStatus: String!
          idempotencyKey: String!
        ): CoffeeKdsCommandReceipt!

        updateCateringOrderStatus(
          cateringOrderId: ID!
          status: String!
        ): CateringOrder

        requestCafeCatering(
          customerName: String!
          customerEmail: String!
          customerPhone: String
          eventAt: String!
          guestCount: Int!
          deliveryAddress: String
          notes: String
          idempotencyKey: String!
        ): CafeCateringReceipt!

        adjustCoffeeLoyaltyAccount(
          accountId: ID!
          pointsDelta: Int
          drinkCreditsDelta: Int
          status: String
          tier: String
          note: String!
          idempotencyKey: String!
        ): LoyaltyAccount

        cancelCoffeePurchaseOrder(
          purchaseOrderId: ID!
          reason: String
        ): PurchaseOrder!

        updateSubscriptionStatus(
          subscriptionId: ID!
          status: String!
        ): Subscription

        startCafeSubscriptionCheckout(
          planId: ID!
          expectedPriceCents: Int!
          returnUrl: String!
          idempotencyKey: String!
        ): CafeSubscriptionCheckout!

        confirmCafeSubscription: CafeMembership

        cancelCafeSubscription(resume: Boolean, idempotencyKey: String!): CafeMembership

        setCafeSubscriptionsEnabled(enabled: Boolean!): CafeSubscriptionProgram!

        saveCafeSubscriptionPlan(
          planId: ID
          name: String!
          description: String
          status: String!
          priceCents: Int!
          billingInterval: String!
          percentOff: Int!
          itemScope: String!
          eligibleItemIds: [ID!]
          extrasPolicy: String!
          dailyLimit: Int
          cycleLimit: Int
          minMinutesBetween: Int
          sortOrder: Int
        ): SubscriptionPlan!

        manageCafeSubscription(subscriptionId: ID!, action: String!, idempotencyKey: String!): Subscription

        updatePosOrderStatus(
          posOrderId: ID!
          status: String!
        ): PosOrder

        applyCafeLoyalty(
          orderId: ID!
          secretKey: String
          customerEmail: String!
          customerName: String
          customerPhone: String
          redeemDrinkCredit: Boolean
        ): CafeLoyaltyProjection

        initiateCafePaymentSession(
          orderId: ID!
          secretKey: String
          paymentProvider: String!
          idempotencyKey: String
          returnUrl: String
        ): CafePaymentSessionResult

        refundCafePayment(
          paymentId: ID!
          amount: Int
          reason: String
          externalRefundReference: String
          idempotencyKey: String!
        ): CoffeePaymentReceipt

        acceptCafePickupOrder(
          orderId: ID!
          idempotencyKey: String!
        ): CafeOrder

        recordCafePayment(
          orderId: ID!
          method: String!
          idempotencyKey: String!
          externalCardReference: String
          externalCardApproved: Boolean
          giftCardCode: String
        ): CoffeePaymentReceipt

        startCafeGiftCardCheckout(
          amount: Int!
          purchaserName: String!
          purchaserEmail: String!
          recipientName: String
          recipientEmail: String
          message: String
          returnUrl: String!
          idempotencyKey: String!
        ): CafeGiftCardCheckout!

        refundCafeGiftCard(giftCardId: ID!, reason: String): CafeGiftCardView!

        handleCafePaymentWebhook(
          providerCode: String!
          rawBody: String!
          headers: JSON!
        ): CafePaymentWebhookResult!

        runCoffeeOnboarding(
          template: String!
          data: JSON
        ): CoffeeOnboardingResult!

        createCoffeePurchaseOrder(
          supplierId: ID!
          inventoryItemId: ID!
          orderedQuantity: Float!
          unitCostCents: Int!
          expectedAt: String
          notes: String
          idempotencyKey: String!
        ): PurchaseOrder!

        receiveCoffeePurchaseOrder(
          purchaseOrderId: ID!
          expiresAt: String
        ): InventoryLot!

        completeCoffeePrepBatch(
          recipeId: ID!
          quantityMade: Float!
          expiresAt: String
          notes: String
          idempotencyKey: String!
        ): PrepBatch!

        recordCoffeeWaste(
          inventoryItemId: ID
          prepBatchId: ID
          quantity: Float!
          reason: String!
          notes: String
          idempotencyKey: String!
        ): WasteLog!

        recordCoffeeStockCount(
          inventoryItemId: ID!
          countedQuantity: Float!
          notes: String
          idempotencyKey: String!
        ): InventoryItem!

        openRegisterShift(
          registerName: String!
          openingCashCents: Int!
          idempotencyKey: String!
        ): RegisterShift!

        recordRegisterCashMovement(
          registerShiftId: ID!
          type: String!
          amountCents: Int!
          reason: String!
          idempotencyKey: String!
        ): CashMovement!

        closeRegisterShift(
          registerShiftId: ID!
          countedCashCents: Int!
          idempotencyKey: String!
        ): RegisterShift!

        createCoffeeMenuCategory(
          name: String!
          description: String
          sortOrder: Int
          idempotencyKey: String!
        ): MenuCategory!

        createCoffeeMenuItem(
          name: String!
          price: Int!
          categoryId: ID
          barStation: String
          shortDescription: String
          prepTimeMinutes: Int
          idempotencyKey: String!
        ): MenuItem!

        updateCoffeeMenuItem(
          menuItemId: ID!
          name: String
          shortDescription: String
          categoryId: ID
          clearCategory: Boolean
          barStation: String
          prepTimeMinutes: Int
          price: Int
          available: Boolean
          featured: Boolean
          popular: Boolean
          expectedUpdatedAt: String
          idempotencyKey: String!
        ): MenuItem!

        createCoffeeMenuModifier(
          inventoryAction: String
          inventoryItemId: ID
          replacesInventoryItemId: ID
          inventoryQuantity: Float
          menuItemId: ID!
          name: String!
          modifierGroup: String!
          modifierGroupLabel: String
          priceAdjustment: Int!
          required: Boolean
          minSelections: Int
          maxSelections: Int
          defaultSelected: Boolean
          inStock: Boolean
          idempotencyKey: String!
        ): MenuItemModifier!

        updateCoffeeMenuModifier(
          inventoryAction: String
          inventoryItemId: ID
          replacesInventoryItemId: ID
          inventoryQuantity: Float
          modifierId: ID!
          name: String!
          modifierGroup: String!
          modifierGroupLabel: String
          priceAdjustment: Int!
          required: Boolean
          minSelections: Int
          maxSelections: Int
          defaultSelected: Boolean
          inStock: Boolean
          expectedUpdatedAt: String
          idempotencyKey: String!
        ): MenuItemModifier!

        updateCoffeeModifierStock(
          modifierId: ID!
          inStock: Boolean!
          expectedUpdatedAt: String
          idempotencyKey: String!
        ): MenuItemModifier!

        scheduleCoffeeStaffShift(
          staffId: ID!
          role: String!
          startsAt: String!
          endsAt: String!
          notes: String
          idempotencyKey: String!
        ): StaffShift!

        updateCoffeeStaffShiftStatus(
          staffShiftId: ID!
          status: String!
          expectedStatus: String
          idempotencyKey: String!
        ): StaffShift!
      }

      type CoffeePaymentOrder { id: ID! status: String }
      type CoffeePaymentReceipt {
        id: ID!
        status: String
        method: String
        amount: Int
        currencyCode: String
        provider: String
        providerPaymentId: String
        processedAt: String
        refundedAmount: Int
        refundedAt: String
        order: CoffeePaymentOrder
      }
      type CoffeeOrderStatusItem { id: ID! barStatus: String }
      type CoffeeOrderStatusReceipt {
        id: ID!
        orderNumber: String
        status: String
        startedAt: String
        readyAt: String
        completedAt: String
        orderItems: [CoffeeOrderStatusItem!]
      }
      type CoffeeKdsRecoveryScope { actorId: ID! storeId: ID! }
      type CoffeeKdsCommandOrder {
        id: ID!
        orderNumber: String!
        status: String!
        pickupName: String
        promisedAt: String
      }
      type CoffeeKdsCommandReceipt {
        id: ID!
        quantity: Int!
        itemNameSnapshot: String!
        customizationsSummary: String
        barStatus: String!
        station: String
        queuedAt: String
        startedAt: String
        readyAt: String
        handedOffAt: String
        idempotencyKey: String!
        expectedStatus: String!
        requestedStatus: String!
        actorId: ID!
        storeId: ID!
        order: CoffeeKdsCommandOrder!
      }
      type CoffeeCustomerOrder { id: ID!, orderNumber: String!, status: String!, total: Int!, currencyCode: String!, createdAt: DateTime!, paidAt: DateTime }
      type CoffeeCustomerOrderPage { orders: [CoffeeCustomerOrder!]!, nextCursor: ID }
      type CoffeeStorefrontSettings {
        name: String!
        tagline: String
        description: String
        address: String
        phone: String
        contactEmail: String
        currencyCode: String!
        locale: String!
        timezone: String!
        brandColor: String!
        logoIcon: String
        logoColor: String
        weeklyHours: JSON
        pickupLeadTimeMinutes: Int
        onlinePayment: Boolean!
        membershipOffered: Boolean!
      }

      type CoffeeOnboardingResult {
        status: String!
        storeSettings: Int!
        categories: Int!
        menuItems: Int!
        modifiers: Int!
        inventoryItems: Int!
        paymentProviders: Int!
        suppliers: Int!
        recipes: Int!
        ingredients: Int!
        purchaseOrders: Int!
        staffShifts: Int!
        loyaltyAccounts: Int!
        cateringOrders: Int!
      }

      type CafePaymentWebhookResult {
        success: Boolean!
        replayed: Boolean!
        paymentId: ID
        orderId: ID
      }

      type CafePaymentSessionResult {
        success: Boolean!
        paymentId: ID
        provider: String
        providerPaymentId: String
        status: String
        amount: Int
        checkoutUrl: String
        error: String
      }

      type CafeGiftCardOptions { online: Boolean! amounts: [Int!]! currencyCode: String! }
      type CafeMembershipPlan { id: ID! name: String! description: String! priceCents: Int! billingInterval: String! benefits: [String!]! billing: [String!]! }
      type CafeMembershipOffer { enabled: Boolean! currencyCode: String! plans: [CafeMembershipPlan!]! }
      type CafeMembershipCharge { id: ID! status: String! amountCents: Int! refundedAmountCents: Int! paidAt: String periodStart: String periodEnd: String }
      type CafeMembership {
        id: ID! subscriptionNumber: String! status: String! planName: String! priceCents: Int! billingInterval: String! currencyCode: String! timezone: String!
        memberCode: String entitled: Boolean! startedAt: String currentPeriodEnd: String renewsAt: String cancelAtPeriodEnd: Boolean! cancelledAt: String
        benefits: [String!]! billing: [String!]! usedToday: Int! remainingToday: Int usedThisPeriod: Int! remainingThisPeriod: Int waitMinutes: Int!
        payNowUrl: String charges: [CafeMembershipCharge!]!
      }
      type CafeSubscriptionCheckout { checkoutUrl: String! }
      type CafeSubscriptionProgram {
        enabled: Boolean! billingReady: Boolean! plansOnSale: Int! planCount: Int! liveMembers: Int! pastDueMembers: Int! canEnable: Boolean! blockers: [String!]!
        webhook: String! missingEvents: [String!]! currencyCode: String! timezone: String!
      }
      type CafeSubscriberMatch {
        subscriptionId: ID! memberName: String! memberEmail: String! planName: String! status: String! entitled: Boolean! summary: String! note: String!
        remainingToday: Int remainingThisPeriod: Int waitMinutes: Int!
      }
      type CafeGiftCardCheckout { success: Boolean! checkoutUrl: String }
      type CafeGiftCardOrder { status: String! amount: Int! currencyCode: String! recipientName: String recipientEmail: String code: String expiresAt: String emailedTo: String }
      type CafeGiftCardView {
        id: ID! code: String! status: String! initialValue: Int! balance: Int! currencyCode: String!
        purchaserName: String recipientName: String recipientEmail: String activatedAt: String expiresAt: String canRefund: Boolean!
      }
      type CafeGiftCardList { outstandingCents: Int! activeCount: Int! cards: [CafeGiftCardView!]! }

      input CafePickupOrderItemInput {
        menuItemId: ID!
        quantity: Int!
        modifierIds: [ID!]
        specialInstructions: String
      }
    `, coffeeBoundaryTypeDefs],
    resolvers: {
      Query: { 
        redirectToInit,
        getCafeGiftCardOptions,
        confirmCafeGiftCardOrder,
        getCafeGiftCards,
        lookupCafeGiftCard,
        getCafeMembershipPlans,
        getCafeMembership,
        getCafeSubscriptionProgram,
        lookupCafeSubscribers,
        getCoffeeCustomerOrders,
        getCoffeeCustomerCatering,
        getCafeOrder,
        getCafeLoyaltyAccount,
        getCoffeeKdsRecoveryScope,
        getCoffeeStore,
        getCoffeeMenu,
        getCoffeeOrderQueue,
        getCoffeeKdsBoard,
        getCoffeeMenuManager,
        getCoffeeMenuInventoryOptions,
        getCoffeePosRegister,
        quoteCafeOrder,
        getCoffeeReports,
        getCoffeeOperations,
      },
      Mutation: {
        registerCoffeeCustomer,
        updateCoffeeCustomerProfile,
        linkCoffeeCustomerLoyalty,
        createCafePickupOrder,
        updateCafeOrderStatus,
        updateCafeOrderItemStatus,
        updateCateringOrderStatus,
        requestCafeCatering,
        adjustCoffeeLoyaltyAccount,
        cancelCoffeePurchaseOrder,
        updateSubscriptionStatus,
        startCafeSubscriptionCheckout,
        confirmCafeSubscription,
        cancelCafeSubscription,
        setCafeSubscriptionsEnabled,
        saveCafeSubscriptionPlan,
        manageCafeSubscription,
        updatePosOrderStatus,
        applyCafeLoyalty,
        initiateCafePaymentSession,
        refundCafePayment,
        acceptCafePickupOrder,
        recordCafePayment,
        startCafeGiftCardCheckout,
        refundCafeGiftCard,
        handleCafePaymentWebhook,
        runCoffeeOnboarding,
        createCoffeePurchaseOrder,
        receiveCoffeePurchaseOrder,
        completeCoffeePrepBatch,
        recordCoffeeWaste,
        recordCoffeeStockCount,
        openRegisterShift,
        recordRegisterCashMovement,
        closeRegisterShift,
        createCoffeeMenuCategory,
        createCoffeeMenuItem,
        createCoffeeMenuModifier,
        updateCoffeeMenuItem,
        updateCoffeeMenuModifier,
        updateCoffeeModifierStock,
        scheduleCoffeeStaffShift,
        updateCoffeeStaffShiftStatus,
      },
    },
  });
}