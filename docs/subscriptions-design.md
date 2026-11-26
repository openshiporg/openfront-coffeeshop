# Subscriptions (memberships): reuse and design note

Written 2026-11-24, before implementation. Owner request: a café can sell a subscription to regulars (remote workers, people who take meetings there) who pay every week or month and get their coffee for much less. Some cafés don't want it, so it is optional and configured on the platform pages.

## What the leaders do (accessed 2026-11-24)

| Programme | Price | Benefit | Limits |
|---|---|---|---|
| Panera Sip Club ([terms](https://www.panerabread.com/en-us/mypanera/subscription/terms-and-conditions.html), [NRN](https://www.nrn.com/fast-casual/panera-s-unlimited-sip-club-will-no-longer-be-unlimited)) | $14.99 a month + tax | Eligible drinks free | One every 2 hours; 30 per billing period since Aug 2026 |
| Club Pret ([page](https://www.pret.com/en-GB/club-pret), [Reuters](https://www.reuters.com/business/retail-consumer/uks-pret-scraps-five-drinks-day-subscription-service-2024-07-18/)) | £5 a month | 50% off barista drinks | 5 a day, 30 minutes apart |
| Blank Street Regulars ([help](https://help.blankstreet.com/hc/en-us/articles/44816726948493-What-is-Regulars), [CNBC](https://www.cnbc.com/2024/01/05/blank-street-coffee-bets-on-subscription-program.html)) | $8.99 or $17.99 a week | Drinks free, any size or flavour | One every 2 hours; 14 a week |

All three are the same shape: a recurring price, a percentage off eligible drinks (100% or 50%), and three limits (per day, per billing period, time between drinks). Both Panera and Pret had to cut "unlimited" back, so limits are part of the plan from day one. The plan model below is that shape, with every number chosen by the merchant.

## Reuse note

- **Capability IDs:** C01/C02 (payment provider, webhooks), C06/C13 (quote and order snapshots), C08/C17 (consumable entitlements), C19/C20 (idempotency, receipts), C35 (platform pages). Catalog read at `openfronts/fleet-docs/OPENFRONT-FEATURES-CATALOG.md` (the path in the skill, `~/Code/OPENFRONT-FEATURES-CATALOG.md`, is stale).
- **Target requirement:** optional paid plans; benefits redeemed inside the existing online checkout and the POS; server decides every price and every entitlement.
- **Donors read:**
  - Gym recurring billing: `openfront-gym/features/integrations/payment/stripe-adapter.ts` (Checkout in subscription mode, cancel at period end, cancel now), `features/keystone/mutations/paymentWebhook.ts` (`syncSubscription`, `recordInvoicePayment`: a service period is granted only by a paid invoice; `invoice.paid` may arrive before `checkout.session.completed`), `mutations/stripeSubscription.ts`, `lib/membership-credits.ts`.
  - Coffee, same repo: `mutations/drinkCreditRedemption.ts` + `coffeePricing.ts` (a discount inside the order transaction under an account lock, off before tax, given back on cancel/refund/end-of-day close), `mutations/giftCards.ts` (hosted Checkout for something that is not an order, settled by reading Stripe back, from the return page or the signed webhook), `mutations/handleCafePaymentWebhook.ts` + `PaymentEvent` (signature, replay key, payload hash), `integrations/payment/stripe.ts` (REST adapter, no SDK), `lib/coffeeCommandReceipt.ts`, `lib/onlinePayment.ts` (`onlinePaymentReady`).
  - E-commerce `RepeatOrderPlan` is absent from its generated schema (catalog warning) and is repeat shipping, not an entitlement: not used. Grocery `Subscription/SubscriptionRun` is repeat baskets: not used.
- **Enforcement path:** storefront/POS → `quoteCafeOrder` (read-only preview) → `createCafePickupOrder` (auth, store scope, subscription lock, recount, redemption rows, order discount) → `SubscriptionRedemption` + `order.placed` receipt. Billing: Stripe Checkout → signed webhook or return page → `reconcileCafeSubscription` (reads Stripe back under the subscription lock) → `Subscription` period + `SubscriptionCharge`.
- **Decision:** adapt. Gym's billing pattern is ported onto Coffee's REST adapter (Gym uses the Stripe SDK, an org tenant and pre-made Stripe Price ids; Coffee has none of those). Redemption composes the drink-credit pattern already in the order command. No second order system, no second payment endpoint, no second webhook route.
- **Why not reuse Gym as-is:** different Keystone context shape (org tenancy, `MembershipTier` with Stripe Price ids typed in by the merchant, class credits). Coffee's merchant sets the plan on a platform page only; the Stripe price is sent inline (`price_data` + `recurring`) so nothing has to be created in the Stripe dashboard.
- **Generic mechanism vs. Coffee policy:** generic: paid-period evidence, read-back reconcile, replay-safe webhook, locked consumable ledger. Coffee policy: eligible drinks, extras, limits, store day.
- **Invariants kept:** integer cents; `CafeOrder_total_sum_check` (total = subtotal − discount + tax + tip); quote fingerprint verified at order time; one receipt per command key; webhook replay key bound to payload hash; store ownership checks.
- **Schema:** extends `Subscription` and `StoreSetting`; adds `SubscriptionPlan`, `SubscriptionCharge`, `SubscriptionRedemption`. One additive migration (no DROP, DELETE or UPDATE).
- **Tests:** pure policy tests are written with the code. Typecheck, build, migration generation and the live run are held (see Status).
- **Known gaps (not built, stated to the merchant where relevant):** switching plans mid-period (cancel, then join the other plan), free trials, pausing, complimentary memberships, changing the card before a payment fails (after a failure the member pays the open invoice on Stripe's page and that card becomes the default), tax on the membership fee, PayPal.
- **Owner approvals needed:** none. No new paid service; Stripe test keys on the demo.

## Decisions

1. **Off by default.** `StoreSetting.subscriptionsEnabled` is false. Off means: no Membership link or page on the storefront (the route is a 404), nothing at checkout, no member field at the POS, nothing in onboarding. The platform Subscriptions page is where it is turned on. It can only be turned on when card billing is ready (Stripe installed and keyed, `onlinePaymentReady`) and at least one plan is on sale; otherwise the page says exactly what is missing.
2. **Turning it off later** closes sign-ups. Members who already paid keep their plan and benefits until they cancel or staff end them; the page shows how many remain.
3. **Plan** (`SubscriptionPlan`): name, pitch, price, weekly or monthly, percent off (100 = included), which items (all drinks, or chosen items), extras policy, drinks per day, drinks per billing period, minutes between drinks, status (draft, on sale, closed to new members).
4. **Extras** (size, milk, shots): the merchant picks "included" (benefit applies to the drink as built, Blank Street) or "charged" (benefit applies to the menu price only; options are paid in full, Panera). Shown to the member in those words.
5. **Which drink gets the benefit:** the dearest eligible drinks on the ticket first, one unit each, up to what is left today, this period, and the time gap. With a time gap, one drink per order.
6. **Day and period:** a day is the store's calendar day in `StoreSetting.timezone`. A period is the paid billing period from Stripe.
7. **Paid period is the authority.** Benefits apply only when status is active and now is inside a period a paid invoice established. Stripe moves its own period forward about an hour before it charges a renewal, so the subscription object alone is not proof. A 6-hour grace after the period end covers that window while renewal is on; during grace the old period's counts still apply.
8. **Terms are fixed per paid period.** The terms in force when a period is paid apply until it ends; plan edits reach each member at their next renewal and new members at once. The plan editor says so. The price a member accepted stays until they cancel.
9. **Renewal failure:** Stripe marks the subscription past due; benefits stop at once. Stripe retries on the merchant's Stripe schedule. The member sees "Payment failed" with a Pay now link (Stripe's hosted invoice); paying restores benefits and saves that card for renewals. If Stripe gives up and cancels, the membership ends.
10. **Cancellation:** the member cancels any time; it ends at the end of the paid period and can be resumed before then. No refund for unused time (Panera, Pret). Staff can cancel renewal, end now, or end now and refund the last payment in full.
11. **Not combined** with a rewards free drink on the same order (standard in all three programmes): the customer picks one.
12. **POS:** staff find the member by name, email or member code (shown on the member's account page) and attach them to the ticket; the server validates and counts. Limits bound what a shared code can do.
13. **Idempotency and concurrency:** every Stripe event leads to one action, "read this subscription back from Stripe and store what it says", under `pg_advisory_xact_lock('coffee-subscription:<id>')`. Duplicates and out-of-order events are harmless. `PaymentEvent.replayKey` records each event once. Redemption takes the same lock inside the order transaction, re-counts, then writes one `SubscriptionRedemption` row per drink.
14. **No timers.** A missed webhook is repaired on the next read that touches the membership (account page, checkout quote), at most once every two minutes per subscription.
15. **Existing `Subscription` rows** (typed in by staff, no billing) stay as records and grant nothing. Staff can still cancel them. Creating a subscription by hand is removed: it recorded a renewal date that nothing charged.

## Status

Source work only so far. Migration generation, typecheck, build, deploy and the live run wait for the heavy-job hold (disk under 10 GiB, swap full on 2026-11-24; still 9 GiB and swap 23 of 24 GB on 2026-11-26).

Checked without a build (2026-11-26): all 58 changed TypeScript files parse; every local import names a real export; the repo's 145 unit tests pass (`tsx --test`, 1 unrelated upstream TODO), including the 20 membership policy and Stripe view tests. Not checked: types (`tsc`), the generated Keystone/Prisma schema, anything against a database or Stripe.

Fixed on review (2026-11-26): the Operations snapshot and the rewards account page listed every `Subscription` row, so a checkout that was never paid showed there as a subscription. Both now leave out `incomplete` and `expired`, like the Subscriptions page.

Release steps, in order: merge `storefront-rigel` (one commit, 5467eab, merges cleanly) → `npm run migrate:gen` on the scratch database (one additive migration; regenerates `schema.prisma` and `schema.graphql`) → typecheck → tests → build → deploy to the existing coffee target → add the five events in `SUBSCRIPTION_WEBHOOK_EVENTS` to the Stripe test webhook → live run with Stripe test keys: create a plan, turn on, join with 4242, redeem at checkout and at the POS, fail and recover a renewal, cancel, refund.
