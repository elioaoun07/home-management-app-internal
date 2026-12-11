---
created: 2026-09-10
updated: 2026-12-10
type: master-book
status: active
owner: Elio
---

# Budget — Master Book

[Backlog](<4 - Checklist.md>) · [PM home](<../_index.md>) · [Governance](<../_Conventions.md>)

## Purpose & ownership

Reliable balances, transactions, commitments and financial decisions. Standalone campaign; Budget also owns its money bridges.

## Current state & evidence

**2026-11-10 — Fable 2 filing (documentation only):** BUD-89, BUD-90, BUD-91, BUD-92, BUD-93, BUD-95, BUD-94 added to the checklist with criteria below. Sources are the 2026-11-04 Major Bug Sweep, whose IDs had not been filed, and the [Fable 2 analysis](<../Fable 2/_index.md>) at commit `8da80ae`. Nothing is implemented, applied or verified by this entry.

**2026-10-25 ? delivered-slice UAT drafts (documentation only):** [Product walkthroughs](<../../../docs/Delivery-UAT-Product-Followups-2026-10-25.md>) provide numbered owner actions, expected results, setup and cleanup for this campaign’s identified completed slices. Existing owner results and broader open integration/deployment gates remain unchanged; the new draft scenarios record no test execution. [All UAT scenarios](<../../../docs/Delivery-UAT-Scenarios-2026-10-25.md>).

Core calculations, manual merchant matching, statement import and account/transfer improvements have shipped. Concurrent money/history, domain restore, import recovery and truthful summaries remain incomplete. Historical owner repair counts are not a current inventory.

Refactored 2026-09-10 against repository HEAD `8d952332b0d7917369ce074730cfe830a5c37a97` and dated source studies. This date records document reconciliation, not a fresh runtime, DB or device witness. The [pre-refactor record](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>) preserves detailed older narratives and receipts.

## Vision & Decisions

- Transaction details let the owner add/cancel pending Split requests with Undo; completed splits remain locked. *(IMPLEMENTED 2026-10-31)*

- Inside Lebanon, statement upload remains an entry source; abroad, record each tap and audit the statement after returning (owner decision 2026-08-19). One importer with two modes; stale “all statements are audit-only” wording is superseded.
- AI proposes money through drafts; users confirm. Balance/history and inverse guarantees are domain contracts, never generic row restore.
- Payments and Schedule recurrence remain separate engines. Do not widen matching tolerance to hide bad matches.
- Expense/recurring mega-forms split only when real work touches them (BUD-9). Full forecasting waits for money contracts and coverage; cheap ERA signals do not close BUD-4.
- Calculation tests, manual merchant mapping, transfers and account editing are implemented as recorded in the Shipped Log. Proposed E11–E13 matching/briefing experiments remain in Research unless covered by a named task.
- Split requests carry the full bill total and suggested unpaid share to the partner's notification and editable review form. *(IMPLEMENTED 2026-09-27)*

Unresolved policy choices live in the [decision register](<../_Decisions.md>); original exploratory ideas live in [Research options](<../Research/Options.md>). A Later item is retained work, not automatic permission to start.

### Wallet implementation verification, 10 December

BUD-96 and BUD-97 have a new local candidate following the owner's feedback. The current runbooks also cover the Wallet portions of BUD-63, BUD-64, BUD-90 and BUD-92. Repeated writes and a failed transfer leg were exercised in isolated PostgreSQL. Normal expense create/delete/restore was also raced from two connections. The owner-applied migrations, both-device acceptance and remaining campaign-specific writers are still open. [Results, fixtures and rollout order](<../Plans/Wallet, transfers and Budget chat.md#implementation-and-rollout-10-december>)

## Pain Inventory

