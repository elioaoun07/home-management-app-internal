---
created: 2026-03-23
type: feature-doc
module: transfers
module-type: standalone
status: active
tags:
  - type/feature-doc
  - module/transfers
---

# Account Transfers Feature

## Overview

The Account Transfers feature allows you to move money between your accounts. This is essential for:

1. **Transferring from Income to Savings** - e.g., Move $200 from Salary to Savings
2. **Funding your Wallet** - e.g., Move $400 from Salary to Wallet Balance
3. **Rebalancing accounts** - Move funds between any accounts as needed

## Your Use Case

```
Monthly Income: $1,000 (Salary Account - income type)
↓
Transfer $200 → Savings Account
Transfer $400 → Wallet Balance
↓
Remaining in Salary: $400 for other expenses
Wallet Balance: +$400 (shows as positive, like income)
```

## How It Works

### Balance Updates

When you create a transfer:

- **Source account**: Balance decreases by the transfer amount
- **Destination account**: Balance increases by the transfer amount (appears positive)

This means transfers TO your wallet will increase the wallet balance, maintaining reconciliation accuracy.

### Transfer Display

Transfers appear distinctly from regular transactions:

- They show the source and destination accounts
- They are tracked separately in the `transfers` table
- They don't affect your spending analytics (budget tracking)

## Setup

### 1. Run the Database Migration

Execute this SQL in your Supabase SQL Editor:

```sql
-- See: migrations/add_transfers.sql
```

Or run the full migration file:

```bash
psql "YOUR_CONNECTION_STRING" -f migrations/add_transfers.sql
```

### 2. Using Transfers

1. Go to the expense page
2. Look for the **Transfer** button (→ icon) next to the balance edit button
3. Click it to open the Transfer dialog
4. Select:
   - **From Account**: Source account (e.g., Salary)
   - **To Account**: Destination account (e.g., Wallet, Savings)
   - **Amount**: How much to transfer
   - **Description**: Optional note
   - **Date**: When the transfer occurred

### 2b. NFC / URL Transfer Shortcut

Implemented 2026-06-25: `/expense?transfer=salary-wallet` opens the mobile
expense entry form and immediately shows a small transfer prompt.

Optimized 2026-06-27: the prompt now supports **single-URL template slugs** and
**quick-template toggle chips** inside the modal, so a single NFC tag URL covers
all common transfer patterns without requiring `from` / `to` params.

#### New single-URL template slugs

| URL | Template pre-selected | From | To |
|-----|-----------------------|------|----|
| `/expense?transfer=salary-deposit` | Salary Deposit | Salary | Drawer |
| `/expense?transfer=refill-wallet` | Refill Wallet | Drawer | Wallet |
| `/expense?transfer=savings` | Savings | *(user picks)* | Wallet |
| `/expense?transfer=transfer` | *(none — picker shown)* | *(user picks)* | *(user picks)* |

The slug alone determines the preset. No `from` / `to` params are needed.

#### In-modal template chips

Three quick-toggle chips appear at the top of every transfer prompt:
**Salary Deposit · Refill Wallet · Savings**

Tapping a chip pre-fills the accounts for that template. The user can still
override the accounts via the selects. The Savings chip leaves the From account
open for the user to specify.

#### Legacy slugs (backward compat)

The old slugs (`salary-wallet`, `salary-to-wallet`, `wallet-refill`) continue to
work unchanged. They rely on explicit `from` / `to` URL params (or the Salary /
Wallet name-match defaults) and do not pre-select a template chip.

#### General behaviour

- The prompt fetches the signed-in user's own visible accounts through
  `useMyAccounts()`.
- Account resolution: UUID first, then case-insensitive exact name, then
  contains-match fallback — so name-based URLs work across household users.
- If a template's fixed account can't be matched, an amber warning is shown and
  the selects remain open for manual pick.
- Optional `amount` param still works for all slugs, e.g.
  `/expense?transfer=salary-deposit&amount=400`.
- `/expense` preserves the full shortcut query through login via
  `/login?redirect=...`, so unauthenticated taps return to the prompt after
  sign-in.
