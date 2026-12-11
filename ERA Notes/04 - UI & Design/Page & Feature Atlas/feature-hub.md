---
slug: feature-hub
title: Feature · Hub
category: feature
route: n/a
type: feature
parent: null
children: []
status: active
tags:
  - feature-module
---

# Feature · Hub

> Standalone feature module. Hosts hooks/types/utilities. Not directly routable.

## Files

- **Module dir**: `src/features/hub/`

## Hooks

- See files in `src/features/hub/` (typically `hooks.ts` or sub-files)

## API routes

- `/api/hub/messages` sends and reads chat messages. `/api/hub/wallet` reads authorized receipts, binds a Wallet and applies versioned payer or expense actions.

## DB tables

- `hub_wallet_bindings` holds the per-person thread opt-in. `hub_wallet_receipts` links a message to its payer and status. Paid drafts and posted expenses use `transactions`.

## How to get here

- Used by pages — see "What it links to" or grep imports of `@/features/hub`.

## What it links to

- TODO (which pages render this feature's UI)

## Related vault doc

- `ERA Notes/02 - Standalone Modules/Hub/` _(verify path)_

## Screenshots

- n/a

## Notes

- TODO
