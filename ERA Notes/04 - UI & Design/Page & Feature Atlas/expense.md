---
slug: expense
title: Expense
category: main-tab
route: /expense
type: page
parent: null
children: []
status: active
tags: []
---

# Expense

> Mobile-first precision form for entering expenses, checking balances, and
> launching transfer or quick-entry flows.

## Files

- **Page**: `src/app/expense/page.tsx`
- **Main component**: `src/app/expense/ExpenseClientWrapper.tsx`
- **Sub-components**:
  - `src/components/expense/MobileExpenseForm.tsx`
  - `src/components/expense/NfcWalletTransferPrompt.tsx`
  - `src/components/expense/AccountBalance.tsx` (Balance card: number → History, pencil, transfer arrow)
  - `src/components/expense/BalanceHistoryDrawer.tsx` (History)

## Hooks

- `useMyAccounts()` resolves user-owned accounts for form/account shortcuts.
- `useCreateTransfer()` powers the Salary -> Wallet URL/NFC transfer prompt.
- `useWalletEvents()` and `useWalletCheck()` (`src/features/balance/`) power History and the pencil.

## API routes

- `/api/accounts`
- `/api/transfers`
- `/api/accounts/[id]/balance` (GET)
- `/api/accounts/[id]/balance/events` (History)
- `/api/accounts/[id]/balance/check` (POST check, DELETE Undo)

## DB tables

- `accounts`
- `account_balances`
- `account_balance_history` (checks only in History)
- `transfers`
- `transactions`

## How to get here

- Direct URL: `/expense`
- Direct wallet refill shortcut: `/expense?transfer=salary-wallet`
- Optional shortcut params: `from`, `to`, `amount`

## What it links to

- Transfer activity/history through the transfers feature.
- Balance number → **History** drawer: All / Expenses / Transfers. Every row opens its transaction or transfer detail; closing it returns to the same tab.
- Balance card arrow → transfer dialog with this account as source.
- Login redirects preserve `/expense` shortcut query params.

## Related vault doc

- `ERA Notes/02 - Standalone Modules/Transactions/`
- `ERA Notes/02 - Standalone Modules/Accounts & Balance/Account Transfers.md`

## Screenshots

- `expense-mobile.png`
- `expense-desktop.png`

## Notes

- `/expense?transfer=salary-wallet` opens the mobile expense form with a small
  Salary -> Wallet transfer prompt. Account IDs are resolved from the signed-in
  user's own account names instead of being encoded in the URL.
- Balance card (BUD-97, simplified 2026-12-07): the number is cash after drafts
  already paid. **Matches** logs a check; the pencil enters the real amount
  and posts only the difference. Both have Undo; both hidden offline.
