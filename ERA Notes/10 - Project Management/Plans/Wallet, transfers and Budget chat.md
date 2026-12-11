---
created: 2026-12-07
updated: 2026-12-11
type: plan
status: active
owner: Elio
evidence_cutoff: "2026-12-10, f39088b8 plus the locally verified Wallet implementation."
---

# Wallet, transfers and Budget chat

## Implementation and rollout, 10 December

The candidate is in the working tree. The Wallet card, History, count receipts, ordinary expense and draft commands, household handoffs, and Budget chat now share references to the underlying financial records. The first explicit count opens the new statement. Earlier dates continue to use the existing history.

| Local verification | Observed result |
|---|---|
| Count $100 against $150, then enter two remembered purchases of $40 and $10 | Saving the count leaves expected cash at $150. The purchases bring it to $110 and then $100. The original $50 shortfall remains visible until Matches. |
| Give $50, buy $40, return $10 | With starting Wallets of $100 and $20, the ending Wallets are $60 and $20. Both people can open the handoff. The purchase accounts for the $40 spent. |
| Retry create, delete and restore from two PostgreSQL 17 connections | One $12 purchase from $100 ends at $88. Concurrent deletes return $100. Concurrent restores return $88, with three posted audit rows across those commands. Two connections also repeated the same partner handoff, edit, delete and Undo. Each command produced one operation and two legs. A separate transfer fixture forces the second leg's audit insert to fail and verifies full rollback. |
| Blue and pink mobile fixtures | Cash-count receipts and the expense form were exercised at phone widths. A count-overlap response retained the entry. The payer alone saw matching purchase details and could choose Already logged. Wallet History returned to its Transfers tab after a receipt closed. A double tap on Return issued one request. |

The preceding Wallet rollout passed its 159 focused checks. The SQL fixtures also checked that revoking a household link prevents changes to a formerly accessible account. Run the isolated database flows with `pnpm exec vitest run tests/wallet/commands.test.ts` and the two-connection race with `node tests/wallet/concurrency.mjs` using a locally cached PostgreSQL 17 image.

The observation revision passed 1,875 application and Wallet tests across 149 files, with three skipped. Two PostgreSQL 17 connections repeated the same count, raced a stale Matches tap against the $40 purchase, replayed the purchase and retried Matches. They produced one debit and preserved both the $100 physical count and the $110 expected balance. The upgrade fixture also preserved a pre-existing correcting count and its linked purchase.

### Mobile UI revision

In the 10 December version, the selected account name opened the picker. The card showed a large expected amount, the last physical count and a labeled Count cash button. Matches, Move money and History had named icon buttons. A fresh count started blank. The card showed the original gap once and added the current gap when it changed.

Blue and Pink Chromium fixtures at 320 px and 390 px exercised blank counts, reload and resume, icon hit areas, receipts, zero-gap progress, Matches and Undo. A phone fixture backed by local PostgreSQL (PGlite) entered $40 and $10 through the expense form. It observed $150 → $110 → $100 on a single page load and found one transaction per purchase. Physical phone acceptance is pending.

### Deployment gates

1. Before deploying the new routes, the owner verifies the November balance-history constraint and preflight in [atomic Wallet transfers](<../../../migrations/2026-12-10_atomic-wallet-transfers.sql>). Apply that runbook first.
2. Apply [expenses](<../../../migrations/2026-12-10_wallet-expenses.sql>), [counts](<../../../migrations/2026-12-10_wallet-counts.sql>), [statement](<../../../migrations/2026-12-10_wallet-statement.sql>), [chat](<../../../migrations/2026-12-10_wallet-chat.sql>) and [cash observations](<../../../migrations/2026-12-10_wallet-observations.sql>) in that order. An observations run that failed on `hub_wallet_receipts` rolled back. After chat succeeds, rerun the full observations file.
   - Partner money requests additionally require [transfer requests](<../../../migrations/2026-12-10_transfer-requests.sql>) after atomic Wallet transfers. This file creates `public.transfer_requests` and `public.wallet_transfer_request(uuid,text,jsonb)`. If both exist and PostgREST still reports PGRST205, run `NOTIFY pgrst, 'reload schema';` in the same project.
