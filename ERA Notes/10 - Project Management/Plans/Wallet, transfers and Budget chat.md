---
created: 2026-12-07
updated: 2026-12-10
type: plan
status: active
owner: Elio
evidence_cutoff: "2026-12-10, fe34867f plus the local Wallet changes. Source and fixture evidence."
---

# Wallet, transfers and Budget chat

## Recommended design · 10 December

**The Wallet should tell you how much cash you expect to find, when you last counted it, and exactly how you got from that count to today.** You should be able to count the cash even if you have forgotten a purchase. When you remember it, the app should let you finish the story without taking the money out a second time.

### What to keep from the revamp

The first pass separated real transfer records from the general balance audit. The next pass fixed expense receipts that failed to open and simplified History to All, Expenses and Transfers. The owner then reported that confirming a match had become undiscoverable. The current local card has **Matches** again, a pencil for a different count, and a tappable amount. Both Budget slices have implementation receipts with phone acceptance pending. Private chat has a classifier exercised by tests. The composer still sends a message. Shared payer tagging is pending. [December review and revisions](<../Budget/Budget — Master Book.md#bud-96>) · [Current card](<../../../src/components/expense/AccountBalance.tsx#L438>) · [Hub status](<../Hub & ERA/Hub & ERA — Master Book.md#hub-127>)

### The Wallet you open

| On the phone | What a tap does |
|---|---|
| **Expected cash · $88** · Last counted $100 this morning | Tap the amount or its **History** label to see the movements since that count. Older days are one tap away. Before the first explicit count, show **No cash count yet**. |
| **Matches** · **Count cash** | Matches records the time and amount in one tap. Count cash accepts the number in your hand, previews the difference and lets you save. A reason is optional. |
| **$6 unexplained**, only when applicable | Opens that count. See what was expected, what you counted and anything already linked. You can leave the rest for later. |

Put **Move money** in the existing money-entry actions and keep the NFC shortcuts. Put scheduled bills in commitments. Put a paid purchase that needs a category directly in History with **Add category**. Keep debt totals, forecasts and processing details off the face of the Wallet. A slow or offline read can show a dated last-known figure. A count entered offline keeps its original time for review against the refreshed Wallet.

**History should read like a receipt for the number on the card.** Start at the last count. Show rows such as “Coffee · Needs category −$12”, “From partner +$25”, and “Cash counted $82 · $6 short”. Every relevant row opens its receipt, including counts and uncategorized purchases. Each receipt explains the effect on this Wallet and links related actions. Closing it returns to the same row. Keep the familiar filters. Use a running balance only where the viewer can see the contributing facts and the opening figure is trustworthy. Keep a dated purchase in the period it happened, with its later recording time and any count it explains visible in the receipt.

### The forgotten purchase

| What happens | Expected cash | What History explains |
|---|---:|---|
| You count $100 in the morning. | $100 | Opening count $100. |
| You pay $12 for coffee and save it without a category. An $8 bill is due tomorrow. | $88 | Coffee −$12 immediately. Categorizing it later keeps this row and its cash effect. |
| At night you count $82. You do not remember why. | $82 | Expected $88, counted $82. The $6 difference is open. Spending reports exclude the unexplained difference. |
| Tomorrow you remember the $6 taxi from before the count. Choose **Explain difference** and record it. | **$82** | Taxi is a $6 expense on its purchase date. It accounts for the $6 shortfall. The original count still reads $82. |
| Undo that new taxi entry and its link. | **$82** | The original $6 difference reopens. A later purchase or transfer keeps its own effect. |

The count records an observation. Keep its original expected and counted amounts, Wallet revision and the paid entries included at that revision. Explaining a shortfall replaces the covered part of its adjustment with the real purchase. For a $10 shortfall and a $6 receipt, $4 stays unexplained. A surplus can likewise be explained by an incoming transfer or refund. Suggest candidates only for the right Wallet, currency, side and count interval. The owner decides whether they are the same event. A purchase made after the count is a normal debit. If order is unknown or the receipt exceeds the gap, show the proposed effects and leave the unresolved portion for review. A transfer compares each Wallet’s count separately.

An expense already included in the original expected figure cannot explain that count’s difference. An expense entered later can. For example, if you separately posted the forgotten $6 taxi and the app now says $76, linking that existing debit to the $6 shortage releases the adjustment and brings expected cash back to $82. It creates zero additional spending. Undoing that link restores the adjustment and preserves the existing taxi receipt. This is a different operation from undoing the creation of a new receipt in the table above.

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
3. **Resolve missing entries and partner cash on that timeline.** Add the bounded link between a count difference and a purchase or transfer leg. Make match, partial explanation, same-day uncertainty, an already-posted candidate and Undo work from the receipt. Replace the inferred partner fee for new handoffs. A return and a purchase can each link back to the handoff. Keep split bills and debt settlement explicit.
4. **Turn on chat in the original dependency order.** Private first, after BUD-97, BUD-64, HUB-67 and HUB-120 satisfy their gates. Manual conversion, Multi-add and reconnect must agree on one financial claim per source across both actors. Shared comes after private capture and BUD-91. Use the same authorized receipt projection for History, Activity, notifications and chat. [HUB-67](<../Hub & ERA/Hub & ERA — Master Book.md#hub-67>) · [HUB-127](<../Hub & ERA/Hub & ERA — Master Book.md#hub-127>) · [HUB-128](<../Hub & ERA/Hub & ERA — Master Book.md#hub-128>)

**Release test.** Replay both tables above with two fixture users, then repeat with a lost response, an app restart, simultaneous confirms and a write failure between transfer legs. Verify real SQL rollback in an isolated database. Include a paid draft promoted and then undone, a scheduled payment, a known zero and an uncounted Wallet. Check a $10 shortfall partly explained by a $6 receipt, a receipt larger than the remaining difference, two genuine identical purchases, and a missed transfer where only one side was already counted. Run both payer colors, sign-out/sign-in and offline history against private fixture text. On two phones, each person should be able to find a purchase and a transfer, explain today's cash from the last count, and fix yesterday's omission without re-entering anything twice.

**Evidence boundary.** The 10 December review used the original request and both follow-ups, the local working tree and fixture runs. Twelve existing Wallet, transfer, balance, chat-parser and join-hint suites passed, 122 tests in total. Separate local probes exposed the two check inverses above and the parser offering to post a price quote or negated purchase. Database rollback, candidate deployment and two-phone acceptance remain open. This revision is a proposal.

## Original December 7 design and acceptance

The sections below preserve the requested four slices and their initial examples. The later owner feedback and current implementation status are recorded above. Budget owns money and receipts. Hub owns capture and payer tagging. [Budget checklist](<../Budget/4 - Checklist.md>) · [Hub checklist](<../Hub & ERA/4 - Checklist.md>)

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
