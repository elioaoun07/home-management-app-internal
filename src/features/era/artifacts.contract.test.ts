// ERA Artifact contract — every write adapter ("ERA using the app's
// functionality") returns at least one artifact whose deep link resolves.
// One row per write path. /era-wire adds a row for every new wiring; a
// write that forgets its artifact never reaches /era → Artifacts, so it
// fails here instead of on the owner's phone (HUB-89 follow-up).
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type EraArtifact, eraArtifactHref } from "@/lib/era/artifacts";
import { resolveMemorySave } from "./intents/resolvers/brain";
import { executeRecordDebt, executeTransfer, resolveConfirmDraft, resolveDraftTransaction } from "./intents/resolvers/budget";
import { executeCoverRecurring } from "./intents/resolvers/budgetFamilies";
import { resolveAssignMeal } from "./intents/resolvers/chef";
import { resolveAddChore } from "./intents/resolvers/chores";
import {
  answerContactCategory,
  answerContactNewCategory,
  resolveAddContact,
  resolveMoveContact,
} from "./intents/resolvers/contacts";
import { answerEventLocation, answerEventPick, answerPlaceSave, resolveDraftEvent } from "./intents/resolvers/events";
import { resolveAddPlace } from "./intents/resolvers/places";
import {
  postponeNextOccurrence,
  resolveDraftReminder,
  resolveReminderComplete,
  resolveReminderDelete,
  resolveReminderReschedule,
  skipNextOccurrence,
} from "./intents/resolvers/schedule";
import { resolveAddShopping } from "./intents/resolvers/shopping";
import { resolveScheduleCapture } from "./intents/resolvers/capture";
import { executeNativeAction } from "./nativeActions";
import { recordEraArtifacts } from "./recordArtifacts";
import type { EraBudgetSubmitResult } from "./useEraBudgetSubmit";

vi.mock("@/lib/connectivityManager", () => ({
  isReallyOnline: () => true,
  markOffline: () => {},
  probeNow: () => Promise.resolve(),
}));

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ID = {
  module: u(1),
  contact: u(2),
  thread: u(3),
  memory: u(4),
  recipe: u(5),
  meal: u(6),
  draft: u(7),
  account: u(8),
  item: u(9),
  transfer: u(10),
  debt: u(11),
  payment: u(12),
  group: u(13),
  placesModule: u(14),
  racha: u(15),
  category: u(16),
  newCategory: u(17),
};

vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "me" } } }) },
    from: (table: string) => {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({
          data:
            table === "reminder_details"
              ? { due_at: "2026-10-05T09:00:00Z" }
              : { id: ID.item, reminder_details: [{ due_at: "2026-10-05T09:00:00Z" }], item_recurrence_rules: [] },
        }),
      };
      return chain;
    },
  }),
}));
vi.mock("@/features/items/useItems", () => ({
  fetchItems: async (f?: { type?: string }) =>
    f?.type === "event"
      ? [
          {
            id: u(9),
            type: "event",
            title: "Dinner",
            status: "pending",
            user_id: "me",
            location_text: null,
            metadata_json: null,
            recurrence_rule: null,
            event_details: { item_id: u(9), start_at: "2026-10-05T17:00:00Z", end_at: "2026-10-05T18:00:00Z", all_day: false, location_text: null },
          },
        ]
      : [{ id: u(9), title: "Gym", recurrence_rule: { rrule: "FREQ=DAILY" } }],
}));
vi.mock("@/features/items/useItemActions", async (orig) => ({
  ...(await orig<typeof import("@/features/items/useItemActions")>()),
  fetchAllOccurrenceActions: async () => [],
}));
vi.mock("@/lib/utils/dayOccurrences", async (orig) => ({
  ...(await orig<typeof import("@/lib/utils/dayOccurrences")>()),
  expandOccurrencesInRange: () => [{ occurrenceDate: new Date("2026-10-05T09:00:00"), isCompleted: false }],
}));

interface Call {
  url: string;
  method: string;
  body: unknown;
}
const calls: Call[] = [];
let seq = 100;

function json(body: unknown, status = 200): Response {
  return { ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) } as Response;
}