3. Deploy with `WALLET_CHAT_POSTING` and `WALLET_SHARED_PAYER_POSTING` off. Accept the Wallet and handoff flows on both household phones. Roll out private capture in the selected Budget thread after BUD-63, BUD-64, HUB-67 and HUB-120 are accepted. Accept private capture and BUD-91 before enabling the separate shared switch and opting in a shared thread. The source, actor and receipt checks stay on for retries.
4. Verify the first explicit count and a new receipt on each phone. Keep the earlier account history for investigations. Pre-existing discrepancies still need real evidence from the owner.

## Recommended design · 10 December

**The Wallet should tell you how much cash you expect to find, when you last counted it, and exactly how you got from that count to today.** You should be able to count the cash even if you have forgotten a purchase. When you remember it, the app should let you finish the story without taking the money out a second time.

### What to keep from the revamp

The first pass separated real transfer records from the general balance audit. The next pass fixed expense receipts that failed to open and simplified History to All, Expenses and Transfers. The owner then reported that confirming a match had become undiscoverable. The December 7 card had **Matches** again, a pencil for a different count, and a tappable amount. Both Budget slices have implementation receipts with phone acceptance pending. At that review, the private classifier had fixture coverage and shared payer tagging was pending. [December review and revisions](<../Budget/Budget — Master Book.md#bud-96>) · [Current card](<../../../src/components/expense/AccountBalance.tsx#L438>) · [Hub status](<../Hub & ERA/Hub & ERA — Master Book.md#hub-127>)

### The Wallet you open

Expense shows the balance below the account name. The age of the last match sits directly below the balance on both Expense and Wallet review, including a match made today. A first-time Wallet and an unavailable date have distinct labels. The status chevron opens Wallet review. Back returns to the unfinished expense.

| On the phone | How to use it |
|---|---|
| **Wallet · $150** | Tap the amount for the account’s History on either screen. Closing History returns focus to the amount. |
| **Count** | Enter the amount in hand and tap **Save count**. A fresh field starts empty. **Resume** reopens an unfinished entry. |
| **$10 short** | The status shows the current difference in words and color. Wallet review keeps the starting $50 gap and the movements recorded since the count. |
| **Matches** | The checkmark beside Count records a match or closes the active count. The receipt keeps the original physical count and final difference. Undo reopens it. |
| **Drafts** | Switch from Balance to Drafts to finish a draft for the Wallet you are reviewing. Undo restores a confirmed draft. |
| **Wallet tools** | Open Scheduled payments, Debts or Pending sync. |

The **Move money** icon opens the transfer form with this Wallet selected. The NFC shortcuts also open it. Put scheduled bills in commitments. Put a paid purchase that needs a category directly in History with **Add category**. Keep debt totals, forecasts and processing details off the face of the Wallet. A slow or offline read can show a dated last-known figure. A count entered offline keeps its original time for review against the refreshed Wallet.

**History should read like a receipt for the number on the card.** Start at the last count. Show rows such as “Coffee · Needs category −$12”, “From partner +$25”, and “Cash counted $82 · $6 short”. Every relevant row opens its receipt, including counts and uncategorized purchases. Each receipt explains the effect on this Wallet and links related actions. Closing it returns to the same row. Keep the familiar filters. Use a running balance only where the viewer can see the contributing facts and the opening figure is trustworthy. Keep a dated purchase in the period it happened, with its later recording time and any count it explains visible in the receipt.

### The forgotten purchase

| What happens | Expected cash | What History explains |
|---|---:|---|
| The Wallet reads $150. You count $100 and tap **Save count**. | $150 | Last counted $100. The original gap is $50 short. |
| Enter the forgotten $40 expense in the normal form. | $110 | One $40 purchase. The same count now shows $10 short. |
| Enter the other $10. | $100 | The gap reaches zero. The original $50 shortfall remains visible. |
| Tap **Matches**. | $100 | The progress line disappears. Last counted and the count receipt stay available. |
| Undo **Matches**. | $100 | The same count reopens with its original $50 shortfall and current zero gap. |

A recount during the same task updates the physical amount while preserving the starting gap. Matches can also close a partial investigation. Its receipt preserves the actual count and outstanding gap. A paid draft moves expected cash once. Categorizing it later keeps the same expected cash. A transfer moves each Wallet by its own leg. Earlier correction receipts retain their recorded financial effects and links.

### Money between partners

Give the normal transfer one job. Pick **From**, **To**, **Amount** and send. Both parties open the same receipt. The sender sees “To [partner]” and the recipient sees “From [sender]”. **Seen** can update receipt status. A later return opens from that receipt and records the cash that actually came back.

| Event | Your Wallet | Partner’s Wallet | Household spending |
|---|---:|---:|---:|
| Start | $100 | $20 | $0 |
| Give your partner $50 | $50 | $70 | $0 |
| They buy groceries for $40 | $50 | $30 | $40 |
| They return $10 in change | **$60** | **$20** | **$40** |

If your partner merely keeps $40 and hands $10 back, the same handoffs end at $60 and $60, with zero spending. The app needs the purchase to distinguish those stories. From the handoff receipt the payer can log groceries or link the purchase they already entered. A reimbursement for something the partner paid from their own cash is also a transfer linked to the original purchase. Real third-party fees need an explicit amount and account. Keep historical net transfers readable as recorded. For supported exchanges show both currency amounts on the receipt. Reject unsupported cross-currency handoffs before either balance moves. [Current handoff form](<../../../src/components/expense/TransferDialog.tsx#L131>) · [Current transfer arithmetic](<../../../src/lib/balance-utils.ts#L54>)

### What chat is allowed to do

In an opted-in private Budget thread, typing `$12 coffee` into a configured USD Wallet offers **Log $12 · My Wallet** on the send control. That one tap authorizes the displayed action and returns the receipt. **Send as message** stays available. A deliberate paid capture missing a category shows **Needs category** in the thread and in Wallet History on the same purchase. A price quote, negation, future plan, third-party payer or AI-only guess can stay a message or open review. The binding uses the owner's chosen account ID and currency.

In shared chat **Who paid?** uses each person's name and fixed color on both phones. The sender may nominate a payer. An unassigned message has zero cash effect. With the payer's own shared-draft opt-in, a clear paid entry reserves cash once in that Wallet. A likely existing purchase, unconfigured Wallet or ambiguous tag waits for review with zero effect. The payer alone can **Post**, choose **Already logged** and select their existing receipt, mark a match as a **Separate expense**, or dismiss. Retagging before posting moves the single reservation. On $70 with $20 of groceries already posted, tagging, matching and undoing just the link all leave the payer at $50. The sender sees payer, amount and shared status. Private descriptions, source links and the payer’s list of candidate purchases belong to the payer.

### Why the earlier fixes were insufficient

| Local evidence as of 10 December | Consequence |
|---|---|
| Expected cash subtracts paid drafts, currently inferred from positive unscheduled expense drafts. History requests only posted transactions. Ordinary creation accepts a past date and then debits the current stored balance. [Cash calculation](<../../../src/lib/walletCash.ts#L69>) · [History read](<../../../src/app/api/accounts/[id]/balance/events/route.ts#L99>) · [Expense write](<../../../src/services/transaction.service.ts#L551>) | Money can disappear from the headline before the corresponding row appears. Entering a receipt after correcting the cash can charge the Wallet twice for the same real-world loss. |
| Transfers already reuse a client ID and compare-and-swap protects concurrent updates to one balance. The transfer row is inserted first. Each leg and its audit are separate writes. Draft promotion similarly changes status before the debit. [Transfer write](<../../../src/app/api/transfers/route.ts#L342>) · [Balance writer](<../../../src/lib/balance.ts#L97>) · [Draft confirmation](<../../../src/app/api/drafts/[id]/route.ts#L59>) | A lost response and a partial write need different handling. Finding a receipt ID alone cannot prove that both balances and History agree. |
| Two local probes using the existing check route fixture reproduced a lost-response retry followed by Undo retaining the wrong check time, and Undo of a first count leaving an initialized balance row. Undo of draft confirmation currently calls transaction deletion. [Check replay](<../../../src/app/api/accounts/[id]/balance/check/route.ts#L199>) · [Check inverse](<../../../src/app/api/accounts/[id]/balance/check/route.ts#L370>) · [Draft Undo](<../../../src/features/drafts/useDrafts.ts#L303>) | Undo must restore the meaning of the exact action. Undoing categorization restores the paid draft. Deleting an actual purchase is a separate action. |
| Manual chat conversion saves the expense before its message link and omits private visibility. The online send path broadcasts full message data to a household channel. The balance response includes draft descriptions from an account-level read. [Conversion](<../../../src/components/hub/AddTransactionFromMessageModal.tsx#L142>) · [Transaction visibility default](<../../../src/services/transaction.service.ts#L489>) · [Household broadcast](<../../../src/features/hub/hooks.ts#L1139>) · [Balance response](<../../../src/app/api/accounts/[id]/balance/route.ts#L113>) | Privacy must hold across receipts, notifications, realtime, balance details and offline caches. These are code findings. Exposure on either phone is unverified. |

### Delivery recommendation

1. **Prove the writes and protect private details.** Extend the existing Budget write paths. Persist an operation ID before the first send. In one database transaction authorize the action, claim its source where applicable, write the domain record, all affected balance legs, and the required receipt/history. Replays with an identical authorized request return its result. A changed payload under that ID conflicts. Use a Wallet revision that covers changes to paid drafts as well as posted money. Undo records a linked reversal and keeps the original idempotency key. A timeout shows **Pending** and resumes by that ID after relaunch. Repair the known conversion, realtime and read-projection privacy paths before enabling private capture. Reuse this boundary for form, NFC, Hub and offline replay. [BUD-63](<../Budget/Budget — Master Book.md#bud-63>) · [BUD-64](<../Budget/Budget — Master Book.md#bud-64>) · [HUB-120](<../Hub & ERA/Hub & ERA — Master Book.md#hub-120>)
2. **Ship one Wallet that explains itself.** Derive the headline, its timeline and its receipts from the same authorized set of cash effects and count versions. Use the existing transaction, transfer and balance-history records and stable IDs. Record whether a capture is paid, planned or awaiting review at its source. Preserve existing effects at cutover and flag ambiguous older records for review. Qualify forecasts separately on other surfaces that use the legacy balance field. A failed read gives last-known cash with its age, or an unavailable state, and keeps a count pending. The first new explicit count is a reliable starting point for the running history. Older receipts stay accessible without inventing historical balances. [BUD-96](<../Budget/Budget — Master Book.md#bud-96>) · [BUD-97](<../Budget/Budget — Master Book.md#bud-97>)
3. **Resolve missing entries and partner cash on that timeline.** Use the ordinary purchase or handoff action. Each committed money movement updates the open physical count. Preserve historical correction receipts and their links. Record returns against the relevant handoff.
4. **Turn on chat in the original dependency order.** Private first, after BUD-97, BUD-64, HUB-67 and HUB-120 satisfy their gates. Manual conversion, Multi-add and reconnect must agree on one financial claim per source across both actors. Shared comes after private capture and BUD-91. Use the same authorized receipt projection for History, Activity, notifications and chat. [HUB-67](<../Hub & ERA/Hub & ERA — Master Book.md#hub-67>) · [HUB-127](<../Hub & ERA/Hub & ERA — Master Book.md#hub-127>) · [HUB-128](<../Hub & ERA/Hub & ERA — Master Book.md#hub-128>)

**Release test.** Replay both tables above with two fixture users, then repeat with a lost response, an app restart, simultaneous confirms and a write failure between transfer legs. Verify real SQL rollback in an isolated database. Include a paid draft promoted and then undone, a scheduled payment, a known zero and an uncounted Wallet. Check a $10 shortfall partly explained by a $6 receipt, a receipt larger than the remaining difference, two genuine identical purchases, and a missed transfer where only one side was already counted. Run both payer colors, sign-out/sign-in and offline history against private fixture text. On two phones, each person should be able to find a purchase and a transfer, explain today's cash from the last count, and fix yesterday's omission without re-entering anything twice.

**Evidence boundary.** The 10 December review used the original request and both follow-ups, the local working tree and fixture runs. Twelve existing Wallet, transfer, balance, chat-parser and join-hint suites passed, 122 tests in total. Separate local probes exposed the two check inverses above and the parser offering to post a price quote or negated purchase. Database rollback, candidate deployment and two-phone acceptance remain open. This revision is a proposal.

## Original December 7 design and acceptance

The following sections preserve the December 7 brief. For all new cash counts, the December 10 observation flow and acceptance example above supersede the original correction behavior. [Budget checklist](<../Budget/4 - Checklist.md>) · [Hub checklist](<../Hub & ERA/4 - Checklist.md>)

## What it would feel like

| When you… | What should happen |
|---|---|
| Count your cash and it matches | Tap **Matches $88** on the Wallet card. “Checked just now” appears. No amount to enter. |
| Count $86 instead | Tap **Correct**, enter **86**, see **−$2**, then **Save**. A note is optional. Undo reverses that correction. |
| Look for a transfer | Tap **Transfers** on the Wallet. Read **Savings → Wallet · +$25 · 7 Dec**. Tap the row for the receipt. |
| Send “$12 coffee” in your private Budget chat | With Wallet capture enabled, a complete, unambiguous entry previews **Log $12 · My Wallet** on Send. One send logs it. A paid expense still missing its category shows **Draft · $12** and updates expected cash immediately. |
| Write “$20 groceries” in shared Budget chat for your partner | Send, then swipe the bubble to **Paid by [partner]**. Her expected Wallet cash drops by $20. She can tap **Post**, **Already logged**, or dismiss the draft. The message shows who paid and whether it was logged. |

## 1. Give Transfers its own history

Wallet History currently labels its account audit **Transfers**. Its query excludes three change types, but an ordinary expense can write `transaction`, and a draft confirmation writes `draft_confirmed`. Either can pass the filter, as can a manual balance check. Activity already has a transfer list backed by actual transfer records. This explains a path to the reported mix-up. The specific row on the owner's phone has not been inspected. [Wallet tabs](<../../../src/components/expense/BalanceHistoryDrawer.tsx>) · [Audit query](<../../../src/app/api/accounts/[id]/balance/history/route.ts>) · [Expense writer](<../../../src/services/transaction.service.ts>) · [Draft confirmation](<../../../src/app/api/drafts/[id]/route.ts>) · [Activity transfer list](<../../../src/components/activity/TransferListView.tsx>)

Keep one **History** entry from the Wallet card. It opens a date-grouped list for that Wallet with **All**, **Expenses**, **Transfers**, and **Checks**. A **Transfers** shortcut on the card opens the same list with that filter selected. All retains income and other authorized events, including legacy audit entries. Monthly archives stay reachable from History. Group by the event's local effective date. Show the amount, currency and direction first. Put the note, exact date, fee, returned cash and both FX amounts in the receipt when relevant.

To move cash, **Move money** opens the existing transfer form with this Wallet selected. Pick the other account, enter the amount and check the arrow before saving. The saved movement opens the same receipt from either account. Keep date and direction filters within Transfers for finding an older refill. [Transfer form](<../../../src/components/expense/TransferDialog.tsx>)

Use the transfer ID and both endpoint account IDs. Filter by the selected Wallet and permissions **before** pagination. One transfer has one row in All and in Transfers, even though it has two balance legs. Preserve existing personal and household transfers, NFC shortcuts, edits, deletion, Undo and incoming acknowledgements. Acknowledging receipt never moves money again. Unknown legacy audit entries can remain visible under All without inventing a transfer. [Transfer read and write paths](<../../../src/app/api/transfers/route.ts>) · [Transfer arithmetic](<../../../src/lib/balance-utils.ts>) · [BUD-96](<../Budget/Budget — Master Book.md#bud-96>)

## 2. Check the cash you can actually count

The balance read currently subtracts both ordinary drafts and future payments. **Balance matches** sends that displayed amount back as an absolute balance. With $100 posted, a $12 draft and $8 scheduled, it can write $80 and then display $60 on refresh. The first fix belongs here, before making that button easier to tap. [Balance read and write](<../../../src/app/api/accounts/[id]/balance/route.ts>) · [Wallet confirmation](<../../../src/components/expense/AccountBalance.tsx>)

Give **Expected cash** the largest number on the Wallet card. Count an expense draft here only when it represents money already paid from this Wallet. Tap **Drafts** to see amount, payer, date and source, or to finish it. Put the breakdown one tap away. Keep scheduled commitments separate. Unassigned, ambiguous and unclassified older drafts remain reviewable until their meaning is known. Existing consumers of the old balance field keep their contract. [Recurring balance consumer](<../../../src/app/recurring/page.tsx>) · [BUD-97](<../Budget/Budget — Master Book.md#bud-97>)

| Action with one $12 paid draft and one $8 future payment | Posted | Expected cash | After future payment |
|---|---:|---:|---:|
| Open Wallet | $100 | $88 | $80 |
| Tap **Matches $88** | $100 | $88 | $80 |
| Count $86 and save the $2 shortfall | $98 | $86 | $78 |
| Post the existing $12 draft | $86 | $86 | $78 |
| Undo just the $2 correction, with the draft already posted | $88 | $88 | $80 |

A match records a checkpoint and zero money movement. A correction applies only the difference between counted and expected cash. If the Wallet or its paid drafts changed since the card was read, show the new figure before accepting the count. If an older draft might explain the difference, let the owner resolve it before saving a correction. Offline, show the last known figure with its age and keep an entered count available for review on reconnect. Refreshing, opening History or receiving a chat message never marks the Wallet checked.

## 3. Make private chat a one-send expense entry

Offer Wallet capture once in the owner's chosen **private Budget thread**. The owner picks their own cash expense account by ID and currency. If it is missing, hidden, replaced or the wrong currency, keep the entry for review and offer **Choose Wallet**. The global default account, a name containing “wallet” and a previously used card are unsafe substitutes. Existing threads and old messages start as they are. [Account model](<../../../migrations/schema.sql>) · [Current Send handler](<../../../src/components/hub/HubPage.tsx>)

The composer shows what Send will do. A deterministic, complete paid expense with a visible amount and Wallet can post on Send. A clear paid amount missing a category can become a linked draft. “Could coffee be $12?”, “need $12 tomorrow”, two competing amounts, card purchases and AI-only guesses stay as messages or review proposals with zero cash effect. A plain **Send as message** remains available. Keep the receipt visible in this thread and open the original expense from it. Editing or deleting chat text after posting leaves financial corrections with **View expense** or its explicit Undo. Private capture keeps the message, description and source link private wherever the entry is read. [Existing amount parser](<../../../src/lib/nlp/messageTransactionParser.ts>) · [BUD-64](<../Budget/Budget — Master Book.md#bud-64>) · [HUB-127](<../Hub & ERA/Hub & ERA — Master Book.md#hub-127>)

Keep the local expense date and any deliberate override. If a newly discovered expense predates a cash check that might already cover it, hold its money effect for review. A paid draft already included in that check can still post normally, as in the $86 example above. [Source-date contract](<../Hub & ERA/Hub & ERA — Master Book.md#hub-59>)

## 4. In shared chat, record who paid

Start unassigned. Swiping **right** on the bubble reveals **Paid by me**. Swiping **left** reveals **Paid by [partner]**. The same two choices live under a tappable **Who paid?** control for keyboard, touch and desktop. Keep the phone's edge-swipe Back, vertical scrolling and existing message palette. Store the payer's person ID separately from the author, and outline the bubble in that person's theme color. The blue person stays blue on both phones, the pink person stays pink. The payer's name remains readable without color. [Existing thread gestures](<../../../src/components/hub/HubPage.tsx>) · [Person color rule](<../../01 - Architecture/Color Identity.md>)

Each person enables shared drafts for their own Wallet once, independently of private chat. Tagging a clear paid expense then assigns a draft to that payer. The proposed rule gives the payer control of the final debit. With $100 in my Wallet and $70 in hers, tagging her $20 spend leaves mine at $100. She sees **$50 expected · $70 posted**. One tap on **Post** makes hers $50 posted and $50 expected. Dismissing a mistaken tag releases the reservation. This is a single-payer expense.

If she already logged the groceries, her Wallet is already at $50. Where there is a plausible existing match, hold the new reservation out of expected cash while she counts or reviews it. **Already logged** lets her select a live, unclaimed expense in her own Wallet with the same amount and currency. Link and clear the draft together. She stays at $50 throughout. Two real $20 purchases are possible, so she can explicitly choose **Separate expense** instead. The sender sees only the shared status. Undoing a link leaves the original purchase intact.

Before posting, either household member can retag the entry. That moves its single reservation. Only the payer can post, link or dismiss. A stale edit reloads the winning state. After posting, use **View expense** and the authorized correction or Undo before reassignment. Keep the shared receipt to payer, amount and status. A missing Wallet or inactive household link leaves the entry for review with no money effect. The server resolves the active pair and the payer's chosen Wallet. The transfer-only exception for private partner accounts stays limited to transfers. [Account permissions](<../../../src/lib/accountAccess.ts>) · [Current draft ownership](<../../../src/app/api/drafts/route.ts>) · [HUB-128](<../Hub & ERA/Hub & ERA — Master Book.md#hub-128>)

## Delivery and acceptance

1. **History first.** Compare old and proposed views on the same local fixtures, including a transfer older than the first 100 household rows. A $25 Wallet → Savings move takes $100/$50 to $75/$75. One receipt, zero spend. Undo restores $100/$50. Test a returned amount, a fee and a currency conversion separately. Preserve each currency's units and omit mixed-currency day totals.
2. **Wallet second.** Exercise every row of the cash-count table, including an intervening spend, repeated Save, a failed write, genuine zero and an unset opening balance. Check that History, Wallet, Drafts and Activity agree after refresh. Reuse the existing audit and balance contracts. [BUD-63](<../Budget/Budget — Master Book.md#bud-63>)
3. **Private chat before shared.** Persist the source identity before the first send. Use it across retries, reconnect, manual conversion and Multi-add. A lost response reconciles to the same message and expense. Draft promotion, source linking and the money effect must either commit once or be recoverable without a second debit. Display **Pending** while the outcome is unknown. Roll out to newly sent entries in the selected thread. Old messages remain available for deliberate conversion. [HUB-120](<../Hub & ERA/Hub & ERA — Master Book.md#hub-120>) · [HUB-67](<../Hub & ERA/Hub & ERA — Master Book.md#hub-67>)
4. **Shared chat last.** Test with two fixture users on opposite themes. Include an unconfigured Wallet, two simultaneous tags, a retag, a manual expense entered first, a cash count before linking it, a timeout and Undo. The payer sees one expense, the sender sees the status, and every other account keeps its original amount. Repeat on a 390 px viewport with swipe and with the explicit controls. Verify an unrelated user cannot read or mutate either entry.

At each stage keep the existing expense form and transfer entry points usable. If chat capture needs to be turned off, disable new automatic captures for that thread and retain its drafts, posted entries and links. Record device acceptance against the candidate after the fixture checks. Any required migration is a separate owner-applied deliverable. Archive this plan after the four items are accepted and their lasting contracts are in the module docs.
