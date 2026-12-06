// HUB-117 — "Location for Women's night is Kobeize": an existing event gets its place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EraPendingSlot } from "../../types";
import { answerEventPick, resolveSetEventLocation } from "./events";
import { resolvePendingSlot } from "./slots";

const h = vi.hoisted(() => ({ items: [] as unknown[] }));

vi.mock("@/lib/connectivityManager", () => ({
  isReallyOnline: () => true,
  markOffline: () => {},
  probeNow: () => Promise.resolve(),
}));
vi.mock("@/features/items/useItems", () => ({ fetchItems: async () => h.items }));
vi.mock("@/lib/supabase/client", () => ({
  supabaseBrowser: () => ({ auth: { getUser: async () => ({ data: { user: { id: "me" } } }) } }),
}));

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}
const calls: Call[] = [];
let savedPlaces: Array<{ id: string; name: string; tags: string[] }> = [];

const patches = () => calls.filter((c) => c.method === "PATCH");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-18T10:00:00Z"));
  calls.length = 0;
  h.items = [];
  savedPlaces = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      calls.push({ url, method, body });
      const ok = (b: unknown) => ({ ok: true, status: 200, json: async () => b }) as Response;
      if (url === "/api/catalogue/modules") {
        return ok(savedPlaces.length ? [{ id: "mod-places", type: "custom", name: "Places", settings_json: { era_role: "places" } }] : []);
      }
      if (url === "/api/catalogue/items?module_id=mod-places") return ok(savedPlaces);
      return ok({ item: { id: "x" } });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const EV_A = u(1);
const EV_B = u(2);
const EV_REPEATING = u(3);
const EV_PARTNER = u(4);

const START = "2026-11-18T12:00:00.000Z";
const NEXT_WEEK = "2026-11-25T12:00:00.000Z";
const END = "2026-11-18T13:00:00.000Z";
const event = (id: string, over: Record<string, unknown> = {}, start = START) => ({
  id,
  type: "event",
  title: "Women's night",
  status: "pending",
  user_id: "me",
  location_text: null,
  metadata_json: null,
  recurrence_rule: null,
  event_details: { item_id: id, start_at: start, end_at: END, all_day: false, location_text: null },
  ...over,
});

const RAW = "Location for Women's night is Kobeize";

