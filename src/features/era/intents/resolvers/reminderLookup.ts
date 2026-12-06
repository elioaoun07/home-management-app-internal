// src/features/era/intents/resolvers/reminderLookup.ts
// HUB-78 — "move the dentist to Friday" with nothing in focus: find the
// reminder BY NAME among the items the household bundle already returns
// (get_schedule_bundle — Hard Rule 21), never a second query path. Only the
// speaker's own reminders are acted on; a partner-only match is an honest
// limit (plan §5: partner assignee escalates, and ERA has no confirm path
// for another person's item yet).

import { fetchItems } from "@/features/items/useItems";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { ItemWithDetails } from "@/types/items";

export interface ReminderCandidate {
  id: string;
  title: string;
  recurring: boolean;
  mine: boolean;
  dueAt: string | null;
}

const FILLER_RE = /\b(?:the|my|our|a|an|reminder|reminders|task|appointment|one)\b/gi;

export function normalizeTitle(s: string): string {
  return s.toLowerCase().replace(FILLER_RE, " ").replace(/[^a-z0-9؀-ۿ ]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Rank reminders against a spoken name. Exact normalized title first, then
 * titles that start with / contain the hint (or the reverse). Returns only
 * the best tier, so two equally good matches come back together and the
 * caller asks instead of guessing.
 */
export function rankCandidates<T extends { title: string }>(items: T[], hint: string): T[] {
  const h = normalizeTitle(hint);
  if (!h) return [];
  const tiers: T[][] = [[], [], []];
  for (const it of items) {
    const t = normalizeTitle(it.title);
    if (!t) continue;
    if (t === h) tiers[0].push(it);
    else if (t.startsWith(h) || h.startsWith(t)) tiers[1].push(it);
    else if (t.includes(h) || h.includes(t)) tiers[2].push(it);
  }
  return tiers.find((tier) => tier.length > 0) ?? [];
}

function toCandidate(item: ItemWithDetails, userId: string | null): ReminderCandidate {
  return {
    id: item.id,
    title: item.title,
    recurring: Boolean(item.recurrence_rule?.rrule),
    mine: userId !== null && item.user_id === userId,
    dueAt: item.reminder_details?.due_at ?? null,
  };
}

export interface EventCandidate {
  id: string;
  title: string;
  recurring: boolean;
  mine: boolean;
  startAt: string;
  endAt: string;
  allDay: boolean;
  location: string | null;
  metadata: Record<string, unknown> | null;
}

function toEventCandidate(item: ItemWithDetails, userId: string | null): EventCandidate | null {
  const d = item.event_details;
  if (!d?.start_at) return null;
  return {
    id: item.id,
    title: item.title,
    recurring: Boolean(item.recurrence_rule?.rrule),
    mine: userId !== null && item.user_id === userId,
    startAt: d.start_at,
    endAt: d.end_at,
    allDay: Boolean(d.all_day),
    location: item.location_text ?? d.location_text ?? null,
    metadata: item.metadata_json ?? null,
  };
}

const CLOSED_STATUSES = ["completed", "archived", "cancelled", "draft"];

/** Open events matching the name, best tier only. `null` = lookup failed. */
export async function findEventCandidates(hint: string): Promise<EventCandidate[] | null> {
  try {
    const [items, user] = await Promise.all([
      fetchItems({ type: "event" }),
      supabaseBrowser().auth.getUser(),
    ]);
    const userId = user.data.user?.id ?? null;
    const open = items
      .filter((i) => i.type === "event" && !CLOSED_STATUSES.includes(String(i.status)))
      .map((i) => toEventCandidate(i, userId))
      .filter((c): c is EventCandidate => c !== null);
    return rankCandidates(open, hint);
  } catch {
    return null;
  }
}

/** One event as it is right now (times, place). `null` = gone, closed (unless `anyStatus`) or the lookup failed. */
export async function findEventById(id: string, anyStatus = false): Promise<EventCandidate | null> {
  try {
    const [items, user] = await Promise.all([
      fetchItems({ type: "event" }),
      supabaseBrowser().auth.getUser(),
    ]);
    const item = items.find((i) => i.id === id && i.type === "event" && (anyStatus || !CLOSED_STATUSES.includes(String(i.status))));
    return item ? toEventCandidate(item, user.data.user?.id ?? null) : null;
  } catch {
    return null;
  }
}

/** Open reminders matching the name, best tier only. `null` = lookup failed. */
export async function findReminderCandidates(hint: string): Promise<ReminderCandidate[] | null> {
  try {
    const [items, user] = await Promise.all([
      fetchItems({ type: "reminder" }),
      supabaseBrowser().auth.getUser(),
    ]);
    const userId = user.data.user?.id ?? null;
    const open = items.filter(
      (i) => !["completed", "archived", "cancelled", "draft"].includes(String(i.status)),
    );
    return rankCandidates(open.map((i) => toCandidate(i, userId)), hint);
  } catch {
    return null;
  }
}