/** The app's routes, faked by URL + method — the shapes the real routes return. */
function route(url: string, method: string, body: unknown): Response {
  if (url === "/api/catalogue/modules" && method === "POST") return json({ id: ID.placesModule }, 201);
  if (url === "/api/catalogue/modules") return json([{ id: ID.module, type: "contacts" }]);
  if (url === `/api/catalogue/items?module_id=${ID.module}`) return json([{ id: ID.racha, name: "Racha", category_id: null }]);
  if (url.startsWith("/api/catalogue/items?module_id=")) return json([]);
  if (url.startsWith("/api/catalogue/categories?module_id=")) return json([{ id: ID.category, name: "Friends" }]);
  if (url === "/api/catalogue/categories" && method === "POST")
    return json({ id: ID.newCategory, name: (body as { name: string }).name }, 201);
  if (url.startsWith("/api/catalogue/categories/") && method === "DELETE") return json(null, 204);
  if (url.startsWith("/api/catalogue/items/") && method === "PATCH") return json({ id: url.split("/").pop(), inverse: {} });
  if (url === `/api/items/${ID.item}` && method === "PATCH") return json({ item: { id: ID.item } });
  if (url === "/api/catalogue/items" && method === "POST") return json({ id: ID.contact }, 201);
  if (url.startsWith("/api/hub/threads")) return json({ threads: [{ id: ID.thread, purpose: "shopping", is_private: false }] });
  if (url === "/api/hub/messages" && method === "POST") return json({ message: { id: u(++seq) } });
  if (url === "/api/hub/shopping-groups" && method === "POST")
    return json({ group: { id: ID.group, name: (body as { name: string }).name } });
  if (url === "/api/memories" && method === "POST") return json({ id: ID.memory });
  if (url.startsWith("/api/recipes?search=")) return json([{ id: ID.recipe, name: "Tacos" }]);
  if (url === "/api/meal-plans" && method === "POST") return json({ id: ID.meal });
  if (url === "/api/drafts" && method === "GET")
    return json({
      drafts: [
        {
          id: ID.draft,
          amount: 12,
          category_id: null,
          subcategory_id: null,
          description: "coffee",
          date: "2026-10-04",
          account_id: ID.account,
          category: { name: "Coffee" },
        },
      ],
    });
  if (url === `/api/drafts/${ID.draft}` && method === "PATCH") return json({ transaction: { id: ID.draft, amount: 12 } });
  if (url === "/api/items" && method === "POST") return json({ item: { id: ID.item }, completion: { status: "complete" } });
  if (url === "/api/transfers" && method === "POST") return json({ id: ID.transfer });
  if (url === "/api/debts/standalone" && method === "POST") return json({ debt: { id: ID.debt } });
  if (url === "/api/recurring-payments" && method === "GET")
    return json({ recurring_payments: [{ id: ID.payment, name: "Netflix", next_due_date: "2026-10-01" }] });
  if (url.endsWith("/mark-covered")) return json({ next_due_date: "2026-11-01" });
  return json({});
}

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ url, method, body });
      if (url === "/api/health") return json({ ok: true });
      return route(url, method, body);
    }),
  );
});

const qc = () => new QueryClient();
const submitDraft = async (): Promise<EraBudgetSubmitResult> =>
  ({
    ok: true,
    draftId: ID.draft,
    accountId: ID.account,
    currency: "USD",
    parsed: { amount: 12, categoryName: "Coffee" },
  }) as unknown as EraBudgetSubmitResult;

const contactSlot = (capability: "contact.category" | "contact.newCategory") => ({
  kind: "slot" as const,
  capability,
  slot: "category",
  question: "",
  options: [],
  args: { contactId: ID.racha, name: "Racha", previousCategoryId: null, category: "Family" },
  rawText: "",
  createdAt: 0,
});

type Row = [name: string, run: () => Promise<{ artifacts?: EraArtifact[] }>, entity: string, action: string, id?: string];

