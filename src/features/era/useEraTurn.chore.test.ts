import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useEraTurn } from "./useEraTurn";
import { useEraStore } from "./useEraStore";
import { recordEraArtifacts } from "./recordArtifacts";
import { formatDate, localToISO } from "@/lib/utils/date";

const fixture = vi.hoisted(() => ({
  qc: null as unknown,
  push: vi.fn(),
  message: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: fixture.push }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/connectivityManager", () => ({
  isReallyOnline: () => true,
  markOffline: () => {},
  probeNow: () => Promise.resolve(),
}));
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => fixture.qc,
}));
vi.mock("./useEraBudgetSubmit", () => ({
  useEraBudgetSubmit: () => ({ submit: vi.fn(), ready: true }),
}));
vi.mock("./useEraAskAI", () => ({ useEraAskAI: () => ({ askAI: vi.fn() }) }));
vi.mock("./templates/useEraTemplates", () => ({ useEraTemplates: () => ({}) }));
vi.mock("./useEraLexicon", () => ({ useEraLexicon: () => ({}) }));
vi.mock("./recordArtifacts", () => ({ recordEraArtifacts: vi.fn() }));
vi.mock("./useEraConversation", () => ({
  useActiveEraConversation: () => ({ data: { id: "chat" } }),
  useCreateEraMessage: () => ({ mutateAsync: fixture.message }),
  useEraMessages: () => ({}),
  eraConversationTarget: () => ({ id: "chat", ensure: undefined }),
}));

const CHORE_ID = "00000000-0000-4000-8000-000000000042";
interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}
const calls: Call[] = [];
let hook: ReturnType<typeof useEraTurn>;
function Capture() {
  hook = useEraTurn();
  return null;
}
const ok = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }) as Response;
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return formatDate(d);
};

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  fixture.qc = new QueryClient();
  fixture.message.mockResolvedValue({ message: { id: "message" } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
      if (url === "/api/items" && init?.method === "POST")
        return ok({ item: { id: CHORE_ID }, completion: { status: "complete" } });
      return ok({});
    }),
  );
  useEraStore.setState({
    explicitConversation: "chat",
    activeFaceKey: "brain",
    pendingTurn: null,
    activeRunId: null,
    askingAI: false,
    turnInFlight: false,
    focusEntities: [],
    activeProposal: null,
  });
  renderToString(createElement(Capture));
});

const writes = () => calls.filter((c) => c.url === "/api/items" && c.method === "POST");
const undoAction = () => {
  const [, opts] = vi.mocked(toast.success).mock.calls[0] as unknown as [string, { action: { label: string; onClick: () => void } }];
  return opts.action;
};

describe("HUB-87: a chore sentence typed in ERA", () => {
  it("adds Mop for today as an all-day chore and Undo removes it", async () => {
    const r = await hook.runTurn("Add Mop Chores today");
    expect(writes()).toHaveLength(1);
    expect(writes()[0].body).toMatchObject({
      type: "task",
      title: "Mop",
      is_chore: true,
      due_at: localToISO(day(0), "12:00"),
      metadata_json: { all_day: true },
    });
    expect(r.reply).toBe("Chore · Mop · today");
    expect(r.outcome?.status).toBe("done");
    expect(useEraStore.getState().activeProposal).toBeNull();
    expect(recordEraArtifacts).toHaveBeenCalledWith(
      [expect.objectContaining({ entity: "chore", action: "created", id: CHORE_ID, ref: { date: day(0) } })],
      fixture.qc,
    );

    const undo = undoAction();
    expect(undo.label).toBe("Undo");
    undo.onClick();
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Undone"));
    expect(calls.at(-1)).toMatchObject({ url: `/api/items/${CHORE_ID}`, method: "DELETE" });
  });

  it("adds a chore for tomorrow", async () => {
    await hook.runTurn("add mop chore tomorrow");
    expect(writes()).toHaveLength(1);
    expect(writes()[0].body).toMatchObject({
      title: "Mop",
      is_chore: true,
      due_at: localToISO(day(1), "12:00"),
    });
  });

  it("keeps the title, the day and the time of a timed chore", async () => {
    const r = await hook.runTurn("add a chore: mop the hallway tomorrow at 6pm");
    expect(writes()).toHaveLength(1);
    const body = writes()[0].body!;
    expect(body).toMatchObject({
      title: "Mop the hallway",
      is_chore: true,
      due_at: localToISO(day(1), "18:00"),
    });
    expect(body).not.toHaveProperty("metadata_json");
    expect(r.reply).toMatch(/^Chore · Mop the hallway · tomorrow at 6:00 PM$/);
    expect(undoAction().label).toBe("Undo");
  });

  it("writes nothing for a negated sentence", async () => {
    await hook.runTurn("Don't add Mop Chores today");
    expect(writes()).toHaveLength(0);
  });
});
