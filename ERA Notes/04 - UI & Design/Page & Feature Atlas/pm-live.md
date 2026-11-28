---
slug: pm-live
title: PM Live (phone Command Center over Tailscale)
category: utility
route: /pm/live
type: page
parent: null
children: []
status: active
tags:
  - tooling/pm-dashboard
  - tooling/delivery
  - pwa
---

# PM Live (phone Command Center over Tailscale)

Open `/pm/live` to reach the laptop’s private Tailscale address. The phone uses the shared Command Center to read live PM files and launch Delivery after pairing. The laptop must be awake and running PM. [Phone setup](<../../06 - Setup & Onboarding/PM Relay Setup.md>)

<details>
<summary>Historical Supabase relay implementation and acceptance notes</summary>

> **Command Center Phase 4 (2026-09-12, PM Tooling R63 / Delivery DLV-104, DLV-105).** `/pm/live` mounts the **same React views as `pnpm pm`** (Home, Work, Delivery, Run, Apply) through a transport seam: locally they talk to the Node server, here to the authenticated Supabase relay the laptop bridge publishes and drains. No third UI. The earlier phone app stays reachable at `/pm/live?ui=legacy` as the rollback (and still opens V1 session links from older notifications) until real phone acceptance. Code, fixtures and a synthetic render check exist; the owner's relay migration and phone acceptance are outstanding — see [PM Relay Setup](<../../06 - Setup & Onboarding/PM Relay Setup.md>).

## Files

**Shared Bridge state repair (2026-11-14, R117):** observed running takes priority over unrelated UAT, and the newest explicit failed/interrupted session or blocked launch displays the grey split ring. Genuine owner review stays yellow; reduced motion stays static. Local run review and retry stay desktop-only. Relay deployment/physical-phone acceptance remain separate from source and local viewport evidence.

**Markdown launch recommendations (2026-11-14, R115):** shared Confined Deliver resolves item Tier/effort from the existing relayed contract and setup registry. Sparkle markers and a persistent restore control preserve the recommendation after overrides. Relay freshness/permission remains authoritative; no new command or schema is introduced. Physical-phone deployment remains separate.

**Shared Deliver launch (2026-11-14, R113):** the shared Confined view collects checks through Start and reports refusal afterward, preserving durable relay intent recovery. Game Mode has a separate orbital mission layout with reduced-motion and visibility pause. Local remains loopback-only; explicit owner renewal requires the updated bridge. Source/browser-fixture evidence does not establish phone deployment or physical-device acceptance.

**Shared Setup clarity (2026-11-14, R112)** uses Overview / Rule coverage / Conflicts / Configuration. The shared snapshot supplies the 29-hard-rule summary, actual guard checks, manual review steps, actionable errors/warnings and informational Setup notes. Module rules remain reachable through Configuration, whose agent/category filters remain independent of the selected detail. Legacy map-and-rule links open coverage details. `Setup.tsx`, `setup.css`, `setupModel.ts` and `setupAttention.ts` own the shared presentation. Saved relay snapshots retain their stale status. This entry records source behavior, with browser and device acceptance tracked in R112.

**Sessions workspace (2026-11-14, R111):** shared Sessions uses one state selector, campaign collections for large queues and six-card pages. Unknown/stale relay observations never imply running or success. `#/uat-item/<campaign>/<id>` opens existing handovers on the relay; resolving new authored steps and starting a new source-bound handover currently require the laptop transport. No relay schema change is introduced. Agent evidence remains a secondary inspector. Local viewport verification does not establish deployed-phone acceptance.

**Shared Plan entry (2026-11-14, R109):** Plan opens Sprints; Search work and More > Work retain the backlog with Plan active. Realign uses the existing authenticated planning command to translate active/draft dates together, with preview and revision-bound Undo. Closed history stays fixed. Use a matching updated bridge for remote planning. Existing relay/device limits remain; local mobile verification is not deployed-phone acceptance.

**Shared Game-core animation (2026-11-14, R104):** the shared Bridge core permits sustained visible rotation and a cosmetic throttle action, with delivery-derived running/waiting/success/failure treatments. Relay uncertainty remains explicit and cannot create a successful result. Reduced motion and hidden/offscreen pause rules apply. Local mobile-viewport evidence does not establish deployed or physical-phone acceptance.

**Shared overload refinement (2026-11-14, R105):** the core adds stronger friction, flame/ember spray, smoke and local vibration, with continuous angular phase and gradual cooldown. Simulated throttle preserves the real state caption and sends no command. Local viewport checks remain separate from deployed-phone and physical-device acceptance.

