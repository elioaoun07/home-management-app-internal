// HUB-87 — "Add Mop chores today": one chore item on that day, with Undo,
// through POST /api/items (the route Chores' own placements use). No time said
// → all day (Chores' no-time convention: local noon + all_day, no alert).

import { describeWhen } from "@/lib/era/phrasing";
import { formatDate, localToISO } from "@/lib/utils/date";
import { routeWrite, type RouteWriteResult } from "./routeWrite";

export async function resolveAddChore(name: string, dateISO?: string, time?: string): Promise<RouteWriteResult> {
  const date = dateISO ?? formatDate(new Date());
  const allDay = !time;
  const dueAt = localToISO(date, time ?? "12:00");
  const when = describeWhen(dueAt);
  return routeWrite({
    call: {
      url: "/api/items",
      method: "POST",
      body: {
        type: "task",
        title: name,
        is_chore: true,
        due_at: dueAt,
        ...(allDay ? { metadata_json: { all_day: true }, suppress_default_alert: true } : {}),
      },
    },
    pickId: (json) => (json as { item?: { id?: string } } | null)?.item?.id,
    artifact: { entity: "chore", action: "created", title: name, ref: { date } },
    inverse: (id) => ({ url: `/api/items/${id}`, method: "DELETE" }),
    reply: ["Chore", name, allDay ? when.replace(/\s+at\s+.*$/, "") : when].filter(Boolean).join(" · "),
    failReply: "Couldn't add that.",
    idKey: "choreId",
    extraMetadata: { chore: name, dueAt, date, allDay },
  });
}
