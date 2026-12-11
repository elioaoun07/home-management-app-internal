import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { UICategory } from "@/features/categories/useCategoriesQuery";
import { WalletDraftCategoryPicker } from "./WalletDraftCategoryPicker";

vi.mock("@/hooks/useThemeClasses", () => ({ useThemeClasses: () => ({}) }));

const categories: UICategory[] = [
  { id: "travel", user_id: "me", name: "Transport" },
  { id: "fees", user_id: "me", name: "Fees" },
  { id: "taxi", user_id: "me", name: "Taxi", parent_id: "travel" },
  { id: "hidden", user_id: "me", name: "Old fare", parent_id: "travel", visible: false },
];

function render(categoryId = "", subcategoryId = "", originalSubcategoryName?: string, choosingParent = false) {
  const onChange = vi.fn();
  const html = renderToStaticMarkup(createElement(WalletDraftCategoryPicker, {
    categories, categoryId, subcategoryId, originalSubcategoryName, choosingParent, onChoosingParentChange: vi.fn(), onChange,
  }));
  expect(onChange).not.toHaveBeenCalled();
  return html;
}

describe("Wallet draft category tiles", () => {
  it("shows only the visible parent categories in their saved order for an uncategorized draft", () => {
    const html = render();
    expect(html).toContain(">Category</legend>");
    expect(html.indexOf(">Transport<")).toBeLessThan(html.indexOf(">Fees<"));
    expect(html).not.toMatch(/>Taxi<|>Old fare<|>None<|role="combobox"/);
  });

  it("opens a saved child in its parent and offers None", () => {
    const html = render("travel", "taxi");
    expect(html).toContain('aria-label="Change category, Transport"');
    expect(html).toContain(">Subcategory</legend>");
    const selected = html.match(/<button\b[^>]*aria-pressed="true"[^>]*>[\s\S]*?<\/button>/g) ?? [];
    expect(selected).toHaveLength(1);
    expect(selected[0]).toContain(">Taxi<");
    expect(html).toContain("None</button>");
    expect(html).not.toContain("Old fare");
  });

  it("reopens the parent chooser with the current category path when returning from another tab", () => {
    const html = render("travel", "taxi", undefined, true);
    expect(html).toContain(">Category</legend>");
    expect(html).toContain("Transport › Taxi");
    expect(html).not.toContain(">Subcategory</legend>");
  });

  it("retains a saved hidden child as context without offering it as a choice", () => {
    const html = render("travel", "hidden", "Old fare");
    expect(html).toContain("Old fare</p>");
    expect(html).not.toContain('aria-pressed="true"');
  });

  it("keeps a selected parent with no children in the category grid", () => {
    const html = render("fees");
    expect(html).toContain(">Category</legend>");
    expect(html).not.toContain(">Subcategory</legend>");
    expect(html.match(/<button\b[^>]*aria-pressed="true"[^>]*>[\s\S]*?<\/button>/)?.[0]).toContain(">Fees<");
  });
});
