---
created: 2026-03-23
type: feature-doc
module: accounts
module-type: standalone
status: active
tags:
  - type/feature-doc
  - module/accounts
---
# Balance System

> **Module:** `src/features/accounts/`, `src/features/balance/` | **API:** `src/app/api/accounts/[id]/balance/`
> **DB Tables:** `account_balances`, `account_balance_history`, `account_balance_archives`, `account_daily_summaries`
> **Status:** Active

## Overview

The posted balance lives in `account_balances.balance`. On an expense Wallet, expected cash equals posted balance minus unscheduled paid drafts. Scheduled payments and review drafts stay in their own views. Saving a physical count records the amount in hand, including a counted zero.

Reads return the existing forecast under `balance` for recurring clients. Wallet, ERA and the watch use `expected_cash`. Purchase dates place spending in its period. Receipt times and count revisions establish when the app learned about it.

The Wallet card shows the selected account name and expected balance. Tap the amount on Expense or Wallet review to open the account’s full History, including events before the current count. Closing History returns focus to the amount. Both surfaces show the last completed match directly below the balance, for example **now** or **2h ago**. **Never matched** means the Wallet has no recorded match. A dash indicates an unavailable date.

The transfer icon opens Move money with the account selected. The status chevron opens Wallet review. During a count, **short** appears in muted amber and **above** in muted emerald. A zero gap reads **Ready to match**. The review page keeps the starting difference, the remaining gap and the statement since the first count. Tap a movement to inspect its receipt. Back returns to the unfinished expense, including its selected account. A direct visit to the review URL loads the current reconciliation.

On the **Balance** tab, **Count** opens a blank field, **Resume** restores unfinished input and **Matches** records a match or closes an open count. The physical count shows its amount and age, for example **Counted $100 · 2h**, beside its receipt. Wallet tools opens Scheduled payments, Debts and Pending sync.

The **Drafts** tab lists the signed-in person’s unscheduled drafts for the account being reviewed. The account picker also works on this tab. **Already in balance** marks a paid draft included in expected cash. With $150 posted and a $12 paid draft, expected cash is $138. Confirming the purchase leaves expected cash at $138. Undo restores the draft and keeps the same expected cash.

Open a draft to edit its category. The colored tiles follow the saved order for that account. A category with children opens its subcategories, with **None** as an option. An existing hidden choice stays attached until changed. **Back to drafts** returns to the list. Choosing a tile changes the editor selection. **Confirm** posts the draft.

### Writes

The ordinary expense form, both expense editors, draft confirmation and transfer commands commit the financial row, balance changes and audit records in PostgreSQL. Each user action carries an operation ID where retries can arrive independently. Recycle Bin restore revives the original transaction and its applicable money legs. Other money modules using `adjustAccountBalance` get an atomic balance increment plus history. Their own domain writes have separate acceptance gates.

Refresh the affected accounts with `invalidateAccountData`. The cash card and the statement cache belong to the signed-in viewer and account.

The balance response’s `last_matched_at` is the recording time of the latest surviving Matches action. A newer physical count preserves that date. Undo reveals the previous match. A verified absence returns `null`. The route omits the field if the date is unavailable or the Wallet revision changed during the read.

## Balance History (Audit Trail)

The audit stores each posted account change with its signed delta and, when available, its source transaction or transfer. Each transfer has two audit legs. The transfer filter reads the transfer itself once. A failed required history insert rolls back its balance write. Count receipts preserve both the observed and recorded times. The statement uses the recorded position as its opening anchor.

History detail links preserve the selected list and scroll position. The dated history covers older expenses, transfers and legacy adjustments. The new cash statement also accounts for paid draft reservations and their release. A caller must have access to the Wallet. Private chat-origin transactions and their audit receipts belong to their owner.

The `account_daily_summaries` table stores pre-computed daily summaries. The `account_balance_archives` table stores monthly snapshots.

## Cash counts and the Wallet statement

**Save count** records the physical amount and the expected amount at the revision shown on screen. A stale revision returns the latest figures for review. Offline input stays on the device until its owner confirms it against a fresh read.

