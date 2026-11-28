-- AlterTable
ALTER TABLE "StoreSetting" ADD COLUMN     "subscriptionsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "acceptedTerms" JSONB,
ADD COLUMN     "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "checkoutKey" TEXT,
ADD COLUMN     "checkoutSessionId" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "currentPeriodEnd" TIMESTAMP(3),
ADD COLUMN     "currentPeriodStart" TIMESTAMP(3),
ADD COLUMN     "customer" TEXT,
ADD COLUMN     "customerEmail" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "customerName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "lastReconciledAt" TIMESTAMP(3),
ADD COLUMN     "memberCode" TEXT,
ADD COLUMN     "paymentProblemUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "plan" TEXT,
ADD COLUMN     "stripeCustomerId" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "stripeSubscriptionId" TEXT,
ADD COLUMN     "termsSnapshot" JSONB,
ALTER COLUMN "status" SET DEFAULT 'incomplete';

-- CreateTable
CREATE TABLE "SubscriptionPlan" (
    "id" TEXT NOT NULL,
    "store" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "status" TEXT DEFAULT 'draft',
    "sortOrder" INTEGER DEFAULT 0,
    "priceCents" INTEGER NOT NULL,
    "billingInterval" TEXT DEFAULT 'monthly',
    "percentOff" INTEGER DEFAULT 100,
    "itemScope" TEXT DEFAULT 'all_drinks',
    "extrasPolicy" TEXT DEFAULT 'charged',
    "dailyLimit" INTEGER,
    "cycleLimit" INTEGER,
    "minMinutesBetween" INTEGER DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionCharge" (
    "id" TEXT NOT NULL,
    "store" TEXT NOT NULL,
    "subscription" TEXT,
    "stripeInvoiceId" TEXT NOT NULL DEFAULT '',
    "stripePaymentIntentId" TEXT NOT NULL DEFAULT '',
    "status" TEXT DEFAULT 'open',
    "amountCents" INTEGER NOT NULL,
    "currencyCode" TEXT NOT NULL DEFAULT 'USD',
    "billingReason" TEXT NOT NULL DEFAULT '',
    "periodStart" TIMESTAMP(3),
    "periodEnd" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "refundedAmountCents" INTEGER DEFAULT 0,
    "refundedAt" TIMESTAMP(3),
    "refundReference" TEXT NOT NULL DEFAULT '',
    "hostedInvoiceUrl" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionCharge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubscriptionRedemption" (
    "id" TEXT NOT NULL,
    "store" TEXT NOT NULL,
    "subscription" TEXT,
    "order" TEXT,
    "menuItem" TEXT,
    "itemName" TEXT NOT NULL DEFAULT '',
    "unitPriceCents" INTEGER NOT NULL,
    "discountCents" INTEGER NOT NULL,
    "status" TEXT DEFAULT 'redeemed',
    "channel" TEXT DEFAULT 'online',
    "storeDay" TEXT NOT NULL DEFAULT '',
    "periodStart" TIMESTAMP(3),
    "redeemedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" TIMESTAMP(3),
    "reverseReason" TEXT NOT NULL DEFAULT '',
    "recordedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionRedemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_SubscriptionPlan_eligibleItems" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_SubscriptionPlan_eligibleItems_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE INDEX "SubscriptionPlan_store_idx" ON "SubscriptionPlan"("store");

-- CreateIndex
CREATE UNIQUE INDEX "SubscriptionCharge_stripeInvoiceId_key" ON "SubscriptionCharge"("stripeInvoiceId");

-- CreateIndex
CREATE INDEX "SubscriptionCharge_store_idx" ON "SubscriptionCharge"("store");

-- CreateIndex
CREATE INDEX "SubscriptionCharge_subscription_idx" ON "SubscriptionCharge"("subscription");

-- CreateIndex
CREATE INDEX "SubscriptionCharge_stripePaymentIntentId_idx" ON "SubscriptionCharge"("stripePaymentIntentId");

-- CreateIndex
CREATE INDEX "SubscriptionRedemption_store_idx" ON "SubscriptionRedemption"("store");

-- CreateIndex
CREATE INDEX "SubscriptionRedemption_subscription_idx" ON "SubscriptionRedemption"("subscription");

-- CreateIndex
CREATE INDEX "SubscriptionRedemption_order_idx" ON "SubscriptionRedemption"("order");

-- CreateIndex
CREATE INDEX "SubscriptionRedemption_menuItem_idx" ON "SubscriptionRedemption"("menuItem");

-- CreateIndex
CREATE INDEX "SubscriptionRedemption_storeDay_idx" ON "SubscriptionRedemption"("storeDay");

-- CreateIndex
CREATE INDEX "SubscriptionRedemption_recordedBy_idx" ON "SubscriptionRedemption"("recordedBy");

-- CreateIndex
CREATE INDEX "_SubscriptionPlan_eligibleItems_B_index" ON "_SubscriptionPlan_eligibleItems"("B");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_memberCode_key" ON "Subscription"("memberCode");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_stripeSubscriptionId_key" ON "Subscription"("stripeSubscriptionId");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_checkoutKey_key" ON "Subscription"("checkoutKey");

-- CreateIndex
CREATE INDEX "Subscription_plan_idx" ON "Subscription"("plan");

-- CreateIndex
CREATE INDEX "Subscription_customer_idx" ON "Subscription"("customer");

-- CreateIndex
CREATE INDEX "Subscription_customerEmail_idx" ON "Subscription"("customerEmail");

-- CreateIndex
CREATE INDEX "Subscription_stripeCustomerId_idx" ON "Subscription"("stripeCustomerId");

-- CreateIndex
CREATE INDEX "Subscription_checkoutSessionId_idx" ON "Subscription"("checkoutSessionId");

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_plan_fkey" FOREIGN KEY ("plan") REFERENCES "SubscriptionPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_customer_fkey" FOREIGN KEY ("customer") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionPlan" ADD CONSTRAINT "SubscriptionPlan_store_fkey" FOREIGN KEY ("store") REFERENCES "StoreSetting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionCharge" ADD CONSTRAINT "SubscriptionCharge_store_fkey" FOREIGN KEY ("store") REFERENCES "StoreSetting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionCharge" ADD CONSTRAINT "SubscriptionCharge_subscription_fkey" FOREIGN KEY ("subscription") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionRedemption" ADD CONSTRAINT "SubscriptionRedemption_store_fkey" FOREIGN KEY ("store") REFERENCES "StoreSetting"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionRedemption" ADD CONSTRAINT "SubscriptionRedemption_subscription_fkey" FOREIGN KEY ("subscription") REFERENCES "Subscription"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionRedemption" ADD CONSTRAINT "SubscriptionRedemption_order_fkey" FOREIGN KEY ("order") REFERENCES "CafeOrder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionRedemption" ADD CONSTRAINT "SubscriptionRedemption_menuItem_fkey" FOREIGN KEY ("menuItem") REFERENCES "MenuItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubscriptionRedemption" ADD CONSTRAINT "SubscriptionRedemption_recordedBy_fkey" FOREIGN KEY ("recordedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_SubscriptionPlan_eligibleItems" ADD CONSTRAINT "_SubscriptionPlan_eligibleItems_A_fkey" FOREIGN KEY ("A") REFERENCES "MenuItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_SubscriptionPlan_eligibleItems" ADD CONSTRAINT "_SubscriptionPlan_eligibleItems_B_fkey" FOREIGN KEY ("B") REFERENCES "SubscriptionPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

