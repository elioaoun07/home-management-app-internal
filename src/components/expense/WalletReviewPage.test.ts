import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { WalletReviewPage } from "./WalletReviewPage";
import ExpenseReview from "@/app/expense/wallet/[accountId]/page";
import ExpenseLoading from "@/app/expense/wallet/[accountId]/loading";
import QuickReview from "@/app/quick-expense/wallet/[accountId]/page";
import QuickLoading from "@/app/quick-expense/wallet/[accountId]/loading";

const getSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ supabaseServerRSC: async () => ({ auth: { getSession } }) }));
vi.mock("./AccountBalance", () => ({ WalletGapForm: () => null }));
vi.mock("@/hooks/useThemeClasses", () => ({ useThemeClasses: () => ({}) }));
vi.mock("next/navigation", () => ({
  redirect: (href: string) => { throw new Error(href); },
  notFound: () => { throw new Error("not found"); },
  usePathname: () => null,
  useRouter: () => ({}),
}));

const accountId = "00000000-0000-4000-8000-000000000001";
describe.each([
  { source: "/expense" as const, page: ExpenseReview, loading: ExpenseLoading },
  { source: "/quick-expense" as const, page: QuickReview, loading: QuickLoading },
])("Wallet review from $source", ({ source, page, loading }) => {
  it("has a public loading shell with the Wallet heading and the correct way back", () => {
    const html = renderToStaticMarkup(loading());
    expect(html).toContain(">Wallet review</h1>");
    expect(html).toContain(`href="${source}"`);
    expect(html).toContain('role="status"');
    expect(html).not.toContain(accountId);
    expect(html).not.toContain("<form");
  });

  it("keeps the selected account and the originating expense form", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
    const entry = await page({ params: Promise.resolve({ accountId }) });
    expect(entry.type).toBe(WalletReviewPage);
    const result = await WalletReviewPage(entry.props);
    expect(result.props.homePath).toBe(source);
    expect(result.props.children.props.accountId).toBe(accountId);
  });

  it("resumes the original review after sign-in", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    await expect(WalletReviewPage({ accountId, homePath: source }))
      .rejects.toThrow("/login?redirect=" + encodeURIComponent(source + "/wallet/" + accountId));
  });

  it("keeps a link to Drafts through sign-in", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const entry = await page({ params: Promise.resolve({ accountId }), searchParams: Promise.resolve({ tab: "drafts" }) });
    await expect(WalletReviewPage(entry.props))
      .rejects.toThrow("/login?redirect=" + encodeURIComponent(source + "/wallet/" + accountId + "?tab=drafts"));
  });

  it("rejects an invalid account path", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
    await expect(WalletReviewPage({ accountId: "all", homePath: source })).rejects.toThrow("not found");
  });
});
