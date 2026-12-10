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

- `hooks.ts` (balance + legacy history), `archiveHooks.ts` (monthly archives; no UI since 2026-12-07), `walletEvents.ts` (`useWalletEvents`, History paging), `useWalletCheck.ts` (pencil save / Undo)

## API routes

- `/api/accounts/[id]/balance` · `/api/accounts/[id]/balance/events` · `/api/accounts/[id]/balance/check` · `/api/accounts/[id]/balance/history` · `/api/accounts/[id]/balance/daily`

## DB tables

- `account_balances`, `account_balance_history`, `account_balance_archives`, `account_daily_summaries`; History also reads `transactions` and `transfers`

## How to get here

- Used by pages — see "What it links to" or grep imports of `@/features/balance`.

## What it links to

- `/expense` Wallet card (`AccountBalance.tsx`) and its History drawer (`BalanceHistoryDrawer.tsx`)

## Related vault doc

- `ERA Notes/02 - Standalone Modules/Accounts & Balance/Balance System.md`

## Screenshots

- n/a

## Notes

- BUD-96 (History from domain records) and BUD-97 (expected cash, cash checks) shipped as code 2026-12-07; owner device UAT pending.