- The prompt is intentionally **own-account only** — uses `useMyAccounts()` so
  tapping the same NFC URL never presets the partner's Salary or Wallet.
- UUID `from` / `to` URL params still work on legacy slugs and visibly preselect
  the matching accounts in the selects.

### 2c. Shared Household Accounts

Implemented 2026-06-26: accounts can be private or public.

- Private accounts are the default and behave like the original owner-only account model.
- Public accounts are visible to the active household partner when the account is also visible.
- Both household users can open a public account, adjust its balance, add/deduct transactions against it, and transfer to or from it.
- A **household transfer destination** may also be any visible partner account, including a private one. This is deliberately narrower than ordinary account access: private partner accounts remain unavailable for direct adjustments and transactions.
- The account row remains owned by the creator (`accounts.user_id`); partner writes are authorized through `src/lib/accountAccess.ts` and balance rows continue to belong to the account owner.
- Partner access does not make private transactions visible. Partner reads still filter out transactions where `transactions.is_private=true`.
- Exception: `/expense?transfer=salary-wallet` stays own-account scoped even in a
  household, because a physical NFC tap should fund the logged-in user's Wallet
  from the logged-in user's Salary.

### 3. Viewing Transfers

Transfers can be viewed via:

- **Activity** (`TransferListView.tsx`) — day totals only on single-currency days.
- **Balance card → History → Transfers** (BUD-96, 2026-12-07) — every transfer touching one account, one row per transfer id, paged back with **Older** (`GET /api/accounts/[id]/balance/events?filter=transfers`).
- **Receipt** (`TransferDetailModal.tsx`) — exact date, both currencies with their own symbols, **Received** and the rate for a conversion, fee and returned in the source currency. Edit/Delete toasts carry the hooks' real Undo.
- The API: `GET /api/transfers` (caps at 100 rows before its visibility filter — don't use it to page one account's history).

Worked example: Wallet $100, Savings $50, move $25 → $75 / $75, one receipt, zero spend in Expenses; Undo → $100 / $50. The transfer action opens `TransferDialog` with that account as source; the arrow inside the dialog swaps a self transfer.

## API Endpoints

### List Transfers

```
GET /api/transfers?start=2025-01-01&end=2025-01-31
```

### Create Transfer

```
POST /api/transfers
{
  "from_account_id": "uuid",
  "to_account_id": "uuid",
  "amount": 400,
  "description": "Fund wallet for January",
  "date": "2025-01-15",
  "id": "client-generated uuid (optional idempotency key)"
}
```

**Candidate implementation, 2026-12-10.** Form and NFC writes store the original actor and command ID in the existing IndexedDB queue before dispatch. The server compares the complete request on replay. Both account movements, the transfer and its audit now commit in one PostgreSQL transaction. A missing database function reports failure. Statement callers without an ID keep their legacy interface.

### Update Transfer

```
PATCH /api/transfers/{id}
{
  "amount": 450,
  "description": "Updated amount"
}
```

Zod validates edits. The receipt editor submits its observed version. A competing edit returns a conflict. The database applies only the difference between the old and new legs. Undo points at the exact operation and restores the same transfer ID.

### Cross-Currency Conversion Transfers (2026-08-04)

For moving money between accounts with **different currencies** (e.g. a USD Wallet → a EUR trip-cash account), `self`-type transfers accept an optional `to_amount`: the destination-currency amount actually received, after any owner rounding override (a cash-exchange booth rarely gives you the textbook rate).

```
POST /api/transfers
{
  "from_account_id": "wallet-usd-uuid",
  "to_account_id": "trip-italy-eur-uuid",
  "amount": 100,
  "to_amount": 92,
  "transfer_type": "self"
}
```

