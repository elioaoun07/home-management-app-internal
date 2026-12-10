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

Each account tracks its balance using a **baseline + dynamic delta** model. A user manually sets a balance (the baseline), and the current balance is calculated in real time by summing all transactions since that baseline date.

## Architecture

### Balance formula

```
Current Balance = Initial Balance ± SUM(transactions WHERE date >= balance_set_at::date)
```

- `expense` accounts: transactions **subtract** from balance
- `income` / `saving` accounts: transactions **add** to balance

### Why `date` not `inserted_at`

Balance calculation uses the transaction's `date` (when it occurred), not `inserted_at` (when it was entered). This prevents backdated transactions from corrupting the current balance.

```
Example: Balance set Nov 21 @ 7PM ($40)
- You add a $5 transaction dated Nov 21 @ 6PM on Nov 22
- Using inserted_at (Nov 22) → incorrectly INCLUDED → wrong balance
- Using date (Nov 21 before 7PM) → correctly EXCLUDED → balance stays $40
```

### Key API endpoint

`GET /api/accounts/[id]/balance` — read-only. `balance` keeps its legacy meaning (stored − every draft − every scheduled payment; the recurring page and expense form read it). Since BUD-97 it also returns `initialized`, `posted_balance`, `expected_cash`, paid/review draft totals and counts, and the first 20 unscheduled drafts with a `status`. See **Wallet cash** below.

`POST /api/accounts/[id]/balance` — sets new baseline, stamps `balance_set_at = now()`. Also accepts `balanceSetAt` (override the stamped timestamp) and `restoreHistoryId` (undo path — see Reconciliation Checkpoint below) for the Undo flow on the reconciliation toast.

**Important**: Transaction and transfer API routes update the stored running balance immediately for responsive reads. GET/refresh paths must never mutate money. Any balance repair must be explicit and user-initiated.

### Query invalidation

After any transaction create/edit/delete, call:
```typescript
queryClient.invalidateQueries({ queryKey: ["account-balance", accountId] });
```

## Balance History (Audit Trail)

The `account_balance_history` table logs every non-transaction balance event.

### What gets logged
- `transfer_updated` / `transfer_deleted` - transfer edits and undo/delete reversals
- `statement_import` - bulk imported statement rows summarized per affected account
- `initial_set` / `manual_set` — user sets balance
- `manual_adjustment` — delta adjustment
- `transfer_in` / `transfer_out` — transfers between accounts
- `reconciliation` — manual fix with discrepancy explanation

### What does NOT get logged
Individual transactions are **not** logged here (too noisy). Instead, they appear in the **Daily Tab** as summarized entries.

### Wallet History (BalanceHistoryDrawer) *(BUD-96, 2026-12-07)*

`GET /api/accounts/[id]/balance/events?filter=all|expenses|transfers|checks&direction=in|out&end=YYYY-MM-DD&days=31` builds rows from **domain records**, one per transaction id or transfer id (`src/lib/walletEvents.ts`). `account_balance_history` supplies only checks (`initial_set`, `manual_set`, `manual_adjustment`) and other non-mirror rows; its per-transaction and per-transfer mirrors never appear. Filters run per account **before** any limit, and `next_end` (the newest earlier date with a match) pages back, so an old refill behind 150 household transfers stays reachable.

| Tab | Content |
|---|---|
| **All** | Expenses + transfers + checks for this account |
| **Expenses** | Posted, non-deleted transactions (no debt returns) |
| **Transfers** | Transfers touching this account only |

*Simplified 2026-12-07 after owner feedback:* no balance box, check panel, refresh, Checks/Monthly tabs, In/Out chips or date picker. Each day is one card (date, total when it has 2+ rows); a row is icon + title + one subtitle + amount: expenses show a category-colour dot, transfers "To/From <account>", checks "Balance matched $X" / "Balance corrected". Content is capped at `max-w-lg` so desktop doesn't stretch. **Older** pages back. The API still accepts `filter=checks` and `direction`.

- A transfer row shows this account's leg (`getTransferDeltas`): fee and returned amount in the source currency, `to_amount` on the destination. Day totals appear only when the day has one currency.
- A partner's private account in a transfer is masked as "Private account" unless the viewer is a party, owns it, or it is public. Private expenses are excluded for non-owners.
- Tapping a row opens `TransferDetailModal` or `TransactionDetailModal` straight from the row (each expense event carries the detail fields, so there is no second read); closing it reopens History on the same tab and refreshes it.
- Rows: `walletEvents.ts`; reads: `balance/events/route.ts`; hook: `src/features/balance/walletEvents.ts` (first page cached 24 h in localStorage for offline).

The `account_daily_summaries` table stores pre-computed daily summaries. The `account_balance_archives` table stores monthly snapshots.

