---
created: 2026-03-23
type: ui
module: cross-cutting
module-type: n/a
status: active
tags:
  - type/ui
  - scope/routes
---

# App Routes & Icons Reference

> **Purpose**: Central documentation of all app routes and their associated icons. All new routes/icons should be added here.

---

## 📱 Mobile Navigation (Main App)

| Route        | Tab ID      | Icon                        | Source                |
| ------------ | ----------- | --------------------------- | --------------------- |
| `/expense`   | `expense`   | `ExpenseIcon` (Dollar Sign) | `SemiDonutFAB` custom |
| `/dashboard` | `dashboard` | `BarChart3Icon`             | `FuturisticIcons.tsx` |
| `/reminder`  | `reminder`  | `ReminderIcon` (Bell)       | `SemiDonutFAB` custom |
| `/recurring` | `recurring` | `CalendarClockIcon`         | `FuturisticIcons.tsx` |

---

## 🎯 Standalone App Routes

| Route        | Name               | Icon                       | Color Gradient                    |
| ------------ | ------------------ | -------------------------- | --------------------------------- |
| `/era`       | ERA (Assistant)    | `ERAMark` (active face)    | Theme-based (per face)            |
| `/catalogue` | Catalogue          | `BookOpen` (lucide)        | `from-emerald-400 to-emerald-600` |
| `/recipe`    | Recipes            | `UtensilsCrossed` (lucide) | `from-orange-400 to-orange-600`   |
| `/chat`      | Hub Chat           | `HubIcon` / `MessageIcon`  | `from-cyan-400 to-cyan-600`       |
| `/alerts`    | Notifications      | `AlertBellIcon`            | Theme-based                       |
| `/reminders` | Reminders          | `CalendarClockIcon`        | `from-amber-400 to-amber-600`     |
| `/recurring` | Recurring Payments | `CalendarClockIcon`        | Theme-based                       |
| `/trips`     | Trips              | `Plane` (lucide)           | `from-cyan-400 to-sky-500`        |
| `/chores`    | Chores             | Broom install icon (`public/chores-icon.svg`, id `/chores-app`) | `from-green-400 to-emerald-400` |
| `/activity-log` | Activity Log    | Custom timeline install icon / `Activity` (lucide) | Theme-based UI; cyan install icon |
| `/today`     | Plan My Day        | `CalendarOff` (lucide)     | `from-pink-400 to-amber-400`      |
| `/healthcare` | Health            | `HeartPulse` (lucide)      | `from-rose-400 to-pink-500`       |
| `/fitness`   | Fitness            | `CoreIcon` (`src/components/fitness/FitnessIcons.tsx`) | `from-cyan-400 to-violet-400` |
| `/statement-import` | Statement Import | `Upload` / `FileText` (lucide) | `from-sky-400 to-indigo-500` |

---

## 🖥️ Web View Navigation

### Top-Level View Modes

| View Mode | Icon              | Icon Source  |
| --------- | ----------------- | ------------ |
| Events    | `CalendarDays`    | lucide-react |
| Budget    | `Wallet`          | lucide-react |
| Catalogue | `BookOpen`        | lucide-react |
| Recipes   | `UtensilsCrossed` | lucide-react |

### Budget Sub-tabs

| Tab       | Icon        | Icon Source  |
| --------- | ----------- | ------------ |
| Dashboard | `BarChart3` | lucide-react |
| Budget    | `Wallet`    | lucide-react |
| Goals     | `Rocket`    | lucide-react |

### Recipes Sub-tabs

| Tab          | Icon           | Icon Source  |
| ------------ | -------------- | ------------ |
| Recipes      | `BookOpen`     | lucide-react |
| Meal Planner | `CalendarDays` | lucide-react |

---

## 🔐 Authentication Routes (No Icons in Nav)

| Route             | Purpose               |
| ----------------- | --------------------- |
| `/login`          | User login            |
| `/signup`         | New user registration |
| `/reset-password` | Password reset        |
| `/welcome`        | Onboarding flow       |

---

## 🔧 Utility Routes

| Route            | Purpose                     | Icon (if any)      |
| ---------------- | --------------------------- | ------------------ | --- | ------------ | ----------------------------------- | ---------------------------- |
| `/settings`      | User settings               | `SettingsIcon`     |
| `/quick-expense` | Quick add expense           | N/A                |
| `/expense/wallet/[accountId]`, `/quick-expense/wallet/[accountId]` | Count cash, inspect the gap and open receipts | Wallet card → status chevron |
| `/error-logs`    | Debug error logs            | N/A                |
| `/atlas`         | Page & Feature Atlas viewer | `Network` (lucide) |
| `/qr/expense`    | QR code expense entry       | N/A                |
| `/g/[tag]`       | Guest portal (public)       | N/A                |     | `/nfc/[tag]` | NFC tag interaction (authenticated) | `DoorOpen` / `Home` (lucide) |

---

## Activity Log installation