- `to_amount` is **rejected on `household` transfers** — the fee/returned-amount math there assumes a single currency.
- The API stores `exchange_rate = to_amount / amount` alongside `to_amount`. Both are `null` on ordinary same-currency transfers (legacy symmetric behavior — the destination leg equals `amount`).
- Balance deltas become asymmetric: source loses `amount` (its own currency), destination gains `to_amount` (its own currency) instead of the same number. See `getTransferDeltas(amount, returnedAmount, transferType, toAmount)` in `src/lib/balance-utils.ts`.
- **PATCH recompute rule:** editing `amount` on an existing conversion transfer without also passing `to_amount` recomputes `to_amount` at the *same* stored rate, so the destination leg never silently goes stale.
- The UI (`TransferDialog.tsx`) shows a "They receive" field, prefilled from the two accounts' `exchange_rate` (both stored on `accounts`, see [[Overview]] → Currency & Exchange Rates), editable for rounding.
- **Undo/delete-recreate must carry `to_amount` forward** (`src/features/transfers/hooks.ts`) — omitting it on a deleted conversion transfer's Undo would recreate it as a symmetric same-currency transfer and corrupt the destination balance.

### Delete Transfer

```
DELETE /api/transfers/{id}
```

This will reverse the balance changes automatically.
The reversal is logged to `account_balance_history` as `transfer_deleted` for
both affected accounts and links back to the soft-deleted transfer row.
Only the request whose soft-delete actually flips `deleted_at` (the update
returns the row) reverses the balances. A retry or second tap gets
`{ success: true, alreadyDeleted: true }` and moves nothing. *(Before BUD-87
the guard ignored affected rows, so two overlapping DELETEs both reversed.)*

Implemented 2026-07-04: account balance history surfaces also exclude
soft-deleted transfers. Daily and archive balance summaries filter
`transfers.deleted_at IS NULL`, and direct transfer lookup returns 404 for
deleted rows, so removed transfers do not re-enter reconstructed balance totals.
Follow-up 2026-07-04: automatic balance write-back from refresh/reconcile paths
was disabled. Refresh must not create `correction` history rows or mutate
`account_balances`; polluted stored balances require an explicit repair.

## Architecture

### Database Schema

```sql
CREATE TABLE public.transfers (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  from_account_id uuid NOT NULL,
  to_account_id uuid NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  to_amount numeric CHECK (to_amount > 0),      -- cross-currency destination amount (2026-08-04); null = same-currency
  exchange_rate numeric CHECK (exchange_rate > 0), -- to_amount / amount, stored for display; null when to_amount is null
  description text,
  date date NOT NULL,
  created_at timestamp with time zone,
  updated_at timestamp with time zone
);
```

### Balance Calculation

The authenticated transfer function locks both accounts in UUID order. Each leg calls the restricted balance primitive, which updates the stored balance and its required history together. The adapter returns an authorized receipt. Undo restores the original transfer ID. A legacy Recycle Bin restore needs evidence of both original reversal legs in the appropriate currencies.

### Partner handoffs

A handoff moves cash. The recipient can open **Return cash** and enter the change as its own linked transfer. Both parties can follow the original receipt and its returns. **Seen** is an acknowledgement. Purchases are visible only to their payer. From their own expense Wallet either party can **Log purchase**, **Link purchase** or **Log fee**. A real fee uses its own amount, payer Wallet, category and purchase receipt. The purchase link can be undone without deleting a previously posted purchase. Undo of a newly created purchase also reverses its debit. Legacy embedded fee and return amounts remain visible as recorded.

A $50 handoff moves $100/$20 to $50/$70. The recipient's $40 grocery purchase moves the Wallets to $50/$30. Returning $10 ends at $60/$20. If the partner keeps the cash instead of buying groceries, the same return ends at $60/$60.

### Requesting money from the partner (BUD-98, 2026-12-10)

If the app reports that partner requests need setup, check for both `public.transfer_requests` and `public.wallet_transfer_request(uuid,text,jsonb)` in the app's Supabase project. The [transfer-request migration](<../../../migrations/2026-12-10_transfer-requests.sql>) installs both. If both exist and the API reports PGRST205, refresh the PostgREST schema cache with `NOTIFY pgrst, 'reload schema';`. Retry in Move money after setup.

**Move money → From <partner>** asks the partner to send money: the requester picks one of the partner's accounts, one of their own (same currency), the amount and a note → **Request**. Nothing moves. The partner gets a push ("Money request · <name> · 50.00 USD", best effort) and, on any page, `TransferRequestSheet`: amount, note, **From** (their same-currency accounts, the asked one preselected) and **To** (the requester's). They may correct either account, then **Send** or **Decline**. Closing the sheet only hides it until the next load.