const WRITES: Row[] = [
  ["native reminder helper", () => resolveScheduleCapture({ kind: "reminder", title: "Call", date: "2026-10-13", time: "17:00", priority: "normal", location: "", alert: "none" }), "reminder", "created", ID.item],
  ["native event helper", () => resolveScheduleCapture({ kind: "event", title: "Dinner", date: "2026-10-13", time: "17:00", endDate: "2026-10-13", endTime: "18:00", priority: "normal", location: "", alert: "15" }), "event", "created", ID.item],
  ["contact.create (category)", () => resolveAddContact("Laura", "Friends"), "contact", "created", ID.contact],
  ["contact.update", () => resolveMoveContact("Racha", "Friends", "move Racha contact to Friends"), "contact", "updated", ID.racha],
  [
    "contact.category",
    () =>
      answerContactCategory(contactSlot("contact.category"), "Friends", `cat:${ID.category}`) as Promise<{ artifacts?: EraArtifact[] }>,
    "contact",
    "updated",
    ID.racha,
  ],
  [
    "contact.newCategory",
    () => answerContactNewCategory(contactSlot("contact.newCategory"), "Create", "create") as Promise<{ artifacts?: EraArtifact[] }>,
    "catalogue_category",
    "created",
    ID.newCategory,
  ],
  ["place.create", () => resolveAddPlace("Kobeize"), "place", "created", ID.contact],
  ["chore.create", () => resolveAddChore("Mop", "2026-10-05"), "chore", "created", ID.item],
  [
    "event.create",
    () => resolveDraftEvent({ title: "Dinner", rawText: "add an event dinner tomorrow at 8pm" }),
    "event",
    "created",
    ID.item,
  ],
  [
    "event.location",
    () =>
      answerEventLocation(
        {
          kind: "slot",
          capability: "event.location",
          slot: "place",
          question: "Where?",
          options: [],
          args: { eventId: ID.item, title: "Dinner", startAt: "2026-10-05T17:00:00Z", endAt: "2026-10-05T18:00:00Z", allDay: false, date: "2026-10-05" },
          rawText: "add an event dinner tomorrow at 8pm",
          createdAt: 0,
        },
        "Starbucks Hamra",
      ) as Promise<{ artifacts?: EraArtifact[] }>,
    "event",
    "updated",
    ID.item,
  ],
  [
    "event.location (existing event)",
    () =>
      answerEventPick(
        {
          kind: "slot",
          capability: "event.pick",
          slot: "eventId",
          question: "Which one?",
          options: [{ label: "Dinner", value: `event:${ID.item}` }],
          args: {
            place: "Kobeize",
            candidates: [
              {
                id: ID.item,
                title: "Dinner",
                recurring: false,
                mine: true,
                startAt: "2026-10-05T17:00:00Z",
                endAt: "2026-10-05T18:00:00Z",
                allDay: false,
                location: null,
                metadata: null,
              },
            ],
          },
          rawText: "Location for Dinner is Kobeize",
          createdAt: 0,
        },
        "",
        `event:${ID.item}`,
      ) as Promise<{ artifacts?: EraArtifact[] }>,
    "event",
    "updated",
    ID.item,
  ],
  [
    "place.save",
    () =>
      answerPlaceSave(
        { kind: "slot", capability: "place.save", slot: "save", question: "Save?", options: [], args: { name: "Kobeize" }, rawText: "", createdAt: 0 },
        "Save",
        "save",
      ) as Promise<{ artifacts?: EraArtifact[] }>,
    "place",
    "created",
    ID.contact,
  ],
  ["shopping.add", () => resolveAddShopping(["Milk"]), "shopping_item", "created"],
  ["memory.save", () => resolveMemorySave("wifi", "1234"), "memory", "created", ID.memory],
  ["meal.assign", () => resolveAssignMeal("tacos", "tomorrow", "dinner"), "meal_plan", "created", ID.meal],
  ["draft.confirm", () => resolveConfirmDraft(undefined), "transaction", "updated", ID.draft],
  ["transaction.draft", () => resolveDraftTransaction("coffee 12", submitDraft), "draft", "created", ID.draft],
  ["reminder.create", () => resolveDraftReminder("call mom tomorrow at 5pm", "Call mom"), "reminder", "created", ID.item],
  ["reminder.reschedule", () => resolveReminderReschedule(ID.item, "Gym", "tomorrow at 6pm"), "reminder", "updated", ID.item],
  ["reminder.complete", () => resolveReminderComplete(ID.item, "Gym"), "reminder", "updated", ID.item],
  ["reminder.delete", () => resolveReminderDelete(ID.item, "Gym"), "reminder", "deleted", ID.item],
  ["reminder.skip", () => skipNextOccurrence(ID.item, "Gym"), "reminder", "updated", ID.item],
  ["reminder.postpone", () => postponeNextOccurrence(ID.item, "Gym", "tomorrow at 8pm"), "reminder", "updated", ID.item],
  [
    "transfer.create",
    () =>
      executeTransfer({
        type: "transfer",
        amount: 50,
        currency: "USD",
        fromAccountId: ID.account,
        toAccountId: u(99),
        fromName: "Drawer",
        toName: "Wallet",
      }),
    "transfer",
    "created",
    ID.transfer,
  ],
  [
    "debt.record",
    () => executeRecordDebt({ type: "recordDebt", debtorName: "Rita", amount: 20, notes: null }),
    "debt",
    "created",
    ID.debt,
  ],
  [
    "recurring.cover",
    () =>
      executeCoverRecurring({
        type: "recurringCover",
        paymentId: ID.payment,
        name: "Netflix",
        amount: 10,
        transactionId: u(98),
        txDate: "2026-10-01",
        previousLastProcessed: null,
        previousNextDue: "2026-10-01",
      }),
    "recurring_payment",
    "updated",
    ID.payment,
  ],
  [
    "shopping.group",
    () =>
      executeNativeAction(
        { type: "shoppingGroupCreate", threadId: ID.thread, name: "Spinneys", messageIds: [u(97)], previousGroupId: null },
        qc(),
      ),
    "shopping_group",
    "created",
    ID.group,
  ],
  [
    "shopping.remove",
    () => executeNativeAction({ type: "shoppingRemove", messageIds: [u(96)], label: "Salt" }, qc()),
    "shopping_item",
    "deleted",
    u(96),
  ],
  [
    "reminder.delete (card)",
    () =>
      executeNativeAction({ type: "capability", capabilityId: "reminder.delete", slots: { itemId: ID.item, title: "Gym" } }, qc()),
    "reminder",
    "deleted",
    ID.item,
  ],
];