`/manifests/activity-log.webmanifest` has start URL `/activity-log` and ID `/activity-log-app`; SVG source `public/activity-log-icon.svg` supplies 180/192/512 PNG and maskable variants. Open from the user menu or ERA Artifacts. The page supplies its own header and hides the global header, mobile nav and floating assistant. PM: HUB-72.

ERA execution journal APIs (HUB-104): `GET/POST /api/era/runs` and `PATCH /api/era/runs/[id]`. These authenticated owner-only endpoints support recovery inside `/era`; no new page, navigation item or icon. Recovery is enabled by `NEXT_PUBLIC_ERA_DURABLE_EXECUTION=true` after the owner applies the journal migration.

ERA typing memory API (HUB-113): `GET /api/era/capture-memory`, authenticated and read-only, feeds the composer's completions; no new page, navigation item or icon.

## PM Command Center (shared local and phone navigation)

In Game mode, Search (magnifier) offers **Library** (open book). `#/library/room` opens the observatory. Campaign and item IDs identify individual shelves and readers in the URL. The header book opens project documents at `#/library`.

Local delivery (DLV-150–153): existing Deliver and run hash routes mount `LocalDelivery.tsx` on loopback; Confined retains the previous lane. Local server endpoints `/api/delivery/v2/local`, `/local/readiness` and `/local/run` require a browser owner session and an observed loopback socket. Ship merges/pushes after current-head UAT and any required review; Undo reverts the merge. No new Next.js page, icon or install identity.

Local Delivery opens with **Review & sign off** (R81): search a work ID or title, choose To test / Not ready / Feedback / History / All, then Start test / Continue / View steps. The existing `#/delivery/test/<handover id>` route retains review search and filters on Back. Apply/conflict decisions live under **Delivery actions**. Phone UAT relay remains R79.

**More navigation (R97, 2026-11-14):** the header's Lucide `Menu` icon opens the shared portaled sheet on desktop and phone. Plan (`#/sprints`), Conflicts (`#/setup?tab=conflicts`), Library (`#/library`), Activity, Decisions, Inbox and Documents use their existing sources. Library also has a one-click `BookOpen` header button. Local reference/rollback entry points are retired; static export and the separate phone V1 reader remain.

`pnpm pm` and `/pm/live` mount the same React navigation from `scripts/pm/app/App.tsx`. These are hash destinations within the existing shell, not new Next.js pages. The wordmark uses `ERAMark module="memory"` from `src/components/shared/ERAMark.tsx`.

| Hash route | Destination | Icon (lucide-react) |
| --- | --- | --- |
| `#/bridge` | Bridge — owner actions, running, next up | `Home` |
| `#/explore?lane=now` | Work - backlog, acceptance and Deliver | Header Search / More; Plan active |
| `#/sessions` | Sessions — Running, Needs you, To test, Waiting, Finished and Unconfirmed | `Compass` |
| `#/sessions?view=history` | Secondary agent evidence and comparison | Sessions active |
| `#/uat-item/<campaign>/<id>` | Per-item Action / Expect wizard; local authored-step import or existing relay handover | Sessions active |
| `#/setup` | Setup overview and 29-hard-rule coverage summary | `Shield` |
| `#/setup?tab=rulebook` | Rule coverage, filters and rule evidence | Setup active |
| `#/setup?tab=conflicts` | Errors, warnings, repair guidance and Setup notes | Setup active |
| `#/setup?tab=configuration` | Agent/category browser, module rules and connection map | Setup active |
| `#/skill-tools` | Optional Prompt tools, linked from Setup | Setup active; no primary icon |
| `#/score` | Session/tier evidence; Backlog tab retains Analytics | `ChartNoAxesCombined` |
| `#/score?view=arena` | KIT-11 frozen case and Claude/Codex scorecard comparison; native launch blocked (R99 partial) | existing Score icon |
| `#/library` | Work, documents, inbox, decisions and history | `BookOpen` |
| `#/sprints` | Primary Plan - Sprints and Realign | `CalendarDays` |

`#/` and `#/home` redirect to Bridge. Base `#/delivery` and legacy `#/sessions?view=delivery` open the Sessions workspace; run/UAT deep links remain intact. `#/analytics` and `#/dashboard` redirect to Score's Backlog view, preserving filters. Bare `#/launch` redirects to Work's Now list (or preserves supplied filters); item-selected `#/launch?file=…&cb=…` and `#/deliver/…` retain their execution flow with Plan active. Work also stays reachable from Library; Now / Next / Later are the lane labels and Blocked is a filter. Bridge's Open plan opens Sprints. Search work and More > Work open the backlog. See [PM Live](<Page & Feature Atlas/pm-live.md>), R109 and R111.

R112 preserves `#/setup?tab=map&rule=<id>` as a rule-detail link. Coverage links accept hard-rule and module-rule IDs. Configuration accepts `agent` and `entity` query values, with selection independent of list filtering. Its overview counts active hard rules, while module rules remain accessible in Configuration.

---

## 🎨 Available Futuristic Icons

All icons are in `src/components/icons/FuturisticIcons.tsx`:

