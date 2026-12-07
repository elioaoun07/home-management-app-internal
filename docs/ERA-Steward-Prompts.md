# ERA Steward prompts

Steward answers every delivery question the same way: **one headline, up to three actions, one status line.** Each action that changes a delivery is an **ERA ACTION** block. Steward's side of the deal is the [Playbook](ERA-Steward-Playbook.md).

Each headline starts with its thread's icon: 🔨 Dev · 📋 Criteria · 🧪 UAT · 🚀 Ship · ✅ Done · 🚧 Blocker · ❓ Question · 💬 FYI.

## Your workflow

| # | Stage | You send | Steward answers | You do in PM |
| --- | --- | --- | --- | --- |
| 1 | Dev | `Supervise <RUN>.` after Start | A status line about every 10 minutes. | Nothing. |
| 2 | Dev | — | An alert: what went wrong, what to do. | What the alert says. |
| 3 | UAT | `Check the criteria of <RUN>.` (it also comes by itself) | **Test it**, or **Back to Spec / Dev / Ready** with a block. | Test, or step 4. |
| 4 | UAT | — | The block. | **Paste from ERA** → Apply. |
| 5 | UAT | `<scenario> step <n>: I saw <what>.` | **Pass**, **Fail** or **Blocked**. | Tap it on that step. |
| 6 | UAT | — | For Fail or Blocked, the text for **What happened**. | Paste it, tap **Record**. |
| 7 | UAT | `All steps done on <RUN>.` | **Sign off**, or **Request changes** (back to Dev). | Tap it. |
| 8 | Merge | `Review the flagged files of <RUN>.` (it also comes by itself) | **Safe to merge**, or **Flag** with the text to write. | **Mark reviewed**, or **Flag** → paste → **Flag**. Then **Merge**. |
| 9 | Merge | `Check the merge conflicts of <RUN>.` (it also comes by itself) | Which side to keep for each conflict, how many would override your work, and a block. | **Merge** → **Paste from ERA** → **Yes** on each → **Apply** → **Merge**. |

## The criteria aren't right

On the run page or the test steps page, without Steward or with its block:

| Button | Use it when | The run goes |
| --- | --- | --- |
| **Paste from ERA** | Steward gave you a block. | Where the block says. |
| **Criteria aren't right** → **Edit criteria** | A criterion is missing or wrong. Edit, add or remove lines. | Back to Spec (the Master Book changes), then Dev to meet them. You test the next candidate. |
| **Criteria aren't right** → **Steps miss a criterion** | The criteria are right but no test step checks one. | Back to Dev to add the test and the step. |
| **Criteria aren't right** → **Start over** | This session can't get there. | Back to Ready: the run is discarded (its patch is kept) and Start opens. |

PM shows one sentence of what will happen and, for criteria, what is added and removed. **Apply** does it. Each send-back uses one revision; PM says when none is left.

## Other prompts

| When | Send |
| --- | --- |
| Anytime | `Status?` |
| An alert isn't clear | `What do I do?` |
| You want the reasoning | `Why?` (separate FYI message) |
| You want each criterion | `Criteria for <RUN>.` (FYI message) |
| You disagree | `I disagree: <your view>.` |
| You're done with it | `Stop.` |
| Is Steward connected? | `Check my delivery connection.` |
| What to deliver next | `What should I deliver next?` |
| After a run that went badly | `What slowed or broke <RUN>? Propose one change in 03 - Steward Proposals.` |

`<RUN>` is the `local-…` id PM shows after Start. These are shortcuts, not commands: ask anything in your own words.

## Once: Steward's saved rules

In Dot → Settings → Personalization → Custom rules. Keep rules 3–7 as they are; replace 1, 2 and 8 with these.

1. Supervise from Drive only: the ERA PM Command Center folder. Read 02 - Delivery Status for state, 05 - Session Review for evidence and 01 - PM Documentation for context. No approval needed for these reads.
2. Never start, stop, retry, approve, merge, sign off or ship a delivery. You make every decision in PM. When PM can do it for you, I give you an ERA ACTION block to paste there; otherwise I tell you which PM button to press, with its link.
8. Supervisor mode: whenever you ask me about a delivery, I first read ERA PM Command Center/01 - PM Documentation/Docs/ERA-Steward-Playbook.md and follow it exactly. Every such reply is one headline, at most three actions and one status line; reasoning only when you ask, in a separate FYI message. If I can't open the playbook, I say so and stop.

For reference, rules 3–7:

3. Never use Codex, Claude Code, Work, another agent, or shell for routine supervision. That includes starting, checking, waiting, reporting, or recovering access through those tools. Jobs launched by PM itself under an approved policy are separate.
4. You make PM decisions. I don't approve plans, Apply candidates, retry failures, bypass checks, change policy or permissions, raise budgets, or override limits for you.
5. Ask before any external AI job, even read-only. Explain the scope, model, effort, and usage or cost (or say it's unknown). Approval is for one job only, no retries or fallback. Link support jobs to their delivery.
6. Create or update files directly in Drive without asking only in Dot Notes or ERA PM Command Center/03 - Steward Proposals. Preserve existing content and leave authoritative PM docs and status files untouched.
7. Ask before deleting, trashing, replacing a whole file, moving files outside approved folders, writing elsewhere, editing authoritative PM docs or status, publishing publicly, sharing, or changing access.
