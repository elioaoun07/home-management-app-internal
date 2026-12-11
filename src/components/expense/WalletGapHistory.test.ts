import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { walletEventKeys, type WalletEvent } from "@/features/balance/walletEvents";
import { WalletGapHistory } from "./BalanceHistoryDrawer";

const session = vi.hoisted(() => ({ user: { id: "owner" } as { id: string } | null }));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => session.user }));
vi.mock("@/hooks/useHouseholdMembers", () => ({ useHouseholdMembers: () => ({}) }));
vi.mock("@/hooks/useThemeClasses", () => ({ useThemeClasses: () => ({}) }));

const since = "2026-12-02T10:00:00Z";
const purchase: WalletEvent = {
  key: "statement:purchase", kind: "expense", date: "2026-12-01", at: "2026-12-03T12:00:00Z",
  title: "Taxi", statementLabel: "Expense posted", subtitle: null, amount: -40, currency: "USD",
};

function seed(client: QueryClient, viewer: string, lastCountAt: string | null, event: WalletEvent) {
  client.setQueryData([...walletEventKeys.list("cash", "all", null, null), viewer, lastCountAt], {
    pages: [{ events: [event], next_end: "20" }], pageParams: ["2026-12-03"],
  });
}

function render(client: QueryClient) {
  return renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(WalletGapHistory, { accountId: "cash", lastCountAt: since }),
  ));
}

describe("inline gap history", () => {
  it("renders the viewer's paged statement from the root count date with the original receipt date", () => {
    const client = new QueryClient();
    seed(client, "owner", since, purchase);
    seed(client, "partner", since, { ...purchase, title: "Another viewer's purchase" });
    seed(client, "owner", null, { ...purchase, title: "Earlier history purchase" });
    const html = render(client);
    expect(html).toContain('<section aria-label="Since count"');
    expect(html).toContain("Taxi");
    expect(html).toContain("−$40.00");
    expect(html).toContain("Dated 1 Dec");
    expect(html).toContain(">Older</button>");
    expect(html).not.toContain("Another viewer");
    expect(html).not.toContain("Earlier history");
    expect(html).not.toContain("History filter");
    expect(html).not.toContain('role="dialog"');
  });

  it("hides a cached statement after sign-out", () => {
    const client = new QueryClient();
    seed(client, "owner", since, purchase);
    session.user = null;
    try {
      expect(render(client)).toBe("");
    } finally {
      session.user = { id: "owner" };
    }
  });
});
