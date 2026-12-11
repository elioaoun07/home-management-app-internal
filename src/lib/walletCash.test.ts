// BUD-97 worked example (plan §2): $100 posted, one $12 paid draft, one $8
// future payment.
//
//   action                           posted  expected  after future payment
//   open Wallet                        100       88        80
//   Matches $88                        100       88        80   (zero delta)
//   count $86, record a $2 shortage    100       88        80
//   post the $12 draft                  88       88        80
//
// The legacy `balance` field (posted − every draft − every future payment)
// keeps its value for existing readers: 100 − 12 − 8 = 80.
import { describe, expect, it } from "vitest";
import {
  classifyDraft,
  sameMoney,
  summarizeWalletCash,
  type WalletDraftRow,
} from "./walletCash";

const draft = (id: string, amount: number, over: Partial<WalletDraftRow> = {}): WalletDraftRow => ({
  id,
  amount,
  date: "2026-12-07",
  description: id,
  scheduled_date: null,
  is_debt_return: false,
  ...over,
});

const paid12 = draft("coffee", 12);
const future8 = draft("netflix", 8, { scheduled_date: "2026-12-20" });

describe("summarizeWalletCash — the cash-count table", () => {
  it("open Wallet: expected 88, after the future payment 80, legacy 80", () => {
    const cash = summarizeWalletCash(100, "expense", [paid12, future8]);
    expect(cash).toMatchObject({
      posted: 100,
      expected: 88,
      paidDraftTotal: 12,
      paidDraftCount: 1,
      scheduledTotal: 8,
      scheduledCount: 1,
      legacyBalance: 80,
    });
    expect(cash.expected - cash.scheduledTotal).toBe(80);
  });

  it("categorizing a $12 paid draft preserves expected cash while the scheduled $8 stays separate", () => {
    const before = summarizeWalletCash(100, "expense", [paid12, future8]);
    const after = summarizeWalletCash(100 - 12, "expense", [future8]);
    expect(before).toMatchObject({ posted: 100, expected: 88 });
    expect(after).toMatchObject({ posted: 88, expected: 88, paidDraftTotal: 0 });
    expect(after.expected - after.scheduledTotal).toBe(80);
  });

  it("cents survive float arithmetic", () => {
    expect(sameMoney(0.1 + 0.2, 0.3)).toBe(true);
  });

});

describe("classifyDraft — which drafts count as already paid", () => {
  it("counts a positive regular expense draft", () => {
    expect(classifyDraft(paid12, "expense")).toBe("paid");
  });
  it("keeps scheduled payments apart", () => {
    expect(classifyDraft(future8, "expense")).toBe("scheduled");
  });
  it("leaves unsettled meanings for review", () => {
    expect(classifyDraft(draft("x", 20), "income")).toBe("review"); // BUD-75
    expect(classifyDraft(draft("x", 20), "saving")).toBe("review");
    expect(classifyDraft(draft("x", 20, { is_debt_return: true }), "expense")).toBe("review");
    expect(classifyDraft(draft("x", 0), "expense")).toBe("review");
    expect(classifyDraft(draft("x", -5), "expense")).toBe("review");
  });
  it("review drafts stay out of expected cash but in the legacy figure", () => {
    const cash = summarizeWalletCash(100, "expense", [paid12, draft("refund", -5)]);
    expect(cash).toMatchObject({ expected: 88, reviewDraftCount: 1, reviewDraftTotal: -5, legacyBalance: 93 });
    expect(cash.drafts.map((d) => d.status)).toEqual(["paid", "review"]);
  });
});
