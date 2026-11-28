---
created: 2026-09-12
updated: 2026-11-28
type: runbook
status: active
owner: Elio
---

# Phone Command Center over Tailscale

The phone opens the same Command Center the laptop serves. Keep the laptop awake, PM running, and both devices signed into Tailscale. Open the private HTTPS address on the phone. The Library reads the laptop's PM Markdown, and live updates travel over the same connection. A Delivery launched from the phone runs on the laptop.

### Configure private phone access

1. On the laptop, run `tailscale status --json`. In the checkout's ignored `.env`, set `PM_TAILSCALE_URL` to `https://<laptop>.<tailnet>.ts.net:8443` and `PM_TAILSCALE_LOGIN` to the exact Tailscale login of the owner. Remove the trailing dot from the DNS name. Keep PM bound to loopback.
2. Start PM with the Windows shortcut or `pnpm pm`. After changing settings, choose **Restart** in the desktop panel when active Delivery work is finished.
3. Check `tailscale serve status` for an unused HTTPS port. With PM on its usual port and 8443 available, run `tailscale serve --bg --https=8443 http://127.0.0.1:4317`. Check the reported private address. To remove only this listener, use `tailscale serve --https=8443 off`.
4. Open that private address on the phone. For Delivery, tap **Pair this phone**, run `pnpm pm:pair` on the laptop, and enter its ten-minute code on the phone. Open a work item and select **Deliver**. Local requires a clean checkout of the configured base branch. Confined uses its existing selection, owner grant and runtime readiness checks.
5. The updated ERA `/pm/live` shortcut can remember the private URL on this phone. Enter the address once. To change it later, use `/pm/live?connect=1`. Optionally set `PM_TAILSCALE_URL` on the hosting project and redeploy to configure the shortcut for every device. Keep `PM_TAILSCALE_LOGIN` on the laptop. The private URL also works as a direct bookmark.

PM reads and commands now stay between the phone and the laptop. A disconnected phone must reconnect to see changes or issue commands. The former Supabase publisher and command processor remain disabled.

<details>
<summary>Previous phone relay setup (suspended)</summary>