describe("every ERA write returns an artifact", () => {
  it.each(WRITES)("%s", async (_name, run, entity, action, id) => {
    const r = await run();
    expect(r.artifacts?.length, "write returned no artifacts").toBeGreaterThan(0);
    const a = r.artifacts![0];
    expect(a.entity).toBe(entity);
    expect(a.action).toBe(action);
    if (id) expect(a.id).toBe(id);
    const href = eraArtifactHref(a);
    expect(href.startsWith("/")).toBe(true);
    expect(href).not.toContain(a.title); // links come from entity + id, never captured text
  });
});

describe("recordEraArtifacts", () => {
  it("posts every artifact once, nothing when empty", async () => {
    recordEraArtifacts([]);
    recordEraArtifacts(undefined);
    expect(calls.filter((c) => c.url === "/api/era/actions")).toHaveLength(0);
    const r = await resolveAddContact("Laura", "Friends");
    recordEraArtifacts(r.artifacts);
    await vi.waitFor(() => expect(calls.filter((c) => c.url === "/api/era/actions")).toHaveLength(1));
    const post = calls.find((c) => c.url === "/api/era/actions")!;
    expect(post.method).toBe("POST");
    expect(post.body).toEqual({ artifacts: r.artifacts });
  });
});

describe("routeWrite (era-wire adapter template)", () => {
  it("Undo calls the route's own inverse once per tap", async () => {
    const r = await resolveAddContact("Laura", "Friends");
    expect(r.text).toBe("Added · Laura · Friends");
    expect(await r.undo!()).toBe(true);
    expect(calls.at(-1)).toMatchObject({ url: `/api/catalogue/items/${ID.contact}`, method: "DELETE" });
  });

  it("HUB-123 — creating a missing category files the contact; Undo puts it back and archives the category", async () => {
    const r = await answerContactNewCategory(
      { kind: "slot", capability: "contact.newCategory", slot: "create", question: "", options: [], args: { contactId: ID.racha, name: "Racha", previousCategoryId: null, category: "Family" }, rawText: "", createdAt: 0 },
      "Create",
      "create",
    );
    if ("unmatched" in r) throw new Error("unmatched");
    expect(r.text).toBe("Racha → Family");
    expect(calls.find((c) => c.url === "/api/catalogue/categories" && c.method === "POST")?.body).toEqual({ module_id: ID.module, name: "Family" });
    expect(calls.find((c) => c.method === "PATCH")).toMatchObject({ url: `/api/catalogue/items/${ID.racha}`, body: { category_id: ID.newCategory } });
    expect(await r.undo!()).toBe(true);
    expect(calls.slice(-2)).toMatchObject([
      { url: `/api/catalogue/items/${ID.racha}`, method: "PATCH", body: { category_id: null } },
      { url: `/api/catalogue/categories/${ID.newCategory}`, method: "DELETE" },
    ]);
  });

  it("HUB-93 — a plain add opens the prefilled form and saves nothing", async () => {
    const before = calls.length;
    const r = await resolveAddContact("Dr Karam & Sons");
    expect(calls.slice(before).filter((c) => c.method !== "GET")).toEqual([]);
    expect(r.navigate).toBe("/catalogue?newContact=Dr%20Karam%20%26%20Sons");
    expect(r.artifacts).toBeUndefined();
  });

  it("HUB-123 — a contact named twice is reused, never duplicated", async () => {
    const r = await resolveAddContact("racha");
    expect(r.text).toBe("Already in Contacts · Racha");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });
});
