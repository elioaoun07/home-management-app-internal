import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { queryKeys } from "@/lib/queryConfig";
import { qk } from "@/lib/queryKeys";
import AccountBalance, { WalletGapForm } from "./AccountBalance";
import { countAge, daysSinceMatch } from "./walletStatus";

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ id: "owner" }) }));
vi.mock("@/hooks/useThemeClasses", () => ({ useThemeClasses: () => ({}) }));
vi.mock("@/contexts/SyncContext", () => ({ useSyncSafe: () => ({ isOnline: true }) }));
const location = vi.hoisted(() => ({ panel: "", tab: "" }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(location),
  usePathname: () => "/expense",
  useRouter: () => ({ replace: vi.fn() }),
}));
// Render the open portal inline so the cash and review controls can be checked on the server.
vi.mock("@/components/shared/Sheet", async (original) => ({
  ...await original<typeof import("@/components/shared/Sheet")>(),
  Sheet: ({ open, children }: { open: boolean; children: ReactNode }) => open ? children : null,
  SheetContent: ({ children }: { children: ReactNode }) => createElement("div", { role: "dialog" }, children),
  SheetHeader: ({ children }: { children: ReactNode }) => createElement("header", {}, children),
  SheetTitle: ({ children }: { children: ReactNode }) => createElement("h2", {}, children),
}));

function card(snapshot: object | undefined, view: "summary" | "gap" | "drafts" = "gap") {
  location.tab = view === "drafts" ? "drafts" : "";
  const client = new QueryClient();
  client.setQueryData(qk.accounts(), [{ id: "cash", name: "My Wallet", currency: "USD" }]);
  client.setQueryData([...queryKeys.accountBalance("cash"), "wallet-observations", "owner"], snapshot);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client },
    view !== "summary" ? createElement(WalletGapForm, { accountId: "cash" }) :
      createElement(AccountBalance, { accountId: "cash", accountName: "My Wallet", currency: "USD", onChangeAccount: () => {} }),
  ));
}

