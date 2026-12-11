---
slug: expense
title: Expense
category: main-tab
route: /expense
type: page
parent: null
children: [wallet-gap-review]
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
  - `src/components/expense/AccountBalance.tsx` (Wallet balance, physical counts and account actions)
  - `src/components/expense/BalanceHistoryDrawer.tsx` (History)
  - `src/components/expense/TransferDialog.tsx` (Move money: My accounts / To partner / From partner)
  - `src/components/expense/TransferRequestSheet.tsx` (global, mounted in `DeferredComponents.tsx`: the payer's Send / Decline sheet for a partner's money request, BUD-98)

## Hooks

- `useMyAccounts()` resolves user-owned accounts for form/account shortcuts.
- `useCreateTransfer()` powers the Salary -> Wallet URL/NFC transfer prompt.
- `useTransferRequests()`, `useCreateTransferRequest()` and `useAnswerTransferRequest()` (`src/features/transfers/requests.ts`) power money requests.
- `useWalletEvents()` and `useWalletCheck()` (`src/features/balance/`) power History and cash checks.

## API routes

- `/api/accounts`
- `/api/transfers`
- `/api/transfers/requests` (GET, POST ask) and `/api/transfers/requests/[id]` (POST approve / decline / cancel / reopen)
- `/api/accounts/[id]/balance` (GET)
- `/api/accounts/[id]/balance/events` (History)
- `/api/accounts/[id]/balance/check` (POST check, DELETE Undo)

## DB tables

- `accounts`
- `account_balances`
- `account_balance_history` (checks only in History)
- `transfers`
- `transfer_requests`
- `transactions`

## How to get here

- Direct URL: `/expense`
- Tap the Wallet status or its chevron for [Wallet review](wallet-gap-review.md).
- Direct wallet refill shortcut: `/expense?transfer=salary-wallet`
- Optional shortcut params: `from`, `to`, `amount`

## What it links to

- Transfer activity/history through the transfers feature.
- Tap the Wallet amount to open the account’s History. Closing a receipt returns to the same tab. Closing History returns focus to the amount.
- The transfer icon on the expense card opens Move money for the selected account. **From partner** lets you request money. Open requests appear above the form with a Cancel action. Declined requests stay visible for a week.
- Wallet review has **Balance** and **Drafts** tabs. Drafts shows entries for the account being reviewed. **Wallet tools** opens Scheduled payments, Debts and Pending sync.
- A partner's request opens a bottom sheet on any page: amount, note, From (your same-currency accounts) and To (theirs), both editable → **Send** posts the household transfer, **Decline** moves nothing. Closing it hides it until the next load.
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
- The last match appears below the amount, including a match made today. An open count shows the remaining gap with a word and a color for its direction. Wallet review also shows the starting gap and receipts. Back restores the unfinished expense.
