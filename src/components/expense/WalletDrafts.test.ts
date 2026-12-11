import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { qk } from "@/lib/queryKeys";
import { WalletDrafts } from "./DraftsDrawer";

vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ id: "viewer" }) }));
vi.mock("@/hooks/useThemeClasses", () => ({ useThemeClasses: () => ({}) }));

function render(active = true) {
  const client = new QueryClient();
  const paid = { id: "paid", amount: 12, date: "2026-12-11", account_id: "cash",
    accounts: { name: "Wallet", currency: "USD", type: "expense" }, confidence_score: .92, is_debt_return: false };
  client.setQueryData([...qk.drafts(), "wallet", "viewer", "cash"], [
    { ...paid, description: "Coffee" },
    { ...paid, id: "repayment", is_debt_return: true, description: "Repayment" },
    { ...paid, id: "scheduled", scheduled_date: "2026-12-18", description: "Upcoming" },
    { ...paid, id: "other-wallet", account_id: "other", description: "Another Wallet" },
  ]);
  client.setQueryData([...qk.drafts(), "wallet", "partner", "cash"], [{ ...paid, description: "Private draft" }]);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(WalletDrafts, { accountId: "cash", active }),
  ));
}

describe("embedded Wallet drafts", () => {
  it("uses the inspected Wallet and signed-in viewer; distinguishes paid drafts from repayments", () => {
    const html = render();
    expect(html).toContain('<section aria-label="Drafts"');
    expect(html).toContain("Coffee");
    expect(html).toContain("Already in balance");
    expect(html).toContain("Repayment");
    expect(html).toContain("Needs review");
    expect(html).not.toMatch(/Upcoming|Another Wallet|Private draft|92% match|Close drafts/);
    expect(html.match(/>Review<\/button>/g)).toHaveLength(2);
    expect(html).not.toMatch(/data-wallet-draft-editor|Back to drafts|>Confirm<|type="date"/);
  });
  it("pauses the editor and its controls on an inactive tab", () => {
    const html = render(false);
    expect(html).toContain('hidden=""');
    expect(html).not.toContain("Coffee");
    expect(html).not.toContain("<button");
  });
});
