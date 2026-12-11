---
created: 2026-03-23
type: feature-doc
module: hub-chat
module-type: junction
status: active
tags:
  - type/feature-doc
  - module/hub-chat
---
# Quick Start: Chat to Transaction

## Wallet in Budget chat

With Wallet capture enabled, open Chat appearance and choose **My Wallet** for this Budget thread. Each person chooses their own visible expense account. The private composer shows the amount and account before posting. **Send as message** keeps the text in chat. A paid expense missing its category creates a paid draft. A chat containing private Wallet receipts keeps its original audience. Questions, quoted prices and ambiguous amounts stay in chat or review.

In shared Budget chat, tap **Who paid?** or swipe on the bubble away from the screen edge. Choose the payer. If a prior purchase could match, the payer can choose **Already logged** to link it or **Separate expense** to record another purchase. Shared status shows the payer in the same color on both phones. Candidate purchases and account details stay with the payer. Undoing a link keeps the existing purchase.

Manual Budget conversion and Multi-add use the same financial source as private capture. **Pending · Retry** reuses the operation already saved on the device. An expense receipt offers **View source message** when the viewer can access the original chat message. Private one-send needs `WALLET_CHAT_POSTING` after the Wallet migrations and dependency checks. Shared payer actions also need `WALLET_SHARED_PAYER_POSTING` after both phones pass acceptance.

## 🎯 What it does

Convert chat messages into transactions with a long press!

## 🚀 How to use

### Step 1: Find a message

Any message in your household chat threads.

Example: "Don't forget to add 20$ as fuel today"

### Step 2: Long press (hold)

Press and hold on the message bubble for 0.5 seconds.
You'll feel a vibration (on mobile).

### Step 3: Tap "Add as Transaction"

Action menu appears → Tap the transaction option.

### Step 4: Review and save

Modal opens with:

- **Amount**: $20 (detected automatically)
- **Category**: Transport (matched from "fuel")
- **Subcategory**: Fuel
- **Description**: Full message text
- **Account**: Your default account
- **Date**: Today

Adjust anything if needed, then tap "Add Transaction" ✅

## 💡 Tips

### Best Practices

✅ Include amount with $ or "dollars"
✅ Mention category keywords (fuel, food, coffee, etc.)
✅ Be specific for better auto-detection

### Examples That Work Well

- "20$ fuel" → Transport - Fuel
- "15 dollars coffee" → Food - Coffee
- "50$ groceries today" → Food - Groceries
- "30$ parking downtown" → Transport - Parking

### If Auto-detection Misses

No problem! All fields are editable:

- Type/adjust the amount
- Select category from dropdown
- Choose subcategory
- Edit description

## 🎨 What to Expect

### Visual Feedback

- Message scales down when pressed
- Action menu slides in smoothly
- Backdrop dims the background
- Transaction modal animates from bottom (mobile)

### After Saving

- ✅ Success toast appears
- Transaction added to dashboard
- Modal closes automatically

## 🔧 Requirements

- Must be in a household chat thread
- Must have at least one account
- Message can be from you or partner

## ❓ Troubleshooting

**Q: Long press doesn't work?**

- Make sure you're holding for at least 0.5 seconds
- Try on the message bubble itself, not empty space

**Q: No categories shown?**

- Create an account first (Settings → Accounts)
- Categories load automatically for your default account

**Q: Amount not detected?**

- Manually enter the amount in the modal
- The parser looks for: $X, X$, X dollars

**Q: Category not matched?**

- Use the dropdown to select manually
- Parser is smart but not perfect

## 📦 Bulk convert ("Multi-add")

For sweeping a noisy conversation in one pass instead of one-at-a-time:

1. Long press any message → tap **Multi-add…**
2. Selection mode turns on with checkboxes. **Select all** auto-checks only rows with a detected number for budget threads (`parseMessageForTransaction`), or all eligible rows for reminder threads (`parseSmartText`).
3. Tap the primary button to open the **review sheet** — one editable row per selected message, prefilled the same way as the single-message flow.
4. Each row has a **Confirm** toggle. Leave it off (or leave the row incomplete) and it's saved as a **draft** instead of being discarded:
   - Budget: draft transaction (`/api/drafts`) — same place voice/incomplete entries land. Future-dated rows are always forced to draft even if confirmed.
   - Reminder: draft schedule item (`items.status='draft'`) — reviewed via the amber **Draft Reminders** pill on the Items dashboard.
5. Tap **Save** — one summary toast with a 4s **Undo** that reverses every created record and message-action link.
6. Converted/drafted messages disappear from the thread (same auto-archive as the single-message flow).

Budget rows share **one account** for the whole batch (not per-row) — pick it at the top of the sheet.

### Scoping by color

If you've tagged messages with a color (palette button next to the compose input, or long-press → color row on an existing message), apply the header **Filter** button first — **Select all** in Multi-add then only auto-checks messages matching that color. Useful for splitting a mixed budget thread: filter to "mine" → Multi-add → Select all → Save, then repeat with "partner's" instead of one undifferentiated pass across everything.

## 🆕 Coming Soon

- Copy message action
- Forward to AI assistant
- Better date detection ("yesterday", "last Monday")

---

**Need help?** Check the full documentation in `CHAT_TO_TRANSACTION_FEATURE.md`