With a $150 Wallet and a physical count of $100, the ledger stays at $150. Entering a forgotten $40 expense brings expected cash to $110. The card reads **$10 short**. Wallet review also keeps the original $50 shortfall. Recounting updates the physical amount and keeps that starting point. When expected cash reaches $100 the card reads **Ready to match** until Matches closes the task. An early Matches archives the remaining gap. Undo reopens the same task against current cash.

A count, Matches and their Undo produce zero-delta audit rows. Only the financial actions move cash. Recording a paid draft moves expected cash once. Categorizing that draft releases the reservation alongside its posted debit. The statement includes both as one zero-net movement. Earlier history, dated expenses and transfers remain accessible.

Earlier correcting counts retain their receipts, financial effects and linked explanations. Their historical sources can still be reviewed. The database upgrade preserves existing balances and introduces `wallet_observations` for new physical counts.

### Routes

- `GET /api/accounts/[id]/balance` reads the current snapshot. While the observations RPC is missing, the prior authorized read still returns posted and expected cash. `cash_counts_available: false` and a null revision keep the card read-only until the observations migration is available.
- `GET /api/accounts/[id]/balance/events` reads the statement or dated receipt history.
- `POST|DELETE /api/accounts/[id]/balance/check` records or reverses an observation.
- `GET /api/accounts/[id]/balance/check/[checkId]/explain` reads a count receipt. POST and DELETE on this path apply to legacy correction explanations.
- `POST /api/transactions/review-pending` previews the saved purchase and any count overlap against current Wallet data.

See the [Wallet rollout and fixture results](<../../10 - Project Management/Plans/Wallet, transfers and Budget chat.md#deployment-gates>) for the runbook sequence.

## Database

```sql
-- account_balances: one row per account
balance           numeric    -- the baseline value
balance_set_at    timestamptz -- when the baseline was set (used for delta calculation)

-- account_balance_history: change_type constraint
CHECK (change_type IN ('initial_set','manual_set','manual_adjustment',
  'transfer_in','transfer_out','transfer_updated','transfer_deleted',
  'transaction_expense','transaction_income','transaction_deleted',
  'split_bill_paid','split_bill_received','draft_confirmed','correction',
  'transaction','transfer','split_bill','future_payment','debt_settled',
  'statement_import','auto_reconciliation','cash_observed','cash_matched',
  'cash_observation_undone'))
```

## Key Files

- `src/app/api/accounts/[id]/balance/route.ts` — GET (legacy `balance` + Wallet cash fields) / POST (legacy absolute set requires a revision, check ID and local date; older clients must refresh)
- `src/app/api/accounts/[id]/balance/check/route.ts` — cash check POST / Undo DELETE
- `src/app/api/accounts/[id]/balance/events/route.ts` — Wallet History reads
- `src/app/api/accounts/[id]/balance/history/route.ts` — legacy history API
- `src/lib/walletCash.ts`, `src/lib/walletEvents.ts` — pure money and row logic (tested)
- `src/components/expense/AccountBalance.tsx` — Wallet card with offline cache
- `src/components/expense/BalanceHistoryDrawer.tsx` — History views
- `src/features/balance/` — React Query hooks (`walletEvents.ts`, `useWalletCheck.ts`)

## Gotchas

- Balance GET is read-only. Do not write `account_balances` or `account_balance_history` from a refresh path.
- The former auto-reconciliation path is disabled because hidden write-back on app load/refresh can compound bad balances.
- The database commits an edit or deletion with its balance effect. Query invalidation refreshes the display.
- Enter remembered purchases on their actual dates. A new observation tracks the difference against current expected cash.
- `account_balance_history` filters out individual transaction entries by default; pass `?exclude_transactions=false` to include them (debug mode)
- Never build History from `account_balance_history` mirrors: the old Transfers tab did, and 76 of its 100 rows were expenses (BUD-96)
- Cash observations use their own timestamps. They preserve the financial baseline and `account_balances.balance_set_at`.
- The legacy GET `balance` (also minus scheduled payments and review drafts) still feeds the recurring page's "after commitments" figure. The card, watch faces and ERA read `expected_cash`