**Shared Bridge calm/game views (2026-11-14, R102):** the shared Bridge retains its three queues in both modes, adding an ERA state core and evidence-backed outcome/quality charts when Game layer is on. The per-browser toggle is also in Bridge; explicit transitions use the owner's 1.8 s enter / 1.0 s exit exception with reduced motion. Setup's numberless attention dot and the Claude/Codex SDK footer use existing read models. The relay executor catalogue has no measurement timestamp, so known installation values remain Stale and absent or unmeasured entries Unknown; a relay read cannot establish current SDK availability. Shared source changes and local mobile-viewport evidence do not establish deployment or physical-phone acceptance. [Contract and limits](<../../../docs/Skills-and-Agents.md#bridge-calm-and-game-views-r102>).

**Shared usability correction (2026-11-14, R101):** the shared cockpit has equal-weight navigation, searchable Setup and Sessions, touch-sized numbered rule evidence, and readable reports with raw evidence disclosed. Graph overflow stays inside its panel. Local 390 px Blue/Pink verification does not claim a deployed physical-phone pass; relay commands and cache contracts are unchanged.

**Arena/game shared views (2026-11-14, R99 partial):** Score includes `#/score?view=arena`; Settings stores Game layer per browser (R102 supersedes the initial 360 ms scan). Facts reuse the existing cockpit snapshot, including saved/stale state. There is no relay command or native Arena launch. Local fixture screenshots are not a deployed physical-phone witness. [Acceptance/boundary](<../../../docs/Skills-and-Agents.md#arena-and-game-layer-a7--r99-partial>).

**PM.2 cockpit (2026-11-14, R97):** the shared shell now uses Bridge / Launch / Sessions / Setup / Score; Library is one header click away, and Sprints is Plan under More. The existing owner/installation-bound manifest/cache carries A1–A4 session records and their read-only flight reports, verdict evidence and comparison. No relay row kind, command, migration or new session store was introduced. Existing relay/offline/stale indicators remain authoritative. File operations remain local; existing V2 phone UAT command work remains R79. Local desktop rollback retirement does not retire the separate phone legacy/V1 reader. Fixture/390 px evidence is recorded separately from an actual deployed physical-phone pass.

**Weekly Sprints (2026-10-03, R61):** Home / Sprints / Work / Delivery / Analytics is the shared navigation. `#/sprints?week=<id>&status=<filter>` shows dated draft, active and closed weeks, canonical item status, Delivery links, scope history, points/review capacity and earned milestones. Mixed-module and module-focus forecasts can replace drafts or append weeks; committed scope stays frozen. Desktop uses a work list with a side panel, phone a compact week rail and stacked cards. Animations respect reduced motion. `Sprints.tsx`, `sprintModel.ts`, `planningTypes.ts`, `sprints.css` own presentation; `scripts/pm/planning.mjs` and `shared/planning.mjs` own authenticated revision-checked planning. `_Planning.json` stores references and planning facts only. Closed weeks retain their close results. Analytics uses the same canonical completion rules.

The relay publishes planning with its existing corpus. Phone reads and existing Delivery launch need no new command type; **phone planning edits require the owner-run `migrations/2026-10-03_pm-sprint-planning-relay.sql`, then `PM_SPRINT_RELAY=1` and a bridge restart**. Local edits use existing Delivery pairing. Build/fixture/browser evidence does not claim deployment or a physical-phone observation.

**Shared navigation (2026-09-26, R69):** Home / Work / Delivery / Analytics share the desktop and phone views. The header uses the existing ERA Memory mark. Home shows the four work queues and all module cards; Analytics owns In focus, the last fourteen days and daily receipt drilldowns alongside the existing detailed metrics. `#/analytics` is canonical; `#/dashboard` remains an alias. Work cards expose source IDs, and search/filter context survives To do / Done and Board / List navigation. These are local implementation facts, not a new deployment or physical-phone witness.

**Work lifecycle (2026-09-15, R65):** the shared Work page has To do / Done navigation and searchable completed outcomes; exact history links retain scope, completion evidence and available session history. UAT-pending metadata stays separate from implementation Done. Owner-only UAT rows cannot be selected for Delivery; the server rechecks eligibility on commands. Reads continue from the same-owner cached snapshot; new commands still require connectivity. Local build/browser fixtures do not certify a deployed physical phone.

- **Page**: `src/app/pm/live/page.tsx` — server wrapper; `?ui=legacy` or `?session=` → legacy `PmLiveApp`, otherwise `CommandCenterEntry`.
- **Shared app mount**: `src/app/pm/live/CommandCenterEntry.tsx` (client, `next/dynamic` with `ssr:false`) → `CommandCenterLive.tsx` (sets the relay transport, maps old `?view=` shortcuts to hash routes, imports the PM app CSS so it only loads with this chunk).
- **Shared views**: `scripts/pm/app/` — `Home.tsx`, `Explore.tsx`, `explore-state.ts`, `Board.tsx`, `Dashboard.tsx` + `AnalyticsOverview.tsx` (`#/analytics`, `#/dashboard` alias; same metrics as the laptop from the relay corpus and run rows), `CommandCenter.tsx`, `transport.ts` (interface, capabilities, `PendingCommand`), `DeliveryV2.tsx` (plan/questions/controls, receipts, Apply panel), `DeliveryQuestion.tsx` + `deliveryQuestionModel.ts` (explicit supplied answer options), `App.tsx` (shared navigation and connection strip on the relay).
- **Relay transport (phone)**: `src/features/pm-live/relay/transport.ts`, `commands.ts` (durable intents + receipt recovery), `cache.ts` (owner/installation/schema-bound IndexedDB copy).
- **Relay contract (both ends)**: `scripts/pm/relay-shared.mjs`; laptop cores `scripts/pm/relay.mjs`; wiring `scripts/pm/bridge.mjs`.
- **Layout / tokens**: `src/app/pm/live/layout.tsx`, `pm-live.css` (legacy view tokens, `[data-pm-live]`-scoped).
- **Legacy view (rollback)**: `src/components/pm-live/`, `src/features/pm-live/` (now owner-bound cache, full-read replace, command id before send).
- **PWA manifest**: `public/manifests/pm-live.webmanifest` — shortcuts `/pm/live#/explore?view=board` and `/pm/live#/delivery`.
- **Push endpoint**: `src/app/api/pm/notify/route.ts` (unchanged; V2 attention pushes use tag `pm-<attention key>` and open `/pm/live#/delivery/run/<id>`).
- **DB migration**: `migrations/2026-09-12_pm-v2-relay.sql` (owner-run; mirrored into `migrations/schema.sql`).
- **Tests**: `tests/pm-live-relay.test.ts`, `tests/pm-relay.test.ts`, `tests/delivery-v2/apply.test.ts`, plus the earlier `tests/pm-bridge.test.ts`, `pm-live-query.test.ts`, `pm-live-derive.test.ts`.

## Hooks

- _(none of the repo's Claude Code hooks touch this route specifically.)_

## API routes

- None called by the page. The phone reads `pm_live` and inserts `pm_commands` directly (RLS); the bridge calls `POST /api/pm/notify` and, in-process on the laptop, the local `/api/delivery/v2/*` routes with its paired bridge credential.

## DB tables

- `pm_live` — bridge-published rows. Relay v2 rows: `cc:<installation>:heartbeat | manifest | doc:<relPath> | capabilities | v1runs | v2runs | v2run:<run_id> | attention`. Legacy rows (`tasks`, `rollups`, `history`, `fleet`, `bridge`, `session:<id>`) are still published for `?ui=legacy`. After the migration: phone SELECT only.
- `pm_commands` — phone command queue. V2 types `v2-deliver | v2-decision | v2-answer | v2-message | v2-control | v2-apply` with payload `{schema, installation_id, body}`; status `pending → claimed → done | failed | unknown`. The row id is the phone-generated command id and the V2 `command_id`. After the migration: phone INSERT (pending, receipt-free) and SELECT only.

## What the phone shows

**Delivery recovery (2026-10-18, DLV-137/138):** the bridge carries selection-bound readiness for the same work/executor/model/effort/lane. Missing or stale observations block Start; passive rendering makes no provider call. Launch identity is persisted before transmission, and Resume request / Open delivery reconciles the existing command after reconnect or reload. Deterministic relay coverage passes. The owner confirmed physical-phone reconnection with ElioLaptop online and KIT-11 Applied after the 08:01 UTC October 18 reload. The later 08:26 UTC reload consolidated two authenticated idle instances into one; the owner confirmed phone reconnection and the same Applied KIT-11 run. The corrected 0.156.1 image and fourth preparation now pass cold/warm verification and fresh worker/checker qualification, and exact gpt-6-luna/low is advertised with included subscription usage. R44-only policy revision 8 was activated and one bridge reloaded at 10:37 UTC with pairing/journals/source preserved. Actual phone confirmation after this reload and exact R44 readiness/plan approval and real Dot launch reconciliation remain unverified.

Home opens Now / Up next / Waiting / Someday in Work and exposes every module card without horizontal shelf navigation. Analytics uses campaign-filtered records; its fourteen-day view counts dated shipped receipts and opens the selected day's entries. To do / Done and layout changes preserve the search term; visible work IDs retain their source spelling. When a Delivery question already includes explicit choices, tapping a card fills the editable answer and a separately tapped Send uses the original command. Only a supplied recommendation is labeled and placed first. Freeform questions stay freeform; the UI does not create substantive answers or change worker instructions to guarantee choices.

The shared V2 run uses Plan / Verification / Activity / Changes (`?tab=` in the hash), with Changes and Apply last. Plan artifacts stack below the visible plan sections on phone. Verification history, application history, usage comparison and run facts do not require disclosures. Rollback opens a Cancel-focused dialog and returns focus on dismissal. The relay carries the same optional `candidate.changed[].review` projection; a saved older payload shows an unavailable diff. No relay schema/migration changed. Physical phone and transport acceptance remain in `docs/Delivery-UAT.md`.

| Element | Source |
|---|---|
| Laptop · Ns / Offline | bridge heartbeat row, stale after 30 s |
| Ack · time · state | the last command receipt this device observed |
| Workers · Ready / Not qualified / Not configured / Unavailable / Unknown | availability the bridge last reported — `Unknown` whenever the heartbeat is stale |
| Not acknowledged / Acknowledged / Outcome unknown + Check | a command without a final receipt; Check re-reads the same id, never sends a second command |
| Apply panel | run projection: Apply (exact candidate + result version), Resume / Roll back / Recheck on an application |

Checklist writes (complete, move, ship, discard), V1 launch and V1 session detail stay at the desk; Inbox capture is relayed.

## How to get here

- `/pm/live` on the deployed app, signed in (middleware gate). Install from the phone browser; separate identity from `/pm`.
- Open `pnpm pm` on the laptop to manage work while phone sync is suspended.

## Related vault doc

- `ERA Notes/10 - Project Management/Plans/Command Center.md` (Phase 4)
- `ERA Notes/06 - Setup & Onboarding/PM Relay Setup.md`
- PM Tooling R63, R69; Delivery DLV-104, DLV-105

## Notes

- **Outbound-only.** The bridge never listens; `pm-server` stays on `127.0.0.1`.
- **Exactly once.** The bridge journals claim → started → effected → reported in `.delivery/pm-relay/commands.ndjson`; after a crash it reports a recorded outcome or looks the command up in the supervisor store by id; if neither establishes the effect it reports `unknown`. A reset or re-sent row with an effected journal entry is reported, not run.
- **Owner- and installation-bound.** V2 commands name their installation; another laptop's stay pending. The phone cache is keyed by owner, installation and relay schema and purged on account switch.
- **No secrets in payloads.** Every published row and receipt passes a secret guard (service-role key, CRON secret, provider keys, bridge token, service-role JWTs, private keys); a document containing one is withheld and listed in the manifest.


**Live readiness timing correction (2026-10-18, 10:49 UTC reload):** The qualified 0.156.1 environment and R44-only policy remain unchanged. Current-walk hash reuse and independent observation ages prevent redundant blocking reads without extending freshness. Desktop and service CLI demonstrated Ready for the exact same R44 selection; the selected executor badge uses that same projection. One bridge (PID 27284) reloaded with pairing/journals preserved. Physical-phone confirmation after this reload and the real Dot/mobile-plan pilot remain pending. Final verification: 316 affected recovery tests plus 9 existing UI/recovery tests, zero skipped; typecheck/scoped lint pass.

**Responsive readiness closure (2026-10-18):** Passive compiler inspection now uses a bounded worker thread so the unchanged health deadline remains responsive. Final 327 recovery/UI tests pass, zero skipped; typecheck/scoped lint pass. Exact R44 CLI Ready and 12 concurrent health probes passed after the single idle reload at 2026-10-18T11:02:37.2361757Z. Policy 8, pairing and history preserved. Actual-phone confirmation and the Dot/mobile-approved candidate remain pending.

</details>
