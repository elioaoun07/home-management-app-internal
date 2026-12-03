import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HubScatterWidgets } from "./HubScatterWidgets";
import { EraChatDrawer } from "./EraChatDrawer";
import { useActiveThreadState } from "./EraChatToolbar";

const fixture = vi.hoisted(() => ({
  isAwake: false,
  activeView: "hub",
  summary: vi.fn(() => ({ isLoading: true })),
  realtime: vi.fn(),
}));

vi.mock("@/features/era/useEraStore", () => ({
  useEraStore: (select: (state: typeof fixture) => unknown) => select(fixture),
}));
vi.mock("@/features/era/widgets/useBudgetSummary", () => ({ useBudgetSummary: fixture.summary }));
vi.mock("@/features/era/widgets/useScheduleSummary", () => ({ useScheduleSummary: fixture.summary }));
vi.mock("@/features/era/widgets/useChefSummary", () => ({ useChefSummary: fixture.summary }));
vi.mock("@/features/era/widgets/useBrainSummary", () => ({ useBrainSummary: fixture.summary }));
vi.mock("@/features/era/useEraConversation", () => ({
  useStartNewEraChat: () => vi.fn(),
  useActiveEraConversation: () => ({ data: { id: "current" } }),
  useEraMessages: () => ({ data: { messages: [] } }),
  useEraMessagesRealtime: fixture.realtime,
}));
vi.mock("./CommandBar", () => ({ CommandBar: () => "test composer" }));
vi.mock("./EraConversation", () => ({ EraConversation: () => "test transcript", useMinuteClock: () => 0 }));

describe("ERA hub surface mounting", () => {
  beforeEach(() => fixture.summary.mockClear());

  it.each([
    { desktop: false, isAwake: true, activeView: "hub" },
    { desktop: true, isAwake: false, activeView: "hub" },
    { desktop: true, isAwake: true, activeView: "dashboard" },
  ])("skips all four summary hooks when their cards are hidden (%o)", ({ desktop, isAwake, activeView }) => {
    Object.assign(fixture, { isAwake, activeView });
    const html = renderToStaticMarkup(createElement(HubScatterWidgets, { desktop }));
    expect(html).not.toContain("era-scatter-card");
    expect(fixture.summary).not.toHaveBeenCalled();
  });

  it("mounts all four data cards in the awake desktop hub", () => {
    Object.assign(fixture, { isAwake: true, activeView: "hub" });
    const html = renderToStaticMarkup(createElement(HubScatterWidgets, { desktop: true }));
    expect(html.match(/era-scatter-card/g)).toHaveLength(4);
    expect(fixture.summary).toHaveBeenCalledTimes(4);
  });

  it("opens the mobile chat from its launcher without mounting a thread or composer in advance", () => {
    const drawer = (open: boolean) => renderToStaticMarkup(createElement(EraChatDrawer, {
      open, onOpenChange: () => {}, hasTurns: false, quiet: false,
    }));
    const closed = drawer(false);
    expect(closed).toContain("Open chat with ERA");
    expect(closed).toContain("inert");
    expect(closed).not.toContain("test transcript");
    expect(closed).not.toContain("test composer");
    const open = drawer(true);
    expect(open).toContain("test transcript");
    expect(open).toContain("test composer");
  });

  it("keeps the active chat subscribed while awake even before its drawer first opens", () => {
    function ShellThread({ awake }: { awake: boolean }) {
      useActiveThreadState(awake);
      return null;
    }
    renderToStaticMarkup(createElement(ShellThread, { awake: false }));
    expect(fixture.realtime).toHaveBeenLastCalledWith(null);
    renderToStaticMarkup(createElement(ShellThread, { awake: true }));
    expect(fixture.realtime).toHaveBeenLastCalledWith("current");
  });
});
