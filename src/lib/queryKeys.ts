// src/lib/queryKeys.ts
export const qk = {
  transactionHistory: () => ["transactions"] as const,
  todayTransactions: () => ["transactions-today"] as const,
  pendingSplits: () => ["pending-splits"] as const,
  notifications: () => ["notifications"] as const,
  // Per-user: keep userId in the key
  accounts: (userId?: string) => ["accounts", { userId }] as const,

  // Only current user's accounts (for transaction forms)
  myAccounts: () => ["my-accounts"] as const,

  // Per-account categories (so each account caches separately)
  categories: (accountId?: string) => ["categories", { accountId }] as const,

  // Optional: explicit subcategory list under a parent (if you ever use it)
  subcategories: (parentId: string) =>
    ["categories", { parentId }, "subcategories"] as const,

  // User-scoped preferences
  sectionOrder: (userId?: string) => ["section-order", { userId }] as const,

  // User-scoped templates
  templates: (userId?: string) => ["templates", { userId }] as const,

  // Draft transactions
  drafts: () => ["drafts"] as const,
  futurePayments: () => ["future-payments"] as const,
  pendingPurchaseReview: (viewer: string, id: string) => ["pending-purchase-review", viewer, id] as const,

  // Trip spend totals (== prefix of tripKeys.spend in src/features/trips)
  tripSpend: () => ["trips", "spend"] as const,

  // Hub chat
  hubThreads: () => ["hub", "threads"] as const,
  walletSource: (viewer?: string, transaction?: string | null) =>
    ["wallet-source", viewer, transaction] as const,
  hubMessages: (threadId: string) => ["hub", "messages", threadId] as const,
  shoppingGroups: (threadId: string) => ["shopping-groups", threadId] as const,

  // Schedule items root (== itemsKeys.all in src/features/items) — for
  // cross-module invalidation, e.g. Healthcare medication reminders.
  scheduleItems: () => ["items"] as const,
  // Flexible routine slots root (== flexibleRoutinesKeys.all) — Fitness slots.
  flexibleRoutines: () => ["flexible-routines"] as const,

  // NFC tags
  nfcTags: () => ["nfc-tags"] as const,
  nfcTag: (slug: string) => ["nfc-tags", { slug }] as const,
  nfcHistory: (slug: string) => ["nfc-history", { slug }] as const,
  nfcTagItems: (slug: string) => ["nfc-tag-items", { slug }] as const,
  nfcTagItemsAll: () => ["nfc-tag-items"] as const,
  nfcChecklist: (slug: string) => ["nfc-checklist", { slug }] as const,

  // Analytics (Review v2, dashboard charts, balance summaries)
  analytics: () => ["analytics"] as const,

  // Merchant → category mappings (learned by Statement Import, reused by manual entry).
  // No arg = the prefix (use for invalidation — matches both variants);
  // household distinguishes own-only vs own+partner caches.
  merchantMappings: (household?: boolean) =>
    household === undefined
      ? (["merchant-mappings"] as const)
      : (["merchant-mappings", { household }] as const),
};