## Reconciliation Checkpoint *(added 2026-06-16)*

`balance_set_at` doubles as **"last time the user manually checked/verified the balance against their real wallet."** This works because `adjustAccountBalance()` (`src/lib/balance.ts`) — the function every transaction/transfer/split/auto-reconciliation goes through — updates `balance` and `updated_at` but **never** `balance_set_at`. Only two manual routes move it: `POST /api/accounts/[id]/balance` (Edit-balance pencil) and `POST|DELETE /api/accounts/[id]/balance/check` (Matches / Correct / Undo, below). The card shows it as "Checked _X ago_", red and pulsing after `RECONCILE_STALE_DAYS` (7).

## Wallet cash and checks *(BUD-97, 2026-12-07)*

`src/lib/walletCash.ts` classifies every unscheduled draft on the account:

- **paid** — expense account, amount > 0, not a debt return: the cash already left. **Expected cash = posted − paid drafts.**
- **review** — anything else unscheduled (income account, debt return, ≤ 0). Not subtracted; still in the drafts list.
- **scheduled** — a draft with `scheduled_date` (future payment). Never in the card's figure.

The card's number is this figure, labelled just "<Account> Balance". Worked example (one $12 paid draft, one $8 future payment): open $100 posted / $88 shown → save 88 (a check) $100/$88 → save 86 $98/$86 → post the $12 draft $86/$86 → Undo the $2 correction $88/$88.

### Card *(simplified 2026-12-07)*

Two actions. **Matches** (pill beside "Checked X ago") logs a check, no money moves. The **pencil** is for when it doesn't match: it opens prefilled with the shown figure and posts only the difference (shown under the field, e.g. −$6.00); saving it unchanged is also a check. Both go through the check route below with an Undo toast. No reason field, no breakdown. Offline the pencil is hidden. The placeholder reads the last full figures (`wallet-cash-<id>`) so the number never flashes the legacy value.

### Check route

`POST /api/accounts/[id]/balance/check` — body `{check_id, mode: match|correct, counted?, seen_posted, seen_expected, note?, local_date}`.

1. Same `check_id` already in history → replay the stored result (retries are idempotent).
2. Posted or expected changed since the card was read → **409 `changed`** with the new figures; the UI shows them before accepting the count.
3. Delta = counted − expected (0 for a match), applied once in one CAS row update (`balance` + `balance_set_at`, guarded by `.eq("balance", seen)`). No row yet → insert with `initial_set` (an unset opening balance is not a genuine zero).
4. History row `id = check_id`, `is_reconciliation`, `expected_balance`, `discrepancy_amount = delta`. If that insert fails, the balance write is reverted (CAS) and the failure goes to `error_logs`.
5. `balance_set_at` stamps are strictly increasing, so "latest check" is unambiguous.

`DELETE` (Undo) `{check_id, previous_balance_set_at}` — only while this check is still the latest (`balance_set_at` = its `created_at`; otherwise **409 `superseded`**). Applies the inverse delta to the *current* balance, so a spend posted after the check survives, restores the previous checkpoint, then deletes the history row. Missing row → `{undone: true, replay: true}`.

Client: `useWalletCheck` sends with `safeFetch` (`timeoutMs` 15 s) and retries timeouts/5xx with the **identical body**. Refreshing, opening History or a chat message never marks the Wallet checked.

**Known limit:** a check is still two writes (balance row, then history row) with a compensating revert, not one transaction. BUD-63's atomic RPC would remove that window.

### Legacy reconcile POST

`POST /api/accounts/[id]/balance` (absolute set, `is_reconciliation`, `balanceSetAt`, `restoreHistoryId`) still exists for older clients. No current UI calls it: the card's pencil uses the check route.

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
  'statement_import','auto_reconciliation'))
```

## Key Files

- `src/app/api/accounts/[id]/balance/route.ts` — GET (legacy `balance` + Wallet cash fields) / POST (legacy absolute set, no UI caller)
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
- Deleting or editing a transaction automatically updates the balance (via query invalidation)
- When offline, `AccountBalance` reads the full figures from localStorage (`wallet-cash-<id>`) and shows "Cached · <age>"; the pencil is hidden
- Setting balance creates a clean baseline — all transactions before `balance_set_at::date` are ignored
- `account_balance_history` filters out individual transaction entries by default; pass `?exclude_transactions=false` to include them (debug mode)
- Never build History from `account_balance_history` mirrors: the old Transfers tab did, and 76 of its 100 rows were expenses (BUD-96)
- Only the check route moves `balance_set_at` from the UI (the legacy POST can too, but nothing calls it). `adjustAccountBalance()` never does
- The legacy GET `balance` (also minus scheduled payments and review drafts) still feeds the recurring page's "after commitments" figure and the watch views. The card and ERA read `expected_cash`
