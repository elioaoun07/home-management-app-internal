---
created: 2026-04-28
type: ui
module: cross-cutting
module-type: n/a
status: active
tags:
  - type/ui
  - scope/atlas
  - scope/index
---

# Page & Feature Atlas — Master Index

> Central index of every page and feature in the app. Each row links to a detail entry in this folder.
>
> See [[README]] for workflow. View interactively at `/atlas` in the app.

---

## How to use

- **Hand-off to a designer?** Send this file. Each entry lists exact files to edit.
- **Asking AI for a precise change?** Find the row, open its MD, copy the file path.
- **Adding something new?** Copy `_Template.md` → fill it in → add a row here → run `pnpm atlas`.

---

## Auth & Onboarding

| Slug                    | Route                    | Detail                    |
| ----------------------- | ------------------------ | ------------------------- |
| `landing`               | `/`                      | [[landing]]               |
| `login`                 | `/login`                 | [[login]]                 |
| `signup`                | `/signup`                | [[signup]]                |
| `welcome`               | `/welcome`               | [[welcome]]               |
| `reset-password`        | `/reset-password`        | [[reset-password]]        |
| `reset-password-update` | `/reset-password/update` | [[reset-password-update]] |
| `auth-reset`            | `/auth/reset`            | [[auth-reset]]            |

## Main Tabs (Mobile bottom nav)

| Slug        | Route        | Detail        |
| ----------- | ------------ | ------------- |
| `dashboard` | `/dashboard` | [[dashboard]] |
| `expense`   | `/expense`   | [[expense]]   |
| `reminders` | `/reminders` | [[reminders]] |
| `recurring` | `/recurring` | [[recurring]] |

## Standalone Pages

| Slug             | Route             | Detail             |
| ---------------- | ----------------- | ------------------ |
| `era`            | `/era`            | [[era]] · native chatbot completion |
| `chores`         | `/chores`                                   | [[chores]]         |
| `today`          | `/reminders` (merged; `/today` → redirect) | [[feature-today]]  |
| `catalogue`      | `/catalogue`      | [[catalogue]]      |
| `recipe`         | `/recipe`         | [[recipe]]         |
| `meal-plan`      | `/meal-plan`      | [[Meal Planning]]  |
| `chat`           | `/chat`           | [[chat]]           |
| `alerts`         | `/alerts`         | [[alerts]]         |
| `settings`       | `/settings`       | [[settings]]       |
| `nfc`            | `/nfc`            | [[nfc]]            |
| `nfc-tag`        | `/nfc/[tag]`      | [[nfc-tag]]        |
| `g-tag`          | `/g/[tag]`        | [[g-tag]]          |
| `g-drinks-admin` | `/g/drinks-admin` | [[g-drinks-admin]] |
| `expense-drafts` | `/expense/drafts` | [[expense-drafts]] |
| `wallet-gap-review` | `/expense/wallet/[accountId]` · `/quick-expense/wallet/[accountId]` | [[wallet-gap-review]] |
| `outfits`        | `/outfits`        | [[outfits]]        |
| `trips`          | `/trips`          | [[trips]]          |
| `activity-log`   | `/activity-log`   | [[activity-log]]   |
| `fitness`        | `/fitness`        | [[fitness]]        |
| `trips-id`       | `/trips/[id]`     | [[trips-id]]       |

## Utility Routes

| Slug            | Route            | Detail            |
| --------------- | ---------------- | ----------------- |
| `quick-expense` | `/quick-expense` | [[quick-expense]] |
| `qr-expense`    | `/qr/expense`    | [[qr-expense]]    |
| `error-logs`    | `/error-logs`    | [[error-logs]]    |
| `ai-usage`      | `/ai-usage`      | [[ai-usage]]      |
| `recycle-bin`   | `/recycle-bin`   | [[recycle-bin]]   |
| `statement-import` | `/statement-import` | [[statement-import]] |
| `atlas`         | `/atlas`         | [[atlas]]         |
| `offline`       | `/offline`       | [[offline]]       |
| `pm`            | `/pm`            | [[pm]] — Calm/Game Bridge, Library, Local delivery AI and Owner rooms, Plan, Sessions, Setup storage and configuration, hosted export |
| `pm-live`       | `/pm/live`       | [[pm-live]] — open the laptop’s live Command Center over Tailscale. |

## Feature Modules (Standalone)

> Code-only modules in `src/features/*`. Not directly routable; consumed by pages.

| Slug                       | Module dir                       | Detail                       |
| -------------------------- | -------------------------------- | ---------------------------- |
| `feature-accounts`         | `src/features/accounts/`         | [[feature-accounts]]         |
| `feature-ai-usage`         | `src/features/ai-usage/`         | [[feature-ai-usage]]         |
| `feature-analytics`        | `src/features/analytics/`        | [[feature-analytics]]        |
| `feature-balance`          | `src/features/balance/`          | [[feature-balance]]          |
| `feature-budget`           | `src/features/budget/`           | [[feature-budget]]           |
| `feature-budget-ai`        | `src/components/ai/`             | [[feature-budget-ai]]        |
| `feature-catalogue`        | `src/features/catalogue/`        | [[feature-catalogue]]        |
| `feature-categories`       | `src/features/categories/`       | [[feature-categories]]       |
| `feature-debts`            | `src/features/debts/`            | [[feature-debts]]            |
| `feature-drafts`           | `src/features/drafts/`           | [[feature-drafts]]           |
| `feature-future-purchases` | `src/features/future-purchases/` | [[feature-future-purchases]] |
| `feature-hub`              | `src/features/hub/`              | [[feature-hub]]              |
| `feature-inventory`        | `src/features/inventory/`        | [[feature-inventory]]        |
| `feature-items`            | `src/features/items/`            | [[feature-items]]            |
| `feature-nfc`              | `src/features/nfc/`              | [[feature-nfc]]              |
| `feature-preferences`      | `src/features/preferences/`      | [[feature-preferences]]      |
| `feature-recipes`          | `src/features/recipes/`          | [[feature-recipes]]          |
| `feature-recurring`        | `src/features/recurring/`        | [[feature-recurring]]        |
| `feature-reminders`        | `src/features/reminders/`        | [[feature-reminders]]        |
| `feature-statement-import` | `src/features/statement-import/` | [[feature-statement-import]] |
| `feature-transactions`     | `src/features/transactions/`     | [[feature-transactions]]     |
| `feature-transfers`        | `src/features/transfers/`        | [[feature-transfers]]        |
| `feature-outfits`          | `src/features/outfits/`          | [[feature-outfits]]          |
| `feature-trips`            | `src/features/trips/`            | [[feature-trips]]            |
| `feature-activity-log`     | `src/features/activity-log/` (junction) | [[feature-activity-log]] |
| `feature-fitness`          | `src/features/fitness/`          | [[feature-fitness]]          |

---

## Maintenance

- Stub entries are seeded by `node scripts/seed-atlas.mjs` (idempotent — safe to re-run).
- After editing any MD here, run `pnpm atlas` to regenerate `public/atlas/atlas.json`.
- The in-app viewer at **`/atlas`** reads that JSON.
- Hard Rule #20 in `CLAUDE.md` requires keeping this index and the per-page files in sync with the codebase.
