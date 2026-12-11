import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement, type ReactNode } from "react";
import TransferRequestSheet from "./TransferRequestSheet";
import { TransferRequestSetupError } from "@/lib/transferRequestSetup";

const PAYER = "b2222222-2222-4222-8222-222222222222";
const ASKER = "a1111111-1111-4111-8111-111111111111";
const state = vi.hoisted(() => ({
  error: null as Error | null,
  requests: [] as unknown[],
  accounts: [] as unknown[],
}));
const { pass } = vi.hoisted(() => ({
  pass: ({ children }: { children?: unknown }) => children ?? null,
}));
vi.mock("@/components/shared/Sheet", () => ({
  Sheet: pass,
  SheetContent: pass,
  SheetTitle: ({ children }: { children: ReactNode }) =>
    createElement("h2", null, children),
  SheetDescription: ({ children }: { children: ReactNode }) =>
    createElement("p", null, children),
}));
vi.mock("@/components/ui/select", () => ({
  Select: ({ value, children }: { value: string; children: ReactNode }) =>
    createElement("div", { "data-select": value }, children),
  SelectTrigger: pass,
  SelectValue: () => null,
  SelectContent: pass,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) =>
    createElement("option", { value }, children),
}));
vi.mock("@/components/ui/label", () => ({ Label: pass }));
vi.mock("@/contexts/UserContext", () => ({ useUser: () => ({ id: PAYER }) }));
vi.mock("@/features/accounts/hooks", () => ({
  useHouseholdAccounts: () => ({ data: state.accounts }),
}));
vi.mock("@/features/transfers/requests", () => ({
  useTransferRequests: () => ({ data: state.requests, error: state.error }),
  useAnswerTransferRequest: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/hooks/useHouseholdMembers", () => ({
  useHouseholdMembers: () => ({
    data: { members: [{ id: ASKER, displayName: "Ana", isCurrentUser: false }] },
  }),
}));
vi.mock("@/hooks/useThemeClasses", () => ({
  useThemeClasses: () => ({ isPink: false, textHighlight: "hl" }),
}));

const account = (id: string, user_id: string, extra = {}) => ({
  id,
  user_id,
  name: id,
  type: "expense",
  currency: "USD",
  visible: true,
  ...extra,
});
const request = (extra = {}) => ({
  id: "r1",
  requester_user_id: ASKER,
  payer_user_id: PAYER,
  from_account_id: "payer-wallet",
  to_account_id: "asker-wallet",
  amount: 50,
  currency: "USD",
  description: "Groceries",
  status: "pending",
  transfer_id: null,
  answered_at: null,
  created_at: "2026-12-10T10:00:00Z",
  direction: "incoming",
  ...extra,
});
const render = () => renderToStaticMarkup(createElement(TransferRequestSheet));

describe("TransferRequestSheet", () => {
  it("does not offer an old cached approval after setup becomes unavailable", () => {
    state.requests = [request()];
    state.error = new TransferRequestSetupError();
    try {
      expect(render()).toBe("");
    } finally {
      state.error = null;
    }
  });

  it("shows the partner's request with the asked accounts preselected", () => {
    state.accounts = [
      account("payer-wallet", PAYER),
      account("payer-bank", PAYER),
      account("payer-lbp", PAYER, { currency: "LBP" }),
      account("asker-wallet", ASKER),
    ];
    state.requests = [request()];
    const html = render();
    expect(html).toContain('<span class="text-pink-400">Ana</span> requests');
    expect(html).toContain("50.00 USD");
    expect(html).toContain("Groceries");
    expect(html).toContain('data-select="payer-wallet"');
    expect(html).toContain('data-select="asker-wallet"');
    // Only same-currency accounts can pay
    expect(html).toContain('value="payer-bank"');
    expect(html).not.toContain('value="payer-lbp"');
    expect(html).not.toMatch(/disabled=""[^>]*>Send/);
  });

  it("asks the payer to pick when the requested account is not theirs to use", () => {
    state.accounts = [
      account("payer-wallet", PAYER, { visible: false }),
      account("payer-bank", PAYER),
      account("asker-wallet", ASKER),
    ];
    state.requests = [request()];
    const html = render();
    expect(html).toContain('data-select=""');
    expect(html).toMatch(/disabled=""[^>]*>Send/);
  });

  it("stays hidden for the requester and for answered requests", () => {
    state.requests = [
      request({ direction: "outgoing" }),
      request({ id: "r2", status: "declined" }),
    ];
    expect(render()).toBe("");
  });
});
