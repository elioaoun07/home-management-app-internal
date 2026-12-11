---
slug: wallet-gap-review
title: Wallet review
category: standalone-page
route: /expense/wallet/[accountId]
type: page
parent: expense
children: []
status: active
tags: []
---

# Wallet review

## Tabs

**Balance** shows the last match below the amount. Tap the amount to open the account’s full History, including earlier purchases and transfers. Closing History returns focus to the amount. An open count shows the starting and remaining differences above the statement since the count. Each movement opens its receipt.

**Drafts** lists the signed-in person’s unscheduled drafts for the selected account. Use the account picker to switch Wallets while staying on Drafts. Tap a draft to open its editor. Category tiles appear three across in saved order. If a category has children, they appear two across, with **None** available. A draft opens with its saved choices, including an older hidden category. The Wallet review heading and tabs stay visible as the choices scroll. **Back to drafts** returns to the list. **Confirm** posts the purchase and Undo restores the draft.

## Files

- `src/app/expense/wallet/[accountId]/page.tsx` and `src/app/quick-expense/wallet/[accountId]/page.tsx` open the review for a signed-in user.
- `src/components/expense/AccountBalance.tsx` renders the figures and cash controls.
- `src/components/expense/WalletReviewTabs.tsx` selects Balance or Drafts. `WalletDrafts` in `src/components/expense/DraftsDrawer.tsx` renders the account’s drafts inline.
- `src/components/expense/WalletDraftCategoryPicker.tsx` shows the category and subcategory tiles in the draft editor.
- `src/components/expense/BalanceHistoryDrawer.tsx` supplies the inline statement and receipt views.
- `src/components/expense/WalletReviewNavigation.tsx` preserves the originating form during navigation.

## How to get here

Tap the status or chevron beside the balance on Expense. The review opens on Balance by default. Add `?tab=drafts` to open Drafts directly. Quick Expense supports the same tabs under `/quick-expense/wallet/[accountId]`. While the route loads, the page can immediately show the balance already visible to the signed-in viewer.

## What it links to

Switching tabs updates the current URL. Back returns directly to the originating expense form. On a direct visit, the back arrow opens the corresponding expense entry page.

## Related vault doc

[Balance System](<../../02 - Standalone Modules/Accounts & Balance/Balance System.md>)
