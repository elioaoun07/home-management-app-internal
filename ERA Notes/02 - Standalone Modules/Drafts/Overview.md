---
created: 2026-03-23
type: overview
module: drafts
module-type: standalone
tags:
  - type/overview
  - module/drafts
---

# Drafts

> **Source:** `src/features/drafts/`
> **Type:** Standalone

## Docs in This Module

_No dedicated docs yet — add feature documentation here._

## Two draft concepts — don't confuse them

| | Draft **transactions** | Draft **schedule items** |
|---|---|---|
| Table | `transactions` with `is_draft=true` (via `/api/drafts`) | `items` with `status='draft'` |
| Created by | Voice entry, incomplete expense form, future-dated bulk-convert rows | Unconfirmed bulk-convert reminder rows (Hub Chat "Multi-add") — added 2026-06-16 |
| Review UI | The Drafts tab in Wallet review lists the signed-in person’s unscheduled drafts for the selected account. [Wallet review](<../../04 - UI & Design/Page & Feature Atlas/wallet-gap-review.md>) | `src/components/items/DraftRemindersDrawer.tsx`, badge pill in `ItemsDashboard.tsx` header |
| Confirm path | `useConfirmDraft()` calls `PATCH /api/drafts/[id]`. The `wallet_confirm_draft` command posts the existing row. Undo restores its draft state and reverses the posting. | `useUpdateItem()` → sets `status:'pending'` on the same row (no new row) |
| Notifications | N/A | Draft items never get auto-created push alerts — suppressed in `useCreateReminder`/`useCreateEvent`/`useCreateTask` while `status==='draft'` (see `src/features/items/useItems.ts`) |
| Excluded from normal lists by default | Posted transaction lists exclude rows with `is_draft=true`. | Yes — `get_schedule_bundle` RPC takes `include_drafts` (default `false`); `useItems()` excludes drafts unless `{ includeDrafts: true }` is passed |

Migration: `migrations/2026-06-16_draft-item-status.sql` (adds `'draft'` to the items status enum).