describe("Wallet availability", () => {
  it("waits for hydration before displaying a balance saved on this phone", () => {
    const getItem = vi.fn(() => JSON.stringify({ expected_cash: 150, initialized: true }));
    vi.stubGlobal("localStorage", { getItem });
    try {
      const html = card(undefined, "gap");
      expect(html).not.toContain("$150.00");
      expect(html).toContain("Loading Wallet");
      expect(getItem).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([0, 150])("shows verified $%s with read-only cash count controls during an upgrade", (amount) => {
    const html = card({
      posted_balance: amount, expected_cash: amount, initialized: true, wallet_revision: null,
      last_count: null, active_observation: null, cash_counts_available: false, savedAt: Date.now(),
    });
    expect(html).toContain(`$${amount.toFixed(2)}`);
    expect(html).toContain("Cash counts need an update");
    expect(html).toContain(">Retry</button>");
    const countButton = html.match(/<button\b[\s\S]*?<\/button>/g)?.find((button) => button.endsWith(">Count</button>"));
    expect(countButton).toContain('disabled=""');
    expect(html).not.toContain("No cash count yet");
  });

  it("offers sign-in when authentication has expired", () => {
    const html = card({ denied: "signed-out" }, "summary");
    expect(html).toContain('href="/login?redirect=%2Fexpense"');
    expect(html).not.toContain(">Count</button>");
  });

  it("offers a new read without cash controls on a denied account", () => {
    const html = card({ denied: "account" }, "summary");
    expect(html).toContain("Account unavailable");
    expect(html).toContain(">Retry</button>");
    expect(html).not.toContain(">Count</button>");
  });
});

describe("Wallet home controls", () => {
  const snapshot = {
    posted_balance: 110, expected_cash: 110, initialized: true, wallet_revision: "r1",
    last_count: { id: "count", counted: 100, at: "2026-12-10T12:00:00Z" }, savedAt: Date.now(),
  };

  it("opens history from the review balance and keeps count controls separate", () => {
    const html = card({ ...snapshot, active_observation: null });
    const buttons = html.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
    expect(html).toContain("$110.00");
    expect(html).toContain("Counted $100");
    const history = buttons.filter(button => button.includes('data-wallet-action="history"'));
    expect(history).toHaveLength(1);
    expect(history[0]).toContain(">$110.00</button>");
    expect(buttons.filter(button => button.includes('aria-label="Move money"'))).toHaveLength(0);
    expect(buttons.some(button => button.endsWith(">Count</button>"))).toBe(true);
    expect(buttons.filter(button => button.includes('aria-label="Matches"'))).toHaveLength(1);
    expect(buttons.filter(button => button.includes('aria-label="Last count receipt"'))).toHaveLength(1);
    expect(html).toContain('role="group" aria-label="Cash count"');
    expect(html).not.toContain("Money actions");
    const review = html.slice(html.indexOf("<details"));
    expect(review).not.toContain('data-wallet-action="drafts"');
    for (const label of ["Scheduled payments", "Debts", "Pending sync"])
      expect(review).toContain(`>${label}</span>`);
  });

  it.each([[-10, "$10 short"], [0, "$0"]])("keeps the gap of %s and its Matches control in Wallet review", (remaining, gap) => {
    const html = card({
      ...snapshot, active_observation: { ...snapshot.last_count, original_gap: -50, remaining },
    }, "gap");
    expect(html).toContain("$50 short");
    expect(html).toContain(gap);
    expect(html).toContain('aria-label="Matches"');
  });

  it("opens an active gap from the card with a single details action", () => {
    const html = card({
      ...snapshot, active_observation: { ...snapshot.last_count, original_gap: -50, remaining: -10 },
    }, "summary");
    const buttons = html.match(/<button\b[\s\S]*?<\/button>/g) ?? [];
    expect(buttons).toHaveLength(3);
    expect(buttons[0]).toContain('aria-label="Change account, My Wallet"');
    expect(buttons[1]).toContain('aria-label="Move money"');
    expect(buttons[2]).toContain('data-wallet-action="history"');
    expect(buttons[2]).toContain(">$110.00</button>");
    expect(html).toMatch(/>\$110\.00<\/button><span title="Last matched"/);
    expect(html).toContain('href="/expense/wallet/cash"');
    expect(html).not.toContain("Review gap");
    expect(html).toContain("$110.00");
    expect(html).not.toContain("Counted $100");
    expect(html).not.toContain("$50 short");
    expect(html).toContain("$10 short");
    expect(html).not.toContain('aria-label="Review"');
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('role="tablist"');
  });

  it.each([["gap", "Balance"], ["drafts", "Drafts"]] as const)(
    "shows %s as a top-level tab on the review page", (view, selected) => {
      const html = card({ ...snapshot, active_observation: null }, view);
      const tabs = (html.match(/<button\b[^>]*role="tab"[^>]*>[^<]*<\/button>/g) ?? []);
      expect(tabs).toHaveLength(2);
      expect(tabs.find(tab => tab.includes('aria-selected="true"'))).toContain(`>${selected}</button>`);
      expect(html).not.toContain('role="dialog"');
      if (view === "drafts") {
        expect(html).not.toContain('data-wallet-action="count"');
        expect(html).not.toContain("Wallet tools");
      }
    },
  );

  it.each([[-5, "$5 short", "wallet-gap-short"], [5, "$5 above", "wallet-gap-above"]])(
    "gives the %s difference its own text color on the card and in review",
    (remaining, label, tone) => {
      const data = { ...snapshot, active_observation: { ...snapshot.last_count, original_gap: remaining, remaining } };
      for (const view of ["summary", "gap"] as const) {
        const html = card(data, view);
        expect(html).toContain(`${tone}">${label}<`);
      }
    },
  );

  it("keeps a resolved gap open until Matches and distinguishes never matched from an unknown date", () => {
    const reconciled = card({
      ...snapshot, active_observation: { ...snapshot.last_count, original_gap: -50, remaining: 0 },
    }, "summary");
    expect(reconciled).toContain("Ready to match");
    expect(reconciled).not.toMatch(/wallet-gap-(short|above)/);
    const never = card({ ...snapshot, last_matched_at: null, active_observation: null }, "summary");
    expect(never).toContain("Never matched");
    expect(never).toContain('href="/expense/wallet/cash"');
    expect(card({ ...snapshot, active_observation: null }, "summary")).not.toContain("Never matched");
  });

  it("shows the starting and remaining differences together with the statement on the full page", () => {
    const html = card({
      ...snapshot, active_observation: { ...snapshot.last_count, original_gap: -50, remaining: -10 },
    }, "gap");
    expect(html).toContain("Starting gap");
    expect(html).toContain("$50 short");
    expect(html).toContain("Remaining gap");
    expect(html).toContain("$10 short");
    expect(html).toContain('aria-label="Since count"');
    expect(html).toContain('aria-label="Matches"');
    expect(html).not.toContain('role="dialog"');
  });

  it("preserves the authorized balance and recovery action in a read-only Expense summary", () => {
    const html = card({
      ...snapshot, active_observation: null, wallet_revision: null, cash_counts_available: false,
    }, "summary");
    expect(html).toContain("$110.00");
    expect(html).toContain("Cash counts need an update");
    expect(html).toContain(">Retry</button>");
    expect(html).not.toContain('aria-label="Last count receipt"');
  });
});

describe("Wallet age", () => {
  const justAfterMidnight = new Date(2026, 11, 11, 0, 5);
  const tenMinutesEarlier = new Date(2026, 11, 10, 23, 55).toISOString();
  it("marks a match from yesterday as old even when it happened ten minutes ago", () => {
    expect(daysSinceMatch(tenMinutesEarlier, justAfterMidnight)).toBe(1);
    expect(countAge(tenMinutesEarlier, justAfterMidnight)).toBe("10m");
    expect(daysSinceMatch(justAfterMidnight.toISOString(), justAfterMidnight)).toBe(0);
    expect(daysSinceMatch("invalid", justAfterMidnight)).toBeNull();
    expect(daysSinceMatch(undefined, justAfterMidnight)).toBeNull();
  });
  it("uses short count ages and keeps a missing timestamp unknown", () => {
    expect(countAge(justAfterMidnight.toISOString(), justAfterMidnight)).toBe("now");
    expect(countAge(new Date(2026, 11, 10, 22, 5).toISOString(), justAfterMidnight)).toBe("2h");
    expect(countAge(new Date(2026, 11, 8).toISOString(), justAfterMidnight)).toBe("3d");
    expect(countAge(undefined, justAfterMidnight)).toBeNull();
  });
});