🟠 **Wallet review, 2026-12-10 — Expected cash can move without an explanatory History row.** Paid drafts affect the card before they appear in History. An ordinary backdated purchase debits the current Wallet even when a later cash count already covered it. In two local check-route probes, retry then Undo lost the prior count time, and Undo of a first count left an initialized balance. The proposed follow-up preserves the count and lets the owner explain its difference. [Evidence and affected paths](<../Plans/Wallet, transfers and Budget chat.md#why-the-earlier-fixes-were-insufficient>) · [Worked example](<../Plans/Wallet, transfers and Budget chat.md#the-forgotten-purchase>)

🟠 **Partner cash review, 2026-12-10 — Returned change is described as a fee.** For $50 handed over and $10 returned the form labels the $40 remainder as a fee, while both account legs book a $40 transfer. This leaves a real purchase and money retained by the partner indistinguishable on that receipt. [Current behavior and proposed resolution](<../Plans/Wallet, transfers and Budget chat.md#money-between-partners>)

🟠 **BUD-96 — Expenses appear under Wallet → Transfers.** Owner report, 2026-12-07. The tab renders the general account audit. Its filter admits the ordinary `transaction` and `draft_confirmed` types. [Criteria](<#bud-96>)

🔴 **BUD-97 — Checking Wallet cash can deduct a draft twice.** The owner reports a cumbersome check/edit flow. The source also shows that checking the displayed amount can write projected cash back as the posted balance. $100 posted, $12 in drafts and $8 scheduled can become $60 displayed after checking $80. Source traced 2026-12-07. [Criteria](<#bud-97>)

🔴 **BUD-89** Restore the original transaction on Undo. Filed 2026-11-10 from [Major Bug Sweep M1](<../Research/Major Bug Sweep.md#m1>) (2026-11-04: evidence, fix, test and UAT). See [acceptance](<#bud-89>).

🔴 **BUD-90** Post money once per confirm or settle. Filed 2026-11-10 from [Major Bug Sweep M2](<../Research/Major Bug Sweep.md#m2>) (2026-11-04: evidence, fix, test and UAT). See [acceptance](<#bud-90>).

🟠 **BUD-91** Write balances only to accounts the caller may change. Filed 2026-11-10 from [Major Bug Sweep M3](<../Research/Major Bug Sweep.md#m3>) (2026-11-04: evidence, fix, test and UAT). See [acceptance](<#bud-91>).

🟠 **BUD-92** Re-apply both legs when a split is restored. Filed 2026-11-10 from [Major Bug Sweep M4](<../Research/Major Bug Sweep.md#m4>) (2026-11-04: evidence, fix, test and UAT). See [acceptance](<#bud-92>).

🟠 **BUD-93** Stop deriving money dates from server UTC. Filed 2026-11-10 from [Major Bug Sweep T1](<../Research/Major Bug Sweep.md#t1>) (2026-11-04: evidence, fix, test and UAT). See [acceptance](<#bud-93>).

🟠 **BUD-95** Send a private cache header on the transactions read. Filed 2026-11-10 from [Fable 2 finding F2-13](<../Fable 2/02 - Standalone Modules/Transactions/Shared-Cache Header on the Transactions Read.md>) (2026-11-10). See [acceptance](<../_Archive/Shipped/Budget.md#bud-95>).

🟡 **BUD-94** Validate money amounts before they reach a balance. Filed 2026-11-10 from [Major Bug Sweep M5](<../Research/Major Bug Sweep.md#m5>) (2026-11-04: evidence, fix, test and UAT). See [acceptance](<#bud-94>).

🟠 **BUD-85** `POST /api/recurring-payments/[id]/mark-covered` advances `next_due_date` on every call with no duplicate guard, so a repeated or replayed cover skips a real period (recurrence-safety: exactly-once coverage). Found 2026-09-27 while building ERA's "mark rent as paid" (HUB-79). Evidence: the route recomputes `advanceRecurringPastDate` from the current `next_due_date` each time and never checks whether this transaction already covered it. ERA works around it by re-checking the snapshot on tap; the Recurring page has no guard. Fix: key coverage on (payment, period) or reject a transaction already linked.

🟠 **BUD-32** Verify deleted-row recognition and restore choice. See [acceptance](<#bud-32>) for the root cause, evidence and gate.

🟠 **BUD-67** Verify statement and default-income deployment. See [acceptance](<#bud-67>) for the root cause, evidence and gate.

🔴 **BUD-39** Verify and repair historical duplicate imports. See [acceptance](<#bud-39>) for the root cause, evidence and gate.

🟠 **BUD-24** Restore money with exactly-once inverse effects. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-24>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

🟠 **BUD-63** Commit balance and history atomically. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-63>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

🟠 **BUD-64** Confirm transaction drafts exactly once. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-64>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

🟠 **BUD-65** Commit imported rows and balance effects atomically. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-65>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

🟠 **BUD-66** Provide canonical money facts to ERA. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-66>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

🟠 **BUD-68** Keep debt reads free of mutations. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-68>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

🟠 **BUD-69** Make future-purchase analysis financially truthful. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-69>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

🟠 **BUD-70** Match commitments exclusively with account provenance. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-70>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

🟠 **BUD-71** Complete import atomicity beyond row creation. Dated source diagnosis; cause and witness limits are in [criteria](<#bud-71>) and its provenance. Runtime incidence/application is unverified unless the cited receipt says otherwise.

The remaining retained defects, decisions and enhancements are indexed below and ordered once in the checklist. Historical study claims are not new production incidents.

## Acceptance Criteria Index

### BUD-98

**Rollout report, 2026-12-10.** The owner's balance was visible and the transfer list returned 200. The partner request list repeatedly returned 500 with PGRST205 for `public.transfer_requests`. The combined Wallet rollout now includes the separate request migration and a schema-cache check. The request UI distinguishes pending database setup from an empty list.

**Outcome:** From Move money, ask the partner for an amount from one of their accounts into one of mine; the partner reviews it, may correct either account, and Send posts the ordinary household transfer from their account to mine.

**Kind:** feature
**Implementation:** done
**UAT:** pending — owner runs `migrations/2026-12-10_transfer-requests.sql` after the atomic transfer runbook, then the two-phone flow below
**Touches:** `migrations/2026-12-10_transfer-requests.sql`, `src/app/api/transfers/requests/`, `src/features/transfers/requests.ts`, `src/components/expense/TransferDialog.tsx`, `src/components/expense/TransferRequestSheet.tsx`, `src/components/DeferredComponents.tsx`

- **Acceptance:** Requester Wallet $20, payer Wallet $100 / Bank $500. A $50 request moves nothing and reaches the payer's phone (push + sheet). Send from Bank → Bank $450, requester Wallet $70, one household transfer by the payer, no spend; the requester sees the usual incoming-transfer sheet. A second tap or the other phone cannot approve again. Undo → $500 / $20 and the request is pending again. Decline moves nothing and shows as Declined to the requester for a week; Cancel and every answer have Undo.
- **Evidence (2026-12-10):** `wallet_transfer_request()` approves by calling `wallet_write_transfer('create')` in the same transaction (operation id = transfer id; replay returns the receipt, a second approval is 40001 → 409); `reopen` with `expected_answered_at` undoes through `wallet_write_transfer('undo')`. Tests: `tests/wallet/transfer-requests.test.ts` (PGlite SQL: the whole worked example, replay, refused second approval, stale Undo after re-approval, wrong-account / currency / stranger / role checks), `src/app/api/transfers/requests/route.test.ts` (6: route contract against the real command, push payload after the response, visibility filter), `TransferRequestSheet.test.ts` (3). Typecheck and changed-file lint clean; 57 expense/transfer/balance/wallet tests pass.
- **Not verified:** no browser or phone pass (local dev reads the production database and the tables do not exist there yet). Requests are online-only, not queued.

### BUD-96

**Outcome:** From the Wallet, open Transfers in one tap and identify where a movement came from, where it went and how much arrived.

**Kind:** feature
**Implementation:** done
**UAT:** pending
**Touches:** `src/app/api/accounts/[id]/balance/events/route.ts`, `src/lib/walletEvents.ts`, `src/features/balance/walletEvents.ts`, `src/components/expense/BalanceHistoryDrawer.tsx`, `src/components/expense/AccountBalance.tsx`, `src/components/expense/TransferDialog.tsx`, `src/components/activity/TransferDetailModal.tsx`, `src/components/activity/TransferListView.tsx`, `src/app/api/transactions/[id]/route.ts`, `src/components/web/WebDashboard.tsx`, `src/lib/joinHints.test.ts`

- **Evidence (2026-12-07):** Root cause confirmed with a read-only GET on the owner's Wallet: the old Transfers tab was the audit table filtered by exclusion, and 76 of its 100 rows were `transaction`, 10 `manual_set`, 1 `split_bill`, 13 transfer legs. History now reads domain records (`GET /api/accounts/[id]/balance/events`, one row per transaction or transfer id; audit mirrors excluded; filters per account before any limit; `next_end` pages back). Views All / Expenses / Transfers (In/Out, From date) / Checks / Monthly. A row opens the transaction or transfer receipt and closing it returns to the same view. The Wallet card has a **Transfers** shortcut and **Move money** pre-fills the Wallet as source. The receipt shows exact date, per-currency symbols, Received + rate. Activity day totals show only on single-currency days. Tests: `src/lib/walletEvents.test.ts` (12: one Transfers row in a mixed history, both legs → same receipt, $25 leg −25/+25 with zero spend, household 50 sent / 10 returned → −40, FX −100 USD / +85 EUR with no mixed day total, private counterparty masked) and `balance/events/route.test.ts` (6: refill behind 150 household transfers reachable, deleted transfer excluded, direction, partner can't see private expenses, 404, 400). Transfer route and hook suites still pass; the transfer money path is unchanged. Read-only browser pass at 366/390 px with fixture figures (no writes sent): shortcut → Transfers, receipt, back to Transfers.
- **Revised (2026-12-07, owner feedback "too complex; expenses don't open"):** History is now three tabs (All / Expenses / Transfers), date-grouped rows with title, one subtitle and amount, and **Older**. Removed: balance box, check panel, refresh, Checks and Monthly tabs, In/Out chips, date picker, day totals, row icons, the card's Transfers link. **Root cause of expenses not opening:** `GET /api/transactions/[id]` joined categories through constraint names that don't exist (`transactions_category_id_fkey`; the real one is `transactions_category_fk`), so every read answered 404 — the same broken read behind Hub's "view transaction" and the web dashboard's `openId` deep link. Fixed the hints, made the dashboard read the route's `{ transaction }` shape, and History rows now carry the detail fields so an expense opens with no second read. Guard: `src/lib/joinHints.test.ts` fails on any `!…_fkey/_fk` hint missing from `schema.sql`. Tests: `walletEvents.test.ts` 14 (detail payload, partner read-only), ERA + balance suites 783 pass, typecheck clean. Browser (read-only guard): History → expense opens its detail, close returns to History, Transfers → receipt opens; the fixed GET answers 200.
- **Revised again (2026-12-07, owner: "history view is horrible"):** rebuilt as one card per day with icon rows (category dot, transfer arrow, check mark), plain titles ("Pharmacy · To Wallet · Household", "Balance matched $160.00"), white amounts with incoming in green, capped width on desktop. Checked in the browser on desktop; phone width not rendered (the app refuses iframes and the window would not resize).
- **Owner UAT:** On the phone, tap the Wallet status, then History. Open one expense and one transfer from All and check each receipt. Switch to Transfers and use **Older** to reach a refill from last month.

- **Acceptance:** A mixed history containing an expense, confirmed draft, split, manual check and transfer shows exactly one row under Transfers. All retains authorized events. Both legs open the same receipt. An older matching transfer remains reachable. Returned cash, fees and FX preserve their actual units and the principal contributes zero spend.
- **Reading guide:** `src/components/expense/BalanceHistoryDrawer.tsx:659` labels the audit tab. `src/app/api/accounts/[id]/balance/history/route.ts:75` filters by exclusion. `src/services/transaction.service.ts:551` writes a type the filter admits. Activity's transfer read already uses the domain records. [Design and fixture](<../Plans/Wallet, transfers and Budget chat.md#1-give-transfers-its-own-history>)
- **Readiness:** Start with the read-only classification fixture. Reuse the existing transfer dialog for Move money with the selected Wallet, then verify its receipt from either side.
- **Verify:** Extend the transfer read and Wallet-history rendering fixtures with mixed events, more than 100 unrelated rows, both directions, a deleted transfer, fees and FX. Run the existing transfer route and hook suites. On the candidate, find the transfer on phone and desktop from Wallet and Activity, then verify the same detail.

**Execution plan — 2026-12-07**

```delivery-plan-v1
{
  "outcome": "One authorized transfer receipt per movement in Wallet History and Activity.",
  "acceptance": ["One tap opens Wallet Transfers.", "Expenses and checks remain reachable in their own filters.", "A transfer receipt agrees with both accounts."],
  "scope": ["src/components/expense/AccountBalance.tsx", "src/components/expense/BalanceHistoryDrawer.tsx", "src/components/expense/TransferDialog.tsx", "src/components/activity/TransferListView.tsx", "src/features/transfers/hooks.ts", "src/app/api/transfers/route.ts"],
  "steps": ["Reproduce the mixed list with local fixtures.", "Select real transfers by account endpoint before pagination and reuse the receipt in both entry points.", "Preserve dated All, Expenses, Checks and Monthly access. Verify receipts against the existing leg rules and preserve navigation and Undo."],
  "invariants": ["A read has no money effect.", "Dedupe by transfer ID.", "Each currency retains its units."],
  "exclusions": ["Transfer posting changes", "Historical data cleanup"],
  "checks": [],
  "risks": ["Missing older rows after filtering a truncated household list", "Showing a private counterparty detail"],
  "unknowns": ["The exact row seen on the owner's phone is unverified."],
  "dependencies": [],
  "risk": "medium",
  "ownerReviewed": false,
  "provenance": "Owner report and source review at fe34867f on 2026-12-07. Existing transfer and balance suites verified locally."
}
```

### BUD-97

**Draft category selection, 2026-12-11.** Local phone fixtures at 320px and 390px in blue and pink changed a draft from Transport / Taxi to Food / Groceries, selected None, and exercised a category without children. Switching tabs preserved the open picker step and unsaved edits. Confirm posted the $12 draft once, expected cash stayed $138, and Undo restored the original draft and category. The Wallet review heading and tabs stayed visible while scrolling. Confirm cleared the bottom navigation by 37px. All 113 focused tests passed, including saved category order and a retained hidden choice. [Wallet review](<../../04 - UI & Design/Page & Feature Atlas/wallet-gap-review.md>)

**Wallet review tabs, 2026-12-11.** Local mobile fixtures on Expense and Quick Expense verified Balance and Drafts in blue and pink at 320px and 390px. Drafts showed the signed-in person’s unscheduled entries for the inspected Wallet. Changing accounts kept Drafts selected. Direct `?tab=drafts` links, keyboard navigation with Arrow, Home and End, and retry after a failed read passed. With $150 posted and a $12 paid draft, expected cash stayed at $138 through confirmation and Undo. Browser Back restored the unfinished $18.25 expense. Physical phone acceptance remains pending. [Wallet review](<../../04 - UI & Design/Page & Feature Atlas/wallet-gap-review.md>)

**Wallet History and last match, 2026-12-11.** Local browser fixtures at 320px and 390px in blue, pink and Frost verified that tapping the balance on Expense or Wallet review opened the full account History, including a purchase and a transfer from before the count. Closing History restored focus to the amount. The status chevron opened the statement since the count. Returning preserved the $12.75 expense entry and scroll position. The pink 320px Wallet showed **$10 short** in amber and **2d ago** below the balance. The blue 390px Wallet showed **$5 above** in emerald and **2h ago**. Both gap colors exceeded 7:1 contrast in all three themes. All 103 focused tests, TypeScript and scoped ESLint passed. Physical phone acceptance remains pending. [Wallet review](<../../04 - UI & Design/Page & Feature Atlas/wallet-gap-review.md>)

**Wallet status and transfers, 2026-12-11.** Expense shows the current gap beside the balance. From the next local calendar day it also shows the age of the last match. The transfer shortcut opens on the entry account. The same status link opens Wallet review for fresh, old and uncounted Wallets. Count details, history and receipts live there. Local mobile checks covered 320px and 390px in both themes. With the route response deliberately held back, the review displayed the Wallet already on screen. In isolated PostgreSQL, a later count preserved the match date and undoing Matches revealed the preceding match. [Wallet review](<../../04 - UI & Design/Page & Feature Atlas/wallet-gap-review.md>)

**Full-page gap review, 2026-12-11.** The Wallet amount sits below the account name. During a count, Review gap opens an account-specific page with the starting difference, remaining difference and receipts since the count. In local Next.js browser runs at 320px and 390px in both themes, Back preserved the unfinished expense, account and scroll position. A direct reload restored the current review. An isolated PostgreSQL run counted $100 against $150 and recorded $40 and $10 purchases. The original $50 shortfall stayed visible through a zero remaining gap. Matches closed the count and Undo reopened it. [Wallet review](<../../04 - UI & Design/Page & Feature Atlas/wallet-gap-review.md>)

**Earlier Wallet details sheet, 2026-12-11.** Tap Details on the Wallet card, or Review gap during a count. The expense form, voice control and app header match the pre-redesign versions byte for byte. Blue and pink phone fixtures at 320px and 390px retained the unfinished expense across Close and Back. An isolated PostgreSQL fixture verified counting $100 against $150, entering the two missing purchases, closing the gap and Undo from the open sheet. Physical phone acceptance remains pending. [Wallet controls](<../Plans/Wallet, transfers and Budget chat.md#the-wallet-you-open>)

**Earlier Expense and Wallet views, 2026-12-11.** The preceding version put Wallet in the form header. Blue and pink phone fixtures at 320 and 390 px verified that inspecting another Wallet and returning with Back preserved the unfinished expense. Counting $100 against $150 and entering $40 and $10 brought expected cash to $110 and then $100. Matches closed the count and Undo reopened it.

**Earlier home card, 2026-12-11.** Before the views were split, the amount and last count became plain text. The card offered direct transfer and history icons, Count and Resume. Money actions held the last count receipt and offered Matches when there was no active count.

Blue and pink phone fixtures at 320 and 390 px showed five controls on the idle card, down from eight, including the account picker and Money actions. An isolated PostgreSQL fixture counted $100 against $150. The $40 and $10 purchases brought expected cash to $110 and then $100. Matches closed the count and Undo reopened it. All 19 scoped tests, TypeScript and scoped ESLint passed.

**Rollout regression, 2026-12-10.** The owner confirmed chat was installed while the observations table and read function were absent. The balance read can use the prior authorized snapshot during this gap. A fixture with $100 posted, $12 already paid and $8 scheduled shows $88 expected, disables cash counts and returns the new revision after upgrade. [Rollout order](<../Plans/Wallet, transfers and Budget chat.md#deployment-gates>)

**Observation workflow, 2026-12-10.** Saving $100 against $150 leaves $150 expected. A local phone fixture entered the $40 and $10 purchases through the ordinary expense form. Expected cash and the remaining gap updated on the same page. Matches cleared the gap and Undo reopened it. [Verification and database upgrade](<../Plans/Wallet, transfers and Budget chat.md#implementation-and-rollout-10-december>)

**Phone UI verification, 2026-12-10.** Tested the scrolling Wallet card, one-tap Matches and the cash-count sheet with local phone fixtures. The card uses the active theme’s surface and the count can be resumed after dismissal. [Mobile results](<../Plans/Wallet, transfers and Budget chat.md#mobile-ui-revision>)

**Outcome:** Save the cash in hand, track the initial and remaining gap as purchases are entered, and close the investigation with Matches.

**Kind:** bug
**Implementation:** done
**UAT:** pending
**Touches:** `src/app/api/accounts/[id]/balance/route.ts`, `src/app/api/accounts/[id]/balance/check/route.ts`, `src/lib/walletCash.ts`, `src/features/balance/useWalletCheck.ts`, `src/components/expense/AccountBalance.tsx`, `src/features/era/intents/resolvers/budgetFamilies.ts`

- **Evidence (2026-12-07):** The card's number is now expected cash = posted − paid drafts (unscheduled, expense account, amount > 0, not a debt return); other drafts show as **Review n**, scheduled payments only in the breakdown. GET `balance` keeps its legacy meaning for the recurring page and expense form. New `POST /api/accounts/[id]/balance/check` is version-checked against the posted and expected figures the card showed (409 `changed` returns the new ones), applies counted − expected once in one CAS row update with the checkpoint, writes the audit row with `id = check_id` (a retry replays), and reverts the balance if the audit insert fails. `DELETE` (Undo) applies the inverse delta to the current balance and restores the previous checkpoint only while that check is still the latest. Checkpoint stamps are strictly increasing. Client retries timeouts/5xx with the identical body. Offline hides Matches and holds a count for review. The pencil pre-fills posted, so drafts are no longer subtracted twice. Tests: `balance/check/route.test.ts` (8: the whole table 100/88 → Matches → 98/86 → post draft 86/86 → Undo 88/88, repeated Save and double Undo, intervening spend → 409, new paid draft → 409, Undo keeps a later spend, Undo refused after a later check, failed audit write reverted, genuine zero vs never initialized), `walletCash.test.ts` (9), `balance/route.test.ts` (GET stays read-only, legacy 80), `useWalletCheck.test.ts` (4: same-body retry, no retry on 409, superseded final, unconfirmed after 3×500), `WalletCheck.test.ts` (4). Read-only browser pass with fixture figures: card $88 expected, breakdown 100 / −12 / −8, Correct 86 → −$2.00, toast "Corrected −$2.00" with Undo → DELETE with the same `check_id` (POST/DELETE answered in-page, nothing reached the server).
- **December 7 limitation (superseded):** the original correction used a compensating balance write. The December 10 observations runbook records each physical count and its zero-delta audit in one transaction.
- **Revised (2026-12-07, owner feedback "too many buttons and information"):** the card is back to the label, the number, the pencil and the transfer arrow, plus "Checked X ago". Matches / Correct pills, the breakdown chevron, the Transfers link, the "· Expected" label, the required reason and the offline held count are gone. The pencil is the one flow: it opens prefilled with the shown number; Save unchanged = check, a different number posts only the difference (shown under the field) through the same check route, with Undo. The placeholder reads the last full figures so the number no longer flashes the legacy value; ERA's "balance" answer reads the same `expected_cash`. Browser (read-only guard): pencil → 150 against 156 shows −$6.00; Save sent `{mode:"correct", counted:150, seen_posted:156, seen_expected:156}`, retries reused one `check_id`; nothing reached the server.
- **Revised again (2026-12-07, owner: "no way to log that it matches"):** a **Matches** pill sits beside "Checked X ago" (sends `{mode:"match"}`, verified with writes blocked). The pencil stays for "doesn't match".
- **Owner UAT:** On both phones, start an expense, open the transfer shortcut and check the source account. Dismiss it and open the status beside the balance. Count $100 against $150, save, then go Back. Check the unfinished entry and the $50 short hint. Record a forgotten $40 purchase. Check that the card now shows $10 short. Reopen the review to see $100 counted, a $50 starting gap and $10 remaining. Open the purchase receipt. Enter the remaining $10 and check for Ready to match. Tap Matches in review, then Undo. Repeat with a paid draft and after restarting the app.

- **Acceptance:** Count opens blank. Saving any physical count has zero financial effect. With $100 posted, a $12 paid draft and $8 scheduled, counting $86 leaves expected cash at $88 and a $2 shortfall. Posting that draft keeps expected cash at $88. A new $2 purchase brings expected cash to $86 with a zero gap. The original $2 remains visible until Matches closes the task. Undo and duplicate submissions preserve genuine money movements.
- **Wallet controls:** The balance opens account History on both Expense and Wallet review. Closing History returns focus to that balance. The last match appears below it, including a match just recorded. Its label distinguishes a Wallet that has never matched from one whose match time is unavailable. The status chevron opens Wallet review. Words and distinct colors identify a shortfall or surplus.
- **Drafts in Wallet review:** Balance opens by default. Drafts lists the signed-in person’s unscheduled drafts for the inspected account. Switching accounts keeps the Drafts tab open. Confirming a paid draft preserves expected cash and Undo restores the draft. Back returns directly to the originating expense.
- **Draft category editor:** Opening a draft preserves its saved category and optional subcategory, including hidden choices. The category grid shows three choices per row. A selected parent with children opens a two-column grid with None. The Wallet review heading and tabs stay visible while scrolling. Back to drafts returns to the account’s list. Only Confirm posts the draft.
- **Reading guide:** `migrations/2026-12-10_wallet-observations.sql` defines the versioned read and command. The card and receipts read the same observation. [Current example](<../Plans/Wallet, transfers and Budget chat.md#the-forgotten-purchase>)
- **Readiness:** Apply the observations upgrade after the other Wallet runbooks before deploying the changed routes. Owner rollout and physical phone acceptance are pending.
- **Verify:** Exercise real purchases, paid drafts, transfer legs, a zero gap, early Matches, Undo, retries, stale revisions, a reopened count and upgrade from a historical correction.

**Execution plan — revised 2026-12-10**

```delivery-plan-v1
{
  "outcome": "A physical count starts a tracked comparison against expected cash.",
  "acceptance": ["A typed count preserves posted and expected cash.", "Original and remaining gaps stay visible until Matches.", "Posting a paid draft preserves expected cash."],
  "scope": ["src/components/expense/AccountBalance.tsx", "src/components/expense/BalanceHistoryDrawer.tsx", "src/app/api/accounts/[id]/balance/route.ts", "src/features/balance/"],
  "steps": ["Verify the $150 ledger and $100 count with ordinary expenses.", "Store immutable physical observations and their initial comparison.", "Close or undo a count under a Wallet revision check.", "Verify the compact phone card, receipt and history."],
  "invariants": ["Only a deliberate check stamps the checkpoint.", "History and balance succeed together.", "Undo preserves later money movements and later checks."],
  "exclusions": ["Income-draft policy under BUD-75", "Repair of existing balances"],
  "checks": [],
  "risks": ["Stale draft or balance snapshot", "Restoring an absolute old balance on Undo"],
  "unknowns": ["Verify how safely to identify already-paid legacy drafts before including them in expected cash."],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "Original report 2026-12-07. Revised for the owner's physical-count and Matches workflow on 2026-12-10."
}
```

### BUD-89

**Outcome:** Undo after deleting a transaction restores the original row; no copy is created.

**Kind:** bug
**Implementation:** done
**UAT:** pending
**Touches:** `src/features/transactions/useDashboardTransactions.ts`, `src/features/transactions/deleteUndo.test.ts`

- **Source:** [Major Bug Sweep M1](<../Research/Major Bug Sweep.md#m1>) (2026-11-04: evidence, fix, test and UAT). Filed 2026-11-10; implemented 2026-11-21: the delete toast's Undo now calls `safeFetch("/api/recycle-bin/restore", { module: "transactions", id })` with the original id (no cached row needed, double tap sends one request) and refreshes account data, transactions, balance and the bin. Worked example (Wallet, expense account): 100 → add $12.50 → 87.50 → delete → 100 → Undo → 87.50, the same row back, bin empty. Before: Undo POSTed a copy (87.50) while the original stayed in the bin, so a later restore made it 75.00 with two rows. Evidence: `deleteUndo.test.ts` runs the real `getBalanceDelta` against an in-memory server (all 6 cases failed on the old hook, pass now); typecheck and the restore-route, balance and transactions suites pass. Not run: a real delete → Undo → Recycle Bin pass against the app.
- **Owner UAT:** [Major Bug Sweep M1 UAT](<../Research/Major Bug Sweep.md#m1>) steps 1–4 on a test account, including an LBP-change or split-bill transaction to confirm fields survive.
- **Acceptance:** Undo calls `/api/recycle-bin/restore` with the original id and never `POST /api/transactions`. After delete → Undo → open Recycle Bin, the row is not there and the balance equals its value before the delete. A hook test asserts both.
- **Tier:** CLAUDE_MID, effort high; owner review (money). Routing: [Fable 2 model tiers](<../Fable 2/Model Tiers/_Routing.md>).
- **Reading guide:** `src/features/transactions/useDashboardTransactions.ts:537-548` builds the copy today; ERA's inverse already calls restore. Load `money-rules`.

### BUD-90

**Outcome:** Recurring confirm, future-payment confirm, split-bill completion and debt settlement each post money at most once.

**Kind:** bug
**Touches:** `src/app/api/recurring-payments/[id]/route.ts`, `src/app/api/future-payments/[id]/confirm/route.ts`, `src/app/api/transactions/split-bill/route.ts`, `src/app/api/debts/[id]/route.ts`

- **Source:** [Major Bug Sweep M2](<../Research/Major Bug Sweep.md#m2>) (2026-11-04: evidence, fix, test and UAT). Filed 2026-11-10; not started.
- **Acceptance:** For each of the four flows, two concurrent calls give one 200 and one 409, with exactly one `adjustAccountBalance` call. Each flow claims first with a conditional update that returns the row only to the winner. Recurring confirm accepts a client-generated transaction id and treats `23505` as a replay, as transfers do.
- **Tier:** CLAUDE_HIGH, effort high; owner review (money). Routing: [Fable 2 model tiers](<../Fable 2/Model Tiers/_Routing.md>).
- **Reading guide:** Pattern: `src/app/api/transfers/route.ts` (BUD-87). Related, not replaced: BUD-64, BUD-85, BUD-63. Load `money-rules` and `recurrence-safety`. [Exactly-once across campaigns](<../Fable 2/03 - Junction Modules/Sync & Offline/Exactly-Once Remains Open.md>).

### BUD-91

**Outcome:** No money route adjusts a balance for an account the caller cannot write, and none defaults the account type.

**Kind:** bug
**Touches:** `src/app/api/recurring-payments/[id]/route.ts`, `src/app/api/future-payments/[id]/confirm/route.ts`, `src/app/api/drafts/[id]/route.ts`, `src/app/api/transactions/split-bill/route.ts`

- **Source:** [Major Bug Sweep M3](<../Research/Major Bug Sweep.md#m3>) (2026-11-04: evidence, fix, test and UAT). Filed 2026-11-10; not started.
- **Acceptance:** Each of the four routes resolves the account with `getAccessibleAccount` and returns 404 without a balance call when `canWrite` is false; the account's real type is used. Route tests: partner's non-public account → 404 and no balance call; own saving account → positive delta.
- **Tier:** CLAUDE_MID, effort high; owner review (money). Routing: [Fable 2 model tiers](<../Fable 2/Model Tiers/_Routing.md>).
- **Reading guide:** `src/lib/accountAccess.ts:101`; transfers already do this at `src/app/api/transfers/route.ts:303-304`. [Service-role surface](<../Fable 2/03 - Junction Modules/Household Sharing/Service-Role Authorization Surface.md>).

### BUD-92

**Outcome:** Restoring a deleted, completed split-bill transaction re-applies the payer and the collaborator legs exactly once.

**Kind:** bug
**Touches:** `src/app/api/recycle-bin/restore/route.ts`, `src/lib/recycleBin/registry.ts`

- **Source:** [Major Bug Sweep M4](<../Research/Major Bug Sweep.md#m4>) (2026-11-04: evidence, fix, test and UAT). Filed 2026-11-10; not started.
- **Acceptance:** Restore of a completed split calls `adjustAccountBalance` twice with the exact inverse of the delete; a second restore attempt changes nothing. The registry selects the split columns.
- **Tier:** CLAUDE_HIGH; owner review (money). Routing: [Fable 2 model tiers](<../Fable 2/Model Tiers/_Routing.md>).
- **Reading guide:** Delete side: `src/app/api/transactions/[id]/route.ts:550-578`. Related: BUD-24. Same claim-first rule as BUD-90.

### BUD-93

**Outcome:** No money row gets its calendar date from the server's UTC clock.

**Kind:** bug
**Touches:** `src/app/api/debts/`, `src/app/api/future-payments/[id]/confirm/route.ts`, `src/app/api/transfers/route.ts`, `src/app/api/drafts/route.ts`, `src/services/transaction.service.ts`, `src/lib/balance.ts`

- **Source:** [Major Bug Sweep T1](<../Research/Major Bug Sweep.md#t1>) (2026-11-04: evidence, fix, test and UAT). Filed 2026-11-10; not started.
- **Acceptance:** With the clock mocked to `2026-11-04T23:30:00Z` and a client `localDate` of `2026-11-05`, each listed route stores `2026-11-05`. Routes require `date` or accept `localDate`.
- **Tier:** CLAUDE_MID; owner review (money). Routing: [Fable 2 model tiers](<../Fable 2/Model Tiers/_Routing.md>).
- **Reading guide:** `localDate` handling in `src/app/api/era/ask/route.ts:114-117`. Load `timezone-handling`.

### BUD-94

**Outcome:** A non-numeric or non-finite amount can never change a stored balance.

**Kind:** bug
**Touches:** `src/lib/balance.ts`, `src/app/api/recurring-payments/[id]/route.ts`, `src/app/api/debts/[id]/route.ts`, `src/app/api/transactions/split-bill/route.ts`

- **Source:** [Major Bug Sweep M5](<../Research/Major Bug Sweep.md#m5>) (2026-11-04: evidence, fix, test and UAT). Filed 2026-11-10; not started.
- **Acceptance:** Each route parses its body with a Zod schema using a positive finite number; `adjustAccountBalance` throws on a non-finite delta; a debt settlement is capped at the remaining amount on the server. Tests cover a string amount and an over-settlement.
- **Tier:** CLAUDE_MID; owner review (money). Routing: [Fable 2 model tiers](<../Fable 2/Model Tiers/_Routing.md>).
- **Reading guide:** `src/lib/balance.ts:85`. Related: existing R46.

### BUD-87

**UAT instructions:** [Test steps](<../../../docs/Delivery-UAT-Agentic-OS-2026-11-14.md#bud-87--transfer-and-undo-exactly-once>)

**Outcome:** A transfer lands exactly once and both balances move on screen immediately, however slow the network.

**Kind:** bug
**Implementation:** done
**UAT:** pending
**Touches:** src/features/transfers/hooks.ts, src/app/api/transfers/route.ts, src/app/api/transfers/[id]/route.ts, src/lib/balance.ts, src/components/expense/TransferDialog.tsx, src/features/era/intents/resolvers/budget.ts, src/features/era/types.ts

- **Incident (2026-10-28, owner report):** the partner's $20 Wallet→account transfer was inserted twice. `created_at` values were 17:13:21.80 and 17:13:30.26. The first row was soft-deleted at 17:15:47, and afterwards the balance showed no change.
- **Root cause (source, 2026-11-03):** The client POST carried no id, under the 8 s `safeFetch` default. `TransferDialog` stayed open and filled after the timeout toast, so re-submitting inserted a second row. Two other gaps made the balance unreliable:
  - `adjustAccountBalance` did a read-then-write, so overlapping legs lost an update.
  - The insert and the two legs are separate calls.
  Either gap makes "delete the duplicate" reverse ±20 that never fully landed, for a net change of 0. DELETE also ignored affected rows, so two overlapping DELETEs both reversed. PATCH moved balances before the row update, and its body had no Zod schema.
- **Acceptance:** One submit, a timeout, then a retry gives one row and one pair of legs. The same id with a different payload, or after Undo, gets `409`. A second DELETE gets `alreadyDeleted` with no reversal. A replayed PATCH moves `0`. Two overlapping −20 on Wallet 100 leave 60, not 80. In the dialog, balances and the list move on submit. An unconfirmed outcome rolls back, refetches and offers **Retry** with the same id.
- **Evidence:** `src/app/api/transfers/route.test.ts` (8), `src/features/transfers/hooks.test.ts` (11), `src/lib/balance.test.ts` (+3 CAS). Scoped suites 48 files / 790 tests pass, typecheck clean, lint 0 errors. Not exercised in a running app, because local dev writes the production DB (Hard Rule 26).
- **UAT (owner):**
  1. Open Transfer, Wallet → Savings $1. Both balances move as the dialog closes, and the toast reads "Transfer completed!".
  2. Undo. Both return.
  3. Turn on airplane mode, submit $1, and wait for "Offline — transfer not sent". Turn the network back on and tap **Retry**. Exactly one $1 row appears.
  4. Delete it from Activity → Transfers. Balances return, and tapping Delete again on a stale row changes nothing.
- **Incident data:** owner runs the read-only check in the session report. It reads `account_balance_history` for transfer ids `a9dcf212-…` and `170425d7-…`. Any repair is a `data-repair` deliverable after that evidence.
- **Remaining:** single-transaction insert + legs + history is **BUD-63**. History CHECK drift is **BUD-88**.

### BUD-88

**UAT instructions:** [Test steps](<../../../docs/Delivery-UAT-Agentic-OS-2026-11-14.md#bud-88--balance-history-constraint-verification>)

**Outcome:** Every balance history row the app writes is accepted by the live CHECK constraint.

**Kind:** bug
**Implementation:** done
**UAT:** pending — owner runs `migrations/2026-11-03_balance-history-change-types.sql`
**Touches:** migrations/2026-11-03_balance-history-change-types.sql, migrations/schema.sql, src/features/balance/hooks.ts

- **Owner evidence (2026-11-03):** `error_logs` 2026-10-28 17:15:48 and 17:15:50 show `23514` from `abh_change_type_check` on `transfer_deleted`, for transfer `a9dcf212-…`. The balances did reverse (1760→1780 and 630→610); the history rows were dropped. schema.sql showed an unnamed inline CHECK, so it had drifted.
- **Fix:** the migration rebuilds `abh_change_type_check` as the union of what the live constraint allows, what the table already stores, and every value `src/` writes. Values added: `transfer_updated`, `transfer_deleted`, `transaction_updated`, `transaction_moved`, `transaction_restored`, `split_deleted`, `statement_import`, `statement_import_revert`. It is non-destructive, re-runnable, and ends with a verification SELECT. schema.sql now records the named end state. `BalanceChangeType` and the history labels cover the new values.
- **Acceptance:** after the run, the verification SELECT returns one constraint listing the new values, and no new "Account balance history log failed" rows with code `23514` appear.
- **Not included:** recreating history rows dropped in the past. That needs a `data-repair` runbook, rebuilt from the failing-row details in `error_logs`.
- **Reading guide:** `grep -rn "adjustAccountBalance(" src/app/api`. Compare the third argument against the CHECK in `migrations/schema.sql` (`account_balance_history`). Follow the `db-migration` skill. Hard Rule 26: hand the SQL over, never apply it.

### BUD-85

**Outcome:** Covering a recurring payment advances it exactly once per period, however many times the cover is sent.

- **Acceptance:** `mark-covered` refuses (or no-ops) a transaction that already covers the payment, and a second call for the same period does not advance `next_due_date` again. Undo still restores both dates.
- **Evidence:** 2026-09-27 source read during HUB-79 — the route recomputes the next due date from the current one on every call.
- **Reading guide:** `src/app/api/recurring-payments/[id]/mark-covered/route.ts`, `src/features/recurring/commitments.ts` (`advanceRecurringPastDate`), `src/features/recurring/useRecurringPayments.ts` (Undo). Follow `recurrence-safety` and `money-rules`; test "cover the same period twice".

All open items include [item execution plans](<../_Conventions.md#9-item-execution-plans>). Read only the chosen ID and its prerequisites. These are unreviewed implementation references; the checklist remains the sole queue and owner evidence remains separate.

### BUD-32

**Outcome:** Verify deleted-row recognition and restore choice.

- **Acceptance:** Reproduce current exact-hash matching against deleted transactions and the restore/re-import choice in an isolated witness. Preserve fingerprint semantics until that witness identifies a defect; code already includes deleted exact-hash rows. Do not blindly clear hashes to force insertion.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Reproduce before changing anything — the acceptance says preserve fingerprint semantics until a witness shows a defect, and explicitly forbids clearing hashes to force insertion. The matcher is `src/lib/statement-reconcile.ts`: read `RowStatus`/`RowClassification`, the window constants `MATCH_WINDOW_BACK_DAYS` (7) / `MATCH_WINDOW_FORWARD_DAYS` (1), and the tolerance constants `AMOUNT_EPSILON`, `AMOUNT_TOLERANCE_MIN`, `AMOUNT_TOLERANCE_PCT`; its test is `src/lib/statement-reconcile.test.ts`. The exact-hash comparison against deleted rows happens on the route side — `src/app/api/statement-import/reconcile/route.ts` — and the restore/re-import choice surfaces through `src/features/statement-import/sessionModel.ts` (`getBucket`, `isRestored`, `RowDecision`). Soft-delete semantics: `src/features/recycle-bin/`. This gates BUD-67, BUD-39 and BUD-36; `.claude/skills/money-rules/SKILL.md` applies to anything you change.

**Execution plan — 2026-09-26**

**Readiness:** Investigation first; current exact-hash recognition is present. Prove the missing restore choice before changing money or fingerprints.

**Verify:** `pnpm exec vitest run src/lib/statement-reconcile.test.ts src/app/api/statement-import/reconcile/route.test.ts src/features/statement-import/sessionModel.test.ts` — deleted exact hash, hash outside the date window, cross-account destination, standing skip and batch revert. These tests were inspected, not executed in this planning pass.

```delivery-plan-v1
{
  "outcome": "Identify and close only a reproduced gap in deleted-import recognition or the restore/re-import choice.",
  "acceptance": [
    "A deleted exact-hash transaction stays distinguishable from a new row and creates no duplicate.",
    "The witness records which existing restore/revert path is safe and which behavior still needs implementation."
  ],
  "scope": [
    "src/lib/statement-reconcile.test.ts",
    "src/app/api/statement-import/reconcile/route.test.ts",
    "src/features/statement-import/sessionModel.test.ts"
  ],
  "steps": [
    "Build an isolated fixture for plain delete, exact re-upload, batch revert and re-upload; record classification, staged action and balance before each transition.",
    "Trace the exact-hash lookup and imported-row UI. Keep standing-skip Restore separate from transaction undelete; sessionModel.restored is not money restoration.",
    "Run existing tests and add only the missing behavior witness. If a defect requires product changes, narrow the scope around the failing branch before dispatch.",
    "Record the result for BUD-67/BUD-39; keep any production restore or repair in owner UAT."
  ],
  "invariants": [
    "Occupied transaction fingerprints remain occupied after ordinary soft delete.",
    "No guessed hash, duplicate transaction or automatic balance correction."
  ],
  "exclusions": [
    "Historical cleanup.",
    "Changing all import branches.",
    "Implementing BUD-24 domain restoration."
  ],
  "checks": [],
  "risks": [
    "A UI Restore label can refer to two different operations.",
    "A recognition test alone cannot certify money restoration."
  ],
  "unknowns": [
    "Whether the current imported-row UI exposes an adequate choice after ordinary deletion."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: reconcile route hash/window queries, matcher deleted-row fixture and sessionModel reviewed at HEAD 45b2889; no live witness."
}
```

### BUD-67

**Outcome:** Verify statement and default-income deployment.

- **Acceptance:** Owner verifies BUD-56 fingerprint and BUD-62 default-income SQL/application, Salary preference, re-import receipt and a real transfer witness against current evidence. Code-shipped does not imply migration-applied or owner-accepted.
- **Depends on:** [BUD-32](<Budget — Master Book.md#bud-32>).

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Owner verification; code-shipped is not migration-applied. Read `migrations/` for the BUD-56 fingerprint and BUD-62 default-income SQL and their end state in `migrations/schema.sql`, and use `migrations/db-state.json` for anything about policies or triggers (Hard Rule #27). The Salary preference lives in `src/features/preferences/` — note Hard Rule: LBP amounts are stored in thousands, so a currency check here is easy to misread. Re-import receipt and transfer witness come through `src/app/api/statement-import/imports/` and `src/features/transfers/`. Agents never apply the SQL (Hard Rule #26). Depends on BUD-32's semantics being settled first.

**Execution plan — 2026-09-26**

**Readiness:** Owner evidence; this is deployment/UAT verification, not an autonomous production task. Engineering may prepare and review evidence.

**Verify:** Owner supplies current schema/index/trigger receipts for `2026-08-25_transfer-statement-hash.sql` and `2026-08-26_accounts-default-income.sql`, then Salary default, repeated import and transfer before/after receipts. Record applied, source-present and device-verified separately.

```delivery-plan-v1
{
  "outcome": "Establish whether statement fingerprints and default-income behavior are deployed and accepted.",
  "acceptance": [
    "Each prerequisite has dated owner evidence or an explicit pending state.",
    "Repeated transfer import moves no money again; received income targets the selected Salary account."
  ],
  "scope": [],
  "steps": [
    "Read BUD-32's isolated witness and compare the two named migrations with the current code contract; do not infer application from schema.sql.",
    "Prepare a compact owner UAT sequence: inspect existing columns/indexes/triggers, confirm Salary selection, then one statement receipt and one transfer witness.",
    "Ask the owner to run only missing reviewed SQL and the app checks. Wait for their outputs; agents do not access production to perform them.",
    "Record per-check results and hand the verified dependency status to BUD-39. Any actual code defect becomes a bounded engineering slice."
  ],
  "invariants": [
    "No statement row or transfer is applied twice.",
    "Default-income selection remains independent of the general default account.",
    "A code receipt is not a deployment receipt."
  ],
  "exclusions": [
    "Production SQL execution by an agent.",
    "Duplicate repair.",
    "Unrelated preference or LBP redesign."
  ],
  "checks": [],
  "risks": [
    "The committed DB snapshot predates these August migrations.",
    "Re-running a migration blindly can collide with objects already present."
  ],
  "unknowns": [
    "Current migration application, Salary preference and real transfer outcome."
  ],
  "dependencies": [
    "BUD-32"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: named migration paths and schema fields verified; db-state generated 2026-08-04. Production application remains unknown."
}
```

### BUD-39

**Outcome:** Verify and repair historical duplicate imports.

- **Acceptance:** Owner re-inspects the duplicate groups and statement evidence, backs up affected rows, and decides whether the existing 2026-08-24 repair runbook needs revision. Historical counts (10 copies), $42.08 drift and the Touch Prepaid $17.04 pair are leads, not current facts. Preserve legitimate FX rows. Resolve hash/restore semantics under BUD-32 before a reviewed manual repair; verify balances and reconciliation afterwards.
- **Depends on:** [BUD-32](<Budget — Master Book.md#bud-32>), [BUD-67](<Budget — Master Book.md#bud-67>).

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** A data-repair runbook the **owner** executes, never the agent — `.claude/skills/data-repair/SKILL.md` is the shape (inspect + count → backup → idempotent fix → verification query → rollback) and Hard Rule #26 makes the deliverable SQL text, not an action. Every historical number in the acceptance is a lead, not a fact: re-count before writing anything. The duplicate identity is the import fingerprint — see `src/lib/statement-reconcile.ts` and the hash columns in `migrations/schema.sql`. "Preserve legitimate FX rows" is the trap: two same-day rows differing only by exchange rate are not duplicates, so read `toUsd()` in `src/lib/balance-utils.ts` and the currency fields before grouping. Balances must be re-verified after (`getBalanceDelta`, `getTransferDeltas`). Depends on BUD-32 and BUD-67.

**Execution plan — 2026-09-26**

**Readiness:** Owner evidence and runbook reconciliation first. The two existing August repair files disagree; neither is permission to repair current data.

**Verify:** Owner: untruncated current duplicate groups plus bank evidence, exact backup count/IDs, reviewed balance effect, then post-repair groups, account balance and reconciliation receipt. Historical 10/$42.08/$17.04 figures are leads only.

```delivery-plan-v1
{
  "outcome": "Prepare a current, reviewable duplicate repair and preserve legitimate repeated charges and FX rows.",
  "acceptance": [
    "Every proposed removal has statement evidence and a backed-up exact identity.",
    "Owner verification reconciles both transaction rows and balance effects after the chosen repair."
  ],
  "scope": [],
  "steps": [
    "After BUD-32 and BUD-67, compare the owner-supplied current groups with statement rows; specifically adjudicate the Touch Prepaid pair and exclude unproven duplicates.",
    "Reconcile 2026-08-24_repair-delete-duplicates.sql with 2026-08-24_repair-duplicates-and-phantom-fx.sql: their SQL/app deletion, FX and balance instructions differ.",
    "Draft one current inspect/backup/fix/verify/rollback runbook using data-repair and money-rules; name exact rows and expected deltas. Assign its file scope only after evidence fixes the method.",
    "Hand the reviewed runbook to the owner; wait for execution and verification receipts before enabling BUD-36 recovery."
  ],
  "invariants": [
    "No delete based only on equal date, amount and wording.",
    "Legitimate FX and real repeated payments survive.",
    "Every money effect has one explicit inverse."
  ],
  "exclusions": [
    "Agent production reads/writes.",
    "Automatically choosing the oldest repair file.",
    "Blind hash clearing or historical-count reuse."
  ],
  "checks": [],
  "risks": [
    "The old runbooks prescribe incompatible balance handling.",
    "Restoring repaired rows could reapply money unless the inverse is specified."
  ],
  "unknowns": [
    "Actual duplicate inventory and intended survivor identities.",
    "Which historical repair steps, if any, the owner already applied."
  ],
  "dependencies": [
    "BUD-32",
    "BUD-67"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: both August runbook headers/instructions reviewed against active acceptance. No current production data inspected."
}
```

### BUD-36

**Outcome:** Verify historical re-import recovery month by month.

- **Acceptance:** After BUD-32/BUD-39, owner verifies the current rekey/stamp contract and applies only missing reviewed SQL. Re-import one oldest month, inspect created/matched/re-fingerprinted receipt, repeat, then a full-year upload must create nothing. Historical 157 missing hashes and 152 v1 hashes are not a current inventory. Never reconstruct unprovable fingerprints or auto-run a repair.
- **Depends on:** [BUD-39](<Budget — Master Book.md#bud-39>).

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Owner-driven, month by month, and the acceptance forbids reconstructing unprovable fingerprints or auto-running a repair — the historical 157/152 hash counts are not an inventory. The rekey/stamp contract lives in `src/app/api/statement-import/imports/` and `imports/[id]/route.ts`, with `commit/route.ts` on the write side and `imports/[id]/revert/route.ts` as the inverse. The receipt fields you are inspecting (created / matched / re-fingerprinted) come from `ReconcileSummary` in `src/lib/statement-reconcile.ts`. The acceptance's end state — a full-year re-upload creating nothing — is the real test of idempotence. Depends on BUD-39.

**Execution plan — 2026-09-26**

**Readiness:** Owner evidence after BUD-39; engineering prepares the sequence and interprets receipts. No autonomous re-import or SQL application.

**Verify:** `pnpm exec vitest run src/app/api/statement-import/commit/route.test.ts src/lib/statement-reconcile.test.ts src/lib/statement-revert.test.ts` protects the local contract. Owner: oldest month first, repeat-month zero creates, then full-year zero creates, with before/after balance and per-row receipts.

```delivery-plan-v1
{
  "outcome": "Recover historical statement identity month by month without duplicating money.",
  "acceptance": [
    "Every month has a dated created/matched/re-fingerprinted receipt and explained balance effect.",
    "The final full-year upload creates no additional rows."
  ],
  "scope": [],
  "steps": [
    "Read BUD-32/BUD-39 receipts and establish the current rekey/stamp behavior, ledger constraint and bank_description contract.",
    "Prepare owner checks for any missing reviewed migration, preserving current hashes and bank-text provenance; do not reconstruct unknown fingerprints.",
    "Have the owner re-import the oldest month, inspect each receipt and reconcile balances before proceeding to the next month.",
    "Repeat one accepted month and then the full year; stop on any unexplained create, duplicate or balance movement and route the defect to a bounded implementation slice."
  ],
  "invariants": [
    "Stamp/rekey are balance-neutral.",
    "Historical counts never determine a present repair.",
    "Only the original statement proves a missing fingerprint."
  ],
  "exclusions": [
    "Bulk unattended recovery.",
    "Inventing hashes from renamed transaction descriptions.",
    "Treating imported-row atomicity as already solved."
  ],
  "checks": [],
  "risks": [
    "Month overlap and identical real charges can expose one-to-one matching mistakes.",
    "Incomplete migration deployment can make ledger writes fail."
  ],
  "unknowns": [
    "Current missing/v1 hash inventory and owner-applied migration state."
  ],
  "dependencies": [
    "BUD-39"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: accepted recovery contract and current reconcile/commit test paths checked; production receipts remain owner evidence."
}
```

### BUD-66

**Outcome:** Provide canonical money facts to ERA.

- **Acceptance:** ERA actuals share canonical account type, currency, ownership and custom-period semantics; blocks trusted E-04/E-08 money summaries.

**Retained contract — ASTRA-BUD-4:**

- **Outcome:** ERA's spending and analytics answers use the same billing period, ownership scope and currency basis.
- **Boundary:** Shared adapter enriches authorized transaction rows with account types/rates and delegates to canonical incomeExpense/toUsd helpers. No copied spending formula. Current and previous custom-period facts share scope/currency; unknown account or failed retrieval is incomplete, not zero or calendar fallback. Preserve toUsd's documented null-rate legacy/USD behavior; if a foreign currency lacks a usable stamp and its legacy status is unknown, expose incompleteness rather than inventing a rate. Preserve existing response presentation and privacy masking; no raw partner-private description in ERA. Stop if required inputs cannot be obtained through existing authorized endpoints.
- **Money/schedule math?:** Yes, Invariants4/6/7/8: expenseUSD20 + expenseEUR10 at frozen1.1 → USD31 spend; income1000 excluded from spend, refunds handled by canonical policy, transfers absent. Same fixture with billing day15 onSep6 excludesSep15 future rows and compares like periods. Income/savings use that period, not calendar September.
- **Gate:** `pnpm exec vitest run tests/era-money-period.test.ts src/features/era/intents/resolveIntent.test.ts src/lib/utils/incomeExpense.test.ts --reporter=verbose` → nonzero mixed-currency/account/refund/period/failure/privacy cases pass; common gates; 390×844 answer capture has coherent values and unchanged layout.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** The canonical-facts item that BUD-26, BUD-69 and the ERA money answers all wait on. Four semantics to unify, each with a home: account type direction is `src/lib/balance-utils.ts` (`AccountType`, `getBalanceDelta`, `getTransferDeltas`) plus the CHECK constraints in `migrations/schema.sql`; currency is `toUsd(amount, exchangeRate)` in the same file, and the LBP-in-thousands rule from Preferences; ownership is the `household_links` + `ownOnly` pattern of Hard Rule #13, canonically `src/app/api/accounts/route.ts`; and the custom billing period is `startOfCustomMonth(date, monthStartDay)` in `src/lib/utils/date.ts` — never a calendar month. The consumer is the AI context assembler `src/lib/ai/context.ts` and `src/features/era/`. `.claude/skills/money-rules/SKILL.md` is mandatory: a worked before/after example and a test.

**Execution plan — 2026-09-26**

**Readiness:** Implementation draft; first inventory the authorized ERA money inputs and keep the adapter scope bounded.

**Verify:** `pnpm exec vitest run src/features/era/intents/resolveIntent.test.ts src/lib/utils/incomeExpense.test.ts src/lib/balance-utils.test.ts`; `tests/era-money-period.test.ts` from the retained contract is a proposed new test, not present at this cutoff. Include USD20 + EUR10×1.1 = USD31, refunds, custom day15 and read failures.

```delivery-plan-v1
{
  "outcome": "ERA money answers use canonical currency, account type, household scope and billing-period facts.",
  "acceptance": [
    "Current and comparison totals use the same authorized scope and currency basis.",
    "Unknown account/rate or failed reads produce incomplete results, never fabricated zero."
  ],
  "scope": [
    "src/features/era/intents/resolvers/budget.ts",
    "src/lib/ai/context.ts",
    "src/lib/utils/incomeExpense.ts",
    "src/features/era/intents/resolveIntent.test.ts"
  ],
  "steps": [
    "Trace each money answer's inputs against account types, frozen transaction rates, ownership masking and startOfCustomMonth; document divergence before edits.",
    "Introduce one shared facts adapter in an explicitly named new src/lib path only if existing helpers cannot hold it; agree that scope before dispatch.",
    "Delegate totals to canonical incomeExpense/toUsd helpers and apply one custom-period boundary to current and comparison data; preserve documented legacy null-rate semantics.",
    "Wire consumers to the result's completeness status, suppress unsafe summaries on partial reads, and verify privacy-masked partner responses with the worked fixtures."
  ],
  "invariants": [
    "Transfers never become spend.",
    "No raw partner-private descriptions.",
    "No copied arithmetic or calendar-month fallback."
  ],
  "exclusions": [
    "Full cashflow forecast.",
    "Changing balance storage.",
    "Inventing FX rates or repairing historical data."
  ],
  "checks": [],
  "risks": [
    "A plausible zero is more misleading than an unavailable answer.",
    "Current and previous periods can silently use different account sets."
  ],
  "unknowns": [
    "Final adapter location and authorized inputs need source-level confirmation before dispatch."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: retained ASTRA-BUD-4 contract, account/currency vault and Feature Map reviewed; Next plan is not a full resolver audit."
}
```

### BUD-24

**Outcome:** Restore money with exactly-once inverse effects.

- **Acceptance:** Domain restore must reapply money exactly once: transfers currently lack their inverse, and transaction undelete followed by balance adjustment can partly commit. Inspect current owner DB contracts; split by domain before implementation.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Two named defects, split by domain before implementing. Transfers lack an inverse — `src/features/transfers/` and `getTransferDeltas()` in `src/lib/balance-utils.ts` show that a transfer is two deltas, so a restore must reverse both or neither. Transaction undelete followed by a balance adjustment can partly commit — the sequence is in `src/app/api/transactions/[id]/route.ts` (see its delete branch, which already hand-reverses a completed split's collaborator balance) and `src/features/recycle-bin/` / `src/app/api/recycle-bin/`. "Exactly once" under replay means the offline queue too (`src/lib/offlineQueue.ts`). Atomicity across a write and its balance effect is BUD-63's shared boundary — coordinate rather than building a second transaction. `.claude/skills/money-rules/SKILL.md`; owner DB evidence first (Hard Rule #26).

**Execution plan — 2026-09-26**

**Readiness:** Split first and owner DB evidence. Separate transaction restore from transfer restore before implementation; coordinate the atomic primitive with BUD-63.

**Verify:** `pnpm exec vitest run src/lib/balance.test.ts src/lib/balance-utils.test.ts src/lib/statement-revert.test.ts`; add proposed isolated restore-route fixtures. Expense100 → delete20 restores120 → restore returns100; repeated restore stays100. Transfer restores both original legs or neither.

```delivery-plan-v1
{
  "outcome": "Each money-domain restore reapplies its original effect exactly once, with its row and history.",
  "acceptance": [
    "Restore, lost-response retry and Undo preserve the domain's balance invariant.",
    "Failure between undelete and balance/history leaves neither side partially committed."
  ],
  "scope": [
    "src/app/api/recycle-bin/restore/route.ts",
    "src/lib/balance.ts"
  ],
  "steps": [
    "Inspect current owner-supplied restore/functions/trigger evidence and the generic restore route; enumerate transaction, draft and transfer behavior separately.",
    "Produce one bounded transaction-restore slice using BUD-63's shared transaction-local primitive, with owner access and already-restored outcomes explicit.",
    "Produce a separate transfer slice that restores both account deltas and history atomically using original currencies/amounts; do not reuse one-leg transaction math.",
    "Write paired manual migration/schema changes only after contracts and target paths are fixed; test concurrency/failure in an isolated DB and hand production application to the owner."
  ],
  "invariants": [
    "A draft restore applies no posted-money delta.",
    "No automatic balance_set_at change.",
    "Restore cannot bypass domain authorization."
  ],
  "exclusions": [
    "Generic row-only restore for money.",
    "Production execution.",
    "Repairing old drift as part of restore."
  ],
  "checks": [],
  "risks": [
    "The current route undeletes before applying transaction balance.",
    "Transfer inverse evidence may not be sufficient to safely infer both legs."
  ],
  "unknowns": [
    "Current DB restore contracts and history taxonomy; inspect before migration design."
  ],
  "dependencies": [
    "BUD-63"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: restore route balance sequence and schema history fields inspected; live DB semantics not certified."
}
```

### BUD-1

**Outcome:** Apply merchant mappings to voice transaction drafts.

- **Acceptance:** Merchant-match → Voice Draft Transactions — when a spoken message contains a known merchant, run it through `matchMerchantMapping()` so the draft pre-selects Category/Subcategory from the merchant map (on top of existing NLP category matching). → `src/lib/nlp/` + drafts review UI

- **Acceptance:** a spoken draft whose text contains a known merchant pre-selects that merchant's Category/Subcategory in the drafts review UI, on top of existing NLP category matching.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Small and additive. `matchMerchantMapping()` lives in `src/lib/merchantMatch.ts` (with `resolveCategoryRef` and its own `merchantMatch.test.ts`) and is already used by `src/components/expense/MobileExpenseForm.tsx` and `src/lib/bank-statement-parser.ts` — the voice/draft path does not call it (verified 2026-09-20). The speech parser is `src/lib/nlp/speechExpense.ts`, which does its own fuzzy category matching with explicit thresholds; merchant mapping layers **on top of** that, so decide precedence rather than replacing it. Drafts review UI: `src/features/drafts/` and `src/components/expense/DraftTransactionsDialog.tsx` / `DraftsDrawer.tsx`. The draft is a proposal — pre-select, never auto-commit.

**Execution plan — 2026-09-26**

**Readiness:** Implementation draft; agree a single suggestion precedence and reuse it for BUD-2.

**Verify:** `pnpm exec vitest run src/lib/merchantMatch.test.ts`; add proposed speech/draft integration cases for mapped merchant, unknown merchant, explicit manual selection and cross-user category slug resolution. Existing draft confirmation behavior must remain unchanged.

```delivery-plan-v1
{
  "outcome": "Voice transaction drafts preselect a known merchant's category and subcategory for human review.",
  "acceptance": [
    "A valid mapped merchant enriches the draft without changing account, amount or confirmation behavior.",
    "Missing/invalid mappings keep deterministic NLP fallback and preserve manual selections."
  ],
  "scope": [
    "src/lib/nlp/speechExpense.ts",
    "src/lib/merchantMatch.ts",
    "src/components/expense/DraftTransactionsDialog.tsx",
    "src/components/expense/DraftsDrawer.tsx"
  ],
  "steps": [
    "Trace parseSpeechExpense into the live voice draft creation/review consumer; identify where authorized mappings and selected-account categories are already available.",
    "Apply matchMerchantMapping plus resolveCategoryRef at that boundary; keep parser logic pure by passing data rather than fetching during parsing.",
    "Use explicit user category edits first, a resolvable merchant suggestion next, then the existing NLP fallback; record and test this precedence before sharing it with BUD-2.",
    "Verify a suggested draft can still be edited and discarded, and that confirming uses the existing one-time money path."
  ],
  "invariants": [
    "Suggestion never posts money.",
    "A mapping cannot redirect the selected account.",
    "Cross-user category references resolve through existing identity rules."
  ],
  "exclusions": [
    "New merchant learning.",
    "Draft confirmation atomicity.",
    "Replacing the NLP parser or adding Gemini calls."
  ],
  "checks": [],
  "risks": [
    "A mapping can point to a category outside the selected account.",
    "Reapplying suggestions on render can overwrite the user's edit."
  ],
  "unknowns": [
    "Exact draft-creation consumer must be pinned before widening the listed candidate scope."
  ],
  "dependencies": [],
  "risk": "medium",
  "ownerReviewed": false,
  "provenance": "2026-09-26: merchant helper, speech parser export and live draft paths verified; accepted mapping outcome retained."
}
```

### BUD-2

**Outcome:** Apply merchant mappings to Hub transaction conversion.

- **Acceptance:** Merchant-match → Hub Budget Chat "Add as Transaction" — when converting a chat message to a transaction (Message Actions), run the text through the merchant map to pre-select Category/Subcategory in the action sheet. Junction work — coordinate with [Hub & ERA · 4 · Checklist](<../Hub & ERA/4 - Checklist.md>) (HUB-10).
- Absorbs HUB-10: Merchant-match in "Add as Transaction". BUD-2 is the surviving owner; the historical "still Later" wording was superseded by the canonical checklist's Next lane.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Reuse `matchMerchantMapping()` from `src/lib/merchantMatch.ts` at `src/components/hub/AddTransactionFromMessageModal.tsx`, with source-message linkage in `src/features/hub/messageActions.ts`. Read the Hub Chat and Message Actions vault docs before this junction change. Share suggestion precedence with BUD-1 and leave the human to confirm. HUB-10 was absorbed here; do not recreate its queue entry.

**Execution plan — 2026-09-26**

**Readiness:** Implementation draft; junction work owned by BUD-2. HUB-10 is a retired alias, not another pending dependency.

**Verify:** `pnpm exec vitest run src/lib/merchantMatch.test.ts`; add proposed AddTransactionFromMessageModal/message-action fixture for known merchant, unknown merchant, account change, manual override and cancelled conversion. Confirm creates one existing message-action link.

```delivery-plan-v1
{
  "outcome": "Hub Add as Transaction opens with a valid merchant category suggestion ready to confirm.",
  "acceptance": [
    "The conversion sheet preselects category/subcategory without changing money or creating a record until confirmation.",
    "Manual edits survive asynchronous mapping/category loads."
  ],
  "scope": [
    "src/components/hub/AddTransactionFromMessageModal.tsx",
    "src/features/hub/messageActions.ts",
    "src/lib/merchantMatch.ts"
  ],
  "steps": [
    "Read the Message Actions and Hub contracts, then follow the current conversion sheet's parse and account/category loading sequence.",
    "Reuse the BUD-1 merchant suggestion precedence and matchMerchantMapping/resolveCategoryRef; put cross-module logic in the shared helper, not a standalone-to-standalone import.",
    "Apply the suggestion once to eligible unedited fields; recompute safely on explicit account change and keep invalid mappings as no suggestion.",
    "Verify confirm/cancel/Undo still use the existing message-action linkage and transaction writer; keep BUD-2 as the only checklist owner."
  ],
  "invariants": [
    "Human confirmation remains the write gate.",
    "No learned mapping redirects the account.",
    "One conversion keeps one source-message lineage."
  ],
  "exclusions": [
    "Recreating HUB-10.",
    "Bulk convert redesign.",
    "New merchant learning or alternate transaction writer."
  ],
  "checks": [],
  "risks": [
    "Async mapping results can overwrite selections or suggest a category from another account."
  ],
  "unknowns": [
    "Current modal initialization semantics require a focused read before implementation."
  ],
  "dependencies": [],
  "risk": "medium",
  "ownerReviewed": false,
  "provenance": "2026-09-26: Feature Map, Message Actions/Hub vault and BUD-2↔HUB-10 reconciliation reviewed; no runtime conversion performed."
}
```

### BUD-26

**Outcome:** Add a read-only statement audit mode.

- **Acceptance:** Reconcile-only ("audit") mode for statement import — a run that matches parsed rows against already-logged transactions and **creates nothing**: no `create` entries, no balance deltas, no merchant learning writes, only a verdict per row. The matcher (`/api/statement-import/reconcile`) is already balance-neutral; what's missing is a session mode that stops before commit and a result surface that reads as a report instead of a work queue. Mode must be chosen at upload and be visible on the review screen, so an audit run can never be mistaken for an insert run. → `src/features/statement-import/sessionModel.ts` + `src/app/statement-import/page.tsx`
- **Depends on:** [BUD-66](<Budget — Master Book.md#bud-66>).

- **Acceptance:** an audit-mode statement run produces a per-row verdict and, on completion, `statement_import_entries` gained **zero** rows, no `balance_deltas` were written and no merchant mapping was learned — provable by comparing account balances before/after; the mode is visible on the review screen at all times.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** The matcher is already balance-neutral — `src/app/api/statement-import/reconcile/route.ts` over `src/lib/statement-reconcile.ts` — so the work is a **session mode** that stops before commit and a result surface that reads as a report. Mode belongs in `src/features/statement-import/sessionModel.ts` (`Bucket`, `getBucket`, `RowDecision` are the existing vocabulary) and must be chosen at upload and visible on the review screen at all times, per the acceptance. The three things that must not happen are each a separate call site: `src/app/api/statement-import/commit/route.ts` (no `statement_import_entries` rows), the balance writes it triggers (`balance_deltas`), and merchant learning (`src/lib/merchantMatch.ts` write path). Prove it by comparing account balances before and after. Page: `src/app/statement-import/page.tsx`. Depends on BUD-66; feeds BUD-27, BUD-28 and TRIP-28.

**Execution plan — 2026-09-26**

**Readiness:** Implementation draft after BUD-66. Audit mode must have an explicit no-write boundary, including resumed sessions.

**Verify:** `pnpm exec vitest run src/features/statement-import/sessionModel.test.ts src/app/api/statement-import/reconcile/route.test.ts`; add proposed audit-mode UI/hook tests asserting zero commit/learning calls on upload, resume, confirm and finish. Use mocked writes; production counters are owner UAT.

```delivery-plan-v1
{
  "outcome": "A statement can be audited as a report without importing transactions or learning mappings.",
  "acceptance": [
    "Mode is chosen at upload, remains visible and survives session persistence.",
    "Every audit action stays balance/ledger/merchant-write neutral."
  ],
  "scope": [
    "src/features/statement-import/sessionModel.ts",
    "src/lib/statementImportSession.ts",
    "src/app/statement-import/page.tsx",
    "src/features/statement-import/hooks.ts",
    "src/features/statement-import/sessionModel.test.ts"
  ],
  "steps": [
    "After canonical money facts are available, define an explicit session mode with backward-compatible resume behavior; old entry sessions must not silently become audits.",
    "Select the mode at upload and expose its terse label during review; route audit results through existing reconciliation classifications.",
    "Guard every path that can build/submit commit actions or learn mappings, including keyboard/resume/Ready controls; finishing an audit produces only its report.",
    "Prove zero domain writes for matched, unmatched, transfer, probable and repeated audit runs; retain normal entry-mode tests."
  ],
  "invariants": [
    "Audit never writes statement_import_entries, balances or merchant mappings.",
    "Reconciliation verdicts are not import actions."
  ],
  "exclusions": [
    "Trip matching.",
    "New financial formulas.",
    "Writing audit-pair resolution into transaction rows."
  ],
  "checks": [],
  "risks": [
    "A hidden Save shortcut or persisted entry decision can cross the mode boundary.",
    "Existing code assumes every session is eventually committed."
  ],
  "unknowns": [
    "Exact existing-session version/default must be verified before altering persisted shape."
  ],
  "dependencies": [
    "BUD-66"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: session/reconcile entry points and accepted audit contract inspected; persistence and UI require focused implementation read."
}
```

### BUD-27

**Outcome:** Match trip transactions across FX and accounts.

- **Acceptance:** Trip-aware matching — the current matcher is single-account, single-currency, −7/+1 days, tolerance `max($1, 10%)` (`AMOUNT_TOLERANCE_MIN`/`_PCT`), which is right for Lebanon and wrong abroad on three counts: (1) **FX** — the bank posts a converted amount in the card's currency while the manual log is in the trip currency, so raw amount comparison fails outright; compare via an **implied rate** (`statement_amount / logged_amount`) clustered across the trip, accept rows near the cluster median and flag the outliers, instead of widening the flat tolerance; (2) **posting lag** — foreign settlement plus weekends routinely exceeds 7 days, so the window needs a trip profile; (3) **account scope** — candidates are hard-filtered to the statement's `account_id`, but trip spend may be logged against the trip account created by `activate_trip` (in the trip's currency), so the candidate pool must span the card account **and** the trip's account. → `src/lib/statement-reconcile.ts`
- **Depends on:** [BUD-26](<Budget — Master Book.md#bud-26>).

- **Acceptance:** a foreign-currency trip statement matches the manually logged trip transactions without widening `AMOUNT_TOLERANCE_PCT` — matching succeeds through an implied-rate cluster, spans both the card account and `trips.account_id`, and a unit test in `src/lib/statement-reconcile.test.ts` covers a worked EUR-logged / USD-posted example plus a rate-outlier that must be flagged, not silently matched.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** The acceptance already contains the design; the code it names is real. `src/lib/statement-reconcile.ts` holds all three limits as exported constants — `MATCH_WINDOW_BACK_DAYS` (7) / `MATCH_WINDOW_FORWARD_DAYS` (1), `AMOUNT_TOLERANCE_MIN` (1) / `AMOUNT_TOLERANCE_PCT` (0.1) / `AMOUNT_EPSILON`, and a candidate pool hard-filtered to the statement's account (`CandidateTx`, `MatchCandidate`, `RowClassification`). The instruction is explicitly *not* to widen `AMOUNT_TOLERANCE_PCT`: cluster implied rates (`statement_amount / logged_amount`) across the trip and flag outliers. The second account is `trips.account_id`, created by `activate_trip` (see TRIP-1) and reachable via `src/lib/tripAccess.ts`. Currency conversion helper: `toUsd()` in `src/lib/balance-utils.ts` — and never sum currencies (BUD-76). The named test file `src/lib/statement-reconcile.test.ts` exists; add the worked EUR/USD case and the rate outlier there. `.claude/skills/money-rules/SKILL.md` is mandatory.

**Execution plan — 2026-09-26**

**Readiness:** Split first after BUD-26; resolve trip profile/FX evidence before enabling automatic matches.

**Verify:** `pnpm exec vitest run src/lib/statement-reconcile.test.ts src/app/api/statement-import/reconcile/route.test.ts` — worked EUR-log/USD-statement cluster, explicit rate outlier, weekend posting lag, two similar charges and unauthorized trip account. Tolerance constants remain unchanged.

```delivery-plan-v1
{
  "outcome": "Trip audits match authorized card and trip-account transactions using defensible FX evidence.",
  "acceptance": [
    "Implied-rate clustering explains supported cross-currency matches and flags outliers.",
    "A transaction can satisfy only one statement row; domestic matching stays unchanged."
  ],
  "scope": [
    "src/lib/statement-reconcile.ts",
    "src/lib/statement-reconcile.test.ts",
    "src/app/api/statement-import/reconcile/route.ts",
    "src/app/api/statement-import/reconcile/route.test.ts"
  ],
  "steps": [
    "Read the selected trip/account authorization and currency provenance; define the allowed two-account candidate scope and explicit trip posting-window profile.",
    "Create a pure FX candidate/scoring fixture: comparable currency pairs, sufficient cluster evidence, median distance and explicit ambiguous/outlier results.",
    "Integrate that trip profile at the existing matcher boundary while preserving exact fingerprints and one-to-one claiming; never globally widen AMOUNT_TOLERANCE_PCT.",
    "Wire the authorized trip context through audit reconciliation and verify the read-only mode still cannot create/stamp/learn anything."
  ],
  "invariants": [
    "Raw amounts in different currencies are never directly compared.",
    "Weak FX evidence stays ambiguous.",
    "No cross-household candidate expansion."
  ],
  "exclusions": [
    "General currency-policy redesign.",
    "Automatic transaction rewriting.",
    "Guessing a rate from one convenient pair."
  ],
  "checks": [],
  "risks": [
    "A sparse or mixed-currency trip can create a misleading cluster.",
    "Longer date windows increase plausible false matches."
  ],
  "unknowns": [
    "Accepted minimum cluster evidence, outlier threshold and trip posting-window values; settle with owner examples first."
  ],
  "dependencies": [
    "BUD-26"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: matcher constants/candidate route and accepted trip contract reviewed; algorithm thresholds remain an explicit decision."
}
```

### BUD-28

**Outcome:** Report reconciliation exceptions in both directions.

- **Acceptance:** Reconciliation exception report — the output of an audit run, ranked, in **both** directions: statement rows with no logged transaction (a tap never logged) and logged transactions with no statement row (double-logged, cash-not-card, or not yet posted). Lead with the arithmetic that triggers the whole exercise — total statement vs total logged for the period, with the gap stated in one number — then the ranked exceptions, `probable`/`ambiguous` pairs first with a one-tap confirm/reject that resolves the pair without inserting anything. Small gaps within tolerance close silently; a large gap (owner's threshold ~$100) is the alert. → `src/components/statement-import/`
- **Depends on:** [BUD-27](<Budget — Master Book.md#bud-27>).

- **Acceptance:** the report opens with total statement vs total logged and one gap number, then lists exceptions in both directions (statement row with no log, logged transaction with no statement row); confirming or rejecting a `probable`/`ambiguous` pair resolves it and still writes no transaction.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** The report surface for BUD-26's audit run; depends on BUD-27's matching. Data comes from `ReconcileSummary` and `RowClassification` in `src/lib/statement-reconcile.ts` — the `probable`/`ambiguous` statuses are already in `RowStatus`, so the ranking is a presentation of existing verdicts, not new matching. Both directions means you also need logged transactions with no statement row, which the current row-driven shape may not produce — check before designing. Components go in `src/components/statement-import/` with session state in `src/features/statement-import/sessionModel.ts`. Confirm/reject must resolve a pair and still write no transaction — that is BUD-26's invariant, so route it through the same audit-mode guard. Hard Rules #3 (no red on individual rows; the gap header may) and #28 (the gap is one number, not a paragraph). TRIP-28 consumes this scoped to a trip.

**Execution plan — 2026-09-26**

**Readiness:** Implementation draft after BUD-27; confirm the gap threshold and amount basis before presenting a ranked report.

**Verify:** `pnpm exec vitest run src/features/statement-import/sessionModel.test.ts src/lib/statement-reconcile.test.ts`; add proposed report tests for both unmatched directions, confirmed/rejected pairs, small/large gap and mixed currencies. All report interactions assert zero transaction writes.

```delivery-plan-v1
{
  "outcome": "Audit reports show one comparable money gap and the exceptions that explain it in both directions.",
  "acceptance": [
    "Statement-only and logged-only rows are independently visible, with probable/ambiguous pairs first.",
    "Confirm/reject resolves report pairing without inserting or updating money."
  ],
  "scope": [
    "src/features/statement-import/sessionModel.ts",
    "src/app/statement-import/page.tsx",
    "src/lib/statement-reconcile.ts",
    "src/features/statement-import/sessionModel.test.ts"
  ],
  "steps": [
    "Extend the audit result with unmatched logged candidates as well as statement rows; preserve their account/currency/provenance and one-to-one pairing identity.",
    "Compute statement/logged totals only for the same supported period and currency basis; unavailable comparisons cannot become a numeric gap.",
    "Add the compact totals/gap header and ranked exception report in a proposed named src/components/statement-import component, declaring that scope before dispatch.",
    "Keep pair confirm/reject in audit review state and verify completion still invokes no commit/learning mutation; test mobile reading order and concise labels."
  ],
  "invariants": [
    "No mixed-currency sum.",
    "Resolving a report pair creates no transaction.",
    "Small tolerated differences never silently erase genuine unmatched rows."
  ],
  "exclusions": [
    "Changing the matcher thresholds.",
    "Persistent money correction.",
    "Adding explanatory banners."
  ],
  "checks": [],
  "risks": [
    "A row-driven API can omit logged-only evidence.",
    "An approximate $100 preference is not a final threshold contract."
  ],
  "unknowns": [
    "Exact alert threshold and comparable totals policy for cross-currency trip reports."
  ],
  "dependencies": [
    "BUD-27"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: accepted report/audit contracts and existing matcher/session types reviewed; final report component is proposed."
}
```

### BUD-63

**Outcome:** Commit balance and history atomically.

- **Acceptance:** Concurrent balance deltas and required history commit atomically at the shared boundary; current owner DB evidence precedes the manual migration.
- **Interim (2026-11-03, BUD-87):** `adjustAccountBalance` now does a compare-and-swap on the exact stored value (`balance::text`) with up to 5 re-reads. Concurrent deltas both count without a migration. Still open here: history in the same transaction, failure propagation (the wrapper still returns the previous balance on error), and insert + legs atomicity for transfers. When the RPC lands, the wrapper delegates to it and the CAS loop goes away.

**Retained contract — ASTRA-BUD-1:**

- **Outcome:** Concurrent accepted balance deltas both count, and an unsuccessful update cannot be reported as applied.
- **Boundary:** Keep adjustAccountBalance's public role, but use a transaction-local SQL increment with returned before/after balances and atomic required history. Service-role-only callable helper; no freely callable authenticated arbitrary-account adjustment. It can also be invoked inside later authenticated domain functions in the same DB transaction. Missing-row creation is authorized from the account's actual owner, not empty metadata; serialize that race too. Fail on write/history errors. No event-date/checkpoint/direction changes, automatic repair, retry enrollment or new application ledger.
- **Money/schedule math?:** Yes, Invariants1/3/8: 100 plus concurrent−10/−20 →70, history 100→90→70 or100→80→70. Forced history failure → entire individual increment rolls back. Checkpoint unchanged; +20 inverse restores90 after−10/−20/+20. Primitive adds supplied deltas without inferring account type.
- **Gate:** `pnpm exec vitest run src/lib/balance.test.ts --reporter=verbose` → nonzero wrapper/error cases pass. Owner isolated SQL outputs prove concurrent update, absent-row race, unauthorized invocation refusal and history rollback. Common gates pass. Inspect callers for error handling; if any needs an edit, S1 requires a new scoped sheet, not widening this one.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** The shared-boundary item that BUD-64, BUD-65 and BUD-71 all wait on: a balance delta and its required history row must commit together, and a failed update must not be reported as applied. Read `src/lib/balance-utils.ts` (`getBalanceDelta`, `getTransferDeltas`) for what a delta is, then the writers — `src/app/api/transactions/route.ts`, `transactions/[id]/route.ts`, `src/app/api/statement-import/commit/route.ts` — for the current sequential PostgREST pattern that cannot be atomic. The fix is a SECURITY DEFINER RPC (`.claude/skills/db-migration/SKILL.md`, Hard Rule #20 for why not a child-table policy; Hard Rules #24/#26 — migration file, then `schema.sql`, then hand it to the owner). "Concurrent accepted deltas both count" means row locking, not read-modify-write. Owner DB evidence precedes the migration. `.claude/skills/money-rules/SKILL.md`.

**Execution plan — 2026-09-26**

**Readiness:** Owner DB evidence and bounded implementation draft. Inspect current function/trigger/grant state before authoring the manual migration.

**Verify:** `pnpm exec vitest run src/lib/balance.test.ts src/lib/balance-utils.test.ts`; isolated SQL witness: 100−10−20=70 concurrently, one serial history chain, absent-row race, history failure rollback and denied arbitrary-account invocation. Production application is owner-only.

```delivery-plan-v1
{
  "outcome": "The balance choke point atomically applies a supplied delta and its required history.",
  "acceptance": [
    "Concurrent successful deltas both count; failed balance/history operations are reported as failures.",
    "No unauthorized client can invoke an arbitrary-account balance adjustment."
  ],
  "scope": [
    "src/lib/balance.ts",
    "src/lib/balance.test.ts",
    "migrations/schema.sql"
  ],
  "steps": [
    "Read current owner DB evidence and adjustAccountBalance callers; inventory return/error assumptions without editing callers in this slice.",
    "Write a proposed dated migration for the restricted transaction-local increment/history function, with account-owner validation and serialized missing-row initialization; then update schema.sql end state.",
    "Delegate the existing wrapper to that function, return actual before/after values, and propagate errors; preserve zero-delta, direction and checkpoint behavior.",
    "Run wrapper fixtures and isolated concurrency/rollback/grant checks. Hand the migration to the owner and keep applied/runtime status separate from local implementation."
  ],
  "invariants": [
    "Delta sign is supplied by canonical domain callers, not re-inferred by the primitive.",
    "Automatic writes never move balance_set_at.",
    "Required history and balance commit together."
  ],
  "exclusions": [
    "New application ledger.",
    "Automatic repair.",
    "Widening into draft/import/restore domain transactions."
  ],
  "checks": [],
  "risks": [
    "SECURITY DEFINER grants can expose arbitrary account mutation.",
    "Read-modify-write or unprotected absent-row creation reintroduces lost updates."
  ],
  "unknowns": [
    "Current DB functions/triggers/grants and caller error handling; new migration filename requires the execution date."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: retained ASTRA-BUD-1, balance/schema paths and tests reviewed; no current DB concurrency or grant witness."
}
```

### BUD-68

**Outcome:** Keep debt reads free of mutations.

- **Acceptance:** Reproduce the documented unpaid-debt autoarchive on GET and remove the write from retrieval. Explicit paid/archive/overdue transitions remain distinct; verify account effects and repeated reads.

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Verified 2026-09-20 and it is exactly as documented: `src/app/api/debts/route.ts` **GET** runs an `.update({ status: "archived", archived_at: ... })` before its select — a write inside a read. Remove it and give archiving an explicit transition; the deliberate ones to keep distinct are paid, archived and overdue (see the `status` query parameter the same handler already accepts, and `src/app/api/debts/[id]/` plus `debts/standalone/`). Check account effects: settling a debt moves money (`src/features/debts/`, `src/components/expense/DebtSettlementModal.tsx`), so verify that removing the auto-archive does not strand a balance change — `.claude/skills/money-rules/SKILL.md`. Repeated reads must be stable, which is the point of the fix.

**Execution plan — 2026-09-26**

**Readiness:** Implementation draft; current debt GET write confirmed. Keep scope on removing retrieval side effects.

**Verify:** Add proposed debt-route tests asserting zero insert/update/delete calls on repeated GET for unpaid overdue, paid, archived and filtered results. `pnpm exec vitest run src/lib/balance-utils.test.ts` remains the money regression baseline; inspect existing settlement coverage before adding cases.

```delivery-plan-v1
{
  "outcome": "Reading debts never changes their status, timestamps or account effects.",
  "acceptance": [
    "Repeated GET leaves unpaid overdue debts unchanged.",
    "Explicit paid/archive/overdue behavior remains distinct and settlement money stays exactly once."
  ],
  "scope": [
    "src/app/api/debts/route.ts"
  ],
  "steps": [
    "Pin the current pre-select autoarchive update with a failing GET fixture; inventory explicit archive/settlement routes before changing their behavior.",
    "Remove only the write from GET and keep authorized household/filter handling intact.",
    "Verify that existing explicit transitions remain reachable; if one is missing, propose its bounded route/UI scope rather than silently replacing autoarchive with another hidden write.",
    "Check repeated refresh and settlement/Undo with worked before/after balances, and record any already-archived historical rows as a separate owner repair question."
  ],
  "invariants": [
    "GET is side-effect-free.",
    "Overdue does not mean paid or archived.",
    "No automatic historical unarchive."
  ],
  "exclusions": [
    "Debt currency redesign.",
    "Changing settlement amounts.",
    "Repairing existing archived debt data."
  ],
  "checks": [],
  "risks": [
    "The old write may have hidden unpaid debts from the normal list.",
    "Deleting it can reveal legitimate overdue work that the UI must still render."
  ],
  "unknowns": [
    "Whether current explicit archive controls cover every intended transition; verify before adding new UI."
  ],
  "dependencies": [],
  "risk": "medium",
  "ownerReviewed": false,
  "provenance": "2026-09-26: debts GET update at lines 27–29 confirmed; explicit transition and UI coverage remain implementation checks."
}
```

### BUD-69

**Outcome:** Make future-purchase analysis financially truthful.

- **Acceptance:** Separate currencies, report failed/partial reads and replace the unsupported 55–70 percent single-month allocation assumption with an agreed affordability contract. No recommendation from incomplete balances; preserve provenance and worked allocation examples.
- **Depends on:** [BUD-66](<Budget — Master Book.md#bud-66>).

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Depends on BUD-66. The unsupported assumption is a literal constant: `const frontLoadPercentage = 0.55;` in `src/app/api/future-purchases/[id]/analysis/route.ts`, feeding an `affordableMonths` calculation and a recommendation string a few lines below. Replace it with an agreed affordability contract rather than a different magic number. "Separate currencies" means never summing across them (`toUsd()` in `src/lib/balance-utils.ts`, and BUD-76's held decision); "report failed/partial reads" is the same unavailable-vs-zero rule as HLTH-21 and KIT-4 — an incomplete balance read must suppress the recommendation, not quietly lower it. Client: `src/features/future-purchases/hooks.ts`. Worked allocation examples and a test are required by `.claude/skills/money-rules/SKILL.md`.

**Execution plan — 2026-09-26**

**Readiness:** Decision held after BUD-66: affordability inputs, reserve/commitment treatment and multi-period allocation need an agreed contract.

**Verify:** Add proposed analysis-route fixtures for failed/partial balances, separate currencies, no recommendation on unknown funds, and owner-agreed allocations. `pnpm exec vitest run src/lib/balance-utils.test.ts src/lib/utils/incomeExpense.test.ts` protects canonical money math.

```delivery-plan-v1
{
  "outcome": "Future-purchase advice states supported financial facts and recommends only from a complete agreed affordability model.",
  "acceptance": [
    "Incomplete or incomparable balances suppress recommendations.",
    "The 55/60/70-percent allocation heuristics are replaced only by an accepted worked contract."
  ],
  "scope": [
    "src/app/api/future-purchases/[id]/analysis/route.ts",
    "src/features/future-purchases/hooks.ts",
    "src/components/web/WebFuturePurchases.tsx"
  ],
  "steps": [
    "Use BUD-66 facts to enumerate known/unknown balances, currencies, recurring commitments and periods; separate read failure from a true zero.",
    "Prepare two small owner examples showing available funds, protected reserves/commitments, target date and remaining amount; agree how allocation is calculated before implementation.",
    "Replace the route's fixed front-load percentages with that deterministic contract and carry currency/provenance/completeness to the client.",
    "Verify recommendation suppression and an editable truthful display; AI wording may explain the result but cannot invent the arithmetic."
  ],
  "invariants": [
    "No mixed-currency sum or invented rate.",
    "Unknown funds never imply affordability.",
    "Suggestions move no money."
  ],
  "exclusions": [
    "Full BUD-4 forecast.",
    "Changing target progress automatically.",
    "Choosing a different unexplained percentage."
  ],
  "checks": [],
  "risks": [
    "A polished recommendation can conceal missing accounts or currency mismatch."
  ],
  "unknowns": [
    "Owner-approved affordability/reserve contract and supported comparison currencies."
  ],
  "dependencies": [
    "BUD-66"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: source percentages 0.55/0.6/0.7 and analysis/client entry paths verified; policy intentionally unresolved."
}
```

### BUD-70

**Outcome:** Match commitments exclusively with account provenance.

- **Acceptance:** One transaction may satisfy at most the intended commitment; match account, currency, ownership and selected transaction provenance. Verify tolerance/duplicate cases with worked examples; do not broaden matching by convenience.

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** "At most the intended commitment" is an exclusivity invariant: one transaction may not satisfy two commitments, and matching must not be broadened for convenience. The four dimensions to check are account, currency, ownership and the selected transaction's provenance — account/currency from `src/lib/balance-utils.ts` and the account row, ownership from the `household_links` pattern (Hard Rule #13, `src/app/api/accounts/route.ts`), provenance from whether the row came from statement import or manual entry (`src/lib/statement-reconcile.ts`). The commitment side is `src/features/recurring/` and `src/app/api/recurring/`; note `.claude/skills/recurrence-safety/SKILL.md` — recurring *payments* are a different engine from item recurrence. Tolerance and duplicate cases need worked examples (`.claude/skills/money-rules/SKILL.md`).

**Execution plan — 2026-09-26**

**Readiness:** Investigation and split first; distinguish advisory matching from durable exclusive coverage before selecting a DB change.

**Verify:** `pnpm exec vitest run src/features/recurring/commitments.test.ts src/app/api/recurring-payments/[id]/mark-covered/route.test.ts`; cases: same20 transaction offered to two commitments, wrong account/currency/owner, deleted/draft candidate, tolerance edge, concurrent mark-covered and replay.

```delivery-plan-v1
{
  "outcome": "A recurring payment is covered only by the intended authorized transaction, without reusing it for another commitment.",
  "acceptance": [
    "Candidate and selected-transaction provenance are validated again at the write boundary.",
    "Covering changes due-state once and never creates new spend."
  ],
  "scope": [
    "src/features/recurring/commitments.ts",
    "src/features/recurring/commitments.test.ts",
    "src/app/api/recurring-payments/[id]/mark-covered/route.ts",
    "src/app/api/recurring-payments/[id]/mark-covered/route.test.ts"
  ],
  "steps": [
    "Inventory current matching scores and mark-covered validation, including whether transaction identity is persisted or only a date advances.",
    "Define one worked account/currency/owner/provenance contract for candidate eligibility and server validation; never rely on the UI's suggested pair.",
    "If durable exclusive identity is absent, obtain current DB evidence and split a checked claim/unique-constraint migration from matcher UI changes; preserve existing rows rather than inventing historical links.",
    "Verify retry/concurrency, payment-period advancement and Undo. Reusing a selected transaction must return a truthful conflict rather than cover another commitment."
  ],
  "invariants": [
    "One transaction covers at most the intended commitment.",
    "Mark-covered creates zero spend.",
    "Payment recurrence remains separate from Schedule recurrence."
  ],
  "exclusions": [
    "Broad tolerance widening.",
    "Auto-covering unmatched payments.",
    "Historical provenance backfill by guess."
  ],
  "checks": [],
  "risks": [
    "A score bonus for matching account is weaker than an eligibility gate.",
    "Date-only coverage cannot enforce transaction exclusivity."
  ],
  "unknowns": [
    "Existing durable coverage identity and current DB constraints."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: commitments and mark-covered entry points/schema reviewed; complete exclusivity audit remains the first execution step."
}
```

### BUD-74

**Outcome:** Cover core money route contracts.

- **Acceptance:** Reverify current accounts/transactions tests, then cover authentication, household/ownOnly visibility, Zod rejection, duplicate409 and money invariants where missing. Stale audit route/test counts are not a current baseline.

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Re-inventory first; the acceptance says stale route/test counts are not a baseline. The canonical correct route is `src/app/api/accounts/route.ts` — auth → Zod → `household_links` expansion honouring `ownOnly` → DB → `23505` mapped to 409 — and `.claude/skills/api-route/SKILL.md` has the template. The money routes to cover are `src/app/api/transactions/` (+ `[id]/`, `split-bill/`), `accounts/`, `transfers/`, `recurring/`, `debts/`, `budget-allocations/` and `statement-import/`. Four axes: authentication, household/`ownOnly` visibility, Zod rejection (Hard Rule #12 — several money routes may have none; check before assuming), duplicate → 409 (Hard Rule #9), and money invariants from `src/lib/balance-utils.ts`. PM Tooling R46 is building the lint that finds the Zod gaps.

**Execution plan — 2026-09-26**

**Readiness:** Investigation first, then bounded test slices. Do not turn this into a rewrite of every money route.

**Verify:** Inventory with `rg --files src/app/api tests` and map existing route tests to auth, household/ownOnly, validation, duplicate409 and money cases. Run each selected test file explicitly with `pnpm exec vitest run`; require nonzero executed cases.

```delivery-plan-v1
{
  "outcome": "Core money route contracts have current, meaningful tests with identified gaps and owners.",
  "acceptance": [
    "Coverage records actual tested behavior, not stale route/test counts.",
    "Negative paths assert zero unauthorized or invalid money writes."
  ],
  "scope": [],
  "steps": [
    "Re-inventory accounts, transactions, transfers, recurring-payments, debts, allocations and import tests; produce a short per-route gap table under this item.",
    "Prioritize the shared accounts/transactions contract and add tests in explicitly named existing or proposed files before widening to other route families.",
    "Cover unauthenticated requests, owner/partner/ownOnly scope, Zod failures, duplicate23505→409 and concrete balance/history invariants.",
    "When a test proves a product defect, give it a bounded implementation scope under the owning item; preserve failure evidence rather than weakening the assertion."
  ],
  "invariants": [
    "Mocks prove application contracts, not live RLS state.",
    "Tests fail for the wrong behavior rather than mirror implementation structure.",
    "No production money mutation in test setup."
  ],
  "exclusions": [
    "Blanket route cleanup.",
    "Invented coverage percentages.",
    "Treating mocks as deployment acceptance."
  ],
  "checks": [],
  "risks": [
    "Permissive DB mocks can make invalid writes appear harmless.",
    "Expanding all route families in one session obscures the actual defect."
  ],
  "unknowns": [
    "Current full coverage inventory and exact first missing test files."
  ],
  "dependencies": [],
  "risk": "medium",
  "ownerReviewed": false,
  "provenance": "2026-09-26: existing money test paths verified; full route-test inventory deliberately remains executable investigation."
}
```

### BUD-64

**Outcome:** Confirm transaction drafts exactly once.

- **Acceptance:** Draft confirmation commits status and money exactly once or neither; depends on BUD-63 applied and tested.
- **Depends on:** [BUD-63](<Budget — Master Book.md#bud-63>).

**Retained contract — ASTRA-BUD-2:**

- **Outcome:** Confirming a draft changes its status and account balance exactly once, or changes neither.
- **Boundary:** Zod-validate finite amount, IDs and date under the existing signed-amount contract; do not silently prohibit refunds while repairing atomicity. Resolve any ambiguous zero/refund policy under S8. Verify category/account/owner before effects. Authenticated SQL function locks the same nondeleted draft, checks destination access, changes its existing row, applies canonical account-type delta and history in one transaction via BUD-1's primitive. No fallback account type. Preserve repeat result only for the same confirmed payload/identity; altered replay is 409, cross-owner replay refused. Never re-read an already-confirmed row and apply money again. No new queue capability.
- **Money/schedule math?:** Yes, Invariants1/3/5: expense stored100, draft20 → display80; confirm → stored80, draft reservation0, display80. Retry →80. Inject history failure → stored100 and draft retained. Income stored100 confirming20 →120. Deleted draft cannot confirm; changed destination/category cannot escape authorization.
- **Gate:** `pnpm exec vitest run tests/draft-confirmation.test.ts src/lib/balance-utils.test.ts --reporter=verbose` → nonzero route/payload/direction cases pass; owner SQL proves concurrent confirm, lost-response repeat, conflict payload and rollback. Common gates; owner two-frame confirmation shows stable display80 and one history effect.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide (rechecked 2026-09-26):** The live confirmation path is `useConfirmDraft` in `src/features/drafts/useDrafts.ts` → PATCH `src/app/api/drafts/[id]/route.ts`. It updates the existing `transactions` row from `is_draft: true` to false, then separately calls `adjustAccountBalance`; it does not delete a separate draft row and insert a new transaction. Depend on BUD-63's applied/tested primitive and preserve the draft ID. The status change, authorized account/category selection, delta and required history must commit together; same-input retry returns the original outcome and changed replay conflicts. Read money-rules before implementation.

**Execution plan — 2026-09-26**

**Readiness:** Deferred; local code/fixture preparation can target BUD-63's stable tested contract. Integration and rollout still require the accepted owner-applied/tested BUD-63 evidence.

**Verify:** `pnpm exec vitest run src/lib/balance-utils.test.ts src/lib/balance.test.ts`; retained `tests/draft-confirmation.test.ts` is a proposed new route test. Isolated DB tests cover concurrent confirm, lost response, altered replay, deleted draft and history failure.

```delivery-plan-v1
{
  "outcome": "Confirming a transaction draft changes its existing row and money exactly once, or changes neither.",
  "acceptance": [
    "The accepted signed-amount/account contract is validated before any effect.",
    "Same-identity retry returns the original result; changed replay conflicts and rollback retains the draft."
  ],
  "scope": [
    "src/app/api/drafts/[id]/route.ts",
    "src/features/drafts/useDrafts.ts",
    "migrations/schema.sql"
  ],
  "steps": [
    "Follow useConfirmDraft to PATCH /api/drafts/[id], which updates transactions.is_draft on the same row; inventory payload, ownership and UI response assumptions.",
    "Add Zod validation and authorized account/category resolution without an expense-type fallback; resolve ambiguous zero/refund policy before altering it.",
    "Prepare a proposed dated migration that locks the draft, confirms it and calls BUD-63's balance/history primitive in one transaction, with idempotent outcome identity.",
    "Update the route/hook boundary and test expense100/draft20: display80 before and after confirmation; retry stays80; forced failure retains stored100 and draft. Owner applies SQL separately."
  ],
  "invariants": [
    "One existing transaction ID survives confirmation.",
    "No second balance effect or draft reservation after success.",
    "No automatic checkpoint change."
  ],
  "exclusions": [
    "New draft table or queue.",
    "Income available-balance policy BUD-75.",
    "Historical money repair."
  ],
  "checks": [],
  "risks": [
    "The current update and balance call can partly commit.",
    "UI retries after a lost response must not apply the delta again."
  ],
  "unknowns": [
    "Current DB primitive/application evidence and exact repeat/conflict response contract."
  ],
  "dependencies": [
    "BUD-63"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: actual drafts PATCH and canonical balance helper read; retained ASTRA-BUD-2 remains binding. No DB execution."
}
```

### BUD-65

**Outcome:** Commit imported rows and balance effects atomically.

- **Acceptance:** The import create branch commits its transaction, inverse evidence and balance effect together; depends on BUD-63 and current import contracts.
- **Depends on:** [BUD-63](<Budget — Master Book.md#bud-63>).

**Retained contract — ASTRA-BUD-3:**

- **Outcome:** A newly imported transaction, its rollback entry and its balance effect are committed together.
- **Boundary:** Only the create-action branch: one authenticated SQL operation owns transaction insert, per-row import ledger and BUD-1 delta/history. Verify batch ownership and category/account; lock/unique identity prevents repeated effect. Already occupied fingerprint returns existing classification without moving money. Remove this branch's amount from the route's later balance application and do not re-upsert its ledger as a new effect. Receipt may still summarize its delta; receipt data must not drive a second application. Keep other branches untouched and document their remaining partial-write risks. If required endpoint changes exceed one session, stop and split before edits.
- **Money/schedule math?:** Yes: expense100, create20 →80 and one transaction+ledger/history; failure at any of those three writes →100 and no new transaction/ledger/history. Repeat same statement identity →80. Refund20 →120. Mixed create+stamp fixture proves create is not applied again in the final accumulated delta.
- **Gate:** `pnpm exec vitest run src/app/api/statement-import/commit/route.test.ts src/lib/statement-revert.test.ts --reporter=verbose` → nonzero tests pass. Replace the permissive ledger-failure assertion for create with zero domain writes. Owner SQL supplies rollback/concurrency evidence and create→revert inverse100→80→100; common gates. Other branches are labeled unverified, never implied fixed.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Depends on BUD-63. Three things must commit together on the import create branch: the transaction row, its inverse/rollback evidence, and the balance effect. The branch is in `src/app/api/statement-import/commit/route.ts`, with the inverse consumed by `src/app/api/statement-import/imports/[id]/revert/route.ts` — read the revert path first, because it defines what evidence the create branch owes it. BUD-71 extends this to the confirm/stamp/rekey/transfer branches, so build the boundary so those can reuse it. `.claude/skills/money-rules/SKILL.md`.

**Execution plan — 2026-09-26**

**Readiness:** Deferred; execute only the create-action branch after BUD-63, with current import contracts.

**Verify:** `pnpm exec vitest run src/app/api/statement-import/commit/route.test.ts src/lib/statement-revert.test.ts`; isolated transaction failure/concurrency witness, plus create20→revert restoring100. Mixed create+stamp must not apply create twice.

```delivery-plan-v1
{
  "outcome": "One imported create commits its transaction, inverse evidence and balance/history effect together.",
  "acceptance": [
    "Failure in any required stage leaves no created row, ledger or money effect.",
    "An occupied fingerprint returns its existing classification without moving money."
  ],
  "scope": [
    "src/app/api/statement-import/commit/route.ts",
    "src/app/api/statement-import/commit/route.test.ts",
    "src/lib/statement-revert.test.ts",
    "migrations/schema.sql"
  ],
  "steps": [
    "Read the current create action and revert evidence before changing writes; identify the later accumulated balance/ledger application that must exclude the atomic branch.",
    "Prepare a proposed dated authenticated SQL command using BUD-63's primitive, validated batch/account/category ownership and locked/unique statement identity.",
    "Have the create branch consume the committed result once; keep receipt totals informative without using them to apply the same delta again.",
    "Test expense100→80, refund20→120, repeated fingerprint and every injected failure; owner applies SQL and verifies the inverse. Record remaining branches under BUD-71."
  ],
  "invariants": [
    "Transaction, required ledger and history are one transaction.",
    "Stamp remains balance-neutral.",
    "A receipt is not a second write instruction."
  ],
  "exclusions": [
    "Confirm/stamp/rekey/transfer atomicity.",
    "Changing fingerprints.",
    "Claiming whole-import atomicity."
  ],
  "checks": [],
  "risks": [
    "The route can double-apply money if the final accumulator still includes create.",
    "Permissive old failure tests may encode partial success."
  ],
  "unknowns": [
    "Current DB grants, constraint and BUD-63 application receipts."
  ],
  "dependencies": [
    "BUD-63"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: retained ASTRA-BUD-3 and current commit/revert test paths reviewed; isolated SQL witnesses remain future work."
}
```

### BUD-3

**Outcome:** Project recurring dues into Schedule.

- **Acceptance:** Budget owns due-date semantics and payment confirmation; Schedule consumes a read projection through the existing occurrence surfaces. Confirming a payment follows the existing money draft/confirmation contract. Never merge recurring payments with item recurrence or add another expansion engine.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** An ownership boundary more than a feature: Budget keeps due-date semantics and payment confirmation, Schedule only *consumes a read projection*. The two prohibitions are explicit — never merge `recurring_payments` with item recurrence, never add another expansion engine — so read `.claude/skills/recurrence-safety/SKILL.md` first; it is the authority on the two systems that share vocabulary and not engines. Budget side: `src/features/recurring/`, `src/app/api/recurring/`, and the forecast drawer `src/components/expense/FuturePaymentsDrawer.tsx`. Schedule side: the occurrence surfaces SCH-4.3b is unifying — project into them, do not materialize `items` rows. Payment confirmation follows the existing draft/confirmation contract (BUD-64).

**Execution plan — 2026-09-26**

**Readiness:** Deferred and split first; Budget payment semantics precede Schedule read integration.

**Verify:** `pnpm exec vitest run src/features/recurring/commitments.test.ts src/app/api/recurring-payments/[id]/route.test.ts src/lib/utils/dayOccurrences.test.ts`; proposed bridge fixtures cover same due twice, late payment, custom-month boundary, hidden account and failed data.

```delivery-plan-v1
{
  "outcome": "Schedule displays recurring dues as a Budget-owned read projection with the existing money confirmation action.",
  "acceptance": [
    "Projected dues agree with Budget status/date/account semantics.",
    "Confirming through Schedule applies one existing payment effect; viewing applies none."
  ],
  "scope": [
    "src/features/recurring/commitments.ts",
    "src/components/expense/FuturePaymentsDrawer.tsx",
    "src/components/planner/WebDayPlanner.tsx"
  ],
  "steps": [
    "Define the minimal authorized due projection from existing commitments: stable payment/period identity, amount/currency, due state and owner action.",
    "Split a Budget read adapter from the Schedule consumer; declare a proposed shared src/lib path rather than importing one standalone directly into another.",
    "Render projected dues through the canonical Schedule surface contract without creating items or merging recurrence engines.",
    "Route confirmation to the existing reviewed money path and verify refresh/Undo in both modules, including late and repeated confirmations. Pin extra hook/route scope before implementation."
  ],
  "invariants": [
    "Budget owns due advancement and money.",
    "Schedule never expands payment recurrence independently.",
    "Transfers and drafts retain their own semantics."
  ],
  "exclusions": [
    "Copying dues into items.",
    "New payment writer.",
    "Full cashflow forecast."
  ],
  "checks": [],
  "risks": [
    "Two surfaces can present the same period with different identities.",
    "A display projection can accidentally become a second posting engine."
  ],
  "unknowns": [
    "Exact current due-read endpoint and canonical Schedule adapter shape at execution time."
  ],
  "dependencies": [
    "SCH-8",
    "BUD-64"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: recurrence-safety, payment Overview and accepted bridge contract reviewed; selected source paths verified, no projection implemented."
}
```

### BUD-4

**Outcome:** Build the full multi-account cashflow forecast.

- **Acceptance:** Project canonical balances, account type, currencies, custom billing period and recurring commitments, with explicit coverage and no mixed-currency sum. Money-path tests precede trust. HUB-41 supplies only the cheaper recurring-dues/overdraw signal; shipping it does not close this forecast.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** The full forecast, and HUB-41's cheaper signal does not close it. Five things must be canonical first, which is BUD-66's job: balances, account type direction (`getBalanceDelta` in `src/lib/balance-utils.ts`), currencies (`toUsd` — and no mixed-currency sum, BUD-76), the custom billing period (`startOfCustomMonth` in `src/lib/utils/date.ts`, never a calendar month), and recurring commitments (`src/features/recurring/`). "Explicit coverage" means the forecast states what it could not see rather than implying zero — the same unavailable-vs-zero rule as BUD-69. Surfaces: `src/features/analytics/`, `src/app/dashboard/`, `src/components/web/WebDashboard.tsx`. Money-path tests precede trust (`.claude/skills/money-rules/SKILL.md`).

**Execution plan — 2026-09-26**

**Readiness:** Deferred and split first; agree forecast horizon/coverage after canonical money contracts.

**Verify:** `pnpm exec vitest run src/lib/balance-utils.test.ts src/features/recurring/commitments.test.ts src/lib/budget/budgetForecast.test.ts`; proposed cashflow fixtures separate actual balances from projected dues, currencies, uncertain reads and custom-period boundaries.

```delivery-plan-v1
{
  "outcome": "A full multi-account forecast shows supported future cashflow with explicit coverage and currency provenance.",
  "acceptance": [
    "Every projected amount names its account/currency and source basis.",
    "Incomplete inputs remain incomplete; a cheap recurring-dues signal cannot close this item."
  ],
  "scope": [
    "src/features/analytics/useNetWorth.ts",
    "src/features/recurring/commitments.ts",
    "src/components/web/WebDashboard.tsx"
  ],
  "steps": [
    "Inventory BUD-66 facts, current balances, recurring coverage, draft semantics and account visibility; record which forecast inputs remain unavailable.",
    "Agree horizon, included commitments and available-versus-projected presentation with worked account examples; retain unresolved BUD-75/76 policies as limits.",
    "Split a pure shared forecast adapter from the dashboard consumer; reuse canonical period/rate/direction helpers and distinguish scheduled estimates from actual transactions.",
    "Verify contribution totals, missing inputs and Undo/refresh effects before exposing concise forecast widgets; pin proposed test/adapter files before dispatch."
  ],
  "invariants": [
    "No mixed-currency sum.",
    "Transfers are movement, not income/spend.",
    "A forecast never posts money."
  ],
  "exclusions": [
    "Promoting HUB-41's smaller signal into full acceptance.",
    "Inventing future income.",
    "New financial ledger."
  ],
  "checks": [],
  "risks": [
    "Draft reservations and recurring dues can double-count one commitment.",
    "Current balance rates and frozen transaction rates serve different facts."
  ],
  "unknowns": [
    "Owner's forecast horizon, draft inclusion and confidence/coverage contract."
  ],
  "dependencies": [
    "BUD-66",
    "BUD-70"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: canonical money/payment docs and existing analytics paths reviewed; product scope remains a bounded design prerequisite."
}
```

### BUD-5

**Outcome:** 50/30/20 budgeting templates + Dashboard V2 widgets.

- **Acceptance:** 50/30/20 budgeting templates + Dashboard V2 widgets.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Templates over the existing envelope model — read `src/features/budget/` and its vault doc (`ERA Notes/02 - Standalone Modules/Budget Allocation/`) before inventing a second allocation concept; 50/30/20 is a preset over allocations, not a new table. Category grouping comes from `src/features/categories/` (note Categories has a cross-user slug-matching hard rule). Widgets land on `src/app/dashboard/` / `src/components/web/WebDashboard.tsx`, and the editable widget grid is `src/components/expense/EditableWidgetGrid.tsx`. Charts follow the `dataviz` skill; Hard Rules #10 (no hardcoded colours) and #14 (person-absolute identity) apply.

**Execution plan — 2026-09-26**

**Readiness:** Deferred; acceptance is broad. Agree template base and first widget before implementation.

**Verify:** `pnpm exec vitest run src/lib/budget/budgetForecast.test.ts src/lib/utils/incomeExpense.test.ts`; proposed preset cases use agreed base1000→500/300/200, category omissions, manual overrides and custom-period boundaries. Mobile Apply/Undo must preserve stored balances.

```delivery-plan-v1
{
  "outcome": "A reviewed 50/30/20 preset populates existing envelope proposals and the agreed Dashboard V2 view.",
  "acceptance": [
    "The preset is an editable proposal over the existing allocation model.",
    "Applying/undoing allocations does not move money or overwrite unrelated periods."
  ],
  "scope": [
    "src/components/web/WebBudget.tsx",
    "src/features/budget/hooks.ts",
    "src/types/budgetAllocation.ts"
  ],
  "steps": [
    "Read current classification/envelope contracts and ask which income base, category grouping and dashboard widget the owner wants; do not invent a bundle of widgets.",
    "Define a worked 50/30/20 proposal, including unclassified categories, existing manual allocations and rounding remainder.",
    "Implement one preset over current allocation mutations, keeping manual edits and the established optimistic rollback/Undo behavior.",
    "Add the single selected Dashboard V2 consumer as a separately pinned component scope and verify totals, account/period filtering and mobile clarity."
  ],
  "invariants": [
    "A percentage preset is not a second budget table.",
    "One period/account scope per calculation.",
    "No balance/transaction effect."
  ],
  "exclusions": [
    "Funding workflow BUD-6.",
    "Full forecast.",
    "Automatic AI allocation."
  ],
  "checks": [],
  "risks": [
    "Category ownership/classification can differ across household accounts.",
    "Applying a template blindly can erase intentional manual choices."
  ],
  "unknowns": [
    "Accepted income base, savings treatment, unclassified category handling and exact widget."
  ],
  "dependencies": [
    "BUD-66"
  ],
  "risk": "medium",
  "ownerReviewed": false,
  "provenance": "2026-09-26: Budget Allocation Overview and existing hooks/types/forecast test checked; broad acceptance requires an owner-scoped first slice."
}
```

### BUD-6

**Outcome:** Complete Salary-to-Wallet-to-envelope funding.

- **Acceptance:** Preserve the accepted funding workflow: Salary income → Wallet allocation → envelopes, including recurring-commitment suggestions, editable allocations and worked balance effects. This is a funding redesign, not merely a recurring-payment hint.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** A funding redesign, not a hint — the acceptance is explicit. The chain is Salary income → Wallet allocation → envelopes, so read all three: the Salary/default-income preference (`src/features/preferences/`, and BUD-67 verifies its migration), account types and direction (`src/lib/balance-utils.ts` — `income` accounts move balance the other way), and envelopes (`src/features/budget/`). Recurring-commitment suggestions come from `src/features/recurring/`. Allocations must stay editable and every step needs a worked balance effect — `.claude/skills/money-rules/SKILL.md` requires the before/after example and a test. Transfers between accounts already exist (`src/features/transfers/`, `getTransferDeltas`): reuse that, do not write a parallel mover.

**Execution plan — 2026-09-26**

**Readiness:** Deferred and split first; preserve the accepted Salary→Wallet→envelopes workflow and explicit human review.

**Verify:** `pnpm exec vitest run src/lib/balance-utils.test.ts src/features/recurring/commitments.test.ts src/lib/budget/budgetForecast.test.ts`; worked Salary1000/Wallet0→fund400 gives600/400, then envelope200 leaves balances600/400. Retry and Undo verify one transfer.

```delivery-plan-v1
{
  "outcome": "Salary funding, Wallet transfer and editable envelope suggestions form one coherent reviewed workflow.",
  "acceptance": [
    "Funding uses the existing transfer contract exactly once.",
    "Envelope allocation remains planning; recurring suggestions do not post unpaid commitments."
  ],
  "scope": [
    "src/components/web/WebBudget.tsx",
    "src/features/budget/hooks.ts",
    "src/components/expense/TransferDialog.tsx",
    "src/features/transfers/hooks.ts"
  ],
  "steps": [
    "Map the selected default-income account, Wallet and envelope period; confirm current BUD-67 deployment and required funding controls.",
    "Split the workflow into explicit Salary availability, reviewed transfer, then allocation proposal; reuse existing account/transfer authorization and currencies.",
    "Build recurring-commitment suggestions from canonical coverage, preserve manual allocations and make partial completion resumable without re-sending the transfer.",
    "Verify the worked balances, no-money allocation, failed step/retry and Undo, then document the exact retained state after each stage."
  ],
  "invariants": [
    "Money moves only through the transfer domain.",
    "Allocation never debits Wallet again.",
    "A failed later step does not re-run earlier funding."
  ],
  "exclusions": [
    "A new money mover.",
    "Silent scheduled funding.",
    "Reducing this item to a recurring hint."
  ],
  "checks": [],
  "risks": [
    "One UI action spanning independent mutations can conceal partial success.",
    "Using default-income as a balance basis needs current evidence."
  ],
  "unknowns": [
    "Current desired transfer/allocate interaction and scope of household funding accounts."
  ],
  "dependencies": [
    "BUD-67",
    "BUD-70"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: transfer canonical deltas, accepted funding sequence and allocation mutation docs reviewed; no money moved."
}
```

### BUD-7

**Outcome:** Future Purchase.

- **Acceptance:** Future Purchase → Transaction auto-complete on linked purchase.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Future Purchase → Transaction auto-complete on a linked purchase. The link is the missing piece: check `src/app/api/future-purchases/` and `migrations/schema.sql` for whether a purchase can reference a transaction at all before designing. Reads are `src/features/future-purchases/hooks.ts`; the transaction side is `src/app/api/transactions/`. "Auto-complete" must not move money — completing a wish records that the purchase happened, it does not create the expense; the expense already exists and is what triggers it. BUD-69's truthfulness rules and BUD-77's promotion lineage both touch this record.

**Execution plan — 2026-09-26**

**Readiness:** Deferred; define explicit purchase linkage and deletion/refund behavior before writing the bridge.

**Verify:** `pnpm exec vitest run src/lib/balance-utils.test.ts`; proposed bridge tests cover authorized link, repeated transaction event, wrong-owner link, draft confirmation, deletion/refund and zero additional balance/history writes.

```delivery-plan-v1
{
  "outcome": "A future purchase becomes completed when its explicitly linked real purchase is recorded.",
  "acceptance": [
    "Completion is based on a selected transaction identity, not matching name/amount heuristics.",
    "The bridge records purchase state and creates no second expense."
  ],
  "scope": [
    "src/app/api/future-purchases/[id]/route.ts",
    "src/features/future-purchases/hooks.ts",
    "src/components/web/WebFuturePurchases.tsx",
    "migrations/schema.sql"
  ],
  "steps": [
    "Confirm the current schema and write paths: future_purchases has status/completed_at but no transaction link in this snapshot.",
    "Agree linkage cardinality, eligible confirmed transaction and what deletion/refund/Undo does to completion; record unresolved policy rather than choosing it silently.",
    "Prepare an additive, authorized link contract with a proposed dated migration and idempotent transition; integrate at the existing transaction lifecycle only after declaring that route scope.",
    "Verify status changes, preserved target/saved history and no extra money effect; owner applies SQL separately."
  ],
  "invariants": [
    "Completing a wish does not create or fund a transaction.",
    "No inferred purchase from a checked shopping message.",
    "Unrelated transactions cannot complete it."
  ],
  "exclusions": [
    "BUD-77 Catalogue promotion.",
    "Affordability recommendations.",
    "Automatic name matching."
  ],
  "checks": [],
  "risks": [
    "A purchase may be partial or cover multiple goals.",
    "A deleted transaction can leave a misleading completed goal."
  ],
  "unknowns": [
    "Cardinality and lifecycle policy for partial purchase, refund and deletion."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: future_purchases schema and completion PATCH inspected; linkage is absent from the committed schema, not certified live DB."
}
```

### BUD-8

**Outcome:** Debt.

- **Acceptance:** Debt → Schedule auto-reminder on collection date.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Debt → Schedule auto-reminder on the collection date. Debts are `src/features/debts/` and `src/app/api/debts/` (fix BUD-68's write-on-read first — an auto-reminder built on a GET that mutates will misfire). The Schedule side is item creation via `src/app/api/items/route.ts`, which already auto-creates a push alert when `due_at` is present and `alerts` is absent — read that branch (`resolveAlertBaseTime`) rather than inventing alert logic. Debts and Items are both standalone, so the bridge belongs in `src/lib/` or an API route, never a cross-feature import. Idempotence matters: a debt edited twice must not produce two reminders.

**Execution plan — 2026-09-26**

**Readiness:** Deferred after read-only debt retrieval; pin reminder lifecycle ownership before implementation.

**Verify:** `pnpm exec vitest run src/lib/utils/date.test.ts src/lib/utils/dayOccurrences.test.ts`; proposed bridge fixtures cover create/date change, repeated save, paid/archive, Undo, household rights and offline replay without duplicate reminders.

```delivery-plan-v1
{
  "outcome": "A debt's collection date can create and maintain one linked Schedule reminder.",
  "acceptance": [
    "Repeated debt edits update the intended reminder instead of creating duplicates.",
    "Reminder creation changes no debt balance or settlement state."
  ],
  "scope": [
    "src/app/api/debts/",
    "src/features/debts/useDebts.ts",
    "src/app/api/items/route.ts"
  ],
  "steps": [
    "After BUD-68, inspect explicit debt create/edit/settle transitions and identify the real collection-date field and current household rights.",
    "Agree how paid, archived, postponed and restored debts affect the linked reminder; name the source identity used for retries.",
    "Implement a bounded shared/API bridge using the existing item creation/alert contract, with a paired migration only if a durable link is missing.",
    "Verify due-date timezone conversion, retries and inverse behavior in both modules; keep reminders separate from debt settlement and its money effect."
  ],
  "invariants": [
    "Debt GET stays read-only.",
    "One logical debt reminder identity.",
    "Schedule owns alert/occurrence semantics."
  ],
  "exclusions": [
    "A second alert engine.",
    "Automatic debt payment.",
    "Cross-standalone imports."
  ],
  "checks": [],
  "risks": [
    "Separate debt/item writes may leave partial linkage.",
    "Archiving and paying are different lifecycle events."
  ],
  "unknowns": [
    "Exact collection-date field, desired opt-in/default and paid/archive reminder policy."
  ],
  "dependencies": [
    "BUD-68",
    "SCH-9"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: debt/Schedule routing and accepted bridge checked; field/link/lifecycle audit is the first deferred execution step."
}
```

### BUD-9

**Outcome:** Split the expense + recurring mega-forms into testable units (only when next touched).

- **Acceptance:** Split the expense + recurring mega-forms into testable units (only when next touched).

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Parked with an explicit trigger — split only when a feature next forces you in. The two mega-forms are `src/components/expense/MobileExpenseForm.tsx` (the live mobile expense form, also named in DLV-84 as a render-loop risk site) and the recurring form under `src/features/recurring/` / `src/app/recurring/`. Shared state is `src/components/expense/ExpenseFormContext.tsx`. Before splitting, read `ERA Notes/01 - Architecture/Common Patterns.md` and `.claude/skills/cache-invalidation/SKILL.md`: the risk is diverging mutation/invalidation behaviour, not line count. Any split must preserve Hard Rule #19 (`type="text"` + `inputMode="decimal"`) on every amount field.

**Execution plan — 2026-09-26**

**Readiness:** Trigger held; only refactor the specific form section when a real feature next touches it.

**Verify:** `pnpm typecheck`; run existing tests for the selected touched behavior, then mobile before/after capture and submit/Undo checks. Add tests only for extracted behavior with an independently meaningful contract, not component-file shape.

```delivery-plan-v1
{
  "outcome": "The next required form change extracts a bounded testable unit while preserving capture behavior.",
  "acceptance": [
    "The motivating feature and extraction share a narrow explicit scope.",
    "Field values, validation, submission, offline behavior and cache invalidation remain equivalent."
  ],
  "scope": [
    "src/components/expense/MobileExpenseForm.tsx",
    "src/features/recurring/useRecurringPayments.ts"
  ],
  "steps": [
    "Wait for a real form feature; identify its live component, state owner and consumers through the Feature Map before selecting the extraction.",
    "Choose one cohesive pure calculation or UI subflow; declare proposed helper/component files and public props before editing.",
    "Move that boundary without changing payloads, query keys, state timing or number-input behavior; leave unrelated form sections intact.",
    "Verify the feature's existing behavior and mobile layout, including rollback/Undo and offline submission, then stop rather than continuing a size-driven refactor."
  ],
  "invariants": [
    "No extraction solely to reduce line count.",
    "Money uses canonical helpers.",
    "Amounts remain text inputs with decimal inputMode."
  ],
  "exclusions": [
    "Splitting both mega-forms in advance.",
    "UI redesign.",
    "Changing money semantics."
  ],
  "checks": [],
  "risks": [
    "Shared form closures can hide order-dependent state.",
    "Moving a hook can alter mutation invalidation or persistence."
  ],
  "unknowns": [
    "The triggering feature and exact recurring form component are intentionally not selected yet."
  ],
  "dependencies": [],
  "risk": "medium",
  "ownerReviewed": false,
  "provenance": "2026-09-26: accepted conditional scope and live form/recurring paths reviewed; this plan does not activate the parked refactor."
}
```

### BUD-10

**Outcome:** Statement Import.

- **Acceptance:** Statement Import → Inventory/Catalogue price pre-fill.

**Provenance:** [4 - Checklist.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/4 - Checklist.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Statement Import → Inventory/Catalogue price pre-fill; parked. The parser already resolves merchants — `src/lib/bank-statement-parser.ts` calls `matchMerchantMapping()` from `src/lib/merchantMatch.ts` — so the missing half is a price field on the catalogue/inventory record, which is also KIT-8's blocker. Check `src/types/catalogue.ts` and the inventory item shape before designing. Statement Import, Inventory and Catalogue are three standalones: the bridge goes in `src/lib/` or a route. Nothing here may write money (BUD-26's audit invariant).

**Execution plan — 2026-09-26**

**Readiness:** Deferred; price identity/unit/currency and explicit prefill destination require a bounded design decision.

**Verify:** `pnpm exec vitest run src/lib/merchantMatch.test.ts`; proposed prefill fixture covers selected source row, wrong product/unit, mixed currency, stale price and cancel. Assert no transaction, stock or catalogue write before explicit acceptance.

```delivery-plan-v1
{
  "outcome": "A reviewed statement price can prefill an explicitly selected Inventory/Catalogue price field with provenance.",
  "acceptance": [
    "The target and source row are selected or resolved by an accepted identity contract.",
    "Prefill records price basis without implying stock purchase, quantity or current market price."
  ],
  "scope": [
    "src/lib/bank-statement-parser.ts",
    "src/types/catalogue.ts",
    "src/features/statement-import/sessionModel.ts"
  ],
  "steps": [
    "Read current Inventory/Catalogue price/unit fields and the statement row shape; resolve KIT-8's price-data constraint before inventing storage.",
    "Agree whether the amount is a unit price or receipt total, its currency/date and the selected product link; merchant identity alone cannot prove product identity.",
    "Implement a bounded shared/API prefill proposal using the existing review UI, declaring target editor and any proposed schema additions before dispatch.",
    "Verify manual edits/cancel and provenance display; no money or stock effect occurs from suggesting or accepting a price."
  ],
  "invariants": [
    "No inferred product from merchant text alone.",
    "No mixed-currency comparison.",
    "A bank row is historical evidence, not a live price feed."
  ],
  "exclusions": [
    "Automatic inventory restock.",
    "Catalogue price scraping.",
    "Changing import commit semantics."
  ],
  "checks": [],
  "risks": [
    "A multi-item transaction total can masquerade as a unit price.",
    "Wrong currency/unit makes later comparisons misleading."
  ],
  "unknowns": [
    "Accepted destination field and product/quantity/currency mapping."
  ],
  "dependencies": [
    "KIT-8"
  ],
  "risk": "medium",
  "ownerReviewed": false,
  "provenance": "2026-09-26: accepted bridge and Catalogue/statement routes reviewed; price-schema and identity contract remain unresolved."
}
```

### BUD-71

**Outcome:** Complete import atomicity beyond row creation.

- **Acceptance:** After BUD-63/65, cover confirm, stamp, rekey, transfer and recovery branches with transaction/inverse/balance guarantees. Current create-only repair does not certify all import/revert paths.
- **Depends on:** [BUD-63](<Budget — Master Book.md#bud-63>), [BUD-65](<Budget — Master Book.md#bud-65>).

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Depends on BUD-63 and BUD-65; it extends their guarantee to the branches the create-only repair did not cover. Each has a file: confirm and stamp/rekey in `src/app/api/statement-import/imports/[id]/route.ts` and `commit/route.ts`, recovery in `imports/[id]/revert/route.ts`, transfers in `src/features/transfers/` with `getTransferDeltas()` from `src/lib/balance-utils.ts` (two deltas, so two things to keep atomic). Transfer detection during import is `treatsAsTransfer()` in `src/features/statement-import/sessionModel.ts`. For each branch the same triple must hold: the row, its inverse evidence, and the balance effect commit together. `.claude/skills/money-rules/SKILL.md`.

**Execution plan — 2026-09-26**

**Readiness:** Deferred and split first after BUD-63/65. One branch contract at a time; no whole-import atomicity claim from create-only work.

**Verify:** `pnpm exec vitest run src/app/api/statement-import/commit/route.test.ts src/lib/statement-revert.test.ts`; add branch failure/concurrency fixtures for confirm, stamp, rekey, transfer and recovery, including later human edits and repeated revert.

```delivery-plan-v1
{
  "outcome": "Each remaining import/recovery branch commits its domain change, required inverse evidence and money effects coherently.",
  "acceptance": [
    "Each branch has a named atomic boundary and truthful failure result.",
    "Revert respects newer human edits and never applies an inverse twice."
  ],
  "scope": [
    "src/app/api/statement-import/commit/route.ts",
    "src/app/api/statement-import/imports/[id]/revert/route.ts",
    "src/lib/statement-revert.ts",
    "src/app/api/statement-import/commit/route.test.ts",
    "src/lib/statement-revert.test.ts",
    "migrations/schema.sql"
  ],
  "steps": [
    "Inventory current confirm/stamp/rekey/transfer/recovery sequences and which writes BUD-65 now owns; list one failure witness per remaining branch.",
    "Split confirm, identity maintenance and two-leg transfer/recovery into sequential bounded slices reusing BUD-63 and existing import identities.",
    "Prepare paired manual SQL for only the selected slice, preserving ledger previous/applied values, authorization and newer-edit conflict checks.",
    "Verify no-op/retry/conflict and inverse balances for that branch, then record its acceptance without certifying unconverted branches."
  ],
  "invariants": [
    "Stamp/rekey stay money-neutral.",
    "Transfer restores both native-currency legs or neither.",
    "Receipt data cannot cause a second effect."
  ],
  "exclusions": [
    "Fingerprint redesign.",
    "Automatic historical repairs.",
    "Replacing the existing revert planner."
  ],
  "checks": [],
  "risks": [
    "Multiple ledger/domain operations can still partially commit outside the selected transaction.",
    "A replay can conflict with a newer edit."
  ],
  "unknowns": [
    "Current applied BUD-63/65 contracts and exact per-branch SQL scope."
  ],
  "dependencies": [
    "BUD-63",
    "BUD-65"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: current commit/revert boundaries and retained atomicity scope reviewed; no branch is newly claimed fixed."
}
```

### BUD-72

**Outcome:** Resolve populated account type and currency edits.

- **Acceptance:** Held for DEC-12. Decide historical transaction semantics before allowing populated account type/currency edits; no silent reinterpretation of existing money.

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Held for DEC-12 — record the decision before coding; the prohibition is silent reinterpretation of existing money. The stakes are visible in `src/lib/balance-utils.ts`: `AccountType` is `expense | income | saving` and `getBalanceDelta()` uses it to choose sign, so changing the type of a populated account re-signs every historical transaction on it. Currency is worse: amounts are stored raw with an `exchange_rate` (`toUsd()`), and LBP is stored in thousands per the Preferences hard rule. The edit path is `src/app/api/accounts/[id]/route.ts` and `src/components/expense/AccountCurrencyDialog.tsx`. Write the decision into `_Decisions.md` with a worked example of what happens to existing rows under each option.

**Execution plan — 2026-09-26**

**Readiness:** Decision held — DEC-12. Produce worked options first; do not enable populated-account reinterpretation.

**Verify:** `pnpm exec vitest run src/lib/balance-utils.test.ts`; use read-only fixtures showing expense/income/saving sign and frozen/current FX before and after each proposed policy. No production conversion is part of this investigation.

```delivery-plan-v1
{
  "outcome": "Define what a populated account's type or currency edit means for existing money and history.",
  "acceptance": [
    "A dated owner decision covers stored balance, past transactions, frozen rates, drafts and linked consumers.",
    "The chosen contract preserves history or defines an explicit reviewed conversion with an inverse."
  ],
  "scope": [
    "ERA Notes/10 - Project Management/_Decisions.md",
    "ERA Notes/10 - Project Management/Budget/Budget — Master Book.md"
  ],
  "steps": [
    "Trace the account edit route and canonical helpers using a populated expense account and a foreign-currency account; inventory every affected interpretation.",
    "Present bounded choices such as refusing populated edits versus an explicit migration/conversion, with concrete before/after values and operational cost.",
    "Ask the owner to choose DEC-12 and record the selected historical semantics, rollback limits and treatment of existing drafts/transfers.",
    "Only then derive a separate implementation/migration scope and owner UAT; keep the current protection until the contract is accepted."
  ],
  "invariants": [
    "Existing amounts are never silently relabelled or re-signed.",
    "Current account rate does not rewrite frozen transaction evidence.",
    "No automatic data conversion."
  ],
  "exclusions": [
    "Implementing a speculative account migration.",
    "Changing getBalanceDelta globally.",
    "Production inspection by the agent."
  ],
  "checks": [],
  "risks": [
    "Changing type affects aggregate direction; changing currency affects unit meaning.",
    "A reversible UI field can imply irreversible historical interpretation."
  ],
  "unknowns": [
    "Owner-selected policy for populated type/currency changes."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: DEC-12, account currency docs, schema and balance helpers reviewed; this is a decision plan only."
}
```

### BUD-73

**Outcome:** Define dual approval for transactions.

- **Acceptance:** Held for DEC-11. Preserve the Inbox wording “requires both comments”; decide whether this means comments, both people’s approval, eligible transactions and pending-money behavior before implementation.

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Held for DEC-11 — the whole item is deciding what "requires both comments" means, and the acceptance says preserve that Inbox wording while resolving it. Four sub-questions: comments versus approvals, which transactions are eligible, and what pending money does in the meantime. Context to read: the household model (`household_links`, Hard Rule #13, `src/app/api/accounts/route.ts`), the existing two-party money flow that already exists — split bills (`src/app/api/transactions/split-bill/route.ts`, `src/lib/utils/splitBill.ts`) — and the draft/pending pattern in `src/features/drafts/`. Do not implement an approval mechanism before the definition is recorded in `_Decisions.md`.

**Execution plan — 2026-09-26**

**Readiness:** Decision held — DEC-11. Preserve the original phrase before specifying an approval system.

**Verify:** Review a decision table for one comment, two comments, one approval, both approvals, edit, rejection, offline retry and household unlink. Each scenario states when money moves; no product mutation test is warranted before policy exists.

```delivery-plan-v1
{
  "outcome": "Clarify which transactions require both comments and what that means before implementation.",
  "acceptance": [
    "The owner distinguishes comments from approvals and selects eligible transactions.",
    "Pending, approved, rejected and edited money semantics have explicit examples."
  ],
  "scope": [
    "ERA Notes/10 - Project Management/_Decisions.md",
    "ERA Notes/10 - Project Management/Budget/Budget — Master Book.md"
  ],
  "steps": [
    "Keep the owner's exact wording, 'requires both comments', and show how comments and bilateral approval would behave differently on one transaction.",
    "Ask for the intended actors, eligibility rule and whether pending money is reserved, projected or posted; include privacy and unlink behavior.",
    "Record an accepted state/transition table with edit/rejection/retry/Undo cases and canonical money effects.",
    "If adopted, split authorization/storage, atomic state transition and concise review UI into separately scoped implementation work; do not build from the phrase alone."
  ],
  "invariants": [
    "No money effect is inferred from a comment.",
    "Both actors' rights remain explicit.",
    "AI may propose but never supply a household member's approval."
  ],
  "exclusions": [
    "Invented thresholds or eligible categories.",
    "A new approval workflow before DEC-11.",
    "Reusing split-bill semantics without proof."
  ],
  "checks": [],
  "risks": [
    "Ambiguous pending-money treatment can double-count or hide commitments.",
    "A later edit can invalidate an earlier approval."
  ],
  "unknowns": [
    "Meaning of comments, eligibility, approval actors and pending balance policy."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: DEC-11 and preserved Inbox/acceptance wording reviewed; no requirement was silently selected."
}
```

### BUD-75

**Outcome:** Resolve income-draft available-balance semantics.

- **Acceptance:** Held for DEC-19. The study’s stored100 plus pendingincome2000 displayed−1900 example needs an explicit available/projected definition. Do not blindly flip a sign or shared helper.

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Held for DEC-19 and the acceptance warns against flipping a sign or a shared helper blindly — the helper in question is `getBalanceDelta()` in `src/lib/balance-utils.ts`, where `income` accounts already move the other way, and a change there touches every money surface. The worked example (stored 100 + pending income 2000 displayed as −1900) needs an explicit definition of *available* versus *projected* balance before any edit. Where pending money lives: `src/features/drafts/` (`is_draft` on transactions) and the balance card in `src/features/balance/` / `src/components/expense/AccountBalance.tsx`. Record the definition in `_Decisions.md`, then apply it once at the display boundary rather than in the shared delta helper if that is what the decision implies.

**Execution plan — 2026-09-26**

**Readiness:** Decision held — DEC-19. Define available versus projected money before changing any sign.

**Verify:** `pnpm exec vitest run src/lib/balance-utils.test.ts src/lib/balance.test.ts`; proposed display fixtures compare stored100 plus pending income2000 across available/projected views and confirmation/Undo. Existing transaction delta tests must remain unchanged.

```delivery-plan-v1
{
  "outcome": "Pending income drafts have an explicit available/projected balance meaning shared by money surfaces.",
  "acceptance": [
    "The retained 100/2000/−1900 example is explained under the selected policy.",
    "Confirmation neither counts expected income twice nor changes unrelated expense reservations."
  ],
  "scope": [
    "ERA Notes/10 - Project Management/_Decisions.md",
    "ERA Notes/10 - Project Management/Budget/Budget — Master Book.md"
  ],
  "steps": [
    "Trace current balance GET/draft read and display calculation; distinguish stored balance, pending reservation and projected income rather than assuming a sign bug.",
    "Present worked income and expense cases before/after confirm, delete and Undo, including whether expected income is spendable.",
    "Have the owner choose DEC-19 and record which surfaces display available, projected or both with concise labels.",
    "Pin the minimal read/display adapter and tests for later implementation; preserve canonical posted-money deltas unless independent evidence proves them wrong."
  ],
  "invariants": [
    "One confirmed income contributes once.",
    "No silent definition change in shared balance helpers.",
    "Unknown account currency remains unknown."
  ],
  "exclusions": [
    "Blind sign flip.",
    "Changing all money semantics.",
    "Historical balance repair."
  ],
  "checks": [],
  "risks": [
    "A display correction can accidentally alter server posting direction.",
    "Mixed definitions across widgets can show contradictory totals."
  ],
  "unknowns": [
    "Owner's available-versus-projected definition for pending income."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: DEC-19 and canonical sign/draft contracts reviewed; the old numerical example is a policy witness, not a current runtime certification."
}
```

### BUD-76

**Outcome:** Define currency contracts for debt, split and NFC consumers.

- **Acceptance:** Held for DEC-20. Agree supported currencies, FX provenance/rounding and comparison rules across debt/split/NFC consumers before wiring money suggestions; do not sum currencies.

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Held for DEC-20; the cross-cutting rule is already stated — do not sum currencies. The primitives are `toUsd(amount, exchangeRate)` in `src/lib/balance-utils.ts` and the LBP-in-thousands convention from Preferences (`src/features/preferences/`, and see `ERA Notes/02 - Standalone Modules/Preferences/`). The three consumers to give an agreed contract are debts (`src/features/debts/`, `src/app/api/debts/`), split bills (`src/lib/utils/splitBill.ts`, `src/app/api/transactions/split-bill/route.ts`) and NFC wallet prompts (`src/components/expense/NfcWalletTransferPrompt.tsx`, `src/features/nfc/`). Supported set, FX provenance, rounding and comparison rules all go in `_Decisions.md` first; BUD-27's implied-rate matching depends on this being settled.

**Execution plan — 2026-09-26**

**Readiness:** Decision held — DEC-20. Work is a cross-consumer currency contract, not a helper substitution.

**Verify:** `pnpm exec vitest run src/lib/balance-utils.test.ts src/lib/utils/splitBill.test.ts`; review worked USD/LBP-thousands and foreign-currency debt/split/NFC cases, explicit unavailable rate, rounding and inverse. No production transfer is needed.

```delivery-plan-v1
{
  "outcome": "Debt, split and NFC consumers share an explicit supported-currency and FX provenance contract.",
  "acceptance": [
    "Each consumer defines amount unit, rate source/time, rounding and comparison rules.",
    "Unsupported or missing FX prevents misleading suggestions or money movement."
  ],
  "scope": [
    "ERA Notes/10 - Project Management/_Decisions.md",
    "ERA Notes/10 - Project Management/Budget/Budget — Master Book.md"
  ],
  "steps": [
    "Inventory debt origin amounts, split payer/account choices and NFC from/to prompts; separate frozen transaction rates from current balance/conversion rates.",
    "Prepare a compact contract table with worked native-amount and displayed-USD examples, including LBP stored in thousands.",
    "Resolve DEC-20 with the owner: supported combinations, selected conversion amount, unavailable-rate handling and rounding/inverse policy.",
    "Sequence one consumer implementation at a time, reusing existing transfer/delta helpers where their contract applies and declaring any schema additions separately."
  ],
  "invariants": [
    "Never sum unlike currencies.",
    "Rate provenance is explicit; no guessed rate.",
    "Undo preserves original native amounts and selected conversion."
  ],
  "exclusions": [
    "Universal currency engine.",
    "Automatic historical conversion.",
    "Extending unsupported household FX transfers by convenience."
  ],
  "checks": [],
  "risks": [
    "Debts lack an explicit currency column in the current documented model.",
    "Same-number comparisons can hide different units."
  ],
  "unknowns": [
    "Supported currency pairs and per-consumer rate/rounding policy."
  ],
  "dependencies": [],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: DEC-20, account transfer FX restrictions, LBP rule and split/NFC entry paths reviewed; implementation remains held."
}
```

### BUD-77

**Accepted specification:** [Catalogue final build plan §10](<../../../docs/Catalogue — ASTRA Deep Dive.md#10-final-build-plan--2026-09-07>), packet C12. Its detailed data/rollout contract applies; earlier Object Memory/Tasks V2 alternatives were withdrawn.

**Outcome:** Promote a saved wish into a Budget goal.

- **Acceptance:** Catalogue C12: explicit promotion creates a goal with positive target, date and urgency, zero initial progress and source lineage. No money moves and no inferred purchase.
- **Depends on:** [KIT-20](<../_Archive/Shipped/Kitchen.md#kit-20>).

**Provenance:** [Budget — Master Book.md](<../_Archive/2026-09-10 PM Refactor/Before/Budget/Budget — Master Book.md>). The source is historical; this entry owns the retained outcome.

- **Reading guide:** Catalogue C12, depends on KIT-20's typed patch and revision checks. The rule is a clean separation: promotion creates a Budget goal with lineage and **moves no money** and infers no purchase. The lineage precedent is `source_catalogue_item_id` (see `src/app/api/items/[id]/promote/route.ts` for the existing promotion shape to copy). The wish side is `src/features/future-purchases/` and `src/app/api/future-purchases/`; the goal side is `src/features/budget/`. Zero initial progress plus a positive target and date are validation, so Zod them (Hard Rule #12). Repeated promotion must link, not duplicate — a unique constraint and 409 (Hard Rule #9).

**Execution plan — 2026-09-26**

**Readiness:** Deferred after KIT-20 and the accepted C12 prerequisites; owner-local reliable transport and source protection must be evidenced.

**Verify:** `pnpm exec vitest run src/lib/balance-utils.test.ts`; proposed C12 route fixtures cover positive target/date/urgency, selected existing goal authorization, lost-response replay, changed-payload409, source archive and unchanged balances/transactions/allocations.

```delivery-plan-v1
{
  "outcome": "Plan purchase explicitly creates or links a Budget goal from a saved Catalogue wish with provenance.",
  "acceptance": [
    "New goals start with zero saved progress and validated target/date/urgency.",
    "Retry retains one goal; source research and financial editing keep their separate owners."
  ],
  "scope": [
    "src/components/web/CatalogueItemDetailDialog.tsx",
    "src/components/web/WebFuturePurchases.tsx",
    "src/features/future-purchases/hooks.ts",
    "src/app/api/future-purchases/",
    "migrations/schema.sql"
  ],
  "steps": [
    "Read Catalogue C12/C02/C03/C10 and current goal schema; confirm source rights/revision and available command-receipt transport before selecting a route.",
    "Open existing Budget-required fields from Plan purchase; never copy generic Catalogue progress into current_saved.",
    "Prepare an additive source FK/revision/request-identity migration and a proposed Budget-owned command that commits goal/link and idempotent outcome together.",
    "Verify owner-only goal linkage is hidden from other source viewers, source archive/delete preserves provenance, and all financial snapshots remain unchanged. Owner applies SQL separately."
  ],
  "invariants": [
    "Promotion moves no money and infers no purchase.",
    "No name-based goal linking.",
    "One retry identity preserves the created goal."
  ],
  "exclusions": [
    "Allocating savings.",
    "Purchasing/completing the wish.",
    "Mirrored financial editing in Catalogue."
  ],
  "checks": [],
  "risks": [
    "Shared references can reveal private goal linkage through usage counts.",
    "Unreliable replay can create duplicate goals."
  ],
  "unknowns": [
    "Current C02/C03/C10 acceptance and reliable command transport; final proposed endpoint path."
  ],
  "dependencies": [
    "KIT-20"
  ],
  "risk": "high",
  "ownerReviewed": false,
  "provenance": "2026-09-26: accepted Catalogue C12 and goal schema inspected; no source-link columns or command are claimed deployed."
}
```

### BUD-83

**Kind:** feature

**Outcome:** Add or cancel pending Split in transaction details, including Activity → Spending.

**Implementation:** done

**UAT:** pending — mobile/browser and current two-user DB behavior remain unverified.

**Owner amendment — 2026-10-31:** implement directly in the checkout, superseding the unapplied Delivery candidate; extend removal-only scope to add/re-add Split. Owners see an unchecked Split control on plain transactions. This replaces the older no-tag expectation for owner views; partners still see no Split control on plain transactions.

- **Acceptance:** owner pending splits show an enabled checked **Split** checkbox. Off clears only `split_requested`, `collaborator_id`, `collaborator_amount`, `collaborator_description`, and `collaborator_account_id`. On requests the active household partner on the same transaction. Label only: "Split".
- **Acceptance:** completed splits stay checked and disabled; nonowners see a requested split read-only. Server reads/writes are owner-scoped, exclude deleted/draft transactions, and condition the update on `split_completed_at IS NULL` and the observed split flag. Missing/nonowned rows return 404; completed or concurrently changed rows return 409.
- **Acceptance:** request/cancel/Undo move no money, create no transaction and add no balance-history row. UI/server share `canRemoveSplit()`; the protected acceptance oracle is unchanged.
- **Acceptance:** cancel dismisses only the former collaborator's `transaction_pending` notifications for this transaction. Re-request reactivates the retained request (preserving its full-bill hint), or creates a review notification if absent. Undo refuses a changed household partner.
- **Acceptance:** online-only `safeFetch`, Undo in both directions, transaction/today/pending-split/notification cache refresh and persisted transaction cache sync. Failed toggles are never queued for later replay against a newer request.

**Manual takeover / cleanup — 2026-10-31:** local supervisor inspection found run `r-83dddb67fea9` CLOSED with `verified_candidate`, reservation already released by owner on 2026-10-27, and no open runs. Candidate `cand-f6ae4776ef53` is historical, unapplied and superseded by this manual implementation. No attempt receipt was deleted or re-labelled applied. The 2026-10-25 C1 UI discrepancy is historical, no longer an active pain or a second queue. The stale removal-only execution-plan JSON was removed from this section.

**Evidence — 2026-10-31:** 22 tests pass across `src/app/api/transactions/[id]/split.test.ts`, `src/features/transactions/splitMutation.test.ts`, `src/components/dashboard/TransactionDetailModal.test.ts` and `src/lib/utils/splitBill.test.ts`. They cover ownership, completion conflict, notification recipient filters, add/cancel/re-add, legacy null flag, exact five-field cleanup, zero balance calls, both Undo directions, cache refresh and pending/plain/completed/partner modal rendering. The unchanged protected split-removal oracle passes 6/6. `pnpm typecheck`, PM lint/check-docs, Feature Index check and `git diff --check` pass. No live DB or paid API test was run.

**Lint receipt:** changed files have no errors. Repository source/test lint passes with 0 errors / 989 existing warnings using `pnpm lint --ignore-pattern '.delivery/**' --ignore-pattern '.tmp/**' --ignore-pattern '.pm/**'`. The unfiltered run was stopped after scanning local runtime artifacts; those three generated folders contain 9,714 code files. No source rule was disabled and no lint configuration changed.

**Limits:** transaction metadata and notification updates are separate writes. Notification failure returns 502 with the saved transaction (no false success); clients refresh after errors. A retry with the original collaborator can finish dismissal after a partial save. The 2026-08-04 RLS snapshot is historical; live collaborator-completion race behavior is not certified by mock tests. Browser helper failed to initialize (`helper_unknown_error: setup refresh had errors`), so mobile/two-theme visual and physical two-user checks remain pending.

**UAT instructions:** [current manual checkout scenarios](<../../../docs/Delivery-UAT-Current-Attempts-2026-10-25.md#v2-83--remove-an-accidental-pending-split>). These replace C1-only build prerequisites; no owner PASS recorded.

**Touches:** `src/components/dashboard/TransactionDetailModal.tsx`, `src/components/dashboard/TransactionDetailModal.test.ts`, `src/app/api/transactions/[id]/route.ts`, `src/app/api/transactions/[id]/split.test.ts`, `src/features/transactions/useDashboardTransactions.ts`, `src/features/transactions/splitMutation.test.ts`, `src/lib/queryKeys.ts`, `src/lib/utils/splitBill.ts`, `src/lib/utils/splitBill.test.ts`

**Provenance:** owner request 2026-09-19 to remove accidental pending split; manual takeover and add/re-add scope requested 2026-10-31. No DB migration.

## Backlog reconciliation

- 2026-09-10 — **HUB-10** → BUD-2. Scope is retained in the destination criteria; duplicate removed, not shipped.

## Shipped Log

- ✅ 2026-10-31 — **BUD-83** Manually implemented Split toggle in transaction details → [record](<../_Archive/Shipped/Budget.md#bud-83>)

- ✅ 2026-06-10 — `balance-utils` unit-tested (balance direction)
- ✅ 2026-06-10 — recurring next-due math unit-tested
- ✅ 2026-06-16 — Reconciliation checkpoint: "last checked" date (reuses `balance_set_at`) glows red past 7 days; one-tap "Balance matches" / "Doesn't match — correct it" in `BalanceHistoryDrawer`, with Undo
- ✅ 2026-06-25 — Transfers: `/expense?transfer=salary-wallet` opens a small transfer amount prompt
- ✅ 2026-06-25 — Dashboard V2 Monthly Savings reads the flat `Our Savings` balance and adds `Expected Savings` (Income − Expense) with metric toggles
- ✅ 2026-06-26 — AI proposal layer for allocations woven inline on the Allocate surface (manual always wins): outlier-cleaned history via… → [record](<../_Archive/Shipped/Budget.md#2026-06-26--ai-proposal-layer-for-allocations-woven-inline-on-the-allocate>)
- ✅ 2026-06-26 — Review v3 experimental dashboard view (Insight tab: category-stacked monthly spend, runtime outlier toggle, budget reference line, Income/Expense/Expected-Savings pie)
- ✅ 2026-06-26 — Outlier detection upgraded to a two-signal median/MAD model (in-category spikes + rare-but-large transactions) with a reviewable list grouped by month
- ✅ 2026-06-26 — Bimodal categories handled via largest-gap splitting + a recurring-merchant signal (same description ≥4×/≥3 months never flags)
- ✅ 2026-06-26 — Multi-tier/rhythmic overhaul: log-space spike scoring, `normalizeMerchant` collapses bank ref-code noise, date-based cadence detection, `recurring_payments` fed in as authoritative suppression
- ✅ 2026-06-26 — Per-envelope rare-category floor: materiality is now a fraction of the median everyday transaction (max($50, median×0.6)) so a new envelope… → [record](<../_Archive/Shipped/Budget.md#2026-06-26--per-envelope-rare-category-floor-materiality-is-now-a-fraction-of>)
- ✅ 2026-06-26 — Insight tab made interactive (`InsightFocusPanel`, removable chips, tap-to-drill) with two-step zoom (month → category → out)
- ✅ 2026-06-26 — Dashboard FilterBar UX: date presets and category filter moved out of the panel into always-visible chip rows; panel reduced to group toggle + custom range + journal filters
- ✅ 2026-06-26 — Insight pie follows the global date filter; global filters persist across tab switches (removed the `setTwelveMonthRange` force-reset)
- ✅ 2026-06-27 — Transfers: single-URL template slugs replace the `from`+`to` param pair; in-modal 3-chip template toggle pre-fills accounts and description (legacy slugs still work)
- ✅ 2026-06-27 — `NfcWalletTransferPrompt` partner account picker fixed — uses `useAccounts()` so the partner sees the owner's public accounts
- ✅ 2026-06-27 — Budget AI structured spending analysis (AnalysisReport: KPIs, insights, anomalies, recommendations) renders as a chat answer and a… → [record](<../_Archive/Shipped/Budget.md#2026-06-27--budget-ai-structured-spending-analysis>)
- ✅ 2026-07-03 — balance computation/adjustment unit-tested (`src/lib/balance.test.ts`)
- ✅ 2026-07-03 — canonical income/expense/spending totals unit-tested (`src/lib/utils/incomeExpense.test.ts`)
- ✅ 2026-07-03 — recurring confirm→transaction posting unit-tested (src/app/api/recurring-payments/[id]/route.test.ts): owner confirm, partner confirm,… → [record](<../_Archive/Shipped/Budget.md#2026-07-03--recurring-confirmtransaction-posting-unit-tested>)
- ✅ 2026-07-03 — recurring commitments console + manual transaction reconciliation
- ✅ 2026-07-04 — drawer-balance bug fixed via a proper data-repair runbook (`migrations/2026-07-04_repair-drawer-account-balance.sql`)
- ✅ 2026-07-11 — merchant map feeds manual entry: typing a merchant on the Category/Subcategory steps makes the mapped card glow; works cross-user and cross-account, silent skip when absent
- ✅ 2026-07-11 — merchant-mappings API (`0a39c4e`) persists merchant→category mappings learned from import confirmations
- ✅ 2026-07-11 — `analytics/debug` route removed from the prod surface
- ✅ 2026-07-18 — **BUD-12** deleted the remaining debug/diagnostic routes (`env-check`, `supabase-check` — the latter an unauthenticated `listUsers` probe); zero callers verified, typecheck green
- ✅ 2026-07-21 — **BUD-13** household transfers authorize a visible private partner account only as the destination of an explicit household transfer → [record](<../_Archive/Shipped/Budget.md#bud-13>)
- ✅ 2026-08-01 — **BUD-14** [TEST] Mobile expense form quick-amount chip: replace the $25 preset with $20 → src/components/expense/MobileExpenseForm.tsx:1144 Owner UAT… → [record](<../_Archive/Shipped/Budget.md#bud-14>)
- ✅ 2026-08-04 — **BUD-15** Multi-currency accounts + frozen per-transaction exchange rates + cross-currency conversion transfers… → [record](<../_Archive/Shipped/Budget.md#bud-15>)
- ✅ 2026-08-04 — **BUD-16** Account long-press edit mode now springs into a clearer alternating wiggle, with non-overlapping in-card visibility and labeled currency controls sized for mobile touch.
- ✅ 2026-08-06 — **BUD-17** Expense form (and everything reachable from it for a single account) now renders that account's own currency instead of always $ → [record](<../_Archive/Shipped/Budget.md#bud-17>)
- ✅ 2026-08-18 — **BUD-18** Statement import Phase 0 correctness batch… → [record](<../_Archive/Shipped/Budget.md#bud-18>)
- ✅ 2026-08-19 — **BUD-19** Statement reconcile engine → [record](<../_Archive/Shipped/Budget.md#bud-19>)
- ✅ 2026-08-19 — **BUD-20** Statement commit endpoint + hash v2 → [record](<../_Archive/Shipped/Budget.md#bud-20>)
- ✅ 2026-08-19 — **BUD-21** /statement-import full-screen page replaces the Settings-nested dialog… → [record](<../_Archive/Shipped/Budget.md#bud-21>)
- ✅ 2026-08-19 — **BUD-22** Statement import cleanup + docs → [record](<../_Archive/Shipped/Budget.md#bud-22>)
- ✅ 2026-08-19 — **BUD-23** Statement import rollback + account-scoped dedupe → [record](<../_Archive/Shipped/Budget.md#bud-23>)
- ✅ 2026-08-21 — **BUD-29** Mobile expense form: fixed a false-positive long-press in useLongPress (MobileExpenseForm.tsx:191) that flipped… → [record](<../_Archive/Shipped/Budget.md#bud-29>)
- ✅ 2026-08-19 — **BUD-25** /statement-import rebuilt for the phone — the screen it is actually used on → [record](<../_Archive/Shipped/Budget.md#bud-25>)
- ✅ 2026-08-24 — **BUD-30** Statement import: own-account FX rows stopped being written as money, renames decoupled from the dedupe key, and the review screen split by… → [record](<../_Archive/Shipped/Budget.md#bud-30>)
- ✅ 2026-08-24 — **BUD-33** Statement import: deliberate account targeting, per-row overrides, and cross-account duplicate flagging → [record](<../_Archive/Shipped/Budget.md#bud-33>)
- ✅ 2026-08-24 — **BUD-34 + BUD-37** Self-healing fingerprints, so a formula change repairs its own history → [record](<../_Archive/Shipped/Budget.md#2026-08-24--bud-34--bud-37>)
- ✅ 2026-08-24 — **BUD-41** Statement matcher read transaction direction from the wrong field, so every income row would have re-imported as a duplicate → [record](<../_Archive/Shipped/Budget.md#bud-41>)
- ✅ 2026-08-24 — **BUD-42** Statement import: bank wording stored, category›subcategory shown, per-row amount → [record](<../_Archive/Shipped/Budget.md#bud-42>)
- ✅ 2026-08-24 — **BUD-43** Statement import: skip-all, backfill-only re-imports, and skips that persist → [record](<../_Archive/Shipped/Budget.md#bud-43>)
- ✅ 2026-08-24 — **BUD-44** Statement import review screen de-noised, plus a new standing rule about it → [record](<../_Archive/Shipped/Budget.md#bud-44>)
- ✅ 2026-08-24 — **BUD-45** other_account rows became inspectable → [record](<../_Archive/Shipped/Budget.md#bud-45>)
- ✅ 2026-08-24 — **BUD-38 + BUD-40 resolved** transfers split by counterparty, and rows auto-targeted at an account that can represent their direction → [record](<../_Archive/Shipped/Budget.md#2026-08-24--bud-38--bud-40-resolved>)
- ✅ 2026-08-24 — **BUD-46** Household transfers import as TRANSFERS, not transactions → [record](<../_Archive/Shipped/Budget.md#bud-46>)
- ✅ 2026-08-24 — **BUD-47** Household-transfer detection no longer DEPENDS on profile names — and profiles turned out to be empty → [record](<../_Archive/Shipped/Budget.md#bud-47>)
- ✅ 2026-08-24 — **BUD-48** Transfers promoted to a top-level tab, and parsing of person-to-person transfers pinned by test → [record](<../_Archive/Shipped/Budget.md#bud-48>)
- ✅ 2026-08-24 — **BUD-49** Transfers tab was unreachable — my bug, not a cache → [record](<../_Archive/Shipped/Budget.md#bud-49>)
- ✅ 2026-08-24 — **BUD-50** Transfers tab shows every transfer, and partner money carries the partner's colour → [record](<../_Archive/Shipped/Budget.md#bud-50>)
- ✅ 2026-08-25 — **BUD-51** Five gaps the owner found from a real 379-row statement review: Restore was a dead end, withdrawals were unhandled, Transfers couldn't… → [record](<../_Archive/Shipped/Budget.md#bud-51>)
- ✅ 2026-08-25 — **BUD-55** The parser read an FX rate as the row's amount — the reason BUD-54 appeared to do nothing → [record](<../_Archive/Shipped/Budget.md#bud-55>)
- ✅ 2026-08-25 — **BUD-54** Own-account currency exchanges are imported as FX self transfers instead of being skipped → [record](<../_Archive/Shipped/Budget.md#bud-54>)
- ✅ 2026-08-25 — **BUD-53** Statement import review UX, four findings from the owner ("Statement-Import feature is horrible!") → [record](<../_Archive/Shipped/Budget.md#bud-53>)
- ✅ 2026-08-25 — **BUD-52** Statement import Transfers tab made straightforward, plus a real partner-account bug → [record](<../_Archive/Shipped/Budget.md#bud-52>)
- ✅ 2026-08-25 — **BUD-56** Transfers created by a statement import now carry the statement fingerprint, so a re-import can't write the same movement twice → [record](<../_Archive/Shipped/Budget.md#bud-56>)
- ✅ 2026-08-25 — **BUD-57** A standing skip no longer outranks a row's real verdict, which was hiding every recognised row on the Skipped tab → [record](<../_Archive/Shipped/Budget.md#bud-57>)
- ✅ 2026-08-26 — **BUD-59** A transfer's description silently lost words on both sides of the amounts, and one specific shape lost the WHOLE transfer → [record](<../_Archive/Shipped/Budget.md#bud-59>)
- ✅ 2026-08-26 — **BUD-60** Statement-import Transactions review cards: a Skip button where the row count used to sit, and the row count moved to a small leading badge → [record](<../_Archive/Shipped/Budget.md#bud-60>)
- ✅ 2026-08-26 — **BUD-61** The Transfers tab and the Categorize tab read as two different apps → [record](<../_Archive/Shipped/Budget.md#bud-61>)
- ✅ 2026-08-26 — **BUD-62** A received person-transfer defaulted to the wrong income account (Drawer instead of Salary), and — same root cause — a category the owner… → [record](<../_Archive/Shipped/Budget.md#bud-62>)

- ✅ 2026-09-18 — **BUD-78** A EUR statement failed to import with a 422 because one transfer row was rejected as amounts_unreadable, and the parse route blocks the… → [record](<../_Archive/Shipped/Budget.md#bud-78>)

- ✅ 2026-09-18 — **BUD-79** Importing a statement into a fresh account (a trip's own account) filed some rows back onto the old card they were first learned on, and… → [record](<../_Archive/Shipped/Budget.md#bud-79>)
- ✅ 2026-09-19 — **BUD-80** Statement import row sheet: changing a row's account left the category grid on the statement account's categories… → [record](<../_Archive/Shipped/Budget.md#bud-80>)
- ✅ 2026-09-19 — **BUD-81** Statement Import can target the partner's public accounts (partner couldn't pick a shared "Italy Trip") → [record](<../_Archive/Shipped/Budget.md#bud-81>)
- ✅ 2026-09-19 — **BUD-82** Statement import row sheet: the per-row account dropdown omitted the partner's public accounts (GroupSheet got own-only accounts) → [record](<../_Archive/Shipped/Budget.md#bud-82>)
- ✅ 2026-09-27 — **BUD-84** Show split total and prefill partner share → [record](<../_Archive/Shipped/Budget.md#bud-84>)

- ✅ 2026-10-24 — **BUD-86** Incoming partner transfer acknowledgment: bottom sheet (amount, Cancel / Acknowledge) opens when the household partner sends a transfer → [record](<../_Archive/Shipped/Budget.md#bud-86>)
- ✅ 2026-11-03 — **BUD-87** Create transfers exactly once with optimistic, race-safe balances — [criteria](<Budget — Master Book.md#bud-87>)
- ✅ 2026-11-03 — **BUD-88** Accept every written change type in balance history — [criteria](<Budget — Master Book.md#bud-88>)
- ✅ 2026-11-21 — **BUD-89** Restore the original transaction on Undo → [record](<../_Archive/Shipped/Budget.md#bud-89>)
- ✅ 2026-11-22 — **BUD-95** Send a private cache header on the transactions read → [record](<../_Archive/Shipped/Budget.md#bud-95>)
- ✅ 2026-12-07 — **BUD-96** Find a Wallet transfer and follow both sides of its receipt → [record](<../_Archive/Shipped/Budget.md#bud-96>)
- ✅ 2026-12-07 — **BUD-97** Check or correct cash from the Wallet without counting drafts twice → [record](<../_Archive/Shipped/Budget.md#bud-97>)
- ✅ 2026-12-10 — **BUD-98** Request money from the partner, approved as a household transfer → [record](<../_Archive/Shipped/Budget.md#bud-98>)

## Delivery session log

*(Delivery runner appends dated progress bullets here automatically.)*
- 2026-09-19 — **BUD-83** V2 run `r-83dddb67fea9` · candidate verified; not applied · codex gpt-5.6-luna <!-- v2:res-fc5b50822f64@2 -->
- 2026-09-19 — **BUD-83** V2 run `r-83dddb67fea9` · not verified (criterion, disposition) · codex gpt-5.6-luna <!-- v2:res-fc5b50822f64@1 -->
- 2026-07-30 — **BUD-11** delivery session `s-20260715-214421-hvfk` ended **cancelled** at CANCELLED. 0 file(s) changed.
- 2026-07-30 — **BUD-11** delivery session `s-20260722-203135-cv12` ended **cancelled** at CANCELLED. 0 file(s) changed.
- 2026-07-30 — **BUD-11** delivery session `s-20260722-205308-8sgn` ended **cancelled** at CANCELLED. 0 file(s) changed.
- 2026-07-30 — **BUD-11** delivery session `s-20260722-221533-wous` ended **cancelled** at CANCELLED. 0 file(s) changed.
- 2026-07-30 — **BUD-11** delivery session `s-20260722-225601-whdv` ended **cancelled** at CANCELLED. 0 file(s) changed.
- 2026-07-30 — **BUD-14** delivery session `s-20260729-121840-pdhx` ended **cancelled** at CANCELLED. 0 file(s) changed.
- 2026-07-30 — **BUD-14** delivery session `s-20260730-104900-9mfu` ended **cancelled** at CANCELLED. 0 file(s) changed. · finish package: `.delivery/sessions/s-20260730-104900-9mfu/artifacts/finish/summary.md`
- 2026-08-01 — **BUD-14** delivery session `s-20260801-094951-jx8o` ended **paused — needs a decision** at NEEDS_DECISION. 1 file(s) changed · ACs 0/3 satisfied. · finish package: `.delivery/sessions/s-20260801-094951-jx8o/artifacts/finish/summary.md`

## Successor Briefing

Read the checklist, the selected acceptance entry and its dependencies; then use the [Feature Map](<../../01 - Architecture/Feature Map/_index.md>) for source routing and the module architecture docs for invariants. Delta from the source cutoff before implementation. Use current owner-supplied DB evidence for access/application questions; agents never apply production SQL. Record code, applied migration and device/runtime acceptance separately.

Finish with the repository playbook and [governance](<../_Conventions.md>): update acceptance/evidence, sweep only completed work, and validate the canonical queue. A completed child does not complete its coordination parent.