### Navigation & Actions

- `BarChart3Icon` - Dashboard/analytics
- `HubIcon` - Hub/chat area
- `FocusIcon` - Focus mode
- `SettingsIcon` - Settings
- `PlusIcon` / `PlusCircleIcon` - Add actions
- `MicIcon` - Voice input
- `ScanIcon` - QR scanning
- `SendIcon` - Send message
- `AlertBellIcon` - Notifications

### Finance & Categories

- `DollarSignIcon` - Currency/expense
- `IncomeIcon` - Income
- `TrendingUpIcon` - Trends
- `WalletIcon` (use lucide) - Budget
- `BillIcon` - Bills
- `BankFeesIcon` - Bank fees
- `InsuranceIcon` - Insurance

### Time & Calendar

- `CalendarIcon` - Date picker
- `CalendarClockIcon` - Recurring/scheduled
- `ClockIcon` - Time
- `DatesIcon` - Date ranges

### Categories (Expense)

- `FoodIcon` - Food
- `TransportIcon` - Transport
- `ShoppingBagIcon` - Shopping
- `HealthIcon` - Health
- `EntertainmentIcon` - Entertainment
- `HomeIcon` - Home
- `EducationIcon` - Education
- `GiftIcon` - Gifts
- `CoffeeIcon` - Coffee/drinks
- `TravelIcon` - Travel
- `GroceriesIcon` - Groceries
- `RestaurantIcon` - Restaurants
- `FuelIcon` - Fuel
- `TaxiIcon` - Taxi
- `ParkingIcon` - Parking
- `ClothesIcon` - Clothes
- `ElectronicsIcon` - Electronics
- `PharmacyIcon` - Pharmacy
- `DoctorIcon` - Medical
- `FitnessIcon` - Fitness
- `MoviesIcon` - Movies
- `GamesIcon` - Games
- `MusicIcon` - Music
- `FlightsIcon` - Flights
- `HotelsIcon` - Hotels
- `RentIcon` - Rent
- `MaintenanceIcon` - Maintenance
- `BooksIcon` - Books
- `DonationsIcon` - Donations
- `InternetIcon` - Internet
- `ElectricityIcon` - Electricity
- `WaterIcon` - Water
- `PhoneIcon` - Phone
- `PublicTransitIcon` - Public transit
- `TuitionIcon` - Tuition
- `StreamingIcon` - Streaming
- `SubscriptionIcon` - Subscriptions
- `HouseholdIcon` - Household
- `UtilitiesIcon` - Utilities
- `GeneratorIcon` - Generator
- `DeliveryIcon` - Delivery
- `OutingIcon` - Outing
- `AppliancesIcon` - Appliances

### UI Elements

- `ChevronLeftIcon` / `ChevronRightIcon` / `ChevronDownIcon` / `ChevronUpIcon`
- `ArrowLeftIcon` / `ArrowRightIcon` / `ArrowUpRightIcon` / `ArrowDownRightIcon`
- `XIcon` - Close
- `CheckIcon` - Confirm
- `Edit2Icon` / `PencilIcon` - Edit
- `Trash2Icon` - Delete
- `SaveIcon` - Save
- `RefreshIcon` - Refresh
- `RotateCcwIcon` - Undo
- `FilterIcon` - Filter
- `ListIcon` - List view
- `GripVerticalIcon` - Drag handle
- `EyeIcon` / `EyeOffIcon` - Visibility toggle
- `SparklesIcon` - AI/special
- `ZapIcon` - Quick action
- `StarIcon` - Favorite
- `TrophyIcon` - Achievement
- `ShieldIcon` - Security
- `LockIcon` - Locked
- `KeyRoundIcon` - Key
- `AIIcon` - AI assistant

### User & Communication

- `UserIcon` - User/profile
- `MailIcon` - Email
- `LogOutIcon` - Logout
- `MessageIcon` - Messages
- `FeedIcon` - Activity feed

### Devices

- `SmartphoneIcon` - Phone
- `MonitorIcon` - Monitor
- `WatchIcon` - Watch
- `CloudIcon` - Cloud

### Miscellaneous

- `SquareIcon` / `CircleIcon` - Shapes
- `PanelLeftIcon` - Sidebar
- `CodeIcon` - Development
- `LensesIcon` - Contact lenses
- `MidisIcon` - Midis (custom)
- `PoGIcon` - Pokemon Go (custom)

---

## ✅ Adding New Routes Checklist

When adding a new route with an icon:

1. [ ] Add route to this document
2. [ ] Create/use appropriate icon from `FuturisticIcons.tsx` or `lucide-react`
3. [ ] If standalone app, add to `STANDALONE_APPS` in `ConditionalHeader.tsx`
4. [ ] If main nav item, update `MobileNav.tsx`
5. [ ] Update PWA manifest shortcuts if needed (`public/manifest.json`)
6. [ ] Add to `standaloneRoutes` array in `MobileNav.tsx` if applicable

---

_Last Updated: June 16, 2026_
