import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as memory from "@/lib/era/captureMemory";
import * as nlp from "@/lib/nlp/speechExpense";
import { qk } from "@/lib/queryKeys";
import { eraKeys } from "./queryKeys";
import { useEraCapture } from "./useEraCapture";

function capture(text: string) {
  const client = new QueryClient();
  client.setQueryData([...qk.accounts(), "own"], [
    { id: "wallet", name: "Wallet", currency: "USD", type: "expense", is_default: true },
  ]);
  client.setQueryData(qk.categories("wallet"), [
    { id: "coffee", name: "Coffee", parent_id: null },
  ]);
  client.setQueryData(qk.hubThreads(), {
    threads: [
      { id: "groceries", purpose: "shopping" },
      { id: "supplies", purpose: "shopping" },
    ],
  });
  client.setQueryData(eraKeys.captureMemory(), {
    ...memory.EMPTY_CAPTURE_MEMORY,
    shopping: [{ text: "Milk", threadId: "groceries", groupId: null, count: 2, last: "2026-11-27", open: false }],
  });
  client.setQueryData(qk.shoppingGroups("groceries"), { groups: [] });
  let helper!: ReturnType<typeof useEraCapture>;
  function Composer() {
    helper = useEraCapture(text);
    return null;
  }
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Composer)));
  client.clear();
  return helper;
}

describe("ERA typing helpers", () => {
  afterEach(() => vi.restoreAllMocks());

  it("previews a reminder without running expense parsing or shopping-list selection", () => {
    const expense = vi.spyOn(nlp, "parseSpeechExpense");
    const shopping = vi.spyOn(memory, "preferredThread");
    expect(capture("Remind me to call Mom tomorrow at 5pm").capture).toMatchObject({
      kind: "reminder", time: "17:00",
    });
    expect(expense).not.toHaveBeenCalled();
    expect(shopping).not.toHaveBeenCalled();
  });

  it("keeps recurring reminders out of one-time capture", () => {
    const helper = capture("Remind me to call Mom every day at 5pm");
    expect(helper.recurring).toBe(true);
    expect(helper.capture).toBeNull();
  });

  it("keeps account, amount and category selection in the expense preview", () => {
    expect(capture("I paid $5 for coffee").capture).toMatchObject({
      kind: "expense", amount: 5, accountId: "wallet", categoryId: "coffee",
    });
  });

  it("still selects the remembered list when composing a shopping item", () => {
    expect(capture("Add milk to the shopping list").capture).toMatchObject({
      kind: "shopping", items: ["Milk"], threadId: "groceries",
    });
  });
});