Former owner steps for Command Center Phase 4 ([Delivery DLV-104](<../10 - Project Management/Delivery/Delivery — Master Book.md#dlv-104>), [DLV-105](<../10 - Project Management/Delivery/Delivery — Master Book.md#dlv-105>), [PM Tooling R63](<../10 - Project Management/PM Tooling/PM Tooling — Master Book.md#r63>)).

## 1. Database (manual, once)

1. Supabase SQL Editor → run **section 0** of `migrations/2026-09-12_pm-v2-relay.sql`. Keep the untruncated output.
2. Check the STOP conditions under section 0. If one applies, stop and bring the output back.
3. Run sections 1–5 (one transaction), then section 6 and compare with its expected result.
4. Record both outputs under DLV-77 and DLV-104.

Until this runs: V2 commands from the phone are refused by the old `pm_commands.type` CHECK, and an unknown outcome is stored as `claimed` with `result.outcome_unknown`.

## 2. Laptop

| Step | Command / file | Check |
|---|---|---|
| Env | `.env`: `PM_OWNER_USER_ID`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET`, `NEXT_PUBLIC_SITE_URL` | `pnpm pm --bridge` prints `[pm-bridge] started — installation inst-…` |
| One drainer | only one `pnpm pm --bridge` per checkout | a second one prints `disabled — another bridge (pid …)` |
| V2 mode | `.delivery/v2/dispatch-mode.json` → `v2` (existing switch) | Delivery launch offers Claude/Codex |
| Policy + runtime | `.delivery/v2/execution-policy.json` with a container `runtime`; optional `apply.protectedPaths` | phone status strip shows `Workers · Ready` only when an executor qualifies |
| Keep awake | the laptop must stay on and connected | a sleeping laptop shows `Laptop · Offline` and `Workers · Unknown` |

Relay state on the laptop (gitignored): `.delivery/pm-relay/installation.json`, `commands.ndjson` (claim → started → effected → reported), `attention.json`, `bridge.lock`. Apply journals and backups: `%LOCALAPPDATA%/era-delivery-v2/<hash>/applications/`.

</details>

### Using the Windows shortcut

Install once in PowerShell from the checkout you want to run. On this laptop:

```powershell
Set-Location -LiteralPath 'C:\Users\aoune\WebApp\budget-app'
pnpm pm:desktop:install
```

At Windows sign-in, the Startup shortcut launches the local PM server with that checkout's private-access settings. Double-click **ERA PM Command Center** for the desktop controls. If you move the repo, run the installer from its new location.

| When | What to do |
|---|---|
| You want your local Library, sessions or 3D room | Choose **Open**. |
| You edited a PM note, or changed the local cockpit screens or styles | Keep working. The running server watches PM Markdown and rebuilds the cockpit UI automatically. If the **Chrome** tile says **Older version**, choose **Reload** on it. |
| The **Server** tile says **Restart needed**, or you changed `.env` | Finish active delivery work, then choose **Restart** (it is outlined in amber when needed). It loads the checkout and settings again. |
| You pulled a mix of changes or want to check that the UI compiles | Choose **Rebuild**. It runs `pnpm pm:build-app` first, then restarts. If compilation fails, the running server stays available. Choose **Log** for the error. |
| You changed the hosted `/pm/live` interface or want the deployed `/pm` reading copy refreshed | Use your normal ERA deployment. The app build also regenerates the hosted `/pm` document snapshot. |

If the panel detects a PM server you started in a terminal, open **Sessions**, wait for active work to finish, then press **Ctrl+C** in that original terminal. Choose **Open** in the desktop panel to start the managed local server. Run `pnpm pm:desktop:uninstall` from the checkout to remove the desktop and Startup shortcuts.

An open laptop tab refreshes its data when the local server comes back, but keeps the screens it loaded. **Reconnect** checks the server and refreshes work in place. If the banner persists, check the desktop panel and **Log**.

The panel checks every 3 seconds (R142). **Server** compares the running PM with the server code in the checkout. **Chrome** compares each open PM tab with the UI build the server now serves; **Reload** refreshes only the older tabs. A server started before R142 shows **Restart needed** until its first restart.

## ERA chat report imports

The local server still checks for filed reports on startup and on explicit refresh. The bridge's five-minute polling has stopped. `pnpm pm:era-issues` previews reports and `pnpm pm:era-issues --apply` imports them into the laptop backlog.

<details>
<summary>Previous phone workflows and acceptance checks (suspended)</summary>

## 3. Phone

1. Open `/pm/live` signed in as the owner. Add to Home Screen (manifest `pm-live.webmanifest`).
2. Allow notifications (existing push subscription).
3. Rollback view: `/pm/live?ui=legacy` (the earlier relay UI; V1 session links open there).

## 4. Acceptance to record (real phone, real laptop)

Record each under DLV-104 / DLV-105 / R63 with date and what was observed. Synthetic tests do not count here.

- [ ] Launch a chosen executor on a real item from a 390 px phone.
- [ ] Revise a plan, then approve the new revision; answer a blocking question.
- [ ] A waiting plan or result arrives as one notification per revision.
- [ ] Airplane mode on and off during a run: stale reading shown, receipts recovered, no duplicate command.
- [ ] Double-tap Approve: one decision in the run.
- [ ] Kill `pnpm pm` between a command's effect and its receipt; restart: the same command is reported, not re-run.
- [ ] Sleep the laptop: `Laptop · Offline`, `Workers · Unknown`.
- [ ] Sign in as another account on the phone: none of the owner's work appears.
- [ ] Edit an affected file from the CLI during a run, then Apply: conflict, nothing written, edit intact.
- [ ] Apply a verified candidate: files written, integrated checks in the checker, `Applied`; Roll back restores.
- [ ] Inspect a phone payload (browser devtools on `/pm/live`): no service-role key, CRON secret, provider key or bridge token.

## Weekly sprint editing (2026-10-03)

Sprints are readable on the shared local and phone view, with the existing Delivery launch path. To enable **saving, starting, adjusting and closing weeks from the phone**:

1. In Supabase SQL Editor, run the inspection query in `migrations/2026-10-03_pm-sprint-planning-relay.sql`. Confirm the constraint is `pm_commands_type_check` and preserves the existing command names. Stop on a mismatch.
2. Run its transaction and verification query. Confirm `planning` appears in the type constraint. No agent has applied this migration.
3. Set `PM_SPRINT_RELAY=1` in the laptop environment and restart `pnpm pm --bridge`. Keep the laptop awake and online. The bridge advertises sprint editing only with that explicit switch.
4. On the phone, open `/pm/live#/sprints`, edit a draft, reload, start a chosen week, then close it with a selected carryover item. Check that the same planning revision appears at the desk. Record physical-device acceptance separately.

Local planning requires the existing Delivery pairing. Planning lives in `ERA Notes/10 - Project Management/_Planning.json`; task titles, acceptance and completion stay in Markdown. The native mutex and observations under root `.pm/` are machine-local and ignored by Git. The OS releases the mutex if the process dies. No worker starts when a sprint is started; Deliver still opens the ordinary witnessed launch flow. The 15-minute per-item review estimates in the initial eight draft weeks are provisional and editable.

The local progress journal is `.pm/planning-observations.ndjson`; `.pm/planning-observations.json` is its rebuildable checkpoint. Watcher/explicit-write observations carry `observedAt` in UTC and retain a known source receipt date separately; external edits do not invent `occurredAt`. `.pm/planning-events.ndjson` records planning-command receipts. Reading a page does not append observations. Keep physical-phone results under [R61 owner UAT](<../../docs/Delivery-UAT.md#weekly-sprint-acceptance--r61>).

To disable phone sprint edits, unset `PM_SPRINT_RELAY` and restart. Existing week reading, history and Delivery links remain available.

## ERA chat reports (2026-10-03, R72)

While `pnpm pm --bridge` runs, the bridge reads new **Report**s filed from the ERA chat (system `era_messages` rows, `intent_kind = issue_report`) every five minutes and adds each once to `Hub & ERA/4 - Checklist.md` › Now › **ERA reports**, with its transcript in the Master Book. Sprints lists them as **Hotfixes** on the current week. Nothing is written to the database; no setup or migration is needed. Reports younger than two minutes wait out the app's Undo. Without the bridge, `pnpm pm:era-issues` previews and `pnpm pm:era-issues --apply` imports. The import journal is `ERA Notes/10 - Project Management/.pm/era-issues.jsonl` (ignored by Git); a discarded item is never re-imported.

## Not authorized by this setup

Apply writes files only. It does not reset, merge, commit, push, deploy or touch any database; a candidate's migration SQL is written as a file for the owner to run.

## Recovery workflow (local implementation 2026-10-17; live acceptance pending)

Keep one `pnpm pm --bridge`. Coordinate restart with the owner after inspecting active/unknown work through the service; absence of a Docker worker is not quiescence. Never delete supervisor WAL/SHM files.

After operational approval and qualification, Dot opens the existing item, selects authorized executor/model/effort, and uses **Check readiness**. This explicit action observes the configured environment; it does not install, qualify, repair or dispatch. Passive reads do no preparation. The same selection-bound result reaches the phone through capabilities; no relay migration is added.

Dot starts once and retains the run/command receipt. On timeout, reconnect or task restart, reopen the same item/run and reconcile that receipt; do not clear storage or invent a command ID. Durable browser intents require Web Locks and working storage; failure keeps launch closed. Confirmed refusal permits correction. Acknowledged duplicate opens the original run.

The owner approves the exact plan revision on the phone. The existing runner executes that same session. Dot oversees observed state and reports results; final **Apply** stays with the owner. Proposed R44 pilot: **Codex / `CODEX_LOW` / low / Fast lane** (tier and selector: [Model Registry](<../Model-Registry.md>); effort `low` is explicit), one staged plan and implementation, no automatic repair/Apply. Do not resume the old attempt.

Suggested Dot instruction after approval: “Use the existing Command Center for the authorized R44 pilot. Check readiness explicitly; start once; preserve command/run identity through reconnects. Wait for my exact plan approval on my phone. Oversee the same session and report verification. Leave Apply to me. If readiness or outcome is unknown, reconcile and stop dispatching.”

</details>
