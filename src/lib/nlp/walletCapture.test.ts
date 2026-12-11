import { describe, expect, it } from "vitest";
import { classifyWalletCapture, expenseDate, type WalletCaptureOptions } from "./walletCapture";

// 2026-12-07 is a Monday.
const TODAY = "2026-12-07";

const categories = [
  { id: "food", name: "Food", parent_id: null },
  { id: "coffee", name: "Coffee", parent_id: "food" },
  { id: "groceries", name: "Groceries", parent_id: "food" },
  { id: "transport", name: "Transport", parent_id: null },
  { id: "fuel", name: "Fuel", parent_id: "transport" },
];

const usdWallet: WalletCaptureOptions = {
  wallet: { id: "wallet-usd", currency: "USD" },
  categories,
  today: TODAY,
  lastCheckDate: null,
};

const capture = (text: string, opts: Partial<WalletCaptureOptions> = {}) =>
  classifyWalletCapture(text, { ...usdWallet, ...opts });

describe("classifyWalletCapture (HUB-127 preview)", () => {
  it.each(["I didn’t buy the $12 coffee", "Coffee costs $12", "She paid $12 for coffee", "I gave her $12 for coffee"])(
    "keeps %s out of cash", (message) => expect(capture(message).outcome).toBe("review"),
  );
  it("allows an explicit shared payer tag for a reported payment while keeping questions and transfers out", () => {
    expect(capture("She paid $12 for coffee", { sharedPayer: true }).outcome).toBe("post");
    expect(capture("She paid $12 for coffee?", { sharedPayer: true }).outcome).toBe("message");
    expect(capture("I gave her $12 for coffee", { sharedPayer: true }).outcome).toBe("review");
  });
  it("posts a complete $12 coffee to the Wallet", () => {
    expect(capture("coffee $12")).toMatchObject({
      outcome: "post",
      reason: "complete",
      amount: 12,
      currency: "USD",
      categoryId: "food",
      subcategoryId: "coffee",
      date: TODAY,
      dateExplicit: false,
      description: "coffee $12",
    });
    expect(capture("spent 12$ on fuel")).toMatchObject({ outcome: "post", subcategoryId: "fuel" });
  });

  it("drafts a clear paid amount that is missing its category", () => {
    expect(capture("paid $12 to the plumber")).toMatchObject({
      outcome: "draft",
      reason: "no_category",
      amount: 12,
      currency: "USD",
    });
  });

  it("keeps a fuzzy category as a suggestion on a draft, never a post", () => {
    // "Groceries" only matches "groc" by its first letters.
    const preview = capture("groc run $30");
    expect(preview.outcome).toBe("draft");
    expect(preview.reason).toBe("no_category");
  });

  it("drafts an unmarked amount after a paid verb, in the Wallet's currency", () => {
    expect(capture("spent 12 on coffee")).toMatchObject({
      outcome: "draft",
      reason: "unmarked_currency",
      amount: 12,
      currency: "USD",
    });
  });

  it("drafts a bare number with a category and keeps a bare number alone as a message", () => {
    expect(capture("20 fuel")).toMatchObject({ outcome: "draft", reason: "bare_amount", amount: 20 });
    expect(capture("table for 4")).toMatchObject({ outcome: "message", reason: "no_amount" });
  });

  it.each([
    ["Could coffee be $12?", "question"],
    ["how much was the coffee $12", "question"],
    ["need $12 tomorrow", "future"],
    ["I will spend $40 on groceries", "future"],
    ["maybe coffee $5", "future"],
    ["coffee this friday $12", "future"],
    ["groceries list for the weekend", "no_amount"],
  ] as const)("keeps %j as a message (%s)", (text, reason) => {
    const preview = capture(text);
    expect(preview.outcome).toBe("message");
    expect(preview.reason).toBe(reason);
  });

  it.each([
    ["coffee $12 and $8 tip", "competing_amounts"],
    ["2 coffees $12", "competing_amounts"],
    ["fuel 20 or 25", "competing_amounts"],
    ["groceries $40 on the card", "card"],
    ["paid $15 with visa for coffee", "card"],
    ["coffee €12", "currency"],
    ["fuel 500k lbp", "currency"],
    ["spent 500k on groceries", "ambiguous_currency"],
    ["refund $12 coffee", "not_spend"],
    ["sent $50 to mom", "not_spend"],
  ] as const)("holds %j for review with zero Wallet effect (%s)", (text, reason) => {
    const preview = capture(text);
    expect(preview.outcome).toBe("review");
    expect(preview.reason).toBe(reason);
  });

  it("posts an LBP amount to an LBP Wallet, and an EUR one to an EUR Wallet", () => {
    expect(capture("fuel 500k lbp", { wallet: { id: "w-lbp", currency: "LBP" } })).toMatchObject({
      outcome: "post",
      amount: 500000,
      currency: "LBP",
    });
    expect(capture("coffee €12", { wallet: { id: "w-eur", currency: "EUR" } })).toMatchObject({
      outcome: "post",
      currency: "EUR",
    });
    expect(capture("spent 500k on groceries", { wallet: { id: "w-lbp", currency: "LBP" } })).toMatchObject({
      outcome: "draft",
      amount: 500000,
      currency: "LBP",
    });
  });

  it("holds every money outcome for review when no Wallet is bound", () => {
    expect(capture("coffee $12", { wallet: null })).toMatchObject({
      outcome: "review",
      reason: "no_wallet",
      amount: 12,
      currency: "USD",
    });
    // Not money: still a message, no Wallet needed.
    expect(capture("could coffee be $12?", { wallet: null }).outcome).toBe("message");
  });

  it("ignores times and dates when counting amounts", () => {
    expect(capture("coffee $5 at 5pm")).toMatchObject({ outcome: "post", amount: 5 });
    expect(capture("coffee $5 at 17:30")).toMatchObject({ outcome: "post", amount: 5 });
    expect(capture("groceries $40 on dec 3")).toMatchObject({
      outcome: "post",
      amount: 40,
      date: "2026-12-03",
      dateExplicit: true,
    });
    expect(capture("fuel $30 on 3/12")).toMatchObject({ outcome: "post", amount: 30 });
  });

  it("keeps a deliberate past date", () => {
    expect(capture("coffee $4 yesterday")).toMatchObject({
      outcome: "post",
      date: "2026-12-06",
      dateExplicit: true,
    });
    expect(capture("fuel $30 friday")).toMatchObject({ outcome: "post", date: "2026-12-04" });
  });

  it("holds an expense dated before the last cash check, and posts one on or after it", () => {
    expect(capture("coffee $4 yesterday", { lastCheckDate: TODAY })).toMatchObject({
      outcome: "review",
      reason: "before_check",
      amount: 4,
    });
    expect(capture("coffee $4", { lastCheckDate: TODAY }).outcome).toBe("post");
    expect(capture("coffee $4 yesterday", { lastCheckDate: "2026-12-06" }).outcome).toBe("post");
  });

  it("reads nothing from words that only look like days", () => {
    expect(capture("sat down for coffee $4")).toMatchObject({ outcome: "post", dateExplicit: false });
  });
});

describe("expenseDate", () => {
  it.each([
    ["today", TODAY],
    ["yesterday", "2026-12-06"],
    ["friday", "2026-12-04"],
    ["monday", TODAY],
    ["last monday", "2026-11-30"],
    ["on sat", "2026-12-05"],
    ["this friday", "2026-12-11"],
    ["dec 3", "2026-12-03"],
    ["3rd dec", "2026-12-03"],
    ["dec 20", "2025-12-20"],
    ["coffee", null],
  ] as const)("%s â†’ %s", (text, expected) => {
    expect(expenseDate(text, TODAY)).toBe(expected);
  });

  it("rejects an impossible day", () => {
    expect(expenseDate("feb 31", TODAY)).toBeNull();
  });
});
