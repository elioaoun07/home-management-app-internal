# Accounts & Balance

**Type:** Standalone
**Routes:** part of `/expense`, `/dashboard`, plus `/expense/wallet/[accountId]` and `/quick-expense/wallet/[accountId]` for cash-gap review
**Vault doc:** `ERA Notes/02 - Standalone Modules/Accounts & Balance/`

## What it does

Accounts are financial buckets (`expense`, `income`, `saving`) with a posted balance and audit history. On Expense and Wallet review the balance opens account History, with the last match below it. The card’s transfer icon opens Move money and its status chevron opens review. An open count tracks its starting and current difference until Matches.

## Files at a glance

- **UI (within expense)**:
  - `src/components/expense/AccountBalance.tsx`
  - `src/components/expense/WalletReviewNavigation.tsx` (review links, retained expense form and Back navigation)
  - `src/components/expense/WalletReviewTabs.tsx` and `src/components/expense/DraftsDrawer.tsx` (Balance and Drafts tabs, account-scoped draft editor)
  - `src/components/expense/AccountSelect.tsx`
  - `src/components/expense/NewAccountDrawer.tsx`
  - `src/components/expense/BalanceHistoryDrawer.tsx` (Wallet History: filters, day groups, receipts)
- **Hooks**:
  - `src/features/accounts/hooks.ts`
  - `src/features/balance/hooks.ts`
  - `src/features/balance/archiveHooks.ts`
  - `src/features/balance/walletEvents.ts` (`useWalletEvents`, paged by `next_end`)
  - `src/features/balance/useWalletCheck.ts` (check / Undo with same-ID retries)
- **Pure money logic**: `src/lib/walletEvents.ts` (record → History row, transfer legs, privacy mask) · `src/lib/walletCash.ts` (paid / review / scheduled drafts, expected cash, check delta)
- **API routes**:
  - `src/app/api/accounts/route.ts` (list / create; household-linking pattern lives here — see Hard Rule #13)
  - `src/app/api/accounts/[id]/route.ts`
  - `src/app/api/accounts/[id]/balance/route.ts` (GET: legacy `balance` unchanged + `posted_balance`, `expected_cash`, draft counts)
  - `src/app/api/accounts/[id]/balance/events/route.ts` (GET cash statement and older domain receipts)
  - `src/app/api/accounts/[id]/balance/check/route.ts` (POST check, DELETE Undo)
- **DB tables**: `accounts`, `account_balances`, `account_balance_history`, `wallet_observations` (new physical counts), `wallet_cash_counts` (historical corrections)
- **Balance math**: `src/lib/balance-utils.ts` (account type → balance direction)
- **Cache config**: `BALANCE = 5 min` staleTime in `src/lib/queryConfig.ts`

## Common edit scenarios

- **"Change how an account is created"** → `src/components/expense/NewAccountDrawer.tsx` + `src/app/api/accounts/route.ts` (zod schema).
- **"Edit balance card UI"** → `src/components/expense/AccountBalance.tsx`.
- **"Change account type behavior"** → `src/lib/balance-utils.ts` decides whether a transaction adds or subtracts. CHECK constraints in `migrations/schema.sql` enforce the enum.
- **"History drawer rendering"** → `src/components/expense/BalanceHistoryDrawer.tsx` + `src/lib/walletEvents.ts` (rows) + `src/app/api/accounts/[id]/balance/events/route.ts` (reads). Monthly view: `src/features/balance/archiveHooks.ts`.
- **"Count the Wallet or close a gap"** → `src/components/expense/AccountBalance.tsx`, `src/features/balance/useWalletCheck.ts`, `src/app/api/accounts/[id]/balance/check/route.ts`, `migrations/2026-12-10_wallet-observations.sql`.

## Gotchas

- The household-linking pattern (Hard Rule #13) was first written in `src/app/api/accounts/route.ts` — use it as the canonical reference.
- Balance must update via the hook's optimistic mutation; don't read from `transactions` directly.
- Account type (`expense`/`income`/`saving`) affects sign — read `balance-utils.ts` before changing math.
- History never reads `account_balance_history` mirrors of transactions/transfers: one row per transaction id or transfer id; the audit table supplies only checks and manual edits.
- The legacy GET `balance` (stored − all drafts − all scheduled) still feeds the recurring page and expense form. The card's big number is `expected_cash` (posted − paid drafts only). Don't swap one for the other.

## Connected modules

- **Transactions** ([./transactions.md](./transactions.md)) — the form picks an account.
- **Recurring Payments** ([./recurring-payments.md](./recurring-payments.md)) — auto-debit an account on schedule.
- **Transfers** ([./transfers.md](./transfers.md)) — moves between accounts.
- **Analytics** ([./analytics.md](./analytics.md)) — net worth aggregates account balances.
- **Household Sharing** ([../junction/household-sharing.md](../junction/household-sharing.md)) — partner accounts are visible.
