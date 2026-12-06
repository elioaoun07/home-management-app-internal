// tests/era-gym/mocks.ts
// Fake household data sources for the Gym (HUB-78): the reminder bundle the
// by-name lookup reads, and the minimal Supabase surface the reminder
// resolvers touch. Wired with vi.mock in gym.test.ts.

import { HOUSEHOLD } from "./understand";

const DUE = "2026-09-28T09:00:00.000Z";

/** Events the owner already has (HUB-117): "Group" and "Women's night" came from earlier ERA turns. */
const EVENTS = [
  { id: "ev-group", title: "Group", start: "2026-10-20T17:30:00.000Z", end: "2026-10-20T18:30:00.000Z" },
  { id: "ev-womens", title: "Women's night", start: "2026-11-18T18:30:00.000Z", end: "2026-11-18T19:30:00.000Z" },
];

export async function fakeFetchItems(filters?: { type?: string }) {
  const reminders = HOUSEHOLD.reminders.map((r) => ({
    id: r.id,
    title: r.title,
    type: "reminder",
    status: "pending",
    user_id: r.owner === "owner" ? "owner-id" : "partner-id",
    reminder_details: { due_at: DUE },
    recurrence_rule: r.rrule ? { rrule: r.rrule } : null,
  }));
  const events = EVENTS.map((e) => ({
    id: e.id,
    title: e.title,
    type: "event",
    status: "pending",
    user_id: "owner-id",
    location_text: null,
    metadata_json: null,
    event_details: { item_id: e.id, start_at: e.start, end_at: e.end, all_day: false, location_text: null },
    recurrence_rule: null,
  }));
  return filters?.type === "event" ? events : reminders;
}

export function fakeSupabase() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "owner-id" } } }) },
    rpc: async () => ({ data: { items: [] }, error: null }),
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data:
              table === "reminder_details"
                ? { due_at: DUE }
                : table === "items"
                  ? { id: "x", reminder_details: { due_at: DUE }, item_recurrence_rules: [] }
                  : null,
            error: null,
          }),
        }),
        order: async () => ({ data: [], error: null }),
      }),
    }),
  };
}
