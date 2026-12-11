---
slug: feature-balance
title: Feature · Balance
category: feature
route: n/a
type: feature
parent: null
children: []
status: active
tags:
  - feature-module
---

# Feature · Balance

> Standalone feature module. Hosts hooks/types/utilities. Not directly routable.

## Files

- **Module dir**: `src/features/balance/`

## Hooks

- `hooks.ts` (balance + legacy history), `archiveHooks.ts` (monthly archives; no UI since 2026-12-07), `walletEvents.ts` (`useWalletEvents`, History paging), `useWalletCheck.ts` (cash count and Undo)

## API routes

- `/api/accounts/[id]/balance` · `/api/accounts/[id]/balance/events` · `/api/accounts/[id]/balance/check` · `/api/accounts/[id]/balance/history` · `/api/accounts/[id]/balance/daily`

- `/api/accounts/[id]/balance/check/[checkId]/explain` opens the count and its sources. `/api/transactions/[id]?receipts=wallet` opens linked receipts. `/api/transactions/review-pending` previews an unresolved device request.

## DB tables

- `account_balances`, `account_balance_history`, `account_balance_archives`, `account_daily_summaries`, `wallet_observations`, `wallet_statement_entries`, historical `wallet_cash_counts` and `wallet_count_explanations`, `transactions` and `transfers`

## How to get here

- Used by pages — see "What it links to" or grep imports of `@/features/balance`.

## What it links to

- The amount opens account History on Expense and Wallet review. Both show the last match below the amount. The card’s transfer icon opens Move money, and the status chevron opens the count and its receipts. [Wallet review](wallet-gap-review.md)

## Related vault doc

- `ERA Notes/02 - Standalone Modules/Accounts & Balance/Balance System.md`

## Screenshots

- n/a

## Notes

- BUD-96 (History from domain records) and BUD-97 (expected cash, cash checks) shipped as code 2026-12-07; owner device UAT pending.
