# Agent rules

NEVER build outbox/texting/email notification machinery, cron, worker services, or setInterval/setTimeout loops in `instrumentation.ts` into this Openfront.
- Time-based state is computed on read, advanced idempotently on the request that touches it, or advanced by a staff button.
- External events go only through Openfront Commerce webhooks (`~/Code/openfronts/openfront/features/webhooks`).
- Reports are Export buttons; invites are copyable links.
- Allowed (product decision 2026-11-22): two inline transactional emails sent right after the command commits, once, with no queue/retry/worker: the storefront order confirmation (`lib/orderConfirmation.ts`) and the gift card code (`emailGiftCardOnce`, guarded by `GiftCard.emailedAt`). Do not remove them.
- `CoffeeCommandReceipt` is an idempotency ledger only (replay receipts written with the command's effect). Nothing delivers from it.

## Where things live (for an agent extending this repo)
- Data model: `features/keystone/models/` (one file per list, registered in `models/index.ts`); the list-by-list map with states and write paths is `docs/schema-map.md`. Money is integer cents; stock is `Decimal(18,4)` in the item's own unit. One store per deployment, USD only (`StoreSetting`).
- Workflows are commands, not generic CRUD: `features/keystone/mutations/` (wired in `mutations/index.ts`). Online order and pay: `createCafePickupOrder`, `initiateCafePaymentSession`, `handleCafePaymentWebhook`. Counter: `recordCafePayment`, register shifts in `registerShiftOperations`. Stock: `coffeeInventoryOperations`, `inventoryLots`. Refunds: `refundCafePayment`. Lists like PurchaseOrder deny generic create/update on purpose; add a command.
- Permissions: `features/keystone/access.ts` and the `Role` flags (`models/Role.ts`). Staff roles are ordinary `Role` rows made in the dashboard; there is no hard-coded role list.
- Screens: staff in `features/platform/<area>/` (routes under `app/dashboard/platform`), customers in `features/storefront/`. Payments are adapters in `features/integrations/payment/` (Stripe, PayPal, manual).
- To add a feature: add the model file and register it, add a command in `mutations/` with an idempotency key (see `idempotency.ts`), expose it in `coffeeBoundarySchema.ts`, then a screen under `features/platform/`. Keep model changes and their migration together.
- Run and migrate: `npm run dev` applies checked-in migrations; `npm run migrate:gen` makes a new one (use a scratch database); `npm run typecheck`, `npm run lint`, `npm test`.