describe("resolveSetEventLocation", () => {
  it("sets the place, keeps the times, offers to save a new place and undoes", async () => {
    h.items = [event(EV_A)];
    const r = await resolveSetEventLocation("Women's night", "Kobeize", RAW);

    expect(r.ok).not.toBe(false);
    expect(r.text).toBe("Women's night · Kobeize");
    expect(patches()).toHaveLength(1);
    expect(patches()[0]).toMatchObject({
      url: `/api/items/${EV_A}`,
      body: { start_at: START, end_at: END, all_day: false, location_text: "Kobeize" },
    });
    expect(patches()[0].body).not.toHaveProperty("metadata_json");
    expect(r.artifacts).toEqual([expect.objectContaining({ entity: "event", action: "updated", id: EV_A })]);
    expect(r.pending).toMatchObject({ kind: "slot", capability: "place.save", args: { name: "Kobeize" } });

    await expect(r.undo?.()).resolves.toBe(true);
    expect(patches()[1]).toMatchObject({ url: `/api/items/${EV_A}`, body: { start_at: START, end_at: END, location_text: null } });
  });

  it("links a saved place without asking and merges into existing metadata", async () => {
    savedPlaces = [{ id: "pl-church", name: "Church", tags: [] }];
    h.items = [event(EV_A, { metadata_json: { color: "pink" } })];
    const r = await resolveSetEventLocation("Women's night", "church", RAW);

    expect(r.text).toBe("Women's night · Church");
    expect(r.pending).toBeNull();
    expect(patches()[0].body).toMatchObject({ location_text: "Church", metadata_json: { color: "pink", place_id: "pl-church" } });

    await r.undo?.();
    expect(patches()[1].body).toMatchObject({ location_text: null, metadata_json: { color: "pink" } });
  });

  it("restores the previous place on Undo and drops a stale place link", async () => {
    h.items = [event(EV_A, { location_text: "Old spot", metadata_json: { place_id: "pl-old", color: "pink" } })];
    const r = await resolveSetEventLocation("Women's night", "Kobeize", RAW);

    expect(patches()[0].body).toMatchObject({ location_text: "Kobeize", metadata_json: { color: "pink" } });
    expect(patches()[0].body?.metadata_json).not.toHaveProperty("place_id");

    await r.undo?.();
    expect(patches()[1].body).toMatchObject({ location_text: "Old spot", metadata_json: { place_id: "pl-old", color: "pink" } });
  });

  it("says so and writes nothing when no event has that name", async () => {
    h.items = [event(EV_A)];
    const r = await resolveSetEventLocation("Book launch", "Kobeize", "Location for Book launch is Kobeize");
    expect(r).toMatchObject({ ok: false, text: 'No event called "Book launch".' });
    expect(patches()).toHaveLength(0);
  });

  it("never edits someone else's event", async () => {
    h.items = [event(EV_PARTNER, { user_id: "partner" })];
    const r = await resolveSetEventLocation("Women's night", "Kobeize", RAW);
    expect(r).toMatchObject({ ok: false, text: '"Women\'s night" isn\'t yours.' });
    expect(patches()).toHaveLength(0);
  });

  it("hands a repeating event to the form instead of editing the series", async () => {
    h.items = [event(EV_REPEATING, { recurrence_rule: { rrule: "FREQ=WEEKLY" } })];
    const r = await resolveSetEventLocation("Women's night", "Kobeize", RAW);
    expect(r).toMatchObject({ ok: false, navigate: `/reminders?openId=${EV_REPEATING}` });
    expect(patches()).toHaveLength(0);
  });

  it("ignores finished and archived events", async () => {
    h.items = [event(EV_A, { status: "completed" }), event(EV_B, { status: "archived" })];
    const r = await resolveSetEventLocation("Women's night", "Kobeize", RAW);
    expect(r.ok).toBe(false);
    expect(patches()).toHaveLength(0);
  });

  it("asks which one when two events share the name, then writes only the chosen one", async () => {
    h.items = [event(EV_A, {}, START), event(EV_B, {}, NEXT_WEEK)];
    const asked = await resolveSetEventLocation("Women's night", "Kobeize", RAW);

    expect(patches()).toHaveLength(0);
    expect(asked.pending).toMatchObject({ kind: "slot", capability: "event.pick", question: "Which one?" });
    const pending = asked.pending as EraPendingSlot;
    expect(pending.options.map((o) => o.value)).toEqual([`event:${EV_A}`, `event:${EV_B}`]);

    const answered = await answerEventPick(pending, "", `event:${EV_B}`);
    expect(answered).toMatchObject({ text: "Women's night · Kobeize" });
    expect(patches()).toHaveLength(1);
    expect(patches()[0]).toMatchObject({ url: `/api/items/${EV_B}`, body: { start_at: NEXT_WEEK } });
  });

  describe("an event rescheduled while \"Which one?\" is open", () => {
    const MOVED_START = "2026-11-26T15:30:00.000Z";
    const MOVED_END = "2026-11-26T16:30:00.000Z";
    const LATER_START = "2026-11-27T09:00:00.000Z";
    const LATER_END = "2026-11-27T10:00:00.000Z";
    const moved = (id: string, start: string, end: string, over: Record<string, unknown> = {}) =>
      event(id, { ...over, event_details: { item_id: id, start_at: start, end_at: end, all_day: false, location_text: null } });

    async function openQuestion() {
      h.items = [event(EV_A, {}, START), event(EV_B, {}, NEXT_WEEK)];
      return (await resolveSetEventLocation("Women's night", "Kobeize", RAW)).pending as EraPendingSlot;
    }

    it("saves the place on the new time and Undo keeps it", async () => {
      const pending = await openQuestion();
      h.items = [event(EV_A, {}, START), moved(EV_B, MOVED_START, MOVED_END)];

      const answered = await resolvePendingSlot(pending, "", `event:${EV_B}`);
      expect(answered).toMatchObject({ text: "Women's night · Kobeize" });
      expect(patches()).toHaveLength(1);
      expect(patches()[0].url).toBe(`/api/items/${EV_B}`);
      expect(patches()[0].body?.start_at).toBe(MOVED_START);
      expect(patches()[0].body?.end_at).toBe(MOVED_END);
      expect(patches()[0].body?.location_text).toBe("Kobeize");

      h.items = [event(EV_A, {}, START), moved(EV_B, MOVED_START, MOVED_END, { location_text: "Kobeize" })];
      await expect((answered as { undo?: () => Promise<boolean> }).undo?.()).resolves.toBe(true);
      expect(patches()).toHaveLength(2);
      expect(patches()[1].body?.start_at).toBe(MOVED_START);
      expect(patches()[1].body?.end_at).toBe(MOVED_END);
      expect(patches()[1].body?.location_text).toBeNull();
    });

    it("Undo keeps a reschedule made after the place was saved", async () => {
      const pending = await openQuestion();
      const answered = (await resolvePendingSlot(pending, "", `event:${EV_B}`)) as { undo?: () => Promise<boolean> };
      expect(patches()[0].body?.start_at).toBe(NEXT_WEEK);

      h.items = [event(EV_A, {}, START), moved(EV_B, LATER_START, LATER_END, { location_text: "Kobeize" })];
      await expect(answered.undo?.()).resolves.toBe(true);
      expect(patches()[1].body?.start_at).toBe(LATER_START);
      expect(patches()[1].body?.end_at).toBe(LATER_END);
      expect(patches()[1].body?.location_text).toBeNull();
    });

    it("Undo restores the previous place of the moved event, not another one's", async () => {
      h.items = [event(EV_A, { location_text: "Church" }, START), event(EV_B, { location_text: "Old spot" }, NEXT_WEEK)];
      const pending = (await resolveSetEventLocation("Women's night", "Kobeize", RAW)).pending as EraPendingSlot;
      h.items = [event(EV_A, { location_text: "Church" }, START), moved(EV_B, MOVED_START, MOVED_END, { location_text: "Old spot" })];

      const answered = (await resolvePendingSlot(pending, "", `event:${EV_B}`)) as { undo?: () => Promise<boolean> };
      await answered.undo?.();
      expect(patches()[1]).toMatchObject({ url: `/api/items/${EV_B}`, body: { start_at: MOVED_START, location_text: "Old spot" } });
    });

    it("says so and writes nothing when the chosen event was deleted or finished meanwhile", async () => {
      const pending = await openQuestion();
      h.items = [event(EV_A, {}, START), event(EV_B, { status: "completed" }, NEXT_WEEK)];

      const answered = await resolvePendingSlot(pending, "", `event:${EV_B}`);
      expect(answered).toMatchObject({ ok: false, text: "That event is gone.", pending: null });
      expect(patches()).toHaveLength(0);
    });
  });

  it("reads a typed answer by a unique part of the label and leaves other text alone", async () => {
    h.items = [event(EV_A, {}, START), event(EV_B, {}, NEXT_WEEK)];
    const pending = (await resolveSetEventLocation("Women's night", "Kobeize", RAW)).pending as EraPendingSlot;

    expect(await answerEventPick(pending, "spent 20 on lunch")).toEqual({ unmatched: true });
    expect(patches()).toHaveLength(0);

    await answerEventPick(pending, "Nov 25");
    expect(patches()[0].url).toBe(`/api/items/${EV_B}`);
  });
});