- **Send** runs `wallet_transfer_request('approve')`, which calls `wallet_write_transfer('create')` inside the same transaction: an ordinary household transfer authored by the payer (`user_id` = payer, `recipient_user_id` = requester), dated the payer's local day. The requester then sees the usual incoming-transfer sheet. The request row keeps the accounts *as asked*; the transfer records what moved.
- **Exactly once:** the client's `operation_id` becomes the transfer id. A retry of the same approval replays its receipt; a second approval (other tap, other phone) is refused with 409 "Request already answered". A request id reused with different content is 409.
- **Undo** of every answer is `reopen` with `expected_answered_at` (a stale Undo after a later answer is 409). Undo of Send reverses the transfer through `wallet_write_transfer('undo')` — refused if the transfer was edited or returned since — and the request is pending again. Only whoever answered can undo it (requester: cancel; payer: decline/send).
- **Visibility:** `transfer_requests` RLS lets only the two parties read; every write goes through the SECURITY DEFINER command. `GET /api/transfers/requests` also drops requests with anyone but the active partner. The requester sees their pending requests (Cancel) and declines from the last 7 days above the dialog form.
- **Offline:** requests are not queued. An offline attempt is refused with a toast.
- Worked example: requester Wallet $20, payer Wallet $100 / Bank $500. Request $50 → nothing moves. Payer sends from Bank → Bank $450, requester Wallet $70 (`transfer_out` / `transfer_in`, no spend). Undo → $500 / $20, request pending. Decline → nothing moves.

Migration: `migrations/2026-12-10_transfer-requests.sql`, after the atomic transfer runbook. Coverage: `tests/wallet/transfer-requests.sql` (PGlite) and `src/app/api/transfers/requests/route.test.ts`.

### Deployment and verification

The owner applies `migrations/2026-11-03_balance-history-change-types.sql`, then `migrations/2026-12-10_atomic-wallet-transfers.sql` and `migrations/2026-12-10_wallet-expenses.sql` before deployment. No historical balances are repaired. Isolated PostgreSQL coverage lives in `tests/wallet/transfers.sql` and `src/app/api/transfers/route.test.ts`. It covers a failed second history leg, replay with changed content, mixed-currency refusal, receipts on each side, undo and a partial legacy deletion. Owner application and physical-device acceptance are pending.

## Files Created/Modified

### New Files

- `migrations/add_transfers.sql` - Database schema
- `src/app/api/transfers/route.ts` - API endpoints (GET, POST)
- `src/app/api/transfers/[id]/route.ts` - API endpoints (GET, PATCH, DELETE)
- `src/features/transfers/hooks.ts` - React Query hooks
- `src/components/expense/TransferDialog.tsx` - Transfer UI component
- `src/components/expense/NfcWalletTransferPrompt.tsx` - URL/NFC wallet refill prompt

### Modified Files

- `src/components/expense/AccountBalance.tsx` - Added transfer button
- `src/components/layouts/TabContainer.tsx` - Opens the wallet refill prompt from `/expense?transfer=salary-wallet`
- `src/app/expense/ExpenseClientWrapper.tsx` - Watch-mode expense page wrapper
- `src/app/expense/page.tsx` - Preserves expense shortcut query params through login redirects

## Wallet Balance Reconciliation

Your wallet balance feature now works seamlessly with transfers:

1. **Set initial wallet balance**: e.g., $50 (physical cash you have)
2. **Add transfer from Salary**: +$400
3. **Wallet balance now shows**: $450
4. **Spend $30 on groceries**: -$30 (regular transaction)
5. **Current balance**: $420

The balance always reflects:

- Initial set balance
- Plus: All incoming transfers
- Excluding: Soft-deleted transfers
- Minus: All expense transactions

This maintains accurate reconciliation against your physical wallet.

## Future Enhancements

- [ ] Transfers history view in the UI
- [x] Quick transfer templates (e.g., "Monthly Savings") *(IMPLEMENTED 2026-06-27)*
- [ ] Recurring transfers (auto-transfer on payday)
- [ ] Transfer insights (how much moved between accounts over time)
