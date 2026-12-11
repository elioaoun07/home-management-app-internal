import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { WalletObservation } from "@/lib/walletObservation";
import { ObservationSummary } from "./WalletCountReceipt";

vi.mock("@/hooks/useThemeClasses", () => ({ useThemeClasses: () => ({}) }));

const initial: WalletObservation = {
  id: "receipt",
  root_id: "root",
  kind: "observation",
  date: "2026-12-10",
  at: "2026-12-10T10:00:00Z",
  recorded_at: "2026-12-10T10:00:00Z",
  currency: "USD",
  counted: 100,
  expected: 150,
  difference: -50,
  original_gap: -50,
  initial_counted: 100,
  initial_expected: 150,
  current_expected: 110,
  remaining: -10,
  closed: false,
  closed_at: null,
  undone: false,
};

function summary(over: Partial<WalletObservation> = {}) {
  const html = renderToStaticMarkup(
    createElement(ObservationSummary, {
      count: { ...initial, ...over },
      currency: "USD",
    }),
  );
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

describe("cash observation receipt", () => {
  it("retains original cash and shows the gap after an ordinary $40 purchase", () => {
    expect(summary()).toContain(
      "First counted $100.00 Expected at first count $150.00 Original gap −$50.00 Expected now $110.00 Remaining gap −$10.00",
    );
  });

  it("closing early keeps the measured $100 and the $10 difference at close", () => {
    const receipt = summary({
      kind: "match",
      closed: true,
      closed_at: "2026-12-10T12:00:00Z",
    });
    expect(receipt).toContain("Marked as matching");
    expect(receipt).toContain("First counted $100.00");
    expect(receipt).toContain("Expected at close $110.00 Gap at close −$10.00");
  });

  it("shows a recount's frozen snapshot when the same session closes later", () => {
    const receipt = summary({
      superseded: true,
      closed: true,
      closed_at: "2026-12-11T12:00:00Z",
    });
    expect(receipt).toContain("Count updated");
    expect(receipt).toContain("Expected then $110.00 Gap then −$10.00");
  });
});
