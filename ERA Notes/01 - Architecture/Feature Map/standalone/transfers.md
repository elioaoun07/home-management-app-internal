# Transfers

**Type:** Standalone
**Vault doc:** `ERA Notes/02 - Standalone Modules/Transfers/`

## What it does

Move cash between accounts or to a partner. The candidate transfer RPC commits both legs, the transfer and the required audit together.

## Files at a glance

- **Component**: `src/components/expense/TransferDialog.tsx` (`defaultFromAccountId` pre-fills the source; the arrow swaps a self transfer)
- **Receipt**: `src/components/activity/TransferDetailModal.tsx` (exact date, per-currency symbols, Received + rate for conversions; opened from Activity and from Wallet History)
- **Incoming-transfer sheet**: `src/components/expense/IncomingTransferSheet.tsx` (mounted in `DeferredComponents.tsx`; polls 60s, partner household transfers <48h; Acknowledge (no Cancel; outside-tap/Esc also acknowledges) POSTs `src/app/api/transfers/acknowledgements/route.ts` → table `transfer_acknowledgements`, synced across devices; localStorage `ack-incoming-transfers` is the instant/offline fallback; migration `2026-10-24_transfer-acknowledgements.sql`)
- **Hooks**: `src/features/transfers/hooks.ts`
- **Money requests (BUD-98)**: `src/features/transfers/requests.ts` (hooks) · `src/app/api/transfers/requests/` (`route.ts` GET/POST, `[id]/route.ts` answers, `requestWrite.ts` RPC + visibility) · `src/components/expense/TransferRequestSheet.tsx` (payer's sheet, mounted in `DeferredComponents.tsx`) · the **From partner** toggle in `TransferDialog.tsx` · table `transfer_requests` + `wallet_transfer_request()` in `migrations/2026-12-10_transfer-requests.sql`
- **API routes**: `src/app/api/transfers/`
- **DB tables**: `transfers`, mutates `account_balances` for both legs

- **Handoff receipt actions**: `src/components/activity/HandoffActions.tsx` (return cash, log a purchase or real fee, link an existing purchase). Shared PostgreSQL fixture: `tests/wallet/transfers.sql`.

## Common edit scenarios

- **"Edit transfer dialog"** → `TransferDialog.tsx`.
- **"Wallet shows the wrong transfers"** → Wallet History reads transfers itself: `src/app/api/accounts/[id]/balance/events/route.ts` + `src/lib/walletEvents.ts` (`transferEvent`, `formatWalletTransfer`). `GET /api/transfers` caps at 100 before its visibility filter, so don't page an account's transfers through it.
- **"Change how the two balances update"** → `src/app/api/transfers/route.ts` (legs) and `migrations/2026-12-10_atomic-wallet-transfers.sql` (atomic legs and required audit).
- **"Request money from my partner" / "partner can't see my request"** → `requests.ts` + `src/app/api/transfers/requests/`; the payer's sheet is `TransferRequestSheet.tsx`. Approval logic lives only in `wallet_transfer_request()`.
- **"Transfer appeared twice" / "slow transfer"** → client id + same-id retry in `hooks.ts` (`sendTransferWrite`), replay branch in `route.ts` (matched by the database on the full request).

## Gotchas

- Every create carries a client id (idempotency key) — never send a transfer POST without one from new UI code; a timeout retry would duplicate it (BUD-87, 2026-10-28 incident).
- Apply the atomic transfer and expense runbooks before deploying the candidate. A failed balance or history write rolls back both legs.
- An approved request is an ordinary household transfer authored by the **payer** (`user_id` = payer, `recipient_user_id` = requester). The requester sees it through `IncomingTransferSheet`, like any partner transfer. Its Undo goes through the request (`reopen`), not the transfer receipt.
- Regression tests: `src/app/api/transfers/route.test.ts`, `src/features/transfers/hooks.test.ts`, `src/lib/balance.test.ts`, `tests/wallet/transfer-requests.test.ts` (SQL), `src/app/api/transfers/requests/route.test.ts`, `src/components/expense/TransferRequestSheet.test.ts`.

## Connected modules

- **Accounts & Balance** — both sides debited/credited.
- **Activity** — transfers appear in the activity feed via `src/components/activity/TransferListView.tsx`. Day totals show only for single-currency days.
- **Wallet History** (Accounts & Balance) — one row per transfer id; tapping opens the same receipt.
